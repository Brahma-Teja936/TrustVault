from collections import defaultdict
from datetime import timedelta
import threading

from app.models.audit_model import serialize_audit_events
from app.models.document_model import serialize_document
from app.models.share_model import serialize_share
from app.services.favourite_service import list_user_favourites
from app.services.notification_service import list_user_notifications
from app.services.security_question_service import is_v2_configured
from app.services.spam_service import get_suppressed_spam_doc_ids, list_user_spam_items
from app.utils.validators import iso_utc, utc_now

MAX_USER_STORAGE_BYTES = 1024 * 1024 * 1024  # 1 GB (1,073,741,824 bytes)

_TYPE_CATEGORY_MAP = {
    ".pdf": "PDF",
    ".doc": "Word",
    ".docx": "Word",
    ".xls": "Excel",
    ".xlsx": "Excel",
    ".csv": "Excel",
    ".png": "Images",
    ".jpg": "Images",
    ".jpeg": "Images",
    ".gif": "Images",
    ".webp": "Images",
}
_ORDERED_TYPES = ("PDF", "Word", "Excel", "Images", "Other")

_user_upload_locks: dict[str, threading.Lock] = {}
_upload_locks_guard = threading.Lock()


def get_user_upload_lock(user_id_str: str) -> threading.Lock:
    with _upload_locks_guard:
        lock = _user_upload_locks.get(user_id_str)
        if lock is None:
            lock = threading.Lock()
            _user_upload_locks[user_id_str] = lock
        return lock


def format_bytes_human(num_bytes: int) -> str:
    if num_bytes <= 0:
        return "0 B"
    if num_bytes < 1024:
        return f"{int(num_bytes)} B"
    value = float(num_bytes) / 1024.0
    for unit in ("KB", "MB", "GB"):
        if value < 1024.0 or unit == "GB":
            return f"{value:.2f} {unit}" if unit == "GB" else f"{value:.1f} {unit}"
        value /= 1024.0
    return f"{value:.2f} GB"


def _classify_extension(ext: str | None) -> str:
    return _TYPE_CATEGORY_MAP.get((ext or "").strip().lower(), "Other")


def calculate_user_storage(
    db,
    user_id,
    *,
    include_pending: bool = False,
    limit_bytes: int = MAX_USER_STORAGE_BYTES,
) -> dict:
    """
    Compute authoritative storage usage strictly for documents owned by `user_id`.
    - Deduplicates by GridFS `file_id` so the same GridFS file is never counted twice.
    - Never counts shared-with-me documents owned by other users.
    - Continues counting soft-deleted documents whose GridFS binaries are still retained
      until permanent deletion removes them.
    """
    statuses = ["PENDING", "UPLOADED", "AVAILABLE"] if include_pending else ["UPLOADED", "AVAILABLE"]
    docs = list(
        db.documents.find(
            {
                "owner_id": user_id,
                "account_deleted_at": None,
                "upload_status": {"$in": statuses},
            },
            {
                "_id": 1,
                "file_id": 1,
                "file_size": 1,
                "file_extension": 1,
                "original_filename": 1,
                "deleted_at": 1,
                "created_at": 1,
                "upload_status": 1,
            },
        )
    )

    used_bytes = 0
    file_count = 0
    trashed_bytes = 0
    seen_file_ids = set()
    by_type_acc = {k: {"type": k, "bytes": 0, "count": 0} for k in _ORDERED_TYPES}

    for doc in docs:
        fid = doc.get("file_id")
        if fid is not None:
            if fid in seen_file_ids:
                continue
            seen_file_ids.add(fid)

        size = int(doc.get("file_size") or 0)
        used_bytes += size
        if doc.get("upload_status") in ("UPLOADED", "AVAILABLE"):
            file_count += 1
        if doc.get("deleted_at") is not None:
            trashed_bytes += size

        cat = _classify_extension(doc.get("file_extension"))
        by_type_acc[cat]["bytes"] += size
        if doc.get("upload_status") in ("UPLOADED", "AVAILABLE"):
            by_type_acc[cat]["count"] += 1

    safe_limit = max(1, int(limit_bytes))
    remaining_bytes = max(0, safe_limit - used_bytes)
    usage_percentage = round(min(100.0, (used_bytes / safe_limit) * 100.0), 2)

    return {
        "used_bytes": used_bytes,
        "limit_bytes": safe_limit,
        "remaining_bytes": remaining_bytes,
        "usage_percentage": usage_percentage,
        "file_count": file_count,
        "trashed_bytes": trashed_bytes,
        "used_formatted": format_bytes_human(used_bytes),
        "limit_formatted": "1 GB",
        "remaining_formatted": format_bytes_human(remaining_bytes),
        "by_type": [by_type_acc[k] for k in _ORDERED_TYPES],
    }


def _active_owned_docs(db, user_id) -> list[dict]:
    return list(
        db.documents.find(
            {
                "owner_id": user_id,
                "upload_status": "AVAILABLE",
                "archived_at": None,
                "deleted_at": None,
                "account_deleted_at": None,
            }
        ).sort("created_at", -1)
    )


def _count_received_active_docs(db, user_id) -> int:
    suppressed = get_suppressed_spam_doc_ids(db, user_id)
    shares = list(db.shares.find({"recipient_id": user_id, "status": "ACTIVE"}, {"document_id": 1}))
    candidate_ids = [s["document_id"] for s in shares if s["document_id"] not in suppressed]
    if not candidate_ids:
        return 0
    return int(
        db.documents.count_documents(
            {
                "_id": {"$in": candidate_ids},
                "upload_status": "AVAILABLE",
                "archived_at": None,
                "deleted_at": None,
                "account_deleted_at": None,
            }
        )
    )


def _user_scoped_audit_query(db, user_id) -> dict:
    owned_doc_ids = [str(d["_id"]) for d in db.documents.find({"owner_id": user_id}, {"_id": 1})]
    uid_str = str(user_id)
    if owned_doc_ids:
        return {
            "$or": [
                {"actor_id": uid_str},
                {"document_id": {"$in": owned_doc_ids}},
                {"target_user_id": uid_str},
            ]
        }
    return {"$or": [{"actor_id": uid_str}, {"target_user_id": uid_str}]}


def get_dashboard_summary(db, *, user: dict, limit_bytes: int = MAX_USER_STORAGE_BYTES) -> dict:
    uid = user["_id"]
    active_docs = _active_owned_docs(db, uid)
    active_doc_ids = [d["_id"] for d in active_docs]

    active_share_docs = set()
    active_share_grants = 0
    if active_doc_ids:
        for s in db.shares.find(
            {"owner_id": uid, "document_id": {"$in": active_doc_ids}, "status": "ACTIVE"},
            {"document_id": 1},
        ):
            active_share_grants += 1
            active_share_docs.add(s["document_id"])

    received_count = _count_received_active_docs(db, uid)
    favourites_count = len(list_user_favourites(db, user=user))
    spam_items = list_user_spam_items(db, user=user)
    deleted_docs = list(
        db.documents.find(
            {
                "owner_id": uid,
                "deleted_at": {"$ne": None},
                "archived_at": None,
                "account_deleted_at": None,
                "upload_status": "AVAILABLE",
            }
        ).sort("deleted_at", -1)
    )

    storage = calculate_user_storage(db, uid, limit_bytes=limit_bytes)

    return {
        "personal_overview": {
            "total_documents": len(active_docs),
            "documents_shared_by_user": len(active_share_docs),
            "active_share_grants": active_share_grants,
            "documents_shared_with_user": received_count,
            "favourite_documents": favourites_count,
            "spam_documents": len(spam_items),
            "deleted_documents": len(deleted_docs),
        },
        "storage": storage,
        "spam_and_deleted": {
            "spam_count": len(spam_items),
            "deleted_count": len(deleted_docs),
            "recent_spam_reports": spam_items[:4],
            "recent_deleted_documents": [serialize_document(d, permission="OWNER") for d in deleted_docs[:4]],
            "recovery_window_days": 30,
            "security_questions_configured": is_v2_configured(user),
        },
    }


def get_dashboard_documents_analytics(db, *, user: dict) -> dict:
    uid = user["_id"]
    active_docs = _active_owned_docs(db, uid)
    deleted_count = int(
        db.documents.count_documents(
            {
                "owner_id": uid,
                "deleted_at": {"$ne": None},
                "archived_at": None,
                "account_deleted_at": None,
                "upload_status": "AVAILABLE",
            }
        )
    )

    type_counts = {k: {"type": k, "count": 0, "bytes": 0} for k in _ORDERED_TYPES}
    share_counts = {}
    if active_docs:
        doc_ids = [d["_id"] for d in active_docs]
        for s in db.shares.find({"document_id": {"$in": doc_ids}, "status": "ACTIVE"}, {"document_id": 1}):
            did = s["document_id"]
            share_counts[did] = share_counts.get(did, 0) + 1

    # Daily upload timeline over recent 14 days
    now = utc_now()
    day_buckets = {}
    for offset in range(13, -1, -1):
        day_label = (now - timedelta(days=offset)).strftime("%Y-%m-%d")
        day_buckets[day_label] = 0

    for d in active_docs:
        cat = _classify_extension(d.get("file_extension"))
        type_counts[cat]["count"] += 1
        type_counts[cat]["bytes"] += int(d.get("file_size") or 0)

        created = d.get("created_at")
        if created is not None:
            day_key = created.strftime("%Y-%m-%d")
            if day_key in day_buckets:
                day_buckets[day_key] += 1

    recent_documents = [
        serialize_document(d, permission="OWNER", share_count=share_counts.get(d["_id"], 0))
        for d in active_docs[:5]
    ]
    largest_sorted = sorted(active_docs, key=lambda d: int(d.get("file_size") or 0), reverse=True)[:5]
    largest_documents = [
        serialize_document(d, permission="OWNER", share_count=share_counts.get(d["_id"], 0))
        for d in largest_sorted
    ]

    return {
        "total_uploaded": len(active_docs),
        "deleted_count": deleted_count,
        "by_type": [type_counts[k] for k in _ORDERED_TYPES],
        "upload_activity": [{"date": day, "uploads": cnt} for day, cnt in day_buckets.items()],
        "recent_documents": recent_documents,
        "largest_documents": largest_documents,
    }


def get_dashboard_sharing_analytics(db, *, user: dict) -> dict:
    uid = user["_id"]
    active_doc_ids = {
        d["_id"]: d
        for d in _active_owned_docs(db, uid)
    }

    all_sent_shares = list(db.shares.find({"owner_id": uid}).sort("updated_at", -1))
    # Only count ACTIVE shares referencing non-deleted active documents
    active_shares = [s for s in all_sent_shares if s.get("status") == "ACTIVE" and s["document_id"] in active_doc_ids]
    revoked_shares = [s for s in all_sent_shares if s.get("status") == "REVOKED"]

    active_view = sum(1 for s in active_shares if s.get("permission") == "VIEW")
    active_download = sum(1 for s in active_shares if s.get("permission") == "DOWNLOAD")
    shared_doc_set = {s["document_id"] for s in active_shares}

    rec_ids = list({s["recipient_id"] for s in all_sent_shares[:12]})
    doc_lookup_ids = list({s["document_id"] for s in all_sent_shares[:12]})
    recipients = {
        u["_id"]: u
        for u in db.users.find({"_id": {"$in": rec_ids}}, {"full_name": 1, "name": 1, "email": 1})
    } if rec_ids else {}
    docs_lookup = {
        d["_id"]: d
        for d in db.documents.find({"_id": {"$in": doc_lookup_ids}})
    } if doc_lookup_ids else {}

    recent_sharing_activity = [
        serialize_share(
            s,
            recipient=recipients.get(s.get("recipient_id")),
            document=docs_lookup.get(s.get("document_id")),
        )
        for s in all_sent_shares[:8]
    ]

    return {
        "total_shared_documents": len(shared_doc_set),
        "total_active_shares": len(active_shares),
        "documents_received": _count_received_active_docs(db, uid),
        "active_view_permissions": active_view,
        "active_download_permissions": active_download,
        "revoked_permissions": len(revoked_shares),
        "permission_distribution": [
            {"name": "VIEW", "count": active_view},
            {"name": "DOWNLOAD", "count": active_download},
        ],
        "recent_sharing_activity": recent_sharing_activity,
    }


def get_dashboard_activity(db, *, user: dict, limit: int = 20) -> list[dict]:
    query = _user_scoped_audit_query(db, user["_id"])
    relevant_actions = [
        "DOCUMENT_UPLOADED",
        "DOCUMENT_VIEWED",
        "DOCUMENT_DOWNLOADED",
        "DOCUMENT_SHARED",
        "BULK_DOCUMENT_SHARED",
        "PERMISSION_CHANGED",
        "ACCESS_REVOKED",
        "BULK_ACCESS_REVOKED",
        "DOCUMENT_DELETED",
        "DOCUMENT_RESTORE",
        "DOCUMENT_PERMANENTLY_DELETED",
        "DOCUMENT_MARKED_SPAM",
        "DOCUMENT_RESTORED_FROM_SPAM",
        "SPAM_ITEM_REMOVED",
        "USER_REPORTED",
    ]
    scoped_query = {"$and": [query, {"action": {"$in": relevant_actions}}]}
    events = list(db.audit_logs.find(scoped_query).sort("sequence_number", -1).limit(limit))
    return serialize_audit_events(db, events)


def get_dashboard_storage(db, *, user: dict, limit_bytes: int = MAX_USER_STORAGE_BYTES) -> dict:
    uid = user["_id"]
    storage = calculate_user_storage(db, uid, limit_bytes=limit_bytes)

    all_stored_docs = list(
        db.documents.find(
            {"owner_id": uid, "account_deleted_at": None, "upload_status": {"$in": ["UPLOADED", "AVAILABLE"]}}
        )
        .sort("file_size", -1)
        .limit(6)
    )
    largest_files = [
        {
            "id": str(d["_id"]),
            "original_filename": d.get("original_filename", ""),
            "file_extension": d.get("file_extension", ""),
            "file_size": int(d.get("file_size") or 0),
            "in_trash": d.get("deleted_at") is not None,
            "created_at": iso_utc(d.get("created_at")),
        }
        for d in all_stored_docs
    ]
    return {
        **storage,
        "largest_documents": largest_files,
    }


def get_dashboard_security(db, *, user: dict) -> dict:
    uid = user["_id"]
    uid_str = str(uid)
    owned_doc_ids = [str(d["_id"]) for d in db.documents.find({"owner_id": uid}, {"_id": 1})]

    recent_logins = serialize_audit_events(
        db,
        list(
            db.audit_logs.find({"actor_id": uid_str, "action": "USER_LOGIN"})
            .sort("sequence_number", -1)
            .limit(5)
        ),
    )

    failed_logins = serialize_audit_events(
        db,
        list(
            db.audit_logs.find({"actor_id": uid_str, "action": "LOGIN_FAILURE"})
            .sort("sequence_number", -1)
            .limit(5)
        ),
    )

    unauth_query = {"action": "ACCESS_DENIED", "outcome": "DENIED"}
    if owned_doc_ids:
        unauth_query["$or"] = [{"document_id": {"$in": owned_doc_ids}}, {"target_user_id": uid_str}]
    else:
        unauth_query["target_user_id"] = uid_str
    unauthorized_attempts = serialize_audit_events(
        db,
        list(db.audit_logs.find(unauth_query).sort("sequence_number", -1).limit(6)),
    )

    security_account_actions = [
        "PASSWORD_CHANGED",
        "PASSWORD_RESET_COMPLETED",
        "PASSWORD_RECOVERY_LOCKED",
        "SECURITY_QUESTIONS_CONFIGURED",
        "SECURITY_QUESTIONS_UPDATED",
        "ACCOUNT_RESTORED",
    ]
    account_events = serialize_audit_events(
        db,
        list(
            db.audit_logs.find({"actor_id": uid_str, "action": {"$in": security_account_actions}})
            .sort("sequence_number", -1)
            .limit(6)
        ),
    )

    active_doc_ids = [d["_id"] for d in _active_owned_docs(db, uid)]
    active_sharing_count = (
        int(db.shares.count_documents({"owner_id": uid, "document_id": {"$in": active_doc_ids}, "status": "ACTIVE"}))
        if active_doc_ids
        else 0
    )

    recent_revoked_docs = list(db.shares.find({"owner_id": uid, "status": "REVOKED"}).sort("revoked_at", -1).limit(5))
    doc_ids_for_rev = [s["document_id"] for s in recent_revoked_docs]
    rec_ids_for_rev = [s["recipient_id"] for s in recent_revoked_docs]
    docs_map = {d["_id"]: d for d in db.documents.find({"_id": {"$in": doc_ids_for_rev}})} if doc_ids_for_rev else {}
    recs_map = (
        {
            u["_id"]: u
            for u in db.users.find({"_id": {"$in": rec_ids_for_rev}}, {"full_name": 1, "name": 1, "email": 1})
        }
        if rec_ids_for_rev
        else {}
    )
    recent_revocations = [
        serialize_share(s, recipient=recs_map.get(s["recipient_id"]), document=docs_map.get(s["document_id"]))
        for s in recent_revoked_docs
    ]

    all_notifs = list_user_notifications(db, uid, limit=20)
    security_alerts = [n for n in all_notifs if n.get("category") == "Security Alerts"][:5]

    return {
        "recent_logins": recent_logins,
        "failed_login_attempts": failed_logins,
        "unauthorized_access_attempts": unauthorized_attempts,
        "security_account_events": account_events,
        "active_sharing_permissions_count": active_sharing_count,
        "recent_revocations": recent_revocations,
        "security_alerts": security_alerts,
    }
