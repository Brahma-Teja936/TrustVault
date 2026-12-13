from pymongo import ReturnDocument

from app.database.connection import get_client, run_in_transaction
from app.services.audit_service import record_event
from app.utils.validators import iso_utc, parse_object_id, utc_now, validate_email

ALLOWED_SPAM_REASONS = (
    "Suspicious document",
    "Unwanted document",
    "Potentially malicious content",
    "Repeated unwanted sharing",
    "Other",
)

ALLOWED_USER_REPORT_REASONS = (
    "Sending suspicious documents",
    "Sending unwanted or repeated files",
    "Sharing potentially malicious content",
    "Impersonation or suspicious identity",
    "Harassment or abusive behaviour",
    "Other",
)


def _format_user_summary(user_doc: dict | None) -> dict | None:
    if not user_doc:
        return None
    full_name = user_doc.get("full_name") or user_doc.get("name") or user_doc.get("email", "")
    return {
        "id": str(user_doc["_id"]),
        "full_name": full_name,
        "name": full_name,
        "email": user_doc.get("email", ""),
        "is_active": bool(user_doc.get("is_active", False)),
    }


def _clean_reason(raw_reason, allowed_list: tuple[str, ...], default_reason: str) -> tuple[str | None, str | None]:
    if raw_reason is None or (isinstance(raw_reason, str) and not raw_reason.strip()):
        return default_reason, None
    if not isinstance(raw_reason, str):
        return None, "Reason must be text."
    cleaned = " ".join(raw_reason.strip().split())
    if len(cleaned) > 200:
        return None, "Reason must be under 200 characters."
    for option in allowed_list:
        if cleaned.lower() == option.lower():
            return option, None
    return cleaned, None


def get_suppressed_spam_doc_ids(db, user_id) -> set:
    """Return ObjectIds of documents suppressed (spam or removed) for this recipient only."""
    if db is None or user_id is None:
        return set()
    return {
        item["document_id"]
        for item in db.spam_items.find(
            {"user_id": user_id, "status": {"$in": ["spam", "removed"]}},
            {"document_id": 1},
        )
    }


def _serialize_spam_item(
    item: dict,
    *,
    doc: dict | None = None,
    sender: dict | None = None,
    share: dict | None = None,
) -> dict:
    share_active = bool(
        share
        and share.get("status") == "ACTIVE"
        and doc
        and doc.get("deleted_at") is None
        and doc.get("archived_at") is None
        and doc.get("account_deleted_at") is None
        and doc.get("upload_status") == "AVAILABLE"
    )
    return {
        "id": str(item["_id"]),
        "document_id": str(item["document_id"]),
        "sender_id": str(item["sender_id"]) if item.get("sender_id") else None,
        "document_name": (doc.get("original_filename") if doc else None) or item.get("document_name_snapshot", "Document"),
        "file_extension": (doc.get("file_extension") if doc else None) or item.get("file_extension", ""),
        "file_size": (doc.get("file_size") if doc else None) if doc is not None else item.get("file_size", 0),
        "reason": item.get("reason", "Unwanted document"),
        "status": item.get("status", "spam"),
        "sender": _format_user_summary(sender),
        "received_at": iso_utc(item.get("shared_at") or (share.get("created_at") if share else None)),
        "marked_spam_at": iso_utc(item.get("created_at")),
        "updated_at": iso_utc(item.get("updated_at")),
        "permission": share.get("permission") if share else None,
        "share_active": share_active,
    }


def mark_document_as_spam(
    db,
    *,
    user: dict,
    document_id_raw: str,
    reason_raw: str | None = None,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Recipient-specific spam marking.
    Validates that the authenticated user is an active recipient of the non-deleted document.
    Does NOT alter the original document, GridFS object, ownership, or sharing grants.
    """
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Shared document not found."

    doc = db.documents.find_one(
        {"_id": doc_oid, "archived_at": None, "deleted_at": None, "account_deleted_at": None, "upload_status": "AVAILABLE"}
    )
    if doc is None:
        return None, 404, "Shared document not found."

    if doc["owner_id"] == user["_id"]:
        return None, 400, "Document owners cannot mark their own documents as spam."

    share = db.shares.find_one(
        {"document_id": doc["_id"], "recipient_id": user["_id"], "status": "ACTIVE"}
    )
    if share is None:
        record_event(
            db,
            action="ACCESS_DENIED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={"attempted_action": "DOCUMENT_MARKED_SPAM", "reason": "not_an_active_recipient"},
        )
        return None, 404, "Shared document not found."

    reason, r_err = _clean_reason(reason_raw, ALLOWED_SPAM_REASONS, "Suspicious document")
    if r_err:
        return None, 400, r_err

    existing = db.spam_items.find_one({"user_id": user["_id"], "document_id": doc["_id"]})
    if existing is not None and existing.get("status") == "spam":
        return None, 409, "This document is already in your Spam folder."

    now = utc_now()
    client = get_client()

    if existing is not None:
        def _commit_re_spam(session):
            updated = db.spam_items.find_one_and_update(
                {"_id": existing["_id"], "user_id": user["_id"]},
                {
                    "$set": {
                        "sender_id": share["owner_id"],
                        "share_id": share["_id"],
                        "reason": reason,
                        "status": "spam",
                        "document_name_snapshot": doc.get("original_filename", ""),
                        "file_extension": doc.get("file_extension", ""),
                        "file_size": doc.get("file_size", 0),
                        "shared_at": share.get("created_at"),
                        "created_at": now,
                        "updated_at": now,
                    }
                },
                return_document=ReturnDocument.AFTER,
                session=session,
            )
            record_event(
                db,
                action="DOCUMENT_MARKED_SPAM",
                outcome="SUCCESS",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                target_user_id=share["owner_id"],
                request_id=request_id,
                details={"reason": reason, "recipient_only": True},
                session=session,
            )
            return updated

        spam_doc = run_in_transaction(client, _commit_re_spam)
    else:
        spam_doc = {
            "user_id": user["_id"],
            "document_id": doc["_id"],
            "sender_id": share["owner_id"],
            "share_id": share["_id"],
            "reason": reason,
            "status": "spam",
            "document_name_snapshot": doc.get("original_filename", ""),
            "file_extension": doc.get("file_extension", ""),
            "file_size": doc.get("file_size", 0),
            "shared_at": share.get("created_at"),
            "created_at": now,
            "updated_at": now,
        }

        def _commit_new_spam(session):
            res = db.spam_items.insert_one(spam_doc, session=session)
            spam_doc["_id"] = res.inserted_id
            record_event(
                db,
                action="DOCUMENT_MARKED_SPAM",
                outcome="SUCCESS",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                target_user_id=share["owner_id"],
                request_id=request_id,
                details={"reason": reason, "recipient_only": True},
                session=session,
            )

        run_in_transaction(client, _commit_new_spam)

    sender = db.users.find_one({"_id": share["owner_id"]}, {"full_name": 1, "name": 1, "email": 1, "is_active": 1})
    return _serialize_spam_item(spam_doc, doc=doc, sender=sender, share=share), 201, None


def list_user_spam_items(db, *, user: dict, query_text: str = "") -> list[dict]:
    """List recipient-specific Spam folder items with optional case-insensitive search."""
    items = list(
        db.spam_items.find({"user_id": user["_id"], "status": "spam"}).sort("created_at", -1)
    )
    if not items:
        return []

    doc_ids = list({i["document_id"] for i in items})
    sender_ids = list({i["sender_id"] for i in items if i.get("sender_id")})
    docs_map = {d["_id"]: d for d in db.documents.find({"_id": {"$in": doc_ids}})}
    senders_map = {
        u["_id"]: u
        for u in db.users.find(
            {"_id": {"$in": sender_ids}},
            {"full_name": 1, "name": 1, "email": 1, "is_active": 1},
        )
    }
    shares_map = {
        s["document_id"]: s
        for s in db.shares.find({"recipient_id": user["_id"], "document_id": {"$in": doc_ids}})
    }

    q = query_text.strip().lower() if isinstance(query_text, str) else ""
    result = []
    for item in items:
        doc = docs_map.get(item["document_id"])
        sender = senders_map.get(item.get("sender_id"))
        share = shares_map.get(item["document_id"])
        serialized = _serialize_spam_item(item, doc=doc, sender=sender, share=share)
        if q:
            haystack = " ".join(
                [
                    serialized.get("document_name") or "",
                    serialized.get("reason") or "",
                    serialized.get("file_extension") or "",
                    serialized.get("sender", {}).get("name", "") if serialized.get("sender") else "",
                    serialized.get("sender", {}).get("email", "") if serialized.get("sender") else "",
                ]
            ).lower()
            if q not in haystack:
                continue
        result.append(serialized)
    return result


def restore_from_spam(
    db,
    *,
    user: dict,
    spam_id_raw: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str]:
    """
    Restore an item out of the recipient's personal Spam folder.
    Returns visibility in Received Documents ONLY if an ACTIVE share still exists;
    never restores revoked sharing grants or deleted documents.
    """
    spam_oid = parse_object_id(spam_id_raw)
    if spam_oid is None:
        return None, 404, "Spam item not found."

    item = db.spam_items.find_one({"_id": spam_oid, "user_id": user["_id"], "status": "spam"})
    if item is None:
        return None, 404, "Spam item not found."

    doc = db.documents.find_one(
        {"_id": item["document_id"], "deleted_at": None, "account_deleted_at": None, "upload_status": "AVAILABLE"}
    )
    active_share = (
        db.shares.find_one(
            {"document_id": item["document_id"], "recipient_id": user["_id"], "status": "ACTIVE"}
        )
        if doc is not None
        else None
    )
    share_still_active = active_share is not None
    client = get_client()

    def _commit_restore(session):
        deleted = db.spam_items.find_one_and_delete(
            {"_id": spam_oid, "user_id": user["_id"], "status": "spam"},
            session=session,
        )
        if deleted is None:
            return False
        record_event(
            db,
            action="DOCUMENT_RESTORED_FROM_SPAM",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=item["document_id"],
            target_user_id=item.get("sender_id"),
            request_id=request_id,
            details={"share_still_active": share_still_active},
            session=session,
        )
        return True

    if not run_in_transaction(client, _commit_restore):
        return None, 404, "Spam item not found."

    msg = (
        "Document restored to Shared With Me."
        if share_still_active
        else "Removed from Spam. Sharing access was previously revoked or the document is no longer available."
    )
    return {"restored_to_received": share_still_active, "document_id": str(item["document_id"])}, 200, msg


def remove_from_spam(
    db,
    *,
    user: dict,
    spam_id_raw: str,
    request_id: str | None = None,
) -> tuple[bool, int, str]:
    """
    Remove an entry from the recipient's personal Spam listing (status='removed').
    Preserves the original document, GridFS object, shares, and other recipients untouched.
    """
    spam_oid = parse_object_id(spam_id_raw)
    if spam_oid is None:
        return False, 404, "Spam item not found."

    now = utc_now()
    client = get_client()

    def _commit_remove(session):
        updated = db.spam_items.find_one_and_update(
            {"_id": spam_oid, "user_id": user["_id"], "status": "spam"},
            {"$set": {"status": "removed", "updated_at": now}},
            return_document=ReturnDocument.BEFORE,
            session=session,
        )
        if updated is None:
            return False
        record_event(
            db,
            action="SPAM_ITEM_REMOVED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=updated["document_id"],
            target_user_id=updated.get("sender_id"),
            request_id=request_id,
            details={"recipient_only": True},
            session=session,
        )
        return True

    if not run_in_transaction(client, _commit_remove):
        return False, 404, "Spam item not found."

    return True, 200, "Item removed from your Spam folder."


def submit_user_report(
    db,
    *,
    reporter: dict,
    reported_user_id_raw: str | None = None,
    reported_email_raw: str | None = None,
    document_id_raw: str | None = None,
    reason_raw: str | None = None,
    description_raw: str | None = None,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Submit a user behaviour/spam report for Super Admin review.
    Rejects self-reporting and duplicate pending reports; never auto-suspends accounts.
    """
    target_user = None
    if reported_user_id_raw:
        target_oid = parse_object_id(reported_user_id_raw)
        if target_oid is not None:
            target_user = db.users.find_one({"_id": target_oid})
    elif reported_email_raw:
        clean_email, email_err = validate_email(reported_email_raw)
        if email_err:
            return None, 400, email_err
        target_user = db.users.find_one({"email": clean_email})

    if target_user is None or target_user.get("permanently_deleted"):
        return None, 404, "Reported user account not found."

    if target_user["_id"] == reporter["_id"]:
        return None, 400, "You cannot report your own account."

    reason, r_err = _clean_reason(reason_raw, ALLOWED_USER_REPORT_REASONS, "Sending suspicious documents")
    if r_err:
        return None, 400, r_err

    clean_desc = ""
    if description_raw is not None:
        if not isinstance(description_raw, str):
            return None, 400, "Report description must be text."
        clean_desc = description_raw.strip()[:500]

    context_doc = None
    context_doc_oid = None
    if document_id_raw:
        context_doc_oid = parse_object_id(document_id_raw)
        if context_doc_oid is None:
            return None, 400, "Invalid referenced document."
        context_doc = db.documents.find_one({"_id": context_doc_oid})
        # Verify the reporter actually received or is associated with this document before attaching context
        if context_doc is not None:
            has_rel = (
                context_doc["owner_id"] == target_user["_id"]
                and db.shares.find_one({"document_id": context_doc["_id"], "recipient_id": reporter["_id"]}) is not None
            )
            if not has_rel:
                context_doc = None
                context_doc_oid = None

    dup_query = {
        "reporter_id": reporter["_id"],
        "reported_user_id": target_user["_id"],
        "status": "pending",
    }
    if context_doc_oid is not None:
        dup_query["document_id"] = context_doc_oid
    if db.user_reports.find_one(dup_query):
        return None, 409, "You already have a pending report for this user under administrative review."

    now = utc_now()
    report_doc = {
        "reporter_id": reporter["_id"],
        "reported_user_id": target_user["_id"],
        "document_id": context_doc_oid,
        "document_name_snapshot": context_doc.get("original_filename") if context_doc else None,
        "reason": reason,
        "description": clean_desc,
        "status": "pending",
        "resolution_note": "",
        "created_at": now,
        "updated_at": now,
        "reviewed_at": None,
        "reviewed_by": None,
    }
    client = get_client()

    def _commit_report(session):
        res = db.user_reports.insert_one(report_doc, session=session)
        report_doc["_id"] = res.inserted_id
        record_event(
            db,
            action="USER_REPORTED",
            outcome="SUCCESS",
            actor_id=reporter["_id"],
            actor_role=reporter.get("role", "USER"),
            document_id=context_doc_oid,
            target_user_id=target_user["_id"],
            request_id=request_id,
            details={"report_id": str(report_doc["_id"]), "reason": reason},
            session=session,
        )

    run_in_transaction(client, _commit_report)

    return (
        {
            "id": str(report_doc["_id"]),
            "reported_user": _format_user_summary(target_user),
            "document_id": str(context_doc_oid) if context_doc_oid else None,
            "reason": reason,
            "description": clean_desc,
            "status": "pending",
            "created_at": iso_utc(now),
        },
        201,
        None,
    )


def list_my_submitted_reports(db, *, user: dict) -> list[dict]:
    reports = list(db.user_reports.find({"reporter_id": user["_id"]}).sort("created_at", -1))
    if not reports:
        return []
    target_ids = list({r["reported_user_id"] for r in reports})
    targets_map = {
        u["_id"]: u
        for u in db.users.find({"_id": {"$in": target_ids}}, {"full_name": 1, "name": 1, "email": 1, "is_active": 1})
    }
    return [
        {
            "id": str(r["_id"]),
            "reported_user": _format_user_summary(targets_map.get(r["reported_user_id"])),
            "document_id": str(r["document_id"]) if r.get("document_id") else None,
            "document_name": r.get("document_name_snapshot"),
            "reason": r.get("reason", ""),
            "description": r.get("description", ""),
            "status": r.get("status", "pending"),
            "created_at": iso_utc(r.get("created_at")),
            "reviewed_at": iso_utc(r.get("reviewed_at")),
        }
        for r in reports
    ]


def is_sender_blocked_by_recipient(db, *, recipient_id, sender_id) -> bool:
    if db is None or recipient_id is None or sender_id is None:
        return False
    return (
        db.blocked_users.find_one({"blocker_id": recipient_id, "blocked_user_id": sender_id}, {"_id": 1})
        is not None
    )


def list_blocked_users(db, *, user: dict) -> list[dict]:
    entries = list(db.blocked_users.find({"blocker_id": user["_id"]}).sort("created_at", -1))
    if not entries:
        return []
    blocked_ids = [e["blocked_user_id"] for e in entries]
    users_map = {
        u["_id"]: u
        for u in db.users.find({"_id": {"$in": blocked_ids}}, {"full_name": 1, "name": 1, "email": 1, "is_active": 1})
    }
    return [
        {
            "id": str(e["_id"]),
            "blocked_user": _format_user_summary(users_map.get(e["blocked_user_id"])),
            "blocked_user_id": str(e["blocked_user_id"]),
            "created_at": iso_utc(e.get("created_at")),
        }
        for e in entries
        if e["blocked_user_id"] in users_map
    ]


def block_user(
    db,
    *,
    blocker: dict,
    target_user_id_raw: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    target_oid = parse_object_id(target_user_id_raw)
    if target_oid is None:
        return None, 404, "User not found."
    target = db.users.find_one({"_id": target_oid})
    if target is None or target.get("permanently_deleted"):
        return None, 404, "User not found."
    if target["_id"] == blocker["_id"]:
        return None, 400, "You cannot block yourself."

    if db.blocked_users.find_one({"blocker_id": blocker["_id"], "blocked_user_id": target["_id"]}):
        return None, 409, "This user is already blocked."

    now = utc_now()
    entry = {"blocker_id": blocker["_id"], "blocked_user_id": target["_id"], "created_at": now}
    res = db.blocked_users.insert_one(entry)
    record_event(
        db,
        action="USER_BLOCKED",
        outcome="SUCCESS",
        actor_id=blocker["_id"],
        actor_role=blocker.get("role", "USER"),
        target_user_id=target["_id"],
        request_id=request_id,
    )
    return (
        {
            "id": str(res.inserted_id),
            "blocked_user": _format_user_summary(target),
            "blocked_user_id": str(target["_id"]),
            "created_at": iso_utc(now),
        },
        201,
        None,
    )


def unblock_user(
    db,
    *,
    blocker: dict,
    target_user_id_raw: str,
    request_id: str | None = None,
) -> tuple[bool, int, str]:
    target_oid = parse_object_id(target_user_id_raw)
    if target_oid is None:
        return False, 404, "Blocked user not found."
    res = db.blocked_users.delete_one({"blocker_id": blocker["_id"], "blocked_user_id": target_oid})
    if res.deleted_count == 0:
        return False, 404, "Blocked user not found."
    record_event(
        db,
        action="USER_UNBLOCKED",
        outcome="SUCCESS",
        actor_id=blocker["_id"],
        actor_role=blocker.get("role", "USER"),
        target_user_id=target_oid,
        request_id=request_id,
    )
    return True, 200, "User unblocked."
