from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.database.connection import get_client, run_in_transaction
from app.models.share_model import serialize_share
from app.services.audit_service import record_event
from app.services.authorization_service import can_manage_document, can_revoke_share
from app.services.notification_service import create_notification
from app.services.spam_service import get_suppressed_spam_doc_ids, is_sender_blocked_by_recipient
from app.utils.validators import parse_object_id, utc_now, validate_email

ALLOWED_PERMISSIONS = frozenset({"VIEW", "DOWNLOAD"})


def share_document(
    db,
    *,
    actor: dict,
    document_id_raw: str,
    recipient_email: str,
    permission: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Create or update an ACTIVE share for a registered colleague and notify recipient."""
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Document not found."

    doc = db.documents.find_one(
        {
            "_id": doc_oid,
            "archived_at": None,
            "deleted_at": None,
            "account_deleted_at": None,
            "upload_status": "AVAILABLE",
        }
    )
    allowed, status_code, reason = can_manage_document(db, actor, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=actor["_id"],
                actor_role=actor.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "DOCUMENT_SHARED", "reason": reason},
            )
        return None, status_code, reason

    clean_email, email_err = validate_email(recipient_email)
    if email_err:
        return None, 400, email_err

    if not isinstance(permission, str) or permission not in ALLOWED_PERMISSIONS:
        return None, 400, "Permission must be VIEW or DOWNLOAD."

    recipient = db.users.find_one({"email": clean_email})
    if recipient is None:
        return None, 404, "Recipient account not found."
    if not recipient.get("is_active", False):
        return None, 400, "Cannot share with a disabled account."
    if recipient["_id"] == doc["owner_id"]:
        return None, 400, "You cannot share a document with yourself."
    if is_sender_blocked_by_recipient(db, recipient_id=recipient["_id"], sender_id=actor["_id"]):
        return None, 403, "Recipient is not accepting document shares from your account."

    now = utc_now()
    existing_active = db.shares.find_one(
        {"document_id": doc["_id"], "recipient_id": recipient["_id"], "status": "ACTIVE"}
    )
    client = get_client()

    if existing_active is not None:
        old_perm = existing_active["permission"]

        def _commit_perm_update(session):
            db.shares.update_one(
                {"_id": existing_active["_id"]},
                {"$set": {"permission": permission, "updated_at": now}},
                session=session,
            )
            record_event(
                db,
                action="PERMISSION_CHANGED",
                outcome="SUCCESS",
                actor_id=actor["_id"],
                actor_role=actor.get("role", "USER"),
                document_id=doc["_id"],
                target_user_id=recipient["_id"],
                request_id=request_id,
                details={
                    "operation": "update_active_share",
                    "previous_permission": old_perm,
                    "permission": permission,
                    "share_id": str(existing_active["_id"]),
                },
                session=session,
            )
            create_notification(
                db,
                recipient_id=recipient["_id"],
                notif_type="PERMISSION_CHANGED",
                message=f"Your access to {doc['original_filename']} was changed from {old_perm} to {permission}.",
                related_document_id=doc["_id"],
                actor_name=actor.get("full_name") or actor.get("email"),
                session=session,
            )

        run_in_transaction(client, _commit_perm_update)
        existing_active["permission"] = permission
        existing_active["updated_at"] = now
        return serialize_share(existing_active, recipient=recipient, document=doc), 200, None

    share_doc = {
        "document_id": doc["_id"],
        "owner_id": doc["owner_id"],
        "recipient_id": recipient["_id"],
        "permission": permission,
        "status": "ACTIVE",
        "created_at": now,
        "updated_at": now,
        "revoked_at": None,
        "revoked_by": None,
    }

    def _commit_new_share(session):
        res = db.shares.insert_one(share_doc, session=session)
        share_doc["_id"] = res.inserted_id
        record_event(
            db,
            action="DOCUMENT_SHARED",
            outcome="SUCCESS",
            actor_id=actor["_id"],
            actor_role=actor.get("role", "USER"),
            document_id=doc["_id"],
            target_user_id=recipient["_id"],
            request_id=request_id,
            details={"permission": permission, "share_id": str(share_doc["_id"])},
            session=session,
        )
        actor_label = actor.get("full_name") or actor.get("name") or actor.get("email") or "A colleague"
        recipient_label = recipient.get("full_name") or recipient.get("name") or recipient.get("email")
        create_notification(
            db,
            recipient_id=recipient["_id"],
            notif_type="DOCUMENT_SHARED",
            message=f"{actor_label} shared {doc['original_filename']} with you and granted {permission} access.",
            related_document_id=doc["_id"],
            actor_name=actor_label,
            session=session,
        )
        create_notification(
            db,
            recipient_id=doc["owner_id"],
            notif_type="DOCUMENT_SHARED_BY_OWNER",
            message=f"Your document {doc['original_filename']} was shared with {recipient_label} ({permission} access).",
            related_document_id=doc["_id"],
            actor_name=recipient_label,
            session=session,
        )

    try:
        run_in_transaction(client, _commit_new_share)
    except DuplicateKeyError:
        return None, 409, "An active share already exists for this recipient."

    return serialize_share(share_doc, recipient=recipient, document=doc), 201, None


def list_document_shares(
    db,
    *,
    actor: dict,
    document_id_raw: str,
    include_revoked: bool = False,
) -> tuple[list[dict] | None, int, str | None]:
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Document not found."

    doc = db.documents.find_one(
        {
            "_id": doc_oid,
            "archived_at": None,
            "deleted_at": None,
            "account_deleted_at": None,
            "upload_status": "AVAILABLE",
        }
    )
    allowed, status_code, reason = can_manage_document(db, actor, doc)
    if not allowed:
        return None, status_code, reason

    query = {"document_id": doc["_id"]}
    if not include_revoked:
        query["status"] = "ACTIVE"

    shares = list(db.shares.find(query).sort("created_at", -1))
    recipient_ids = list({s["recipient_id"] for s in shares})
    recipients = {
        u["_id"]: u
        for u in db.users.find({"_id": {"$in": recipient_ids}}, {"full_name": 1, "name": 1, "email": 1})
    }
    return [serialize_share(s, recipient=recipients.get(s["recipient_id"]), document=doc) for s in shares], 200, None


def list_shares_sent(db, *, owner: dict) -> list[dict]:
    shares = list(db.shares.find({"owner_id": owner["_id"]}).sort("created_at", -1))
    if not shares:
        return []
    doc_ids = list({s["document_id"] for s in shares})
    rec_ids = list({s["recipient_id"] for s in shares})
    docs = {
        d["_id"]: d
        for d in db.documents.find({"_id": {"$in": doc_ids}, "archived_at": None, "deleted_at": None, "account_deleted_at": None})
    }
    recs = {u["_id"]: u for u in db.users.find({"_id": {"$in": rec_ids}}, {"full_name": 1, "name": 1, "email": 1})}
    return [
        serialize_share(s, recipient=recs.get(s["recipient_id"]), document=docs.get(s["document_id"]))
        for s in shares
        if s["document_id"] in docs
    ]


def list_shares_received(db, *, recipient: dict) -> list[dict]:
    suppressed_doc_ids = get_suppressed_spam_doc_ids(db, recipient["_id"])
    shares = list(db.shares.find({"recipient_id": recipient["_id"], "status": "ACTIVE"}).sort("created_at", -1))
    shares = [s for s in shares if s["document_id"] not in suppressed_doc_ids]
    if not shares:
        return []
    doc_ids = list({s["document_id"] for s in shares})
    owner_ids = list({s["owner_id"] for s in shares})
    docs = {
        d["_id"]: d
        for d in db.documents.find(
            {"_id": {"$in": doc_ids}, "archived_at": None, "deleted_at": None, "account_deleted_at": None, "upload_status": "AVAILABLE"}
        )
    }
    owners = {u["_id"]: u for u in db.users.find({"_id": {"$in": owner_ids}}, {"full_name": 1, "name": 1, "email": 1})}
    return [
        serialize_share(s, owner=owners.get(s["owner_id"]), document=docs.get(s["document_id"]))
        for s in shares
        if s["document_id"] in docs
    ]


def update_share_permission(
    db,
    *,
    actor: dict,
    share_id_raw: str,
    new_permission: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    share_oid = parse_object_id(share_id_raw)
    if share_oid is None:
        return None, 404, "Share not found."

    share = db.shares.find_one({"_id": share_oid})
    if share is None:
        return None, 404, "Share not found."

    doc = db.documents.find_one(
        {
            "_id": share["document_id"],
            "archived_at": None,
            "deleted_at": None,
            "account_deleted_at": None,
            "upload_status": "AVAILABLE",
        }
    )
    allowed, status_code, reason = can_manage_document(db, actor, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=actor["_id"],
                actor_role=actor.get("role", "USER"),
                document_id=doc["_id"],
                target_user_id=share.get("recipient_id"),
                request_id=request_id,
                details={"attempted_action": "PERMISSION_CHANGED", "reason": reason, "share_id": str(share["_id"])},
            )
        return None, status_code, reason

    if share.get("status") != "ACTIVE":
        return None, 400, "Cannot modify a revoked share. Create a new share instead."

    if not isinstance(new_permission, str) or new_permission not in ALLOWED_PERMISSIONS:
        return None, 400, "Permission must be VIEW or DOWNLOAD."

    old_perm = share["permission"]
    now = utc_now()
    client = get_client()

    def _commit_permission_change(session):
        db.shares.update_one(
            {"_id": share["_id"], "status": "ACTIVE"},
            {"$set": {"permission": new_permission, "updated_at": now}},
            session=session,
        )
        record_event(
            db,
            action="PERMISSION_CHANGED",
            outcome="SUCCESS",
            actor_id=actor["_id"],
            actor_role=actor.get("role", "USER"),
            document_id=doc["_id"],
            target_user_id=share["recipient_id"],
            request_id=request_id,
            details={
                "operation": "update_permission",
                "previous_permission": old_perm,
                "permission": new_permission,
                "share_id": str(share["_id"]),
            },
            session=session,
        )
        create_notification(
            db,
            recipient_id=share["recipient_id"],
            notif_type="PERMISSION_CHANGED",
            message=f"Your access to {doc['original_filename']} was changed from {old_perm} to {new_permission}.",
            related_document_id=doc["_id"],
            actor_name=actor.get("full_name") or actor.get("email"),
            session=session,
        )

    run_in_transaction(client, _commit_permission_change)
    share["permission"] = new_permission
    share["updated_at"] = now

    recipient = db.users.find_one({"_id": share["recipient_id"]}, {"full_name": 1, "name": 1, "email": 1})
    return serialize_share(share, recipient=recipient, document=doc), 200, None


def revoke_share(
    db,
    *,
    actor: dict,
    share_id_raw: str,
    request_id: str | None = None,
    mongo_client=None,
) -> tuple[dict | None, int, str | None]:
    """Immediately revoke an ACTIVE share, record ACCESS_REVOKED audit, and notify recipient."""
    share_oid = parse_object_id(share_id_raw)
    if share_oid is None:
        return None, 404, "Share not found."

    share = db.shares.find_one({"_id": share_oid})
    if share is None:
        return None, 404, "Share not found."

    doc = db.documents.find_one({"_id": share["document_id"], "archived_at": None, "deleted_at": None, "account_deleted_at": None})
    allowed, status_code, reason = can_revoke_share(actor, doc, share)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=actor["_id"],
                actor_role=actor.get("role", "USER"),
                document_id=doc["_id"],
                target_user_id=share.get("recipient_id"),
                request_id=request_id,
                details={"attempted_action": "ACCESS_REVOKED", "reason": reason, "share_id": str(share["_id"])},
            )
        return None, status_code, reason

    if share.get("status") != "ACTIVE":
        return None, 409, "Share is already revoked."

    now = utc_now()
    client = mongo_client if mongo_client is not None else get_client()

    def _commit_revocation(session):
        updated = db.shares.find_one_and_update(
            {"_id": share["_id"], "status": "ACTIVE"},
            {
                "$set": {
                    "status": "REVOKED",
                    "revoked_at": now,
                    "revoked_by": actor["_id"],
                    "updated_at": now,
                }
            },
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        if updated is None:
            return None

        record_event(
            db,
            action="ACCESS_REVOKED",
            outcome="SUCCESS",
            actor_id=actor["_id"],
            actor_role=actor.get("role", "USER"),
            document_id=doc["_id"],
            target_user_id=share["recipient_id"],
            request_id=request_id,
            details={
                "share_id": str(share["_id"]),
                "previous_permission": share["permission"],
                "access_basis": reason,
            },
            session=session,
        )
        create_notification(
            db,
            recipient_id=share["recipient_id"],
            notif_type="ACCESS_REVOKED",
            message=f"Your access to {doc['original_filename']} has been revoked by its owner.",
            related_document_id=doc["_id"],
            actor_name=actor.get("full_name") or actor.get("email"),
            session=session,
        )
        return updated

    updated_share = run_in_transaction(client, _commit_revocation)
    if updated_share is None:
        return None, 409, "Share is already revoked."

    recipient = db.users.find_one({"_id": updated_share["recipient_id"]}, {"full_name": 1, "name": 1, "email": 1})
    return serialize_share(updated_share, recipient=recipient, document=doc), 200, None


def bulk_share_document(
    db,
    *,
    actor: dict,
    document_id_raw: str,
    recipients: list,
    default_permission: str | None = None,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Share one document with multiple registered recipients simultaneously.
    Enforces owner-only authorization upfront, prevents duplicate recipients,
    assigns independent permission records per recipient, and records a summary audit event.
    """
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Document not found."

    doc = db.documents.find_one(
        {
            "_id": doc_oid,
            "archived_at": None,
            "deleted_at": None,
            "account_deleted_at": None,
            "upload_status": "AVAILABLE",
        }
    )
    allowed, status_code, reason = can_manage_document(db, actor, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=actor["_id"],
                actor_role=actor.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "BULK_DOCUMENT_SHARED", "reason": reason},
            )
        return None, status_code, reason

    if not isinstance(recipients, list) or len(recipients) == 0:
        return None, 400, "Select at least one recipient."
    if len(recipients) > 50:
        return None, 400, "Cannot share with more than 50 recipients in a single batch."

    granted = []
    failed = []
    seen_emails = set()

    for entry in recipients:
        if isinstance(entry, str):
            raw_email = entry
            perm = default_permission
        elif isinstance(entry, dict):
            raw_email = entry.get("email") or entry.get("recipient_email")
            perm = entry.get("permission") or default_permission
        else:
            failed.append({"email": "", "reason": "Invalid recipient entry."})
            continue

        clean_email, email_err = validate_email(raw_email)
        if email_err:
            failed.append({"email": str(raw_email or ""), "reason": email_err})
            continue

        if clean_email in seen_emails:
            failed.append({"email": clean_email, "reason": "Duplicate recipient in request."})
            continue
        seen_emails.add(clean_email)

        share_obj, _, share_err = share_document(
            db,
            actor=actor,
            document_id_raw=str(doc["_id"]),
            recipient_email=clean_email,
            permission=perm,
            request_id=request_id,
        )
        if share_err:
            failed.append({"email": clean_email, "permission": perm, "reason": share_err})
        else:
            granted.append(share_obj)

    if granted:
        record_event(
            db,
            action="BULK_DOCUMENT_SHARED",
            outcome="SUCCESS",
            actor_id=actor["_id"],
            actor_role=actor.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={
                "granted_count": len(granted),
                "failed_count": len(failed),
                "recipient_ids": [g["shared_with_user_id"] for g in granted],
            },
        )

    payload = {
        "granted": granted,
        "failed": failed,
        "granted_count": len(granted),
        "failed_count": len(failed),
    }
    if not granted:
        return payload, 400, failed[0]["reason"] if failed else "No shares were created."
    return payload, (207 if failed else 201), None


def bulk_revoke_shares(
    db,
    *,
    actor: dict,
    share_ids: list,
    document_id_raw: str | None = None,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Revoke multiple ACTIVE share records together, validating owner/admin authorization
    per share and recording both per-share ACCESS_REVOKED and summary BULK_ACCESS_REVOKED events.
    """
    if not isinstance(share_ids, list) or len(share_ids) == 0:
        return None, 400, "Select at least one share to revoke."
    if len(share_ids) > 100:
        return None, 400, "Cannot revoke more than 100 shares in a single batch."

    scoped_doc_oid = None
    if document_id_raw is not None:
        scoped_doc_oid = parse_object_id(document_id_raw)
        if scoped_doc_oid is None:
            return None, 404, "Document not found."

    revoked = []
    failed = []
    seen_ids = set()
    first_error_code = 400

    for raw_sid in share_ids:
        if not isinstance(raw_sid, str) or not raw_sid.strip():
            failed.append({"share_id": str(raw_sid or ""), "reason": "Invalid share ID."})
            continue
        sid = raw_sid.strip()
        if sid in seen_ids:
            continue
        seen_ids.add(sid)

        if scoped_doc_oid is not None:
            s_oid = parse_object_id(sid)
            s_doc = db.shares.find_one({"_id": s_oid}) if s_oid is not None else None
            if s_doc is not None and s_doc.get("document_id") != scoped_doc_oid:
                failed.append({"share_id": sid, "reason": "Share does not belong to this document."})
                first_error_code = 404
                continue

        share_obj, code, err = revoke_share(
            db,
            actor=actor,
            share_id_raw=sid,
            request_id=request_id,
        )
        if err:
            failed.append({"share_id": sid, "reason": err})
            first_error_code = code
        else:
            revoked.append(share_obj)

    if revoked:
        target_doc_id = scoped_doc_oid or parse_object_id(revoked[0]["document_id"])
        record_event(
            db,
            action="BULK_ACCESS_REVOKED",
            outcome="SUCCESS",
            actor_id=actor["_id"],
            actor_role=actor.get("role", "USER"),
            document_id=target_doc_id,
            request_id=request_id,
            details={
                "revoked_count": len(revoked),
                "failed_count": len(failed),
                "share_ids": [r["id"] for r in revoked],
            },
        )

    payload = {
        "revoked": revoked,
        "failed": failed,
        "revoked_count": len(revoked),
        "failed_count": len(failed),
    }
    if not revoked:
        return payload, first_error_code, failed[0]["reason"] if failed else "No shares were revoked."
    return payload, 200, None
