"""
Centralized Authorization Engine for TrustVault.

Every document, share, and audit access decision is evaluated here against live
MongoDB records. Zero authorization decisions are cached across requests.
"""

from app.utils.validators import parse_object_id

ADMIN_ROLES = frozenset({"ADMIN", "super_admin"})


def is_admin_role(user: dict | None) -> bool:
    """Return True if user holds a server-controlled administrative role (ADMIN or super_admin)."""
    return bool(user and user.get("role") in ADMIN_ROLES)


def _is_active_user(user: dict | None) -> bool:
    return bool(user and user.get("is_active", False))


def _is_available_document(document: dict | None) -> bool:
    return bool(
        document
        and document.get("deleted_at") is None
        and document.get("archived_at") is None
        and document.get("account_deleted_at") is None
        and document.get("upload_status") == "AVAILABLE"
    )


def _get_active_share(db, document_id, user_id) -> dict | None:
    if db is None or document_id is None or user_id is None:
        return None
    return db.shares.find_one(
        {
            "document_id": document_id,
            "recipient_id": user_id,
            "status": "ACTIVE",
        }
    )


def _resolve_user(db, user_or_id) -> dict | None:
    if isinstance(user_or_id, dict):
        return user_or_id
    oid = parse_object_id(str(user_or_id)) if user_or_id is not None else None
    if oid is None or db is None:
        return None
    return db.users.find_one({"_id": oid})


def _resolve_document(db, doc_or_id) -> dict | None:
    if isinstance(doc_or_id, dict):
        return doc_or_id
    oid = parse_object_id(str(doc_or_id)) if doc_or_id is not None else None
    if oid is None or db is None:
        return None
    return db.documents.find_one(
        {
            "_id": oid,
            "deleted_at": None,
            "archived_at": None,
            "account_deleted_at": None,
            "upload_status": "AVAILABLE",
        }
    )


def is_document_owner(user: dict | None, document: dict | None) -> bool:
    if not _is_active_user(user) or not _is_available_document(document):
        return False
    return str(document.get("owner_id")) == str(user.get("_id"))


def can_view_document(db, user_or_id, doc_or_id) -> tuple[bool, int, str]:
    """Return (allowed, http_status, reason) for viewing a document or its metadata."""
    user = _resolve_user(db, user_or_id)
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    document = _resolve_document(db, doc_or_id)
    if not _is_available_document(document):
        return False, 404, "Document not found."
    if is_document_owner(user, document):
        return True, 200, "owner"

    share = _get_active_share(db, document["_id"], user["_id"])
    if share and share.get("permission") in ("VIEW", "DOWNLOAD"):
        return True, 200, f"share:{share['permission']}"

    # Non-enumeration policy: unrelated/revoked users receive 404
    return False, 404, "Document not found."


def can_download_document(db, user_or_id, doc_or_id) -> tuple[bool, int, str]:
    """Return (allowed, http_status, reason) for downloading a document."""
    user = _resolve_user(db, user_or_id)
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    document = _resolve_document(db, doc_or_id)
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


def can_manage_document(db, user_or_id, doc_or_id) -> tuple[bool, int, str]:
    """Only the document owner may manage sharing, permissions, or deletion."""
    user = _resolve_user(db, user_or_id)
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    document = _resolve_document(db, doc_or_id)
    if not _is_available_document(document):
        return False, 404, "Document not found."
    if is_document_owner(user, document):
        return True, 200, "owner"

    share = _get_active_share(db, document["_id"], user["_id"])
    if share:
        return False, 403, "Only the document owner can manage this document."
    return False, 404, "Document not found."


def can_manage_deleted_document(db, user_or_id, doc_or_id) -> tuple[bool, int, str]:
    """Only the document owner or an authorized ADMIN may view/restore/permanently delete deleted documents."""
    user = _resolve_user(db, user_or_id)
    if not _is_active_user(user):
        return False, 401, "Authentication required."

    document = doc_or_id
    if not isinstance(document, dict):
        oid = parse_object_id(str(doc_or_id)) if doc_or_id is not None else None
        document = (
            db.documents.find_one({"_id": oid, "deleted_at": {"$ne": None}, "account_deleted_at": None})
            if (oid is not None and db is not None)
            else None
        )

    if not document or document.get("deleted_at") is None or document.get("account_deleted_at") is not None:
        return False, 404, "Deleted document not found."

    if str(document.get("owner_id")) == str(user.get("_id")):
        return True, 200, "owner"
    if is_admin_role(user):
        return True, 200, "admin"

    prior_share = (
        db.shares.find_one({"document_id": document["_id"], "recipient_id": user["_id"]})
        if db is not None
        else None
    )
    if prior_share:
        return False, 403, "Only the document owner or administrator can manage deleted documents."
    return False, 404, "Deleted document not found."


def can_revoke_share(user: dict | None, document: dict | None, share: dict | None) -> tuple[bool, int, str]:
    """Owner of the document (or policy-authorized ADMIN) may revoke a share."""
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    if (
        document is None
        or document.get("deleted_at") is not None
        or document.get("account_deleted_at") is not None
        or share is None
    ):
        return False, 404, "Share not found."
    if str(share.get("document_id")) != str(document.get("_id")):
        return False, 404, "Share not found."
    if str(document.get("owner_id")) == str(user.get("_id")):
        return True, 200, "owner"
    if is_admin_role(user):
        return True, 200, "admin"
    recipient_id = share.get("recipient_id") or share.get("shared_with_user_id")
    if str(recipient_id) == str(user.get("_id")):
        return False, 403, "Recipients cannot revoke or modify shares."
    return False, 404, "Share not found."


def can_view_audit_logs(user: dict | None, document: dict | None = None) -> tuple[bool, int, str]:
    """Owners may view audit logs for their own documents; ADMIN may view authorized audit logs."""
    if not _is_active_user(user):
        return False, 401, "Authentication required."
    if document is None:
        return True, 200, "admin" if is_admin_role(user) else "self_scoped"
    if str(document.get("owner_id")) == str(user.get("_id")):
        return True, 200, "owner"
    if is_admin_role(user):
        return True, 200, "admin"
    return False, 404, "Document not found."
