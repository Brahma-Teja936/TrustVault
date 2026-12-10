from app.models.user_model import serialize_user
from app.services.audit_service import record_event
from app.utils.validators import parse_object_id, utc_now


def list_all_users(db) -> list[dict]:
    users = list(db.users.find().sort("created_at", -1))
    return [serialize_user(u) for u in users]


def update_user_active_status(
    db,
    *,
    admin_user: dict,
    target_user_id_raw: str,
    is_active: bool,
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

    now = utc_now()
    prev_status = bool(target.get("is_active", False))
    db.users.update_one(
        {"_id": target["_id"]},
        {"$set": {"is_active": is_active, "updated_at": now}},
    )
    target["is_active"] = is_active
    target["updated_at"] = now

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
        },
    )
    return serialize_user(target), 200, None
