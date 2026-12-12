from app.database.connection import get_client, run_in_transaction
from app.models.user_model import serialize_user
from app.services.audit_service import record_event
from app.services.auth_service import verify_password
from app.services.gridfs_service import delete_file_from_gridfs
from app.services.notification_service import create_notification
from app.utils.validators import utc_now, validate_name

PROTECTED_PROFILE_FIELDS = frozenset(
    {"_id", "id", "role", "is_active", "email", "password", "password_hash", "created_at"}
)


def get_profile(user: dict) -> dict:
    return serialize_user(user)


def update_profile(
    db,
    *,
    user: dict,
    payload: dict,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Safely update user profile fields while rejecting protected role/status/email changes."""
    for forbidden in PROTECTED_PROFILE_FIELDS:
        if forbidden in payload:
            # Allow email only if unchanged; reject attempts to change role/status/other protected fields
            if forbidden == "email" and payload["email"] == user.get("email"):
                continue
            return None, 403, f"Field '{forbidden}' cannot be modified."

    updates = {}
    if "full_name" in payload or "name" in payload or "display_name" in payload:
        raw_name = payload.get("full_name") or payload.get("name") or payload.get("display_name")
        clean_name, name_err = validate_name(raw_name)
        if name_err:
            return None, 400, name_err
        updates["full_name"] = clean_name
        updates["name"] = clean_name

    for field, max_len in (("phone", 30), ("country", 80), ("state", 80)):
        if field in payload:
            val = payload[field]
            if not isinstance(val, str):
                return None, 400, f"{field} must be a string."
            cleaned = val.strip()
            if len(cleaned) > max_len:
                return None, 400, f"{field} exceeds maximum length ({max_len})."
            updates[field] = cleaned

    if not updates:
        return serialize_user(user), 200, None

    now = utc_now()
    updates["updated_at"] = now
    db.users.update_one({"_id": user["_id"]}, {"$set": updates})
    updated_user = db.users.find_one({"_id": user["_id"]})

    record_event(
        db,
        action="PROFILE_UPDATED",
        outcome="SUCCESS",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        target_user_id=user["_id"],
        request_id=request_id,
        details={"updated_fields": sorted(k for k in updates if k != "updated_at")},
    )
    create_notification(
        db,
        recipient_id=user["_id"],
        notif_type="PROFILE_UPDATED",
        message="Your TrustVault profile information was updated.",
    )
    return serialize_user(updated_user), 200, None


def delete_account(
    db,
    *,
    user: dict,
    password: str,
    bucket_name: str = "fs",
    request_id: str | None = None,
) -> tuple[bool, int, str]:
    """
    Self-service account deletion:
    - Confirm identity via current password
    - Remove owned GridFS file objects and soft-delete owned document metadata
    - Revoke all active shares owned by or granted to the user
    - Deactivate account (`is_active=False`, `deleted_at=now`) while preserving audit history
    """
    if not isinstance(password, str) or not password:
        return False, 400, "Password confirmation is required."

    if not verify_password(password, user.get("password_hash", "")):
        record_event(
            db,
            action="ACCESS_DENIED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"attempted_action": "ACCOUNT_DELETED", "reason": "invalid_password"},
        )
        return False, 403, "Invalid password confirmation."

    owned_docs = list(db.documents.find({"owner_id": user["_id"], "deleted_at": None}))
    for doc in owned_docs:
        if doc.get("file_id") is not None:
            delete_file_from_gridfs(db, doc["file_id"], bucket_name=bucket_name)

    now = utc_now()
    client = get_client()

    def _commit_account_deletion(session):
        db.documents.update_many(
            {"owner_id": user["_id"], "deleted_at": None},
            {"$set": {"deleted_at": now, "updated_at": now}},
            session=session,
        )
        db.favourites.delete_many({"user_id": user["_id"]}, session=session)
        db.shares.update_many(
            {
                "status": "ACTIVE",
                "$or": [{"owner_id": user["_id"]}, {"recipient_id": user["_id"]}],
            },
            {
                "$set": {
                    "status": "REVOKED",
                    "revoked_at": now,
                    "revoked_by": user["_id"],
                    "updated_at": now,
                }
            },
            session=session,
        )
        db.users.update_one(
            {"_id": user["_id"]},
            {
                "$set": {
                    "is_active": False,
                    "deleted_at": now,
                    "updated_at": now,
                    "phone": "",
                    "country": "",
                    "state": "",
                }
            },
            session=session,
        )
        record_event(
            db,
            action="ACCOUNT_DELETED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"owned_documents_deleted": len(owned_docs)},
            session=session,
        )

    run_in_transaction(client, _commit_account_deletion)
    return True, 200, "Account deleted successfully."
