"""
Password-Protected Archive Service for TrustVault.

Security & Lifecycle Guarantees:
- Each user has an independent Archive password stored as a bcrypt hash (`archive_password_hash`).
- Strictly owner-only: recipients, outsiders, ADMIN, and super_admin have ZERO bypass for Archive
  authorization or archived document contents.
- Server-side `archive_sessions` entries bind an active entry to:
    (1) `user_id`
    (2) authenticated HTTP session `archive_sid` + `session_version`
    (3) single-tab in-memory `grant_token_hash` (never stored in browser localStorage/sessionStorage)
- Navigating away calls `POST /api/archive/lock`, revoking the grant on the server immediately
  so new tabs, refreshes, back/forward navigation, and direct API calls without fresh verification
  fail with HTTP 403 and emit `ARCHIVE_ACCESS_DENIED` / `ARCHIVE_AUTO_LOCKED` audit events.
- Archiving a document retains GridFS binary and individual document lock settings, revokes all active shares.
- Restoring an archived document returns it to My Documents strictly as PRIVATE (share_count = 0),
  retaining its individual document lock settings.
"""

from datetime import timedelta
import secrets
from flask import Response
from pymongo import ReturnDocument

from app.database.connection import get_client, run_in_transaction
from app.models.document_model import serialize_document
from app.services.audit_service import record_event
from app.services.auth_service import hash_password, verify_password
from app.services.authorization_service import can_manage_document
from app.services.document_lock_service import (
    validate_protection_password,
    verify_document_password_for_access,
)
from app.services.gridfs_service import open_gridfs_stream
from app.services.notification_service import create_notification
from app.services.security_question_service import _ensure_utc, _hash_token
from app.utils.file_validation import INLINE_VIEWABLE_EXTENSIONS
from app.utils.validators import parse_object_id, utc_now

ARCHIVE_SESSION_IDLE_MINUTES = 15
ARCHIVE_MAX_ATTEMPTS = 5
ARCHIVE_LOCKOUT_MINUTES = 15


def ensure_flask_archive_sid(flask_session) -> str:
    sid = flask_session.get("archive_sid")
    if not isinstance(sid, str) or not sid:
        sid = secrets.token_urlsafe(24)
        flask_session["archive_sid"] = sid
    return sid


def invalidate_user_archive_sessions(db, user_id, *, reason: str = "session_ended") -> int:
    """Lock/revoke every active Archive grant for a user (logout, password reset, account delete)."""
    if db is None or user_id is None:
        return 0
    now = utc_now()
    res = db.archive_sessions.update_many(
        {"user_id": user_id, "status": "ACTIVE"},
        {"$set": {"status": "LOCKED", "locked_at": now, "lock_reason": reason}},
    )
    return int(res.modified_count)


def _issue_archive_grant(db, *, user: dict, flask_session_sid: str, now) -> tuple[str, dict]:
    db.archive_sessions.update_many(
        {"user_id": user["_id"], "status": "ACTIVE"},
        {"$set": {"status": "LOCKED", "locked_at": now, "lock_reason": "superseded"}},
    )
    grant_token = secrets.token_urlsafe(32)
    expires_at = now + timedelta(minutes=ARCHIVE_SESSION_IDLE_MINUTES)
    sess_doc = {
        "user_id": user["_id"],
        "flask_session_sid": flask_session_sid,
        "session_version": int(user.get("session_version", 1)),
        "grant_token_hash": _hash_token(grant_token),
        "status": "ACTIVE",
        "created_at": now,
        "last_active_at": now,
        "expires_at": expires_at,
    }
    db.archive_sessions.insert_one(sess_doc)
    return grant_token, sess_doc


def verify_archive_grant(
    db,
    *,
    user: dict,
    flask_session_sid: str | None,
    grant_token: str | None,
) -> tuple[bool, dict | None]:
    """Validate that an active, unexpired server-side Archive session grant matches user + session + token."""
    if db is None or not user or not flask_session_sid:
        return False, None
    if not isinstance(grant_token, str) or not grant_token.strip():
        return False, None

    now = utc_now()
    token_hash = _hash_token(grant_token.strip())
    sess = db.archive_sessions.find_one(
        {
            "user_id": user["_id"],
            "flask_session_sid": flask_session_sid,
            "grant_token_hash": token_hash,
            "status": "ACTIVE",
        }
    )
    if sess is None:
        return False, None
    if int(sess.get("session_version", 1)) != int(user.get("session_version", 1)):
        return False, None
    exp = _ensure_utc(sess.get("expires_at"))
    if exp is None or exp <= now:
        db.archive_sessions.update_one(
            {"_id": sess["_id"], "status": "ACTIVE"},
            {"$set": {"status": "LOCKED", "locked_at": now, "lock_reason": "expired"}},
        )
        return False, None

    db.archive_sessions.update_one(
        {"_id": sess["_id"]},
        {"$set": {"last_active_at": now, "expires_at": now + timedelta(minutes=ARCHIVE_SESSION_IDLE_MINUTES)}},
    )
    return True, sess


def _check_archive_lockout(db, user: dict, *, now) -> tuple[bool, int, str | None]:
    locked_until = _ensure_utc(user.get("archive_locked_until"))
    if locked_until is not None and locked_until > now:
        mins = max(1, (int((locked_until - now).total_seconds()) + 59) // 60)
        return (
            False,
            429,
            f"Archive access temporarily locked after repeated failures. Try again in {mins} minute(s).",
        )
    if locked_until is not None and locked_until <= now:
        db.users.update_one(
            {"_id": user["_id"]},
            {"$set": {"archive_failed_attempts": 0, "archive_locked_until": None}},
        )
    return True, 200, None


def get_archive_status(
    db,
    *,
    user: dict,
    flask_session_sid: str | None,
    grant_token: str | None = None,
) -> dict:
    configured = bool(user.get("archive_password_hash"))
    unlocked, _ = verify_archive_grant(
        db, user=user, flask_session_sid=flask_session_sid, grant_token=grant_token
    )
    return {
        "configured": configured,
        "unlocked": unlocked,
    }


def setup_archive_password(
    db,
    *,
    user: dict,
    flask_session_sid: str,
    password: str | None,
    confirm_password: str | None = None,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    if user.get("archive_password_hash"):
        return None, 409, "Archive password is already configured."

    clean_pw, pw_err = validate_protection_password(password, label="Archive password")
    if pw_err:
        return None, 400, pw_err
    if confirm_password is not None and confirm_password != clean_pw:
        return None, 400, "Archive passwords do not match."

    now = utc_now()
    pw_hash = hash_password(clean_pw)
    db.users.update_one(
        {"_id": user["_id"]},
        {
            "$set": {
                "archive_password_hash": pw_hash,
                "archive_password_updated_at": now,
                "archive_failed_attempts": 0,
                "archive_locked_until": None,
                "updated_at": now,
            }
        },
    )
    grant_token, sess_doc = _issue_archive_grant(
        db, user=user, flask_session_sid=flask_session_sid, now=now
    )
    record_event(
        db,
        action="ARCHIVE_PASSWORD_CONFIGURED",
        outcome="SUCCESS",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        request_id=request_id,
        details={"unlocked_on_setup": True},
    )
    return (
        {
            "configured": True,
            "unlocked": True,
            "grant_token": grant_token,
            "expires_at": sess_doc["expires_at"].isoformat(),
        },
        201,
        None,
    )


def unlock_archive(
    db,
    *,
    user: dict,
    flask_session_sid: str,
    password: str | None,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    if not user.get("archive_password_hash"):
        return (
            {"needs_setup": True},
            400,
            "Archive password has not been configured yet.",
        )
    if not isinstance(password, str) or not password:
        return None, 400, "Archive password is required."

    now = utc_now()
    ok_lock, lock_code, lock_msg = _check_archive_lockout(db, user, now=now)
    if not ok_lock:
        record_event(
            db,
            action="ARCHIVE_UNLOCK_FAILED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            request_id=request_id,
            details={"reason": "locked_out"},
        )
        return {"locked": True}, lock_code, lock_msg

    if not verify_password(password, user.get("archive_password_hash", "")):
        updated = db.users.find_one_and_update(
            {"_id": user["_id"]},
            {"$inc": {"archive_failed_attempts": 1}, "$set": {"updated_at": now}},
            return_document=ReturnDocument.AFTER,
        )
        attempts = int((updated or {}).get("archive_failed_attempts", 1))
        locked = attempts >= ARCHIVE_MAX_ATTEMPTS
        if locked:
            db.users.update_one(
                {"_id": user["_id"]},
                {"$set": {"archive_locked_until": now + timedelta(minutes=ARCHIVE_LOCKOUT_MINUTES)}},
            )
        record_event(
            db,
            action="ARCHIVE_UNLOCK_FAILED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            request_id=request_id,
            details={"attempt_number": attempts, "locked": locked},
        )
        if locked:
            return (
                {"locked": True, "attempts_remaining": 0},
                429,
                f"Too many incorrect attempts. Archive locked for {ARCHIVE_LOCKOUT_MINUTES} minutes.",
            )
        return (
            {"locked": False, "attempts_remaining": ARCHIVE_MAX_ATTEMPTS - attempts},
            403,
            "Incorrect Archive password.",
        )

    db.users.update_one(
        {"_id": user["_id"]},
        {"$set": {"archive_failed_attempts": 0, "archive_locked_until": None, "updated_at": now}},
    )
    grant_token, sess_doc = _issue_archive_grant(
        db, user=user, flask_session_sid=flask_session_sid, now=now
    )
    record_event(
        db,
        action="ARCHIVE_UNLOCK_SUCCESS",
        outcome="SUCCESS",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        request_id=request_id,
        details={"idle_timeout_minutes": ARCHIVE_SESSION_IDLE_MINUTES},
    )
    return (
        {
            "configured": True,
            "unlocked": True,
            "grant_token": grant_token,
            "expires_at": sess_doc["expires_at"].isoformat(),
        },
        200,
        None,
    )


def lock_archive(
    db,
    *,
    user: dict,
    flask_session_sid: str | None = None,
    grant_token: str | None = None,
    reason: str = "navigation",
    request_id: str | None = None,
) -> dict:
    now = utc_now()
    query: dict = {"user_id": user["_id"], "status": "ACTIVE"}
    if grant_token and isinstance(grant_token, str) and grant_token.strip():
        query["grant_token_hash"] = _hash_token(grant_token.strip())
    elif flask_session_sid:
        query["flask_session_sid"] = flask_session_sid

    res = db.archive_sessions.update_many(
        query,
        {"$set": {"status": "LOCKED", "locked_at": now, "lock_reason": str(reason or "navigation")[:64]}},
    )
    if res.modified_count > 0:
        record_event(
            db,
            action="ARCHIVE_AUTO_LOCKED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            request_id=request_id,
            details={"reason": str(reason or "navigation")[:64], "locked_sessions": int(res.modified_count)},
        )
    return {"unlocked": False, "locked": True, "invalidated_count": int(res.modified_count)}


def reset_archive_password(
    db,
    *,
    user: dict,
    account_password: str | None,
    new_password: str | None,
    confirm_password: str | None = None,
    request_id: str | None = None,
) -> tuple[bool, int, str]:
    if not isinstance(account_password, str) or not account_password:
        return False, 400, "Your TrustVault account password is required."

    live_user = db.users.find_one({"_id": user["_id"], "is_active": True})
    if live_user is None or not verify_password(account_password, live_user.get("password_hash", "")):
        record_event(
            db,
            action="ARCHIVE_ACCESS_DENIED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            request_id=request_id,
            details={"attempted_action": "ARCHIVE_PASSWORD_RESET", "reason": "invalid_account_password"},
        )
        return False, 403, "Account password verification failed."

    clean_new, pw_err = validate_protection_password(new_password, label="New Archive password")
    if pw_err:
        return False, 400, pw_err
    if confirm_password is not None and confirm_password != clean_new:
        return False, 400, "New Archive passwords do not match."

    now = utc_now()
    db.users.update_one(
        {"_id": user["_id"]},
        {
            "$set": {
                "archive_password_hash": hash_password(clean_new),
                "archive_password_updated_at": now,
                "archive_failed_attempts": 0,
                "archive_locked_until": None,
                "updated_at": now,
            }
        },
    )
    invalidate_user_archive_sessions(db, user["_id"], reason="password_reset")
    record_event(
        db,
        action="ARCHIVE_PASSWORD_RESET",
        outcome="SUCCESS",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        request_id=request_id,
        details={"sessions_locked": True},
    )
    return True, 200, "Archive password reset successfully. Enter your new password to unlock Archive."


def _require_archive_unlocked(
    db,
    *,
    user: dict,
    flask_session_sid: str | None,
    grant_token: str | None,
    attempted_action: str,
    document_id=None,
    request_id: str | None = None,
) -> tuple[bool, int, str | None]:
    if not user.get("archive_password_hash"):
        record_event(
            db,
            action="ARCHIVE_ACCESS_DENIED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=document_id,
            request_id=request_id,
            details={"attempted_action": attempted_action, "reason": "archive_password_not_configured"},
        )
        return False, 403, "Archive password setup is required."

    ok, _ = verify_archive_grant(
        db, user=user, flask_session_sid=flask_session_sid, grant_token=grant_token
    )
    if not ok:
        record_event(
            db,
            action="ARCHIVE_ACCESS_DENIED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=document_id,
            request_id=request_id,
            details={"attempted_action": attempted_action, "reason": "archive_locked_or_expired"},
        )
        return False, 403, "Archive is locked. Please verify your Archive password."
    return True, 200, None


def archive_document(
    db,
    *,
    user: dict,
    document_id_raw: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str]:
    """Move owner's active document into Archive, revoking all shares while keeping GridFS & doc lock."""
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Document not found."

    doc = db.documents.find_one(
        {
            "_id": doc_oid,
            "deleted_at": None,
            "archived_at": None,
            "account_deleted_at": None,
            "upload_status": "AVAILABLE",
        }
    )
    allowed, status_code, reason = can_manage_document(db, user, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "DOCUMENT_ARCHIVED", "reason": reason},
            )
        return None, status_code, reason

    active_shares = list(db.shares.find({"document_id": doc["_id"], "status": "ACTIVE"}))
    now = utc_now()
    client = get_client()

    def _commit_archive(session):
        res = db.documents.update_one(
            {"_id": doc["_id"], "archived_at": None, "deleted_at": None},
            {"$set": {"archived_at": now, "archived_by": user["_id"], "updated_at": now}},
            session=session,
        )
        if res.modified_count == 0:
            return False

        if active_shares:
            db.shares.update_many(
                {"document_id": doc["_id"], "status": "ACTIVE"},
                {
                    "$set": {
                        "status": "REVOKED",
                        "revoked_at": now,
                        "revoked_by": user["_id"],
                        "revocation_reason": "document_archived",
                        "updated_at": now,
                    }
                },
                session=session,
            )
        db.favourites.delete_many({"document_id": doc["_id"]}, session=session)

        record_event(
            db,
            action="DOCUMENT_ARCHIVED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={
                "filename": doc.get("original_filename", ""),
                "gridfs_retained": True,
                "is_locked_retained": bool(doc.get("is_locked", False)),
                "invalidated_share_count": len(active_shares),
            },
            session=session,
        )

        for share in active_shares:
            record_event(
                db,
                action="ACCESS_REVOKED",
                outcome="SUCCESS",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                target_user_id=share["recipient_id"],
                request_id=request_id,
                details={
                    "share_id": str(share["_id"]),
                    "previous_permission": share.get("permission"),
                    "reason": "document_archived",
                },
                session=session,
            )
            create_notification(
                db,
                recipient_id=share["recipient_id"],
                notif_type="ACCESS_REVOKED",
                title="Shared document unavailable",
                message=f"Previously shared document '{doc['original_filename']}' is no longer available.",
                related_document_id=doc["_id"],
                session=session,
            )
        return True

    ok = run_in_transaction(client, _commit_archive)
    if not ok:
        return None, 404, "Document not found."

    updated = db.documents.find_one({"_id": doc["_id"]})
    return serialize_document(updated, permission="OWNER", share_count=0), 200, "Document moved to Archive."


def list_archived_documents(
    db,
    *,
    user: dict,
    flask_session_sid: str | None,
    grant_token: str | None,
    request_id: str | None = None,
) -> tuple[list[dict] | None, int, str | None]:
    ok_auth, err_code, err_msg = _require_archive_unlocked(
        db,
        user=user,
        flask_session_sid=flask_session_sid,
        grant_token=grant_token,
        attempted_action="LIST_ARCHIVED_DOCUMENTS",
        request_id=request_id,
    )
    if not ok_auth:
        return None, err_code, err_msg

    docs = list(
        db.documents.find(
            {
                "owner_id": user["_id"],
                "archived_at": {"$ne": None},
                "deleted_at": None,
                "account_deleted_at": None,
                "upload_status": "AVAILABLE",
            }
        ).sort("archived_at", -1)
    )
    return [serialize_document(d, permission="OWNER", share_count=0) for d in docs], 200, None


def restore_archived_document(
    db,
    *,
    user: dict,
    flask_session_sid: str | None,
    grant_token: str | None,
    document_id_raw: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str]:
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Archived document not found."

    ok_auth, err_code, err_msg = _require_archive_unlocked(
        db,
        user=user,
        flask_session_sid=flask_session_sid,
        grant_token=grant_token,
        attempted_action="DOCUMENT_RESTORED_FROM_ARCHIVE",
        document_id=doc_oid,
        request_id=request_id,
    )
    if not ok_auth:
        return None, err_code, err_msg

    doc = db.documents.find_one(
        {
            "_id": doc_oid,
            "archived_at": {"$ne": None},
            "deleted_at": None,
            "account_deleted_at": None,
            "upload_status": "AVAILABLE",
        }
    )
    if doc is None or doc["owner_id"] != user["_id"]:
        if doc is not None:
            record_event(
                db,
                action="ARCHIVE_ACCESS_DENIED",
                outcome="DENIED",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "DOCUMENT_RESTORED_FROM_ARCHIVE", "reason": "not_owner"},
            )
        return None, 404, "Archived document not found."

    now = utc_now()
    client = get_client()

    def _commit_restore(session):
        res = db.documents.update_one(
            {"_id": doc["_id"], "owner_id": user["_id"], "archived_at": {"$ne": None}},
            {
                "$set": {
                    "archived_at": None,
                    "archived_by": None,
                    "restored_at": now,
                    "restored_by": user["_id"],
                    "updated_at": now,
                }
            },
            session=session,
        )
        if res.modified_count == 0:
            return False

        db.shares.update_many(
            {"document_id": doc["_id"]},
            {
                "$set": {
                    "status": "REVOKED",
                    "revoked_at": now,
                    "revoked_by": user["_id"],
                    "invalidated_on_restore": True,
                    "updated_at": now,
                }
            },
            session=session,
        )
        record_event(
            db,
            action="DOCUMENT_RESTORED_FROM_ARCHIVE",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={
                "filename": doc.get("original_filename", ""),
                "restored_status": "PRIVATE",
                "is_locked_retained": bool(doc.get("is_locked", False)),
            },
            session=session,
        )
        return True

    ok = run_in_transaction(client, _commit_restore)
    if not ok:
        return None, 404, "Archived document not found."

    updated = db.documents.find_one({"_id": doc["_id"]})
    return (
        serialize_document(updated, permission="OWNER", share_count=0),
        200,
        "Document restored to My Documents as Private. Previous shares remain revoked.",
    )


def stream_archived_document(
    db,
    *,
    user: dict,
    flask_session_sid: str | None,
    grant_token: str | None,
    document_id_raw: str,
    mode: str,
    supplied_password: str | None = None,
    bucket_name: str = "fs",
    request_id: str | None = None,
) -> tuple[Response | None, int, str | None, dict]:
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Archived document not found.", {}

    ok_auth, err_code, err_msg = _require_archive_unlocked(
        db,
        user=user,
        flask_session_sid=flask_session_sid,
        grant_token=grant_token,
        attempted_action=f"ARCHIVE_{mode.upper()}",
        document_id=doc_oid,
        request_id=request_id,
    )
    if not ok_auth:
        return None, err_code, err_msg, {"archive_locked": True}

    doc = db.documents.find_one(
        {
            "_id": doc_oid,
            "archived_at": {"$ne": None},
            "deleted_at": None,
            "account_deleted_at": None,
            "upload_status": "AVAILABLE",
        }
    )
    if doc is None or doc["owner_id"] != user["_id"]:
        if doc is not None:
            record_event(
                db,
                action="ARCHIVE_ACCESS_DENIED",
                outcome="DENIED",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": f"ARCHIVE_{mode.upper()}", "reason": "not_owner"},
            )
        return None, 404, "Archived document not found.", {}

    pw_ok, pw_code, pw_err, pw_extra = verify_document_password_for_access(
        db,
        user=user,
        doc=doc,
        supplied_password=supplied_password,
        mode=f"archive_{mode}",
        request_id=request_id,
    )
    if not pw_ok:
        return None, pw_code, pw_err, pw_extra

    try:
        grid_stream = open_gridfs_stream(db, doc["file_id"], bucket_name=bucket_name)
    except Exception:
        return None, 502, "Unable to retrieve archived document from GridFS.", {}

    audit_action = "DOCUMENT_VIEWED" if mode == "view" else "DOCUMENT_DOWNLOADED"
    try:
        record_event(
            db,
            action=audit_action,
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={"delivery_stage": "stream_dispatched", "access_basis": "owner_archive"},
        )
    except Exception:
        grid_stream.close()
        return None, 500, "Audit logging failed; access denied.", {}

    safe_name = doc["original_filename"].replace('"', "_")
    if mode == "view" and doc["file_extension"] not in INLINE_VIEWABLE_EXTENSIONS:
        from app.services.document_service import _extract_word_preview_text

        raw_bytes = grid_stream.read()
        grid_stream.close()
        preview_text = _extract_word_preview_text(doc["file_extension"], raw_bytes)
        resp = Response(preview_text.encode("utf-8"), status=200, mimetype="text/plain; charset=utf-8")
        resp.headers["Content-Disposition"] = f'inline; filename="{safe_name}.txt"'
        resp.headers["Cache-Control"] = "private, no-store"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        return resp, 200, None, {}

    disposition = "inline" if mode == "view" else "attachment"

    def _generate():
        try:
            while True:
                still_unlocked, _ = verify_archive_grant(
                    db, user=user, flask_session_sid=flask_session_sid, grant_token=grant_token
                )
                still_doc = db.documents.find_one(
                    {
                        "_id": doc["_id"],
                        "owner_id": user["_id"],
                        "archived_at": {"$ne": None},
                        "deleted_at": None,
                        "account_deleted_at": None,
                    },
                    {"_id": 1},
                )
                if not still_unlocked or still_doc is None:
                    break
                chunk = grid_stream.read(65536)
                if not chunk:
                    break
                yield chunk
        finally:
            grid_stream.close()

    resp = Response(_generate(), status=200, mimetype=doc["content_type"])
    resp.headers["Content-Disposition"] = f'{disposition}; filename="{safe_name}"'
    resp.headers["Cache-Control"] = "private, no-store"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Content-Length"] = str(doc["file_size"])
    return resp, 200, None, {}
