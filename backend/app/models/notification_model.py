from app.utils.validators import iso_utc


def serialize_notification(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]),
        "recipient_id": str(doc["recipient_id"]),
        "type": doc["type"],
        "message": doc["message"],
        "related_document_id": str(doc["related_document_id"]) if doc.get("related_document_id") else None,
        "is_read": bool(doc.get("is_read", False)),
        "created_at": iso_utc(doc.get("created_at")),
    }
