import secrets
from datetime import timedelta
from pymongo import ReturnDocument

from app.database.connection import get_client, run_in_transaction
from app.models.user_model import serialize_user
from app.services.audit_service import record_event
from app.services.auth_service import verify_password
from app.services.gridfs_service import delete_file_from_gridfs
from app.services.notification_service import create_notification
from app.services.security_question_service import (
    _ensure_utc,
    _hash_token,
    is_v2_configured,
    needs_migration,
    verify_configured_security_answers,
)
from app.utils.validators import utc_now, validate_name

ACCOUNT_DELETION_CHALLENGE_MINUTES = 5

PROTECTED_PROFILE_FIELDS = frozenset(
    {"_id", "id", "role", "is_active", "email", "password", "password_hash", "created_at"}
)


def get_profile(user: dict) -> dict:
    return serialize_user(user)


def update_profile(
    db,
    *,
    user: dict,
    payload: dict,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Safely update user profile fields while rejecting protected role/status/email changes."""
    for forbidden in PROTECTED_PROFILE_FIELDS:
        if forbidden in payload:
            # Allow email only if unchanged; reject attempts to change role/status/other protected fields
            if forbidden == "email" and payload["email"] == user.get("email"):
                continue
            return None, 403, f"Field '{forbidden}' cannot be modified."

    updates = {}
    if "full_name" in payload or "name" in payload or "display_name" in payload:
        raw_name = payload.get("full_name") or payload.get("name") or payload.get("display_name")
        clean_name, name_err = validate_name(raw_name)
        if name_err:
            return None, 400, name_err
        updates["full_name"] = clean_name
        updates["name"] = clean_name

    for field, max_len in (("phone", 30), ("country", 80), ("state", 80)):
        if field in payload:
            val = payload[field]
            if not isinstance(val, str):
                return None, 400, f"{field} must be a string."
            cleaned = val.strip()
            if len(cleaned) > max_len:
                return None, 400, f"{field} exceeds maximum length ({max_len})."
            updates[field] = cleaned

    if not updates:
        return serialize_user(user), 200, None

    now = utc_now()
    updates["updated_at"] = now
    db.users.update_one({"_id": user["_id"]}, {"$set": updates})
    updated_user = db.users.find_one({"_id": user["_id"]})

    record_event(
        db,
        action="PROFILE_UPDATED",
        outcome="SUCCESS",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        target_user_id=user["_id"],
        request_id=request_id,
        details={"updated_fields": sorted(k for k in updates if k != "updated_at")},
    )
    create_notification(
        db,
        recipient_id=user["_id"],
        notif_type="PROFILE_UPDATED",
        message="Your TrustVault profile information was updated.",
    )
    return serialize_user(updated_user), 200, None


def initiate_account_deletion_challenge(
    db,
    *,
    user: dict,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Determine required account deletion verification from the authenticated user's DB record
    and issue a short-lived, single-use deletion challenge bound to this account & operation.
    """
    live_user = db.users.find_one({"_id": user["_id"], "is_active": True})
    if live_user is None:
        return None, 404, "Account not found."

    if needs_migration(live_user):
        record_event(
            db,
            action="ACCESS_DENIED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"attempted_action": "ACCOUNT_DELETED", "reason": "incomplete_or_legacy_security_questions"},
        )
        return (
            {"blocked": True, "verification_method": "recovery_required"},
            409,
            "Your security question configuration is legacy or incomplete. Please configure your security questions under Profile -> Security before deleting your account.",
        )

    now = utc_now()
    challenge_id = secrets.token_urlsafe(24)
    challenge_hash = _hash_token(challenge_id)
    expires_at = now + timedelta(minutes=ACCOUNT_DELETION_CHALLENGE_MINUTES)
    db.users.update_one(
        {"_id": live_user["_id"]},
        {
            "$set": {
                "account_deletion_challenge_hash": challenge_hash,
                "account_deletion_challenge_expires_at": expires_at,
                "account_deletion_challenge_purpose": "ACCOUNT_DELETION",
                "updated_at": now,
            }
        },
    )

    if is_v2_configured(live_user):
        sq = live_user["security_questions"]
        return (
            {
                "verification_method": "security_questions",
                "challenge_id": challenge_id,
                "questions": {
                    "predefined_question": sq["predefined_question"],
                    "custom_question": sq["custom_question"],
                },
            },
            200,
            None,
        )

    return (
        {
            "verification_method": "password",
            "challenge_id": challenge_id,
            "questions": None,
        },
        200,
        None,
    )


def cancel_account_deletion_challenge(db, *, user: dict) -> dict:
    """Invalidate any pending account-deletion challenge for the authenticated user."""
    if db is not None and user is not None:
        db.users.update_one(
            {"_id": user["_id"]},
            {
                "$set": {
                    "account_deletion_challenge_hash": None,
                    "account_deletion_challenge_expires_at": None,
                    "account_deletion_challenge_purpose": None,
                    "updated_at": utc_now(),
                }
            },
        )
    return {"cancelled": True}


def _consume_deletion_challenge(db, user_id, challenge_id: str | None) -> tuple[bool, int, str | None]:
    """Atomically consume a valid single-use ACCOUNT_DELETION challenge if supplied."""
    if challenge_id is None:
        return True, 200, None
    if not isinstance(challenge_id, str) or not challenge_id.strip():
        return False, 403, "Invalid or expired account deletion challenge."

    now = utc_now()
    challenge_hash = _hash_token(challenge_id.strip())
    consumed = db.users.find_one_and_update(
        {
            "_id": user_id,
            "is_active": True,
            "account_deletion_challenge_hash": challenge_hash,
            "account_deletion_challenge_purpose": "ACCOUNT_DELETION",
        },
        {
            "$set": {
                "account_deletion_challenge_hash": None,
                "account_deletion_challenge_expires_at": None,
                "account_deletion_challenge_purpose": None,
                "updated_at": now,
            }
        },
        return_document=ReturnDocument.BEFORE,
    )
    if consumed is None:
        return False, 403, "Account deletion verification challenge is invalid, already used, or cancelled."

    exp = _ensure_utc(consumed.get("account_deletion_challenge_expires_at"))
    if exp is None or exp <= now:
        return False, 403, "Account deletion verification challenge has expired. Please start again."
    return True, 200, None


def delete_account(
    db,
    *,
    user: dict,
    password: str | None = None,
    predefined_answer_raw: str | None = None,
    custom_answer_raw: str | None = None,
    challenge_id: str | None = None,
    confirm_deletion=None,
    bucket_name: str = "fs",
    request_id: str | None = None,
) -> tuple[bool, int, str]:
    """
    Self-service account deletion:
    - Determine verification policy exclusively from DB record (never client hints):
      * Case A (v2 security questions configured): require both security answers (reject password-only)
      * Case B (never configured): require current password
      * Case C (legacy / incomplete / invalid SQ config): fail safely (409)
    - Enforce single-use ACCOUNT_DELETION challenge when provided (anti-replay & concurrency safe)
    - Atomically deactivate account, bump session_version, revoke active shares, purge owned GridFS binaries,
      and preserve immutable audit history with one ACCOUNT_DELETED audit event.
    """
    if confirm_deletion is False:
        return False, 400, "Explicit account deletion confirmation is required."

    live_user = db.users.find_one({"_id": user["_id"], "is_active": True})
    if live_user is None:
        return False, 404, "Account not found."

    if needs_migration(live_user):
        cancel_account_deletion_challenge(db, user=live_user)
        record_event(
            db,
            action="ACCESS_DENIED",
            outcome="DENIED",
            actor_id=live_user["_id"],
            actor_role=live_user.get("role", "USER"),
            target_user_id=live_user["_id"],
            request_id=request_id,
            details={"attempted_action": "ACCOUNT_DELETED", "reason": "incomplete_or_legacy_security_questions"},
        )
        return (
            False,
            409,
            "Your security question configuration is legacy or incomplete. Please configure your security questions under Profile -> Security before deleting your account.",
        )

    challenge_ok, ch_code, ch_err = _consume_deletion_challenge(db, live_user["_id"], challenge_id)
    if not challenge_ok:
        record_event(
            db,
            action="ACCESS_DENIED",
            outcome="DENIED",
            actor_id=live_user["_id"],
            actor_role=live_user.get("role", "USER"),
            target_user_id=live_user["_id"],
            request_id=request_id,
            details={"attempted_action": "ACCOUNT_DELETED", "reason": "invalid_or_replayed_challenge"},
        )
        return False, ch_code, ch_err

    if is_v2_configured(live_user):
        ok_ans, ans_code, ans_err = verify_configured_security_answers(
            live_user,
            predefined_answer_raw=predefined_answer_raw,
            custom_answer_raw=custom_answer_raw,
        )
        if not ok_ans:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=live_user["_id"],
                actor_role=live_user.get("role", "USER"),
                target_user_id=live_user["_id"],
                request_id=request_id,
                details={
                    "attempted_action": "ACCOUNT_DELETED",
                    "reason": "security_answers_required_or_invalid",
                },
            )
            if ans_code == 400:
                return False, 403 if (isinstance(password, str) and password) else 400, (
                    "Both security question answers are required to delete this account."
                )
            return False, 403, ans_err or "Security question verification failed."
    else:
        if not isinstance(password, str) or not password:
            return False, 400, "Password confirmation is required."
        if not verify_password(password, live_user.get("password_hash", "")):
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=live_user["_id"],
                actor_role=live_user.get("role", "USER"),
                target_user_id=live_user["_id"],
                request_id=request_id,
                details={"attempted_action": "ACCOUNT_DELETED", "reason": "invalid_password"},
            )
            return False, 403, "Invalid password confirmation."

    owned_docs = list(db.documents.find({"owner_id": live_user["_id"], "deleted_at": None}))
    now = utc_now()
    client = get_client()

    def _commit_account_deletion(session):
        deactivated = db.users.find_one_and_update(
            {"_id": live_user["_id"], "is_active": True},
            {
                "$set": {
                    "is_active": False,
                    "deleted_at": now,
                    "updated_at": now,
                    "phone": "",
                    "country": "",
                    "state": "",
                    "account_deletion_challenge_hash": None,
                    "account_deletion_challenge_expires_at": None,
                    "account_deletion_challenge_purpose": None,
                    "recovery_verified": False,
                    "recovery_reset_token_hash": None,
                    "recovery_reset_expires_at": None,
                    "recovery_challenge_hash": None,
                    "recovery_challenge_expires_at": None,
                },
                "$inc": {"session_version": 1},
            },
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        if deactivated is None:
            return False

        db.documents.update_many(
            {"owner_id": live_user["_id"], "deleted_at": None},
            {"$set": {"deleted_at": now, "updated_at": now}},
            session=session,
        )
        db.favourites.delete_many({"user_id": live_user["_id"]}, session=session)
        db.shares.update_many(
            {
                "status": "ACTIVE",
                "$or": [{"owner_id": live_user["_id"]}, {"recipient_id": live_user["_id"]}],
            },
            {
                "$set": {
                    "status": "REVOKED",
                    "revoked_at": now,
                    "revoked_by": live_user["_id"],
                    "updated_at": now,
                }
            },
            session=session,
        )
        record_event(
            db,
            action="ACCOUNT_DELETED",
            outcome="SUCCESS",
            actor_id=live_user["_id"],
            actor_role=live_user.get("role", "USER"),
            target_user_id=live_user["_id"],
            request_id=request_id,
            details={
                "owned_documents_deleted": len(owned_docs),
                "verification_method": "security_questions" if is_v2_configured(live_user) else "password",
            },
            session=session,
        )
        return True

    committed = run_in_transaction(client, _commit_account_deletion)
    if not committed:
        return False, 409, "Account has already been deleted."

    for doc in owned_docs:
        if doc.get("file_id") is not None:
            delete_file_from_gridfs(db, doc["file_id"], bucket_name=bucket_name)

    return True, 200, "Account deleted successfully."
