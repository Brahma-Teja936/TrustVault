from app.models.notification_model import serialize_notification
from app.utils.validators import parse_object_id, utc_now


def create_notification(
    db,
    *,
    recipient_id,
    notif_type: str,
    message: str,
    related_document_id=None,
    session=None,
) -> dict:
    doc = {
        "recipient_id": recipient_id,
        "type": notif_type,
        "message": message,
        "related_document_id": related_document_id,
        "is_read": False,
        "created_at": utc_now(),
    }
    res = db.notifications.insert_one(doc, session=session)
    doc["_id"] = res.inserted_id
    return serialize_notification(doc)


def list_user_notifications(db, user_id, limit: int = 50) -> list[dict]:
    docs = list(
        db.notifications.find({"recipient_id": user_id})
        .sort("created_at", -1)
        .limit(limit)
    )
    return [serialize_notification(d) for d in docs]


def mark_notification_read(db, *, user_id, notification_id_raw: str) -> tuple[dict | None, int, str | None]:
    notif_oid = parse_object_id(notification_id_raw)
    if notif_oid is None:
        return None, 404, "Notification not found."

    notif = db.notifications.find_one({"_id": notif_oid})
    if notif is None or notif.get("recipient_id") != user_id:
        return None, 404, "Notification not found."

    db.notifications.update_one({"_id": notif_oid}, {"$set": {"is_read": True}})
    notif["is_read"] = True
    return serialize_notification(notif), 200, None
