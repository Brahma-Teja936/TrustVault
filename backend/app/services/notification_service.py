from pymongo import ReturnDocument

from app.models.notification_model import serialize_notification
from app.utils.validators import parse_object_id, utc_now

MAX_BULK_DELETE_NOTIFICATIONS = 100


def create_notification(
    db,
    *,
    recipient_id,
    notif_type: str,
    message: str,
    related_document_id=None,
    title: str | None = None,
    category: str | None = None,
    actor_name: str | None = None,
    action_path: str | None = None,
    session=None,
) -> dict:
    doc = {
        "recipient_id": recipient_id,
        "type": notif_type,
        "title": title,
        "category": category,
        "message": message,
        "related_document_id": related_document_id,
        "actor_name": actor_name,
        "action_path": action_path,
        "is_read": False,
        "created_at": utc_now(),
    }
    res = db.notifications.insert_one(doc, session=session)
    doc["_id"] = res.inserted_id
    return serialize_notification(doc)


def count_unread_notifications(db, user_id) -> int:
    return int(db.notifications.count_documents({"recipient_id": user_id, "is_read": False}))


def list_user_notifications(db, user_id, limit: int = 50) -> list[dict]:
    docs = list(
        db.notifications.find({"recipient_id": user_id})
        .sort("created_at", -1)
        .limit(limit)
    )
    return [serialize_notification(d) for d in docs]


def set_notification_read_state(
    db, *, user_id, notification_id_raw: str, is_read: bool
) -> tuple[dict | None, int, str | None]:
    """Set read/unread state strictly on a notification owned by the authenticated user."""
    notif_oid = parse_object_id(notification_id_raw)
    if notif_oid is None:
        return None, 404, "Notification not found."

    updated = db.notifications.find_one_and_update(
        {"_id": notif_oid, "recipient_id": user_id},
        {"$set": {"is_read": bool(is_read), "updated_at": utc_now()}},
        return_document=ReturnDocument.AFTER,
    )
    if updated is None:
        return None, 404, "Notification not found."
    return serialize_notification(updated), 200, None


def mark_notification_read(db, *, user_id, notification_id_raw: str) -> tuple[dict | None, int, str | None]:
    return set_notification_read_state(db, user_id=user_id, notification_id_raw=notification_id_raw, is_read=True)


def mark_all_notifications_read(db, *, user_id) -> int:
    res = db.notifications.update_many(
        {"recipient_id": user_id, "is_read": False},
        {"$set": {"is_read": True, "updated_at": utc_now()}},
    )
    return int(res.modified_count)


def delete_user_notification(db, *, user_id, notification_id_raw: str) -> tuple[bool, int, str]:
    """
    Delete a single user notification ONLY from db.notifications.
    Never queries, modifies, or deletes audit_logs, documents, or shares.
    """
    notif_oid = parse_object_id(notification_id_raw)
    if notif_oid is None:
        return False, 404, "Notification not found."

    res = db.notifications.delete_one({"_id": notif_oid, "recipient_id": user_id})
    if res.deleted_count == 0:
        return False, 404, "Notification not found."
    return True, 200, "Notification deleted."


def bulk_delete_user_notifications(
    db, *, user_id, notification_ids: list
) -> tuple[dict | None, int, str | None]:
    """
    Delete selected notifications belonging strictly to user_id in db.notifications.
    Non-owned or invalid IDs are never deleted. Never touches audit_logs.
    """
    if not isinstance(notification_ids, list) or len(notification_ids) == 0:
        return None, 400, "Select at least one notification to delete."
    if len(notification_ids) > MAX_BULK_DELETE_NOTIFICATIONS:
        return None, 400, f"Cannot delete more than {MAX_BULK_DELETE_NOTIFICATIONS} notifications at once."

    valid_oids = []
    seen = set()
    invalid_ids = []
    for raw_id in notification_ids:
        if not isinstance(raw_id, str):
            invalid_ids.append(str(raw_id))
            continue
        oid = parse_object_id(raw_id)
        if oid is None:
            invalid_ids.append(raw_id)
            continue
        if oid not in seen:
            seen.add(oid)
            valid_oids.append(oid)

    if not valid_oids:
        return None, 400, "No valid notification IDs provided."

    res = db.notifications.delete_many({"_id": {"$in": valid_oids}, "recipient_id": user_id})
    if res.deleted_count == 0:
        return None, 404, "No matching notifications found for your account."

    return {
        "deleted_count": int(res.deleted_count),
        "requested_count": len(valid_oids),
        "ignored_invalid_count": len(invalid_ids),
    }, 200, None


def clear_read_user_notifications(db, *, user_id) -> int:
    """Delete all read notifications belonging strictly to user_id. Never touches audit_logs."""
    res = db.notifications.delete_many({"recipient_id": user_id, "is_read": True})
    return int(res.deleted_count)


def delete_all_user_notifications(db, *, user_id) -> int:
    """Delete all notifications belonging strictly to user_id. Never touches audit_logs."""
    res = db.notifications.delete_many({"recipient_id": user_id})
    return int(res.deleted_count)
