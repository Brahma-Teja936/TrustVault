from pymongo import ReturnDocument

from app.database.connection import get_client, run_in_transaction
from app.models.user_model import serialize_user
from app.services.audit_service import record_event
from app.services.notification_service import create_notification
from app.utils.validators import iso_utc, parse_object_id, utc_now


def list_all_users(db, *, search: str = "", status: str = "ALL") -> list[dict]:
    users = list(db.users.find({"role": {"$ne": "super_admin"}}).sort("created_at", -1))
    # Back-compat: if a test only created USER + ADMIN, include ADMIN cleanly while hiding super_admin from ordinary list if unwanted,
    # and attach safe document, sharing & report counts without touching sensitive hashes.
    doc_counts = {}
    for d in db.documents.find({"deleted_at": None, "account_deleted_at": None, "upload_status": "AVAILABLE"}, {"owner_id": 1}):
        doc_counts[d["owner_id"]] = doc_counts.get(d["owner_id"], 0) + 1
    share_counts = {}
    for s in db.shares.find({"status": "ACTIVE"}, {"owner_id": 1}):
        share_counts[s["owner_id"]] = share_counts.get(s["owner_id"], 0) + 1
    report_counts = {}
    for r in db.user_reports.find({}, {"reported_user_id": 1}):
        report_counts[r["reported_user_id"]] = report_counts.get(r["reported_user_id"], 0) + 1

    q = search.strip().lower() if isinstance(search, str) else ""
    st_filter = (status or "ALL").strip().upper()
    out = []
    for u in users:
        s_u = serialize_user(u)
        if q and q not in (s_u.get("name") or "").lower() and q not in (s_u.get("email") or "").lower():
            continue
        acc_status = (s_u.get("account_status") or ("ACTIVE" if s_u.get("is_active") else "DISABLED")).upper()
        if st_filter == "ACTIVE" and not s_u.get("is_active"):
            continue
        if st_filter == "SUSPENDED" and (s_u.get("is_active") or acc_status in ("SOFT_DELETED", "PERMANENTLY_DELETED")):
            continue
        if st_filter in ("SOFT_DELETED", "PENDING_DELETION") and acc_status not in ("SOFT_DELETED", "PENDING_DELETION"):
            continue
        docs_c = doc_counts.get(u["_id"], 0)
        shares_c = share_counts.get(u["_id"], 0)
        reports_c = report_counts.get(u["_id"], 0)
        s_u["documents_count"] = docs_c
        s_u["document_count"] = docs_c
        s_u["active_shares_count"] = shares_c
        s_u["share_count"] = shares_c
        s_u["reports_against_count"] = reports_c
        s_u["report_count"] = reports_c
        out.append(s_u)
    return out


def update_user_active_status(
    db,
    *,
    admin_user: dict,
    target_user_id_raw: str,
    is_active: bool,
    reason: str = "",
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    if not isinstance(is_active, bool):
        return None, 400, "is_active must be a boolean."

    target_oid = parse_object_id(target_user_id_raw)
    if target_oid is None:
        return None, 404, "User not found."

    target = db.users.find_one({"_id": target_oid})
    if target is None:
        return None, 404, "User not found."

    if target["_id"] == admin_user["_id"] and not is_active:
        return None, 400, "Administrators cannot disable their own account."

    if target.get("role") == "super_admin":
        return None, 403, "Super Admin account status cannot be modified."

    clean_reason = reason.strip()[:300] if isinstance(reason, str) else ""
    if admin_user.get("role") == "super_admin" and not is_active and len(clean_reason) < 3:
        return None, 400, "A mandatory suspension reason is required."

    now = utc_now()
    prev_status = bool(target.get("is_active", False))
    next_acc_status = "ACTIVE" if is_active else "DISABLED"
    db.users.update_one(
        {"_id": target["_id"]},
        {
            "$set": {"is_active": is_active, "account_status": next_acc_status, "updated_at": now},
            "$inc": {"session_version": 1},
        },
    )
    target["is_active"] = is_active
    target["account_status"] = next_acc_status
    target["updated_at"] = now

    db.user_status_history.insert_one(
        {
            "user_id": target["_id"],
            "previous_is_active": prev_status,
            "is_active": is_active,
            "reason": clean_reason,
            "changed_by": admin_user["_id"],
            "created_at": now,
        }
    )

    record_event(
        db,
        action="ADMIN_ACTION",
        outcome="SUCCESS",
        actor_id=admin_user["_id"],
        actor_role=admin_user.get("role", "ADMIN"),
        target_user_id=target["_id"],
        request_id=request_id,
        details={
            "operation": "update_user_status",
            "previous_is_active": prev_status,
            "is_active": is_active,
            "reason": clean_reason,
        },
    )
    return serialize_user(target), 200, None


def _mini_user(user_doc: dict | None) -> dict | None:
    if not user_doc:
        return None
    name = user_doc.get("full_name") or user_doc.get("name") or user_doc.get("email", "")
    return {
        "id": str(user_doc["_id"]),
        "full_name": name,
        "name": name,
        "email": user_doc.get("email", ""),
        "role": user_doc.get("role", "USER"),
        "is_active": bool(user_doc.get("is_active", False)),
    }


def get_admin_spam_and_reports(db, *, status_filter: str = "ALL", limit: int = 100) -> dict:
    """
    Aggregate document spam reports, user behaviour reports, and frequently reported accounts
    for Super Admin / Administrator review. Never reads or exposes private document contents.
    """
    all_reports = list(db.user_reports.find().sort("created_at", -1))
    all_spam = list(db.spam_items.find().sort("created_at", -1))

    summary = {
        "total_document_spam_reports": len(all_spam),
        "active_document_spam_reports": sum(1 for s in all_spam if s.get("status") == "spam"),
        "total_user_reports": len(all_reports),
        "pending_reports": sum(1 for r in all_reports if r.get("status") == "pending"),
        "reviewed_reports": sum(1 for r in all_reports if r.get("status") == "reviewed"),
        "dismissed_reports": sum(1 for r in all_reports if r.get("status") == "dismissed"),
    }

    user_oids = set()
    doc_oids = set()
    for r in all_reports:
        for key in ("reporter_id", "reported_user_id", "reviewed_by"):
            if r.get(key) is not None:
                user_oids.add(r[key])
        if r.get("document_id") is not None:
            doc_oids.add(r["document_id"])
    for s in all_spam:
        for key in ("user_id", "sender_id"):
            if s.get(key) is not None:
                user_oids.add(s[key])
        if s.get("document_id") is not None:
            doc_oids.add(s["document_id"])

    users_map = {
        u["_id"]: u
        for u in db.users.find(
            {"_id": {"$in": list(user_oids)}},
            {"full_name": 1, "name": 1, "email": 1, "role": 1, "is_active": 1},
        )
    } if user_oids else {}

    # Metadata ONLY (never GridFS streams or file bytes)
    docs_map = {
        d["_id"]: d
        for d in db.documents.find(
            {"_id": {"$in": list(doc_oids)}},
            {"original_filename": 1, "file_extension": 1, "file_size": 1, "owner_id": 1, "deleted_at": 1},
        )
    } if doc_oids else {}

    # Frequently reported accounts aggregation
    acct_counts = {}
    for r in all_reports:
        tid = r.get("reported_user_id")
        if tid is None:
            continue
        entry = acct_counts.setdefault(
            tid,
            {"user_report_count": 0, "pending_report_count": 0, "document_spam_count": 0},
        )
        entry["user_report_count"] += 1
        if r.get("status") == "pending":
            entry["pending_report_count"] += 1
    for s in all_spam:
        sid = s.get("sender_id")
        if sid is None:
            continue
        entry = acct_counts.setdefault(
            sid,
            {"user_report_count": 0, "pending_report_count": 0, "document_spam_count": 0},
        )
        entry["document_spam_count"] += 1

    frequently_reported_accounts = []
    for uid, counts in acct_counts.items():
        u = users_map.get(uid)
        if not u:
            continue
        total = counts["user_report_count"] + counts["document_spam_count"]
        frequently_reported_accounts.append(
            {
                **_mini_user(u),
                **counts,
                "total_reports": total,
            }
        )
    frequently_reported_accounts.sort(key=lambda x: (x["total_reports"], x["user_report_count"]), reverse=True)

    recently_reported_documents = []
    for s in all_spam[:limit]:
        doc = docs_map.get(s.get("document_id"))
        owner = users_map.get(s.get("sender_id"))
        reporter = users_map.get(s.get("user_id"))
        recently_reported_documents.append(
            {
                "id": str(s["_id"]),
                "document_id": str(s["document_id"]),
                "document_name": (doc.get("original_filename") if doc else None) or s.get("document_name_snapshot", "Document"),
                "file_extension": (doc.get("file_extension") if doc else None) or s.get("file_extension", ""),
                "file_size": (doc.get("file_size") if doc else None) if doc is not None else s.get("file_size", 0),
                "reason": s.get("reason", ""),
                "status": s.get("status", "spam"),
                "owner": _mini_user(owner),
                "reporter": _mini_user(reporter),
                "created_at": iso_utc(s.get("created_at")),
            }
        )

    norm_status = (status_filter or "ALL").strip().lower()
    serialized_reports = []
    for r in all_reports:
        r_status = r.get("status", "pending")
        if norm_status in ("pending", "reviewed", "dismissed", "escalated", "action_taken") and r_status != norm_status:
            continue
        doc = docs_map.get(r.get("document_id")) if r.get("document_id") else None
        reporter_u = _mini_user(users_map.get(r.get("reporter_id")))
        reported_u = _mini_user(users_map.get(r.get("reported_user_id")))
        doc_name = (doc.get("original_filename") if doc else None) or r.get("document_name_snapshot", "Document")
        serialized_reports.append(
            {
                "id": str(r["_id"]),
                "reporter": reporter_u,
                "reported_user": reported_u,
                "reported_by_email": reporter_u.get("email", "") if reporter_u else "",
                "reported_user_email": reported_u.get("email", "") if reported_u else "",
                "document": (
                    {
                        "id": str(r["document_id"]),
                        "name": doc_name,
                        "file_extension": doc.get("file_extension", "") if doc else "",
                        "file_size": doc.get("file_size", 0) if doc else 0,
                    }
                    if r.get("document_id")
                    else None
                ),
                "document_name": doc_name if r.get("document_id") else None,
                "reason": r.get("reason", ""),
                "description": r.get("description", ""),
                "status": r_status,
                "resolution_note": r.get("resolution_note", ""),
                "admin_notes": r.get("resolution_note", ""),
                "created_at": iso_utc(r.get("created_at")),
                "reviewed_at": iso_utc(r.get("reviewed_at")),
                "reviewed_by": _mini_user(users_map.get(r.get("reviewed_by"))) if r.get("reviewed_by") else None,
            }
        )
        if len(serialized_reports) >= limit:
            break

    return {
        "summary": summary,
        "frequently_reported_accounts": frequently_reported_accounts[:20],
        "recently_reported_documents": recently_reported_documents,
        "reports": serialized_reports,
    }


def review_user_report(
    db,
    *,
    admin_user: dict,
    report_id_raw: str,
    action: str,
    note: str = "",
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Admin review workflow for submitted user reports:
    - review: mark report as reviewed
    - dismiss: dismiss report
    - suspend_user: mark report as reviewed AND suspend the reported user's account
    Records a single audit event per administrative action and preserves all audit history.
    """
    report_oid = parse_object_id(report_id_raw)
    if report_oid is None:
        return None, 404, "Report not found."

    if not isinstance(action, str) or action not in ("review", "dismiss", "suspend_user"):
        return None, 400, "Action must be 'review', 'dismiss', or 'suspend_user'."

    report = db.user_reports.find_one({"_id": report_oid})
    if report is None:
        return None, 404, "Report not found."

    target_user = db.users.find_one({"_id": report["reported_user_id"]})
    if action == "suspend_user":
        if target_user is None:
            return None, 404, "Reported user account not found."
        if target_user["_id"] == admin_user["_id"]:
            return None, 400, "Administrators cannot suspend their own account."
        if target_user.get("role") == "ADMIN":
            return None, 403, "Cannot suspend an administrator account via report review."

    clean_note = note.strip()[:500] if isinstance(note, str) else ""
    next_status = "dismissed" if action == "dismiss" else "reviewed"
    now = utc_now()
    client = get_client()

    def _commit_review(session):
        updated_report = db.user_reports.find_one_and_update(
            {"_id": report_oid},
            {
                "$set": {
                    "status": next_status,
                    "resolution_note": clean_note,
                    "reviewed_at": now,
                    "reviewed_by": admin_user["_id"],
                    "updated_at": now,
                }
            },
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        if updated_report is None:
            return None

        if action == "suspend_user":
            db.users.update_one(
                {"_id": target_user["_id"]},
                {"$set": {"is_active": False, "updated_at": now}, "$inc": {"session_version": 1}},
                session=session,
            )
            create_notification(
                db,
                recipient_id=target_user["_id"],
                notif_type="USER_REPORT_ACTION",
                message="Your TrustVault account was suspended following an administrative safety review.",
                session=session,
            )
            audit_action = "REPORTED_ACCOUNT_SUSPENDED"
        elif action == "dismiss":
            audit_action = "USER_REPORT_DISMISSED"
        else:
            audit_action = "USER_REPORT_REVIEWED"

        record_event(
            db,
            action=audit_action,
            outcome="SUCCESS",
            actor_id=admin_user["_id"],
            actor_role=admin_user.get("role", "ADMIN"),
            document_id=report.get("document_id"),
            target_user_id=report["reported_user_id"],
            request_id=request_id,
            details={
                "report_id": str(report_oid),
                "action": action,
                "new_status": next_status,
            },
            session=session,
        )
        return updated_report

    updated = run_in_transaction(client, _commit_review)
    if updated is None:
        return None, 404, "Report not found."

    if target_user is not None and action == "suspend_user":
        target_user["is_active"] = False
    reporter_user = db.users.find_one({"_id": report["reporter_id"]}, {"full_name": 1, "name": 1, "email": 1, "role": 1, "is_active": 1})
    return (
        {
            "id": str(updated["_id"]),
            "reporter": _mini_user(reporter_user),
            "reported_user": _mini_user(target_user),
            "reason": updated.get("reason", ""),
            "description": updated.get("description", ""),
            "status": updated.get("status"),
            "resolution_note": updated.get("resolution_note", ""),
            "created_at": iso_utc(updated.get("created_at")),
            "reviewed_at": iso_utc(updated.get("reviewed_at")),
            "reviewed_by": _mini_user(admin_user),
        },
        200,
        None,
    )
