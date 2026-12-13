"""
Individual Document Password Protection Service for TrustVault.

Design invariants:
- Only the document owner may lock, unlock, change, or reset a document's password.
- Passwords are stored strictly as bcrypt hashes; plaintext never leaves request parsing.
- Every view/download of a locked document requires validating the password on THAT request
  (zero reusable unlock tokens or cached unlock flags).
- Successful document-password verification NEVER bypasses G1/G3/G4 ownership or permission checks.
"""

from datetime import timedelta
from pymongo import ReturnDocument

from app.services.audit_service import record_event
from app.services.auth_service import hash_password, verify_password
from app.services.authorization_service import can_manage_document
from app.services.security_question_service import _ensure_utc
from app.utils.validators import parse_object_id, utc_now

DOC_PW_MIN_LEN = 6
DOC_PW_MAX_LEN = 128
DOC_PW_MAX_ATTEMPTS = 5
DOC_PW_LOCKOUT_MINUTES = 15


def validate_protection_password(
    raw_password, *, label: str = "Document password"
) -> tuple[str | None, str | None]:
    if not isinstance(raw_password, str):
        return None, f"{label} must be a string."
    if len(raw_password) < DOC_PW_MIN_LEN:
        return None, f"{label} must be at least {DOC_PW_MIN_LEN} characters long."
    if len(raw_password) > DOC_PW_MAX_LEN:
        return None, f"{label} must be at most {DOC_PW_MAX_LEN} characters long."
    if not raw_password.strip():
        return None, f"{label} cannot be blank spaces."
    return raw_password, None


def _get_live_active_doc(db, doc_id_raw: str):
    doc_oid = parse_object_id(doc_id_raw)
    if doc_oid is None:
        return None
    return db.documents.find_one(
        {
            "_id": doc_oid,
            "deleted_at": None,
            "archived_at": None,
            "account_deleted_at": None,
            "upload_status": "AVAILABLE",
        }
    )


def _check_doc_pw_lockout(db, user_id, doc_id, *, now) -> tuple[bool, int, str | None]:
    rec = db.doc_password_attempts.find_one({"user_id": user_id, "document_id": doc_id})
    if not rec:
        return True, 200, None
    locked_until = _ensure_utc(rec.get("locked_until"))
    if locked_until is not None and locked_until > now:
        remaining_mins = max(1, (int((locked_until - now).total_seconds()) + 59) // 60)
        return (
            False,
            429,
            f"Too many incorrect password attempts. Try again in {remaining_mins} minute(s).",
        )
    if locked_until is not None and locked_until <= now:
        db.doc_password_attempts.update_one(
            {"user_id": user_id, "document_id": doc_id},
            {"$set": {"failed_attempts": 0, "locked_until": None, "updated_at": now}},
        )
    return True, 200, None


def _record_doc_pw_failure(db, *, user, doc, action_context: str, request_id: str | None = None):
    now = utc_now()
    updated = db.doc_password_attempts.find_one_and_update(
        {"user_id": user["_id"], "document_id": doc["_id"]},
        {
            "$inc": {"failed_attempts": 1},
            "$set": {"updated_at": now},
            "$setOnInsert": {"created_at": now, "locked_until": None},
        },
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    attempts = int((updated or {}).get("failed_attempts", 1))
    locked = attempts >= DOC_PW_MAX_ATTEMPTS
    if locked:
        lock_until = now + timedelta(minutes=DOC_PW_LOCKOUT_MINUTES)
        db.doc_password_attempts.update_one(
            {"user_id": user["_id"], "document_id": doc["_id"]},
            {"$set": {"locked_until": lock_until, "updated_at": now}},
        )

    record_event(
        db,
        action="DOCUMENT_PASSWORD_VERIFY_FAILED",
        outcome="DENIED",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        document_id=doc["_id"],
        request_id=request_id,
        details={"context": action_context, "attempt_number": attempts, "locked": locked},
    )

    if locked:
        return (
            429,
            f"Too many incorrect password attempts. Locked for {DOC_PW_LOCKOUT_MINUTES} minutes.",
        )
    return 403, "Incorrect document password."


def _reset_doc_pw_attempts(db, user_id, doc_id) -> None:
    db.doc_password_attempts.delete_one({"user_id": user_id, "document_id": doc_id})


def verify_document_password_for_access(
    db,
    *,
    user: dict,
    doc: dict,
    supplied_password: str | None,
    mode: str,
    request_id: str | None = None,
) -> tuple[bool, int, str | None, dict]:
    """
    Validate per-request document password for a locked document.
    Must be invoked ONLY AFTER authentication, lifecycle, and G1/G3 permission checks pass.
    """
    if not doc.get("is_locked"):
        return True, 200, None, {}

    if not isinstance(supplied_password, str) or not supplied_password:
        return (
            False,
            423,
            "This document is password-protected. Enter the document password to continue.",
            {"locked": True, "code": "DOCUMENT_PASSWORD_REQUIRED"},
        )

    now = utc_now()
    ok_lock, lock_code, lock_msg = _check_doc_pw_lockout(db, user["_id"], doc["_id"], now=now)
    if not ok_lock:
        return False, lock_code, lock_msg, {"locked": True, "code": "DOCUMENT_PASSWORD_LOCKED_OUT", "rate_limited": True}

    if not verify_password(supplied_password, doc.get("password_hash", "")):
        err_code, err_msg = _record_doc_pw_failure(
            db, user=user, doc=doc, action_context=mode, request_id=request_id
        )
        code_str = "DOCUMENT_PASSWORD_LOCKED_OUT" if err_code == 429 else "INCORRECT_DOCUMENT_PASSWORD"
        return False, err_code, err_msg, {"locked": True, "code": code_str, "rate_limited": err_code == 429}

    _reset_doc_pw_attempts(db, user["_id"], doc["_id"])
    record_event(
        db,
        action="DOCUMENT_PASSWORD_VERIFIED",
        outcome="SUCCESS",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        document_id=doc["_id"],
        request_id=request_id,
        details={"mode": mode},
    )
    return True, 200, None, {}


def lock_document(
    db,
    *,
    owner: dict,
    document_id_raw: str,
    password: str | None,
    confirm_password: str | None = None,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    doc = _get_live_active_doc(db, document_id_raw)
    allowed, status_code, reason = can_manage_document(db, owner, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=owner["_id"],
                actor_role=owner.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "DOCUMENT_LOCKED", "reason": reason},
            )
        return None, status_code, reason

    if doc.get("is_locked"):
        return None, 409, "Document is already password-protected."

    clean_pw, pw_err = validate_protection_password(password, label="Document password")
    if pw_err:
        return None, 400, pw_err
    if confirm_password is not None and confirm_password != clean_pw:
        return None, 400, "Document passwords do not match."

    now = utc_now()
    pw_hash = hash_password(clean_pw)
    next_version = int(doc.get("lock_version", 0)) + 1
    db.documents.update_one(
        {"_id": doc["_id"]},
        {
            "$set": {
                "is_locked": True,
                "password_hash": pw_hash,
                "lock_version": next_version,
                "locked_at": now,
                "lock_updated_at": now,
                "updated_at": now,
            }
        },
    )
    _reset_doc_pw_attempts(db, owner["_id"], doc["_id"])

    record_event(
        db,
        action="DOCUMENT_LOCKED",
        outcome="SUCCESS",
        actor_id=owner["_id"],
        actor_role=owner.get("role", "USER"),
        document_id=doc["_id"],
        request_id=request_id,
        details={"lock_version": next_version, "filename": doc.get("original_filename", "")},
    )
    updated = db.documents.find_one({"_id": doc["_id"]})
    return updated, 200, None


def unlock_document(
    db,
    *,
    owner: dict,
    document_id_raw: str,
    current_password: str | None,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    doc = _get_live_active_doc(db, document_id_raw)
    allowed, status_code, reason = can_manage_document(db, owner, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=owner["_id"],
                actor_role=owner.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "DOCUMENT_UNLOCKED", "reason": reason},
            )
        return None, status_code, reason

    if not doc.get("is_locked"):
        return None, 400, "Document is not locked."
    if not isinstance(current_password, str) or not current_password:
        return None, 400, "Current document password is required."

    now = utc_now()
    ok_lock, lock_code, lock_msg = _check_doc_pw_lockout(db, owner["_id"], doc["_id"], now=now)
    if not ok_lock:
        return None, lock_code, lock_msg

    if not verify_password(current_password, doc.get("password_hash", "")):
        err_code, err_msg = _record_doc_pw_failure(
            db, user=owner, doc=doc, action_context="unlock", request_id=request_id
        )
        return None, err_code, err_msg

    next_version = int(doc.get("lock_version", 0)) + 1
    db.documents.update_one(
        {"_id": doc["_id"]},
        {
            "$set": {
                "is_locked": False,
                "password_hash": None,
                "lock_version": next_version,
                "lock_updated_at": now,
                "updated_at": now,
            }
        },
    )
    db.doc_password_attempts.delete_many({"document_id": doc["_id"]})

    record_event(
        db,
        action="DOCUMENT_UNLOCKED",
        outcome="SUCCESS",
        actor_id=owner["_id"],
        actor_role=owner.get("role", "USER"),
        document_id=doc["_id"],
        request_id=request_id,
        details={"operation": "password_removed", "lock_version": next_version},
    )
    updated = db.documents.find_one({"_id": doc["_id"]})
    return updated, 200, None


def change_document_password(
    db,
    *,
    owner: dict,
    document_id_raw: str,
    current_password: str | None,
    new_password: str | None,
    confirm_password: str | None = None,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    doc = _get_live_active_doc(db, document_id_raw)
    allowed, status_code, reason = can_manage_document(db, owner, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=owner["_id"],
                actor_role=owner.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "DOCUMENT_PASSWORD_CHANGED", "reason": reason},
            )
        return None, status_code, reason

    if not doc.get("is_locked"):
        return None, 400, "Document is not password-protected. Use Lock Document first."
    if not isinstance(current_password, str) or not current_password:
        return None, 400, "Current document password is required."

    now = utc_now()
    ok_lock, lock_code, lock_msg = _check_doc_pw_lockout(db, owner["_id"], doc["_id"], now=now)
    if not ok_lock:
        return None, lock_code, lock_msg

    if not verify_password(current_password, doc.get("password_hash", "")):
        err_code, err_msg = _record_doc_pw_failure(
            db, user=owner, doc=doc, action_context="change_password", request_id=request_id
        )
        return None, err_code, err_msg

    clean_new, pw_err = validate_protection_password(new_password, label="New document password")
    if pw_err:
        return None, 400, pw_err
    if confirm_password is not None and confirm_password != clean_new:
        return None, 400, "New document passwords do not match."
    if clean_new == current_password:
        return None, 400, "New password must differ from current document password."

    next_version = int(doc.get("lock_version", 0)) + 1
    db.documents.update_one(
        {"_id": doc["_id"]},
        {
            "$set": {
                "is_locked": True,
                "password_hash": hash_password(clean_new),
                "lock_version": next_version,
                "lock_updated_at": now,
                "updated_at": now,
            }
        },
    )
    db.doc_password_attempts.delete_many({"document_id": doc["_id"]})

    record_event(
        db,
        action="DOCUMENT_PASSWORD_CHANGED",
        outcome="SUCCESS",
        actor_id=owner["_id"],
        actor_role=owner.get("role", "USER"),
        document_id=doc["_id"],
        request_id=request_id,
        details={"lock_version": next_version},
    )
    updated = db.documents.find_one({"_id": doc["_id"]})
    return updated, 200, None


def reset_document_password(
    db,
    *,
    owner: dict,
    document_id_raw: str,
    account_password: str | None,
    new_password: str | None,
    confirm_password: str | None = None,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Reset a forgotten document password after authenticating the owner's account password."""
    doc = _get_live_active_doc(db, document_id_raw)
    allowed, status_code, reason = can_manage_document(db, owner, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=owner["_id"],
                actor_role=owner.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "DOCUMENT_PASSWORD_RESET", "reason": reason},
            )
        return None, status_code, reason

    if not doc.get("is_locked"):
        return None, 400, "Document is not locked."

    if not isinstance(account_password, str) or not account_password:
        return None, 400, "Your TrustVault account password is required to reset the document password."

    live_owner = db.users.find_one({"_id": owner["_id"], "is_active": True})
    if live_owner is None or not verify_password(account_password, live_owner.get("password_hash", "")):
        record_event(
            db,
            action="ACCESS_DENIED",
            outcome="DENIED",
            actor_id=owner["_id"],
            actor_role=owner.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={"attempted_action": "DOCUMENT_PASSWORD_RESET", "reason": "invalid_account_password"},
        )
        return None, 403, "Account password verification failed."

    clean_new, pw_err = validate_protection_password(new_password, label="New document password")
    if pw_err:
        return None, 400, pw_err
    if confirm_password is not None and confirm_password != clean_new:
        return None, 400, "New document passwords do not match."

    now = utc_now()
    next_version = int(doc.get("lock_version", 0)) + 1
    db.documents.update_one(
        {"_id": doc["_id"]},
        {
            "$set": {
                "is_locked": True,
                "password_hash": hash_password(clean_new),
                "lock_version": next_version,
                "lock_updated_at": now,
                "updated_at": now,
            }
        },
    )
    db.doc_password_attempts.delete_many({"document_id": doc["_id"]})

    record_event(
        db,
        action="DOCUMENT_PASSWORD_RESET",
        outcome="SUCCESS",
        actor_id=owner["_id"],
        actor_role=owner.get("role", "USER"),
        document_id=doc["_id"],
        request_id=request_id,
        details={"lock_version": next_version},
    )
    updated = db.documents.find_one({"_id": doc["_id"]})
    return updated, 200, None
