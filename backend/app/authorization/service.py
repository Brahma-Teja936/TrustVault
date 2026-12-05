"""
Centralized Authorization Engine for TrustVault.

All route handlers must delegate access decisions here. Decisions always consult
live MongoDB user/document/share records and are never cached across requests.
"""


def _is_active_user(user: dict | None) -> bool:
    return bool(user and user.get("is_active", False))


def _is_available_document(document: dict | None) -> bool:
    return bool(
        document
        and document.get("deleted_at") is None
        and document.get("upload_status") == "AVAILABLE"
    )


def _get_active_share(db, document_id, user_id) -> dict | None:
    if db is None or document_id is None or user_id is None:
        return None
    return db.shares.find_one(
        {
            "document_id": document_id,
            "shared_with_user_id": user_id,
            "status": "ACTIVE",
        }
    )


def is_document_owner(user: dict | None, document: dict | None) -> bool:
    if not _is_active_user(user) or not _is_available_document(document):
        return False
    return str(document.get("owner_id")) == str(user.get("_id"))


def can_view_document(db, user: dict | None, document: dict | None) -> tuple[bool, int, str]:
    """Return (allowed, http_status, reason)."""
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    if not _is_available_document(document):
        return False, 404, "Document not found."
    if is_document_owner(user, document):
        return True, 200, "owner"

    share = _get_active_share(db, document["_id"], user["_id"])
    if share and share.get("permission") in ("VIEW", "DOWNLOAD"):
        return True, 200, f"share:{share['permission']}"

    # Consistent non-enumeration policy: unauthorized non-recipients get 404
    return False, 404, "Document not found."


def can_download_document(db, user: dict | None, document: dict | None) -> tuple[bool, int, str]:
    """Return (allowed, http_status, reason)."""
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    if not _is_available_document(document):
        return False, 404, "Document not found."
    if is_document_owner(user, document):
        return True, 200, "owner"

    share = _get_active_share(db, document["_id"], user["_id"])
    if not share:
        return False, 404, "Document not found."
    if share.get("permission") == "DOWNLOAD":
        return True, 200, "share:DOWNLOAD"
    return False, 403, "Download permission required."


def can_share_document(db, user: dict | None, document: dict | None) -> tuple[bool, int, str]:
    """Only the document owner (or explicitly authorized ADMIN policy if defined) may share."""
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    if not _is_available_document(document):
        return False, 404, "Document not found."
    if is_document_owner(user, document):
        return True, 200, "owner"

    share = _get_active_share(db, document["_id"], user["_id"])
    if share:
        return False, 403, "Only the document owner can manage sharing."
    return False, 404, "Document not found."


def can_update_share(user: dict | None, document: dict | None, share: dict | None) -> tuple[bool, int, str]:
    """Only the document owner may modify an active share's permission."""
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    if not _is_available_document(document) or share is None:
        return False, 404, "Share not found."
    if str(share.get("document_id")) != str(document.get("_id")):
        return False, 404, "Share not found."
    if str(document.get("owner_id")) == str(user.get("_id")):
        return True, 200, "owner"
    if str(share.get("shared_with_user_id")) == str(user.get("_id")):
        return False, 403, "Recipients cannot modify sharing permissions."
    return False, 404, "Share not found."


def can_revoke_share(user: dict | None, document: dict | None, share: dict | None) -> tuple[bool, int, str]:
    """Owner of the document or an ADMIN (under administrative revocation policy) may revoke a share."""
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    if document is None or document.get("deleted_at") is not None or share is None:
        return False, 404, "Share not found."
    if str(share.get("document_id")) != str(document.get("_id")):
        return False, 404, "Share not found."
    if str(document.get("owner_id")) == str(user.get("_id")):
        return True, 200, "owner"
    if user.get("role") == "ADMIN":
        return True, 200, "admin"
    if str(share.get("shared_with_user_id")) == str(user.get("_id")):
        return False, 403, "Recipients cannot revoke or modify shares."
    return False, 404, "Share not found."


def can_delete_document(db, user: dict | None, document: dict | None) -> tuple[bool, int, str]:
    """Owner or ADMIN (policy-audited) may delete a document."""
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    if document is None or document.get("deleted_at") is not None:
        return False, 404, "Document not found."
    if str(document.get("owner_id")) == str(user.get("_id")):
        return True, 200, "owner"
    if user.get("role") == "ADMIN":
        return True, 200, "admin"

    share = _get_active_share(db, document["_id"], user["_id"])
    if share:
        return False, 403, "Only the document owner can delete this document."
    return False, 404, "Document not found."


def can_view_audit_logs(user: dict | None, document: dict | None = None) -> tuple[bool, int, str]:
    """Owners may view audit logs for their own documents; ADMIN may view policy-scoped audit logs."""
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    if document is None:
        if user.get("role") == "ADMIN":
            return True, 200, "admin"
        return True, 200, "self_scoped"
    if str(document.get("owner_id")) == str(user.get("_id")):
        return True, 200, "owner"
    if user.get("role") == "ADMIN":
        return True, 200, "admin"
    return False, 404, "Document not found."
