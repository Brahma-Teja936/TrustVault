import secrets
from datetime import timedelta
from pymongo import ReturnDocument

from app.database.connection import get_client, run_in_transaction
from app.services.audit_service import record_event
from app.services.auth_service import _DUMMY_HASH, hash_password, verify_password
from app.services.notification_service import create_notification
from app.services.security_question_service import (
    PREDEFINED_SECURITY_QUESTIONS,
    _ensure_utc,
    _hash_token,
    is_v2_configured,
    normalize_security_answer,
    resolve_predefined_question,
    validate_custom_question,
)
from app.utils.validators import utc_now, validate_email

RECOVERY_WINDOW_DAYS = 30
RECOVERY_SESSION_MINUTES = 15
RECOVERY_STEP_MINUTES = 10
RECOVERY_MAX_ATTEMPTS = 3
RECOVERY_LOCKOUT_MINUTES = 15

SECONDARY_SECURITY_QUESTIONS = [
    {"id": "s1", "question": "What city were you born in?"},
    {"id": "s2", "question": "What was the make of your first car?"},
    {"id": "s3", "question": "What street did you grow up on?"},
    {"id": "s4", "question": "What is your oldest sibling's middle name?"},
    {"id": "s5", "question": "What is your favourite book or movie?"},
]


def _is_soft_deleted_user(user: dict | None) -> bool:
    if not user:
        return False
    if user.get("is_active", False):
        return False
    if user.get("permanently_deleted"):
        return False
    if user.get("account_status") == "PERMANENTLY_DELETED":
        return False
    if user.get("account_status") != "SOFT_DELETED":
        return False
    return user.get("deleted_at") is not None


def _is_within_recovery_window(user: dict, now) -> bool:
    deleted_at = _ensure_utc(user.get("deleted_at"))
    if deleted_at is None:
        return False
    deadline = deleted_at + timedelta(days=RECOVERY_WINDOW_DAYS)
    explicit_until = _ensure_utc(user.get("recovery_eligible_until"))
    if explicit_until is not None:
        deadline = min(deadline, explicit_until)
    return now <= deadline


def _check_recovery_lockout(db, user: dict, *, now, request_id: str | None = None) -> tuple[bool, int, str | None]:
    locked_until = _ensure_utc(user.get("acct_recovery_locked_until"))
    if locked_until is None:
        return True, 200, None
    if locked_until > now:
        remaining_seconds = max(1, int((locked_until - now).total_seconds()))
        return (
            False,
            429,
            f"Account recovery is temporarily locked due to repeated failed attempts. Try again in {max(1, (remaining_seconds + 59) // 60)} minute(s).",
        )
    db.users.update_one(
        {"_id": user["_id"]},
        {"$set": {"acct_recovery_failed_attempts": 0, "acct_recovery_locked_until": None}},
    )
    return True, 200, None


def _record_recovery_failure(
    db,
    user: dict,
    *,
    stage: str,
    generic_message: str,
    request_id: str | None = None,
) -> tuple[dict, int, str]:
    now = utc_now()
    updated = db.users.find_one_and_update(
        {"_id": user["_id"]},
        {"$inc": {"acct_recovery_failed_attempts": 1}, "$set": {"updated_at": now}},
        return_document=ReturnDocument.AFTER,
    )
    attempts = int((updated or {}).get("acct_recovery_failed_attempts", 1))
    locked = attempts >= RECOVERY_MAX_ATTEMPTS
    if locked:
        lock_until = now + timedelta(minutes=RECOVERY_LOCKOUT_MINUTES)
        db.users.update_one(
            {"_id": user["_id"]},
            {"$set": {"acct_recovery_locked_until": lock_until, "updated_at": now}},
        )
        db.account_recovery_sessions.delete_many({"user_id": user["_id"]})

    record_event(
        db,
        action="ACCOUNT_RECOVERY_ATTEMPT",
        outcome="DENIED",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        target_user_id=user["_id"],
        request_id=request_id,
        details={"stage": stage, "attempt_number": attempts, "locked": locked},
    )

    if locked:
        return (
            {"locked": True, "retry_after_seconds": RECOVERY_LOCKOUT_MINUTES * 60},
            429,
            "Maximum verification attempts exceeded. Account recovery is locked for 15 minutes.",
        )

    remaining = RECOVERY_MAX_ATTEMPTS - attempts
    return (
        {"locked": False, "attempts_remaining": remaining},
        403,
        generic_message,
    )


def _load_active_recovery_session(db, raw_token: str | None, *, expected_stage: str, now):
    if not isinstance(raw_token, str) or not raw_token.strip():
        return None, None
    token_hash = _hash_token(raw_token.strip())
    sess = db.account_recovery_sessions.find_one({"token_hash": token_hash})
    if sess is None:
        return None, None
    exp = _ensure_utc(sess.get("expires_at"))
    if exp is None or exp <= now or sess.get("stage") != expected_stage:
        return None, token_hash
    return sess, token_hash


def start_account_recovery(
    db,
    *,
    email_raw: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Step 1: Validate email syntax and issue an expiring opaque recovery token.
    Never reveals whether an email belongs to an active, missing, expired, or deleted account.
    """
    clean_email, email_err = validate_email(email_raw)
    if email_err:
        return None, 400, "Please enter a valid registered email address."

    now = utc_now()
    user = db.users.find_one({"email": clean_email}, {"_id": 1})
    raw_token = secrets.token_urlsafe(32)
    token_hash = _hash_token(raw_token)

    if user is not None:
        # Limit concurrent dangling Step-1 tokens per user
        db.account_recovery_sessions.delete_many(
            {"user_id": user["_id"], "expires_at": {"$lte": now}}
        )

    db.account_recovery_sessions.insert_one(
        {
            "token_hash": token_hash,
            "user_id": user["_id"] if user is not None else None,
            "email": clean_email,
            "stage": "EMAIL_SUBMITTED",
            "created_at": now,
            "expires_at": now + timedelta(minutes=RECOVERY_SESSION_MINUTES),
        }
    )

    if user is not None:
        record_event(
            db,
            action="ACCOUNT_RECOVERY_ATTEMPT",
            outcome="SUCCESS",
            actor_id=user["_id"],
            target_user_id=user["_id"],
            request_id=request_id,
            details={"stage": "email_submitted"},
        )

    return (
        {
            "recovery_token": raw_token,
            "message": "If this email is eligible for account recovery, please verify your previous password.",
        },
        200,
        None,
    )


def verify_recovery_password(
    db,
    *,
    recovery_token: str,
    email_raw: str,
    password: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Step 2: Verify original password hash and server-side 30-day soft-delete eligibility.
    Never creates a new password, stores plaintext passwords, or leaks email existence.
    """
    clean_email, email_err = validate_email(email_raw)
    if email_err or not isinstance(password, str) or not password:
        return None, 400, "Registered email and original password are required."

    now = utc_now()
    sess, old_hash = _load_active_recovery_session(db, recovery_token, expected_stage="EMAIL_SUBMITTED", now=now)
    if sess is None or sess.get("email") != clean_email:
        return None, 403, "Verification failed or your recovery session has expired. Please start again."

    generic_fail = "Verification failed. Please check your credentials and recovery eligibility."
    user = db.users.find_one({"email": clean_email})

    if not _is_soft_deleted_user(user):
        # Match timing with dummy hash to avoid user-state side-channels
        verify_password(password, _DUMMY_HASH.decode("utf-8"))
        return None, 403, generic_fail

    ok_lock, lock_code, lock_err = _check_recovery_lockout(db, user, now=now, request_id=request_id)
    if not ok_lock:
        return {"locked": True}, lock_code, lock_err

    if not verify_password(password, user.get("password_hash", "")):
        return _record_recovery_failure(
            db,
            user,
            stage="password_verification",
            generic_message=generic_fail,
            request_id=request_id,
        )

    if not _is_within_recovery_window(user, now):
        db.account_recovery_sessions.delete_many({"user_id": user["_id"]})
        record_event(
            db,
            action="ACCOUNT_RECOVERY_ATTEMPT",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"stage": "eligibility_check", "reason": "recovery_period_expired"},
        )
        return (
            {"expired": True},
            403,
            "The 30-day recovery period for this account has expired, so this account can no longer be restored.",
        )

    # Password verified and account eligible: reset failure counter & rotate single-use token
    db.users.update_one(
        {"_id": user["_id"]},
        {"$set": {"acct_recovery_failed_attempts": 0, "acct_recovery_locked_until": None, "updated_at": now}},
    )

    sq_configured = is_v2_configured(user)
    next_stage = "PASSWORD_VERIFIED" if sq_configured else "NEEDS_SQ_SETUP"
    next_token = secrets.token_urlsafe(32)
    next_hash = _hash_token(next_token)

    rotated = db.account_recovery_sessions.find_one_and_update(
        {"_id": sess["_id"], "token_hash": old_hash, "stage": "EMAIL_SUBMITTED"},
        {
            "$set": {
                "token_hash": next_hash,
                "user_id": user["_id"],
                "stage": next_stage,
                "expires_at": now + timedelta(minutes=RECOVERY_STEP_MINUTES),
            }
        },
        return_document=ReturnDocument.AFTER,
    )
    if rotated is None:
        return None, 403, "Recovery session could not be verified. Please start again."

    record_event(
        db,
        action="ACCOUNT_RECOVERY_ATTEMPT",
        outcome="SUCCESS",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        target_user_id=user["_id"],
        request_id=request_id,
        details={"stage": "password_verified", "needs_security_questions": not sq_configured},
    )

    if not sq_configured:
        return (
            {
                "needs_security_questions": True,
                "step_token": next_token,
                "predefined_questions": PREDEFINED_SECURITY_QUESTIONS,
                "secondary_questions": SECONDARY_SECURITY_QUESTIONS,
            },
            200,
            None,
        )

    sq = user["security_questions"]
    return (
        {
            "needs_security_questions": False,
            "step_token": next_token,
            "questions": {
                "predefined_question": sq["predefined_question"],
                "custom_question": sq["custom_question"],
            },
        },
        200,
        None,
    )


def configure_recovery_security_questions(
    db,
    *,
    recovery_token: str,
    predefined_id_raw,
    predefined_answer_raw,
    custom_question_raw,
    custom_answer_raw,
    confirm_custom_answer_raw,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Missing-SQ path: Allow a password-verified deleted account without v2 security questions
    to register 2 distinct security questions with salted bcrypt answers, WITHOUT restoring or logging in.
    """
    now = utc_now()
    sess, old_hash = _load_active_recovery_session(db, recovery_token, expected_stage="NEEDS_SQ_SETUP", now=now)
    if sess is None or sess.get("user_id") is None:
        return None, 403, "Invalid or expired account recovery session. Please start again."

    user = db.users.find_one({"_id": sess["user_id"]})
    if not _is_soft_deleted_user(user) or not _is_within_recovery_window(user, now):
        db.account_recovery_sessions.delete_many({"user_id": sess["user_id"]})
        return None, 403, "Account is not eligible for recovery."

    if is_v2_configured(user):
        db.account_recovery_sessions.delete_many({"user_id": user["_id"]})
        return None, 409, "Security questions are already configured. Please start account recovery again."

    pre_id, pre_text, pre_err = resolve_predefined_question(predefined_id_raw)
    if pre_err:
        return None, 400, pre_err

    clean_pre_ans, ans1_err = normalize_security_answer(predefined_answer_raw)
    if ans1_err:
        return None, 400, f"Answer 1: {ans1_err}"

    clean_q2, q2_err = validate_custom_question(custom_question_raw, pre_text)
    if q2_err:
        return None, 400, q2_err

    clean_ans2, ans2_err = normalize_security_answer(custom_answer_raw)
    if ans2_err:
        return None, 400, f"Answer 2: {ans2_err}"

    clean_confirm_ans2, c_err = normalize_security_answer(confirm_custom_answer_raw)
    if c_err or clean_confirm_ans2 != clean_ans2:
        return None, 400, "Answer 2 and Confirm Answer 2 do not match."

    sq_doc = {
        "schema_version": 2,
        "predefined_id": pre_id,
        "predefined_question": pre_text,
        "predefined_answer_hash": hash_password(clean_pre_ans),
        "custom_question": clean_q2,
        "custom_answer_hash": hash_password(clean_ans2),
        "configured_at": now,
        "updated_at": now,
    }

    client = get_client()

    def _commit_sq_setup(session):
        consumed = db.account_recovery_sessions.find_one_and_delete(
            {"_id": sess["_id"], "token_hash": old_hash, "stage": "NEEDS_SQ_SETUP"},
            session=session,
        )
        if consumed is None:
            return False

        # Save questions WITHOUT restoring is_active or deleted_at
        db.users.update_one(
            {"_id": user["_id"], "is_active": False, "account_status": "SOFT_DELETED"},
            {"$set": {"security_questions": sq_doc, "updated_at": now}},
            session=session,
        )
        db.account_recovery_sessions.delete_many({"user_id": user["_id"]}, session=session)
        record_event(
            db,
            action="SECURITY_QUESTIONS_CONFIGURED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"context": "deleted_account_recovery_pre_setup", "predefined_id": pre_id},
            session=session,
        )
        return True

    if not run_in_transaction(client, _commit_sq_setup):
        return None, 403, "Recovery session already used or expired."

    return (
        {
            "setup_complete": True,
            "message": "Your account recovery security setup is complete. Please sign in to continue.",
        },
        200,
        None,
    )


def complete_account_recovery(
    db,
    *,
    recovery_token: str,
    predefined_answer_raw,
    custom_answer_raw,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Step 3: Verify both security question answers against original salted bcrypt hashes and
    atomically restore the original soft-deleted account, preserving documents, shares,
    favourites, profile metadata, and audit history. Does NOT create a login session.
    """
    now = utc_now()
    sess, old_hash = _load_active_recovery_session(db, recovery_token, expected_stage="PASSWORD_VERIFIED", now=now)
    if sess is None or sess.get("user_id") is None:
        return None, 403, "Invalid or expired account recovery session. Please start again."

    user = db.users.find_one({"_id": sess["user_id"]})
    if not _is_soft_deleted_user(user) or not is_v2_configured(user):
        db.account_recovery_sessions.delete_many({"user_id": sess["user_id"]})
        return None, 403, "Account is not eligible for recovery."

    if not _is_within_recovery_window(user, now):
        db.account_recovery_sessions.delete_many({"user_id": user["_id"]})
        return (
            {"expired": True},
            403,
            "The 30-day recovery period for this account has expired, so this account can no longer be restored.",
        )

    ok_lock, lock_code, lock_err = _check_recovery_lockout(db, user, now=now, request_id=request_id)
    if not ok_lock:
        return {"locked": True}, lock_code, lock_err

    ans1, err1 = normalize_security_answer(predefined_answer_raw)
    ans2, err2 = normalize_security_answer(custom_answer_raw)
    if err1 or err2:
        return None, 400, "Both security question answers are required."

    sq = user["security_questions"]
    a1_ok = verify_password(ans1, sq.get("predefined_answer_hash", ""))
    a2_ok = verify_password(ans2, sq.get("custom_answer_hash", ""))
    if not (a1_ok and a2_ok):
        return _record_recovery_failure(
            db,
            user,
            stage="security_questions_verification",
            generic_message="Security question verification failed. Please verify both answers.",
            request_id=request_id,
        )

    client = get_client()

    def _commit_restore(session):
        consumed = db.account_recovery_sessions.find_one_and_delete(
            {"_id": sess["_id"], "token_hash": old_hash, "stage": "PASSWORD_VERIFIED"},
            session=session,
        )
        if consumed is None:
            return False

        restored_user = db.users.find_one_and_update(
            {
                "_id": user["_id"],
                "is_active": False,
                "account_status": "SOFT_DELETED",
                "permanently_deleted": {"$ne": True},
            },
            {
                "$set": {
                    "is_active": True,
                    "account_status": "ACTIVE",
                    "deleted_at": None,
                    "recovery_eligible_until": None,
                    "restored_at": now,
                    "acct_recovery_failed_attempts": 0,
                    "acct_recovery_locked_until": None,
                    "updated_at": now,
                },
                "$inc": {"session_version": 1},
            },
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        if restored_user is None:
            return False

        # Restore ownership availability of non-trashed documents while keeping Trash & shares intact
        res_docs = db.documents.update_many(
            {"owner_id": user["_id"], "account_deleted_at": {"$ne": None}},
            {"$set": {"account_deleted_at": None, "updated_at": now}},
            session=session,
        )
        db.account_recovery_sessions.delete_many({"user_id": user["_id"]}, session=session)

        record_event(
            db,
            action="ACCOUNT_RESTORED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={
                "restored_documents_count": int(res_docs.modified_count),
                "shares_preserved": True,
                "audit_preserved": True,
            },
            session=session,
        )
        create_notification(
            db,
            recipient_id=user["_id"],
            notif_type="ACCOUNT_RESTORED",
            message="Your deleted TrustVault account has been successfully restored with all existing documents and sharing permissions preserved.",
            session=session,
        )
        return True

    if not run_in_transaction(client, _commit_restore):
        return None, 409, "Account could not be restored because this recovery session was already completed or expired."

    return (
        {
            "restored": True,
            "message": "Your TrustVault account has been successfully restored. Your existing documents, account information, and sharing permissions have been preserved.",
        },
        200,
        None,
    )


def cancel_account_recovery(db, *, recovery_token: str | None = None) -> dict:
    """Invalidate an active deleted-account recovery session token cleanly."""
    if db is not None and isinstance(recovery_token, str) and recovery_token.strip():
        db.account_recovery_sessions.delete_one({"token_hash": _hash_token(recovery_token.strip())})
    return {"cancelled": True}
