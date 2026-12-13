from app.utils.validators import iso_utc


def serialize_document(
    doc: dict | None,
    *,
    permission: str | None = None,
    share_count: int | None = None,
) -> dict | None:
    """Serialize document metadata safely (never expose internal GridFS storage internals unnecessarily)."""
    if not doc:
        return None
    checksum = doc.get("checksum_sha256") or doc.get("sha256_checksum", "")
    content_type = doc.get("content_type") or doc.get("mime_type", "")
    data = {
        "id": str(doc["_id"]),
        "document_id": str(doc["_id"]),
        "owner_id": str(doc["owner_id"]),
        "original_filename": doc["original_filename"],
        "file_extension": doc.get("file_extension", ""),
        "content_type": content_type,
        "mime_type": content_type,  # Frontend alias
        "file_size": doc["file_size"],
        "checksum_sha256": checksum,
        "sha256_checksum": checksum,  # Frontend alias
        "description": doc.get("description", ""),
        "upload_status": doc["upload_status"],
        "is_locked": bool(doc.get("is_locked", False)),
        "locked": bool(doc.get("is_locked", False)),
        "created_at": iso_utc(doc.get("created_at")),
        "updated_at": iso_utc(doc.get("updated_at")),
    }
    if permission == "OWNER":
        data["filename"] = doc.get("filename", "")
        data["file_id"] = str(doc["file_id"]) if doc.get("file_id") else None
    if doc.get("archived_at") is not None:
        data["archived_at"] = iso_utc(doc.get("archived_at"))
    if doc.get("deleted_at") is not None:
        data["deleted_at"] = iso_utc(doc.get("deleted_at"))
    if permission is not None:
        data["permission"] = permission
    if share_count is not None:
        data["share_count"] = share_count
    return data
