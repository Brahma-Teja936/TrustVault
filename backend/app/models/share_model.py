from app.utils.validators import iso_utc


def serialize_share(share: dict, recipient: dict | None = None, document: dict | None = None, owner: dict | None = None) -> dict:
    recipient_id = share.get("recipient_id") or share.get("shared_with_user_id")
    data = {
        "id": str(share["_id"]),
        "document_id": str(share["document_id"]),
        "owner_id": str(share["owner_id"]),
        "recipient_id": str(recipient_id),
        "shared_with_user_id": str(recipient_id),  # Frontend alias
        "permission": share["permission"],
        "status": share["status"],
        "created_at": iso_utc(share.get("created_at")),
        "updated_at": iso_utc(share.get("updated_at")),
        "revoked_at": iso_utc(share.get("revoked_at")),
        "revoked_by": str(share["revoked_by"]) if share.get("revoked_by") else None,
    }
    if recipient is not None:
        r_name = recipient.get("full_name") or recipient.get("name", "")
        data["recipient"] = {
            "id": str(recipient["_id"]),
            "full_name": r_name,
            "name": r_name,
            "email": recipient["email"],
        }
    if owner is not None:
        o_name = owner.get("full_name") or owner.get("name", "")
        data["owner"] = {
            "id": str(owner["_id"]),
            "full_name": o_name,
            "name": o_name,
            "email": owner["email"],
        }
    if document is not None:
        data["document"] = {
            "id": str(document["_id"]),
            "original_filename": document["original_filename"],
            "file_extension": document.get("file_extension", ""),
            "file_size": document.get("file_size", 0),
        }
    return data
