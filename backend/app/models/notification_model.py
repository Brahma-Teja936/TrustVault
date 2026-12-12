from app.utils.validators import iso_utc

_DEFAULT_META = {
    "DOCUMENT_SHARED": ("Document shared with you", "Sharing", "/shared-with-me"),
    "DOCUMENT_SHARED_BY_OWNER": ("Document shared successfully", "Sharing", "/shared-by-me"),
    "PERMISSION_CHANGED": ("Sharing permission updated", "Sharing", "/shared-with-me"),
    "ACCESS_REVOKED": ("Shared document access revoked", "Sharing", "/shared-with-me"),
    "DOCUMENT_UNAVAILABLE": ("Shared document unavailable", "Sharing", "/shared-with-me"),
    "DOCUMENT_VIEWED": ("Document viewed by recipient", "Documents", "/documents"),
    "DOCUMENT_DOWNLOADED": ("Document downloaded by recipient", "Documents", "/documents"),
    "DOCUMENT_UPLOADED": ("Document uploaded privately", "Documents", "/documents"),
    "DOCUMENT_DELETED": ("Document moved to Deleted Documents", "Documents", "/deleted-documents"),
    "DOCUMENT_RESTORE": ("Deleted document restored", "Documents", "/documents"),
    "DOCUMENT_PERMANENTLY_DELETED": ("Document permanently deleted", "Documents", "/deleted-documents"),
    "PROFILE_UPDATED": ("Profile information updated", "Account Security", "/profile"),
    "ACCOUNT_RESTORED": ("Account restored successfully", "Account Security", "/dashboard"),
    "SECURITY_QUESTIONS_CONFIGURED": ("Security questions configured", "Account Security", "/profile"),
    "SECURITY_QUESTIONS_UPDATED": ("Security questions updated", "Account Security", "/profile"),
    "PASSWORD_CHANGED": ("Password updated", "Account Security", "/profile"),
    "PASSWORD_RESET_COMPLETED": ("Password reset completed", "Account Security", "/profile"),
    "PASSWORD_RECOVERY_LOCKED": ("Account recovery temporarily locked", "Security Alerts", "/profile"),
    "NEW_LOGIN_DETECTED": ("New sign-in detected", "Security Alerts", "/settings"),
    "USER_REPORT_ACTION": ("Report review update", "Account Security", "/notifications"),
}


def serialize_notification(doc: dict) -> dict:
    notif_type = doc.get("type", "SYSTEM")
    default_title, default_category, default_path = _DEFAULT_META.get(
        notif_type, ("Security & Workspace Update", "Account Security", "/notifications")
    )
    related_id = str(doc["related_document_id"]) if doc.get("related_document_id") else None
    action_path = doc.get("action_path") or default_path
    if related_id and notif_type in ("PERMISSION_CHANGED", "DOCUMENT_VIEWED", "DOCUMENT_DOWNLOADED", "DOCUMENT_UPLOADED", "DOCUMENT_RESTORE"):
        action_path = f"/documents/{related_id}"

    return {
        "id": str(doc["_id"]),
        "recipient_id": str(doc["recipient_id"]),
        "type": notif_type,
        "title": doc.get("title") or default_title,
        "category": doc.get("category") or default_category,
        "message": doc["message"],
        "related_document_id": related_id,
        "actor_name": doc.get("actor_name"),
        "action_path": action_path,
        "is_read": bool(doc.get("is_read", False)),
        "created_at": iso_utc(doc.get("created_at")),
    }
