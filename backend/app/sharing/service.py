from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.audit.service import record_event
from app.authorization.service import can_revoke_share, can_share_document, can_update_share
from app.database import get_client, run_in_transaction
from app.utils.validators import iso_utc, parse_object_id, utc_now, validate_email

ALLOWED_PERMISSIONS = frozenset({"VIEW", "DOWNLOAD"})


def serialize_share(share: dict, recipient: dict | None = None) -> dict:
    data = {
        "id": str(share["_id"]),
        "document_id": str(share["document_id"]),
        "owner_id": str(share["owner_id"]),
        "shared_with_user_id": str(share["shared_with_user_id"]),
        "permission": share["permission"],
        "status": share["status"],
        "created_at": iso_utc(share.get("created_at")),
        "updated_at": iso_utc(share.get("updated_at")),
        "revoked_at": iso_utc(share.get("revoked_at")),
        "revoked_by": str(share["revoked_by"]) if share.get("revoked_by") else None,
    }
    if recipient is not None:
        data["recipient"] = {
            "id": str(recipient["_id"]),
            "name": recipient["name"],
            "email": recipient["email"],
        }
    return data


def share_document(
    db,
    *,
    actor: dict,
    document_id_raw: str,
    recipient_email: str,
    permission: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Create or update an ACTIVE share for a registered, active colleague."""
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Document not found."

    doc = db.documents.find_one({"_id": doc_oid, "deleted_at": None, "upload_status": "AVAILABLE"})
    allowed, status_code, reason = can_share_document(db, actor, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="DOCUMENT_SHARE",
                outcome="DENIED",
                actor_id=actor["_id"],
                actor_role=actor["role"],
                document_id=doc["_id"],
                request_id=request_id,
                metadata={"reason": reason},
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
        return None, 400, "You already own this document."

    now = utc_now()

    # Check if an ACTIVE share already exists for (document_id, shared_with_user_id)
    existing_active = db.shares.find_one(
        {
            "document_id": doc["_id"],
            "shared_with_user_id": recipient["_id"],
            "status": "ACTIVE",
        }
    )

    if existing_active is not None:
        old_perm = existing_active["permission"]
        db.shares.update_one(
            {"_id": existing_active["_id"]},
            {"$set": {"permission": permission, "updated_at": now}},
        )
        existing_active["permission"] = permission
        existing_active["updated_at"] = now

        record_event(
            db,
            action="DOCUMENT_SHARE",
            outcome="SUCCESS",
            actor_id=actor["_id"],
            actor_role=actor["role"],
            document_id=doc["_id"],
            target_user_id=recipient["_id"],
            request_id=request_id,
            metadata={
                "operation": "update_active_share",
                "previous_permission": old_perm,
                "permission": permission,
                "share_id": str(existing_active["_id"]),
            },
        )
        return serialize_share(existing_active, recipient=recipient), 200, None

    # Create a new ACTIVE share (preserving any previous REVOKED shares for audit history)
    share_doc = {
        "document_id": doc["_id"],
        "owner_id": doc["owner_id"],
        "shared_with_user_id": recipient["_id"],
        "permission": permission,
        "status": "ACTIVE",
        "created_at": now,
        "updated_at": now,
        "revoked_at": None,
        "revoked_by": None,
    }
    try:
        res = db.shares.insert_one(share_doc)
        share_doc["_id"] = res.inserted_id
    except DuplicateKeyError:
        return None, 409, "An active share already exists for this recipient."

    record_event(
        db,
        action="DOCUMENT_SHARE",
        outcome="SUCCESS",
        actor_id=actor["_id"],
        actor_role=actor["role"],
        document_id=doc["_id"],
        target_user_id=recipient["_id"],
        request_id=request_id,
        metadata={
            "operation": "create_share",
            "permission": permission,
            "share_id": str(share_doc["_id"]),
        },
    )
    return serialize_share(share_doc, recipient=recipient), 201, None


def list_document_shares(
    db,
    *,
    actor: dict,
    document_id_raw: str,
    include_revoked: bool = False,
) -> tuple[list[dict] | None, int, str | None]:
    """List shares for a document (authorized for document owner only)."""
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Document not found."

    doc = db.documents.find_one({"_id": doc_oid, "deleted_at": None, "upload_status": "AVAILABLE"})
    allowed, status_code, reason = can_share_document(db, actor, doc)
    if not allowed:
        return None, status_code, reason

    query = {"document_id": doc["_id"]}
    if not include_revoked:
        query["status"] = "ACTIVE"

    shares = list(db.shares.find(query).sort("created_at", -1))
    recipient_ids = list({s["shared_with_user_id"] for s in shares})
    recipients = {
        u["_id"]: u
        for u in db.users.find({"_id": {"$in": recipient_ids}}, {"name": 1, "email": 1})
    }

    return [serialize_share(s, recipient=recipients.get(s["shared_with_user_id"])) for s in shares], 200, None


def update_share_permission(
    db,
    *,
    actor: dict,
    share_id_raw: str,
    new_permission: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Update permission on an ACTIVE share (owner only)."""
    share_oid = parse_object_id(share_id_raw)
    if share_oid is None:
        return None, 404, "Share not found."

    share = db.shares.find_one({"_id": share_oid})
    if share is None:
        return None, 404, "Share not found."

    doc = db.documents.find_one({"_id": share["document_id"], "deleted_at": None, "upload_status": "AVAILABLE"})
    allowed, status_code, reason = can_update_share(actor, doc, share)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="DOCUMENT_SHARE",
                outcome="DENIED",
                actor_id=actor["_id"],
                actor_role=actor["role"],
                document_id=doc["_id"],
                target_user_id=share.get("shared_with_user_id"),
                request_id=request_id,
                metadata={"operation": "update_permission", "reason": reason, "share_id": str(share["_id"])},
            )
        return None, status_code, reason

    if share.get("status") != "ACTIVE":
        return None, 400, "Cannot modify a revoked share. Create a new share instead."

    if not isinstance(new_permission, str) or new_permission not in ALLOWED_PERMISSIONS:
        return None, 400, "Permission must be VIEW or DOWNLOAD."

    old_perm = share["permission"]
    now = utc_now()
    db.shares.update_one(
        {"_id": share["_id"], "status": "ACTIVE"},
        {"$set": {"permission": new_permission, "updated_at": now}},
    )
    share["permission"] = new_permission
    share["updated_at"] = now

    recipient = db.users.find_one({"_id": share["shared_with_user_id"]}, {"name": 1, "email": 1})
    record_event(
        db,
        action="DOCUMENT_SHARE",
        outcome="SUCCESS",
        actor_id=actor["_id"],
        actor_role=actor["role"],
        document_id=doc["_id"],
        target_user_id=share["shared_with_user_id"],
        request_id=request_id,
        metadata={
            "operation": "update_permission",
            "previous_permission": old_perm,
            "permission": new_permission,
            "share_id": str(share["_id"]),
        },
    )
    return serialize_share(share, recipient=recipient), 200, None


def revoke_share(
    db,
    *,
    actor: dict,
    share_id_raw: str,
    request_id: str | None = None,
    mongo_client=None,
) -> tuple[dict | None, int, str | None]:
    """
    Immediately revoke an ACTIVE share.
    Uses atomic find_one_and_update (and a MongoDB transaction where supported)
    so revocation and DOCUMENT_REVOKE audit logging are committed together.
    """
    share_oid = parse_object_id(share_id_raw)
    if share_oid is None:
        return None, 404, "Share not found."

    share = db.shares.find_one({"_id": share_oid})
    if share is None:
        return None, 404, "Share not found."

    doc = db.documents.find_one({"_id": share["document_id"], "deleted_at": None})
    allowed, status_code, reason = can_revoke_share(actor, doc, share)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="DOCUMENT_REVOKE",
                outcome="DENIED",
                actor_id=actor["_id"],
                actor_role=actor["role"],
                document_id=doc["_id"],
                target_user_id=share.get("shared_with_user_id"),
                request_id=request_id,
                metadata={"reason": reason, "share_id": str(share["_id"])},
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
            action="DOCUMENT_REVOKE",
            outcome="SUCCESS",
            actor_id=actor["_id"],
            actor_role=actor["role"],
            document_id=doc["_id"],
            target_user_id=share["shared_with_user_id"],
            request_id=request_id,
            metadata={
                "share_id": str(share["_id"]),
                "previous_permission": share["permission"],
                "access_basis": reason,
            },
            session=session,
        )
        return updated

    updated_share = run_in_transaction(client, _commit_revocation)
    if updated_share is None:
        return None, 409, "Share is already revoked."

    recipient = db.users.find_one({"_id": updated_share["shared_with_user_id"]}, {"name": 1, "email": 1})
    return serialize_share(updated_share, recipient=recipient), 200, None
