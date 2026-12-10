from app.models.user_model import serialize_user
from app.services.audit_service import record_event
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
    return serialize_user(updated_user), 200, None
