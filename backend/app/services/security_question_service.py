import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from pymongo import ReturnDocument

from app.database.connection import get_client, run_in_transaction
from app.services.audit_service import record_event
from app.services.auth_service import hash_password, verify_password
from app.services.notification_service import create_notification
from app.utils.validators import utc_now, validate_email, validate_password

PREDEFINED_SECURITY_QUESTIONS = [
    {"id": "q1", "question": "What is your mother's maiden name?"},
    {"id": "q2", "question": "What was your childhood best friend's name?"},
    {"id": "q3", "question": "What nickname did your family give you?"},
    {"id": "q4", "question": "What was the first memorable gift you received?"},
    {"id": "q5", "question": "Who was your favourite childhood teacher?"},
    {"id": "q6", "question": "Where did you first travel with your family?"},
    {"id": "q7", "question": "What was the name of your first pet?"},
    {"id": "q8", "question": "What was your favourite childhood memory?"},
    {"id": "q9", "question": "What was the name of your first school?"},
    {"id": "q10", "question": "What did you want to become when you grew up?"},
]

PREDEFINED_BY_ID = {item["id"]: item["question"] for item in PREDEFINED_SECURITY_QUESTIONS}
PREDEFINED_BY_NUM = {str(idx + 1): item["id"] for idx, item in enumerate(PREDEFINED_SECURITY_QUESTIONS)}

RECOVERY_MAX_ATTEMPTS = 3
RECOVERY_LOCKOUT_MINUTES = 15
VERIFICATION_MAX_ATTEMPTS = 3
VERIFICATION_LOCKOUT_MINUTES = 15
CUSTOM_QUESTION_MIN_LEN = 8
CUSTOM_QUESTION_MAX_LEN = 200


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _normalize_question_for_compare(text: str) -> str:
    return " ".join(text.strip().casefold().split()).rstrip("?.! ")


def resolve_predefined_question(raw_value) -> tuple[str | None, str | None, str | None]:
    """Resolve predefined question ID (q1..q10 or 1..10) to (id, canonical_text, error)."""
    if raw_value is None:
        return None, None, "Please select a predefined security question."
    key = str(raw_value).strip()
    if key in PREDEFINED_BY_NUM:
        key = PREDEFINED_BY_NUM[key]
    if key in PREDEFINED_BY_ID:
        return key, PREDEFINED_BY_ID[key], None
    return None, None, "Please select one valid predefined security question from the list."


def validate_custom_question(raw_question, predefined_text: str) -> tuple[str | None, str | None]:
    """Validate custom security question length, whitespace, and non-duplication."""
    if not isinstance(raw_question, str):
        return None, "Custom security question must be text."
    cleaned = " ".join(raw_question.strip().split())
    if not cleaned:
        return None, "Custom security question cannot be empty."
    if len(cleaned) < CUSTOM_QUESTION_MIN_LEN or len(cleaned) > CUSTOM_QUESTION_MAX_LEN:
        return (
            None,
            f"Custom security question must be between {CUSTOM_QUESTION_MIN_LEN} and {CUSTOM_QUESTION_MAX_LEN} characters.",
        )
    norm_custom = _normalize_question_for_compare(cleaned)
    if norm_custom == _normalize_question_for_compare(predefined_text) or any(
        norm_custom == _normalize_question_for_compare(q["question"]) for q in PREDEFINED_SECURITY_QUESTIONS
    ):
        return None, "Custom security question cannot duplicate a predefined security question."
    return cleaned, None


def normalize_security_answer(raw_answer) -> tuple[str | None, str | None]:
    """Trim whitespace, collapse inner spacing, and normalize case before bcrypt hashing/checking."""
    if not isinstance(raw_answer, str):
        return None, "Security answer must be a string."
    cleaned = " ".join(raw_answer.strip().split()).casefold()
    if not cleaned:
        return None, "Security answer is required."
    if len(cleaned) > 200:
        return None, "Security answer must be under 200 characters."
    return cleaned, None


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def is_v2_configured(user: dict) -> bool:
    sq = user.get("security_questions")
    return bool(
        isinstance(sq, dict)
        and sq.get("schema_version") == 2
        and sq.get("predefined_id") in PREDEFINED_BY_ID
        and sq.get("predefined_answer_hash")
        and sq.get("custom_question")
        and sq.get("custom_answer_hash")
    )


def needs_migration(user: dict) -> bool:
    sq = user.get("security_questions")
    return bool(sq and not is_v2_configured(user))


def get_security_question_status(user: dict) -> dict:
    sq = user.get("security_questions")
    if is_v2_configured(user):
        return {
            "configured": True,
            "migration_required": False,
            "predefined_id": sq["predefined_id"],
            "predefined_question": sq["predefined_question"],
            "custom_question": sq["custom_question"],
        }
    return {
        "configured": False,
        "migration_required": needs_migration(user),
        "predefined_id": None,
        "predefined_question": None,
        "custom_question": None,
    }


def setup_security_questions(
    db,
    *,
    user: dict,
    predefined_id_raw,
    predefined_answer_raw,
    custom_question_raw,
    custom_answer_raw,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Initial v2 security-question setup (or controlled migration from legacy 2-predefined schema)."""
    if is_v2_configured(user):
        return None, 409, "Security questions are already configured. Use Manage Security Questions to update them."

    pre_id, pre_text, pre_err = resolve_predefined_question(predefined_id_raw)
    if pre_err:
        return None, 400, pre_err

    clean_pre_ans, ans1_err = normalize_security_answer(predefined_answer_raw)
    if ans1_err:
        return None, 400, f"Predefined security answer: {ans1_err}"

    clean_custom_q, cq_err = validate_custom_question(custom_question_raw, pre_text)
    if cq_err:
        return None, 400, cq_err

    clean_custom_ans, ans2_err = normalize_security_answer(custom_answer_raw)
    if ans2_err:
        return None, 400, f"Custom security answer: {ans2_err}"

    now = utc_now()
    was_migration = needs_migration(user)
    sq_doc = {
        "schema_version": 2,
        "predefined_id": pre_id,
        "predefined_question": pre_text,
        "predefined_answer_hash": hash_password(clean_pre_ans),
        "custom_question": clean_custom_q,
        "custom_answer_hash": hash_password(clean_custom_ans),
        "configured_at": now,
        "updated_at": now,
    }

    client = get_client()

    def _commit(session):
        db.users.update_one(
            {"_id": user["_id"]},
            {"$set": {"security_questions": sq_doc, "updated_at": now}},
            session=session,
        )
        record_event(
            db,
            action="SECURITY_QUESTIONS_CONFIGURED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"predefined_id": pre_id, "migrated_from_legacy": was_migration},
            session=session,
        )
        create_notification(
            db,
            recipient_id=user["_id"],
            notif_type="SECURITY_QUESTIONS_CONFIGURED",
            message="Your two TrustVault security questions were configured.",
            session=session,
        )

    run_in_transaction(client, _commit)
    updated_user = db.users.find_one({"_id": user["_id"]})
    return get_security_question_status(updated_user), 200, None


def verify_configured_security_answers(
    user: dict,
    *,
    predefined_answer_raw: str,
    custom_answer_raw: str,
) -> tuple[bool, int, str | None]:
    """Verify both configured security-question answers against stored bcrypt hashes."""
    if not is_v2_configured(user):
        return False, 400, "Security questions are not configured."
    ans1, err1 = normalize_security_answer(predefined_answer_raw)
    ans2, err2 = normalize_security_answer(custom_answer_raw)
    if err1 or err2:
        return False, 400, "Both security question answers are required."
    sq = user["security_questions"]
    a1_ok = verify_password(ans1, sq.get("predefined_answer_hash", ""))
    a2_ok = verify_password(ans2, sq.get("custom_answer_hash", ""))
    if not (a1_ok and a2_ok):
        return False, 403, "One or both security answers are incorrect."
    return True, 200, None


def _check_account_verification_lockout(
    db,
    user: dict,
    *,
    operation: str,
    request_id: str | None = None,
) -> tuple[bool, int, str | None]:
    """Enforce account-level 15-minute lockout across browsers/IPs for credential verification."""
    if db is None:
        return True, 200, None
    live = db.users.find_one(
        {"_id": user["_id"]},
        {"verification_locked_until": 1, "verification_failed_attempts": 1},
    )
    if live is None:
        return False, 401, "Authentication required."

    now = utc_now()
    locked_until = _ensure_utc(live.get("verification_locked_until"))
    if locked_until and locked_until > now:
        remaining = max(1, int((locked_until - now).total_seconds()))
        record_event(
            db,
            action="ACCESS_DENIED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"operation": operation, "reason": "account_verification_locked", "retry_after_seconds": remaining},
        )
        return (
            False,
            429,
            f"Too many failed verification attempts. Verification is locked for {VERIFICATION_LOCKOUT_MINUTES} minutes.",
        )

    if locked_until and locked_until <= now:
        db.users.update_one(
            {"_id": user["_id"]},
            {"$set": {"verification_failed_attempts": 0, "verification_locked_until": None}},
        )
    return True, 200, None


def _record_account_verification_failure(
    db,
    user: dict,
    *,
    operation: str,
    default_error: str,
    request_id: str | None = None,
) -> tuple[bool, int, str]:
    """Atomically increment per-account verification failures and lock at threshold."""
    if db is None:
        return False, 403, default_error
    now = utc_now()
    updated = db.users.find_one_and_update(
        {"_id": user["_id"]},
        {"$inc": {"verification_failed_attempts": 1}, "$set": {"updated_at": now}},
        return_document=ReturnDocument.AFTER,
    )
    attempts = int((updated or {}).get("verification_failed_attempts", 1))
    if attempts >= VERIFICATION_MAX_ATTEMPTS:
        lock_until = now + timedelta(minutes=VERIFICATION_LOCKOUT_MINUTES)
        db.users.update_one(
            {"_id": user["_id"]},
            {"$set": {"verification_locked_until": lock_until, "updated_at": now}},
        )
        record_event(
            db,
            action="ACCESS_DENIED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={
                "operation": operation,
                "reason": "account_verification_locked",
                "failed_attempts": attempts,
                "lockout_minutes": VERIFICATION_LOCKOUT_MINUTES,
            },
        )
        return (
            False,
            429,
            f"Too many failed verification attempts. Security verification is locked for {VERIFICATION_LOCKOUT_MINUTES} minutes.",
        )

    remaining = VERIFICATION_MAX_ATTEMPTS - attempts
    record_event(
        db,
        action="ACCESS_DENIED",
        outcome="DENIED",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        target_user_id=user["_id"],
        request_id=request_id,
        details={"operation": operation, "reason": "invalid_verification_credentials", "attempt_number": attempts},
    )
    return False, 403, f"{default_error} {remaining} attempt(s) remaining before temporary lockout."


def _clear_account_verification_lockout(db, user_id) -> None:
    if db is None:
        return
    db.users.update_one(
        {"_id": user_id},
        {"$set": {"verification_failed_attempts": 0, "verification_locked_until": None}},
    )


def verify_existing_manage_credentials(
    user: dict,
    *,
    current_password: str,
    predefined_answer_raw: str,
    custom_answer_raw: str,
    db=None,
    operation: str = "verify_manage_security_questions",
    request_id: str | None = None,
) -> tuple[bool, int, str | None]:
    """Verify current password + existing predefined & custom answers with account-level lockout."""
    if not is_v2_configured(user):
        return False, 400, "Please complete initial security question setup first."

    ok_lock, lock_code, lock_err = _check_account_verification_lockout(
        db, user, operation=operation, request_id=request_id
    )
    if not ok_lock:
        return False, lock_code, lock_err

    if not isinstance(current_password, str) or not current_password:
        return False, 400, "Current password and both security answers are required."

    ans1, err1 = normalize_security_answer(predefined_answer_raw)
    ans2, err2 = normalize_security_answer(custom_answer_raw)
    if err1 or err2:
        return False, 400, "Current password and both security answers are required."

    sq = user["security_questions"]
    pw_ok = verify_password(current_password, user.get("password_hash", ""))
    a1_ok = verify_password(ans1, sq.get("predefined_answer_hash", ""))
    a2_ok = verify_password(ans2, sq.get("custom_answer_hash", ""))

    if not (pw_ok and a1_ok and a2_ok):
        return _record_account_verification_failure(
            db,
            user,
            operation=operation,
            default_error="Verification failed. Current password or security answers are incorrect.",
            request_id=request_id,
        )
    _clear_account_verification_lockout(db, user["_id"])
    return True, 200, None


def update_security_questions(
    db,
    *,
    user: dict,
    predefined_id_raw,
    predefined_answer_raw,
    custom_question_raw,
    custom_answer_raw,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Update predefined, custom, or both security questions with freshly hashed answers."""
    if not is_v2_configured(user):
        return None, 400, "Please complete initial security question setup first."

    existing_sq = user["security_questions"]
    target_pre_id = existing_sq["predefined_id"] if predefined_id_raw in (None, "") else predefined_id_raw
    pre_id, pre_text, pre_err = resolve_predefined_question(target_pre_id)
    if pre_err:
        return None, 400, pre_err

    target_custom_q = existing_sq["custom_question"] if custom_question_raw is None else custom_question_raw
    clean_custom_q, cq_err = validate_custom_question(target_custom_q, pre_text)
    if cq_err:
        return None, 400, cq_err

    clean_pre_ans, ans1_err = normalize_security_answer(predefined_answer_raw)
    if ans1_err:
        return None, 400, f"Predefined security answer: {ans1_err}"

    clean_custom_ans, ans2_err = normalize_security_answer(custom_answer_raw)
    if ans2_err:
        return None, 400, f"Custom security answer: {ans2_err}"

    now = utc_now()
    new_sq = {
        "schema_version": 2,
        "predefined_id": pre_id,
        "predefined_question": pre_text,
        "predefined_answer_hash": hash_password(clean_pre_ans),
        "custom_question": clean_custom_q,
        "custom_answer_hash": hash_password(clean_custom_ans),
        "configured_at": existing_sq.get("configured_at") or now,
        "updated_at": now,
    }

    client = get_client()

    def _commit(session):
        db.users.update_one(
            {"_id": user["_id"]},
            {"$set": {"security_questions": new_sq, "updated_at": now}},
            session=session,
        )
        pre_changed = pre_id != existing_sq.get("predefined_id")
        custom_changed = clean_custom_q != existing_sq.get("custom_question")
        record_event(
            db,
            action="SECURITY_QUESTIONS_UPDATED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={
                "predefined_changed": pre_changed,
                "custom_changed": custom_changed,
            },
            session=session,
        )
        if pre_changed and custom_changed:
            sq_msg = "Both your predefined and custom security questions were updated."
        elif pre_changed:
            sq_msg = "Your predefined security question was changed."
        elif custom_changed:
            sq_msg = "Your custom security question was changed."
        else:
            sq_msg = "Your security questions were successfully updated."
        create_notification(
            db,
            recipient_id=user["_id"],
            notif_type="SECURITY_QUESTIONS_UPDATED",
            message=sq_msg,
            session=session,
        )

    run_in_transaction(client, _commit)
    updated_user = db.users.find_one({"_id": user["_id"]})
    return get_security_question_status(updated_user), 200, None


def verify_current_password_for_change(
    user: dict,
    *,
    current_password: str,
    db=None,
    request_id: str | None = None,
) -> tuple[bool, int, str | None]:
    """Verify authenticated user's current password for Step 1 of Update Password with lockout."""
    if not is_v2_configured(user):
        return False, 400, "Please configure your security questions before updating your password."

    ok_lock, lock_code, lock_err = _check_account_verification_lockout(
        db, user, operation="change_password_verify_password", request_id=request_id
    )
    if not ok_lock:
        return False, lock_code, lock_err

    if not isinstance(current_password, str) or not current_password:
        return False, 400, "Current password is required."
    if not verify_password(current_password, user.get("password_hash", "")):
        return _record_account_verification_failure(
            db,
            user,
            operation="change_password_verify_password",
            default_error="Current password is incorrect.",
            request_id=request_id,
        )
    _clear_account_verification_lockout(db, user["_id"])
    return True, 200, None


def verify_security_answers_for_change(
    user: dict,
    *,
    predefined_answer_raw: str,
    custom_answer_raw: str,
    db=None,
    request_id: str | None = None,
) -> tuple[bool, int, str | None]:
    """Verify both configured security answers for Step 2 of Update Password with lockout."""
    if not is_v2_configured(user):
        return False, 400, "Please configure your security questions before updating your password."

    ok_lock, lock_code, lock_err = _check_account_verification_lockout(
        db, user, operation="change_password_verify_answers", request_id=request_id
    )
    if not ok_lock:
        return False, lock_code, lock_err

    ok_ans, ans_code, ans_err = verify_configured_security_answers(
        user,
        predefined_answer_raw=predefined_answer_raw,
        custom_answer_raw=custom_answer_raw,
    )
    if not ok_ans:
        if ans_code == 400:
            return False, 400, ans_err
        return _record_account_verification_failure(
            db,
            user,
            operation="change_password_verify_answers",
            default_error="One or both security answers are incorrect.",
            request_id=request_id,
        )
    _clear_account_verification_lockout(db, user["_id"])
    return True, 200, None


def change_password_with_security_questions(
    db,
    *,
    user: dict,
    current_password: str,
    predefined_answer_raw: str,
    custom_answer_raw: str,
    new_password: str,
    confirm_password: str | None = None,
    request_id: str | None = None,
) -> tuple[bool, int, str, int | None]:
    """Change authenticated user's password after verifying password + BOTH security answers."""
    record_event(
        db,
        action="PASSWORD_CHANGE_ATTEMPTED",
        outcome="SUCCESS",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        target_user_id=user["_id"],
        request_id=request_id,
    )

    if not is_v2_configured(user):
        record_event(
            db,
            action="PASSWORD_CHANGE_FAILED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"reason": "security_questions_not_configured"},
        )
        return False, 400, "Please configure your security questions before changing your password.", None

    if confirm_password is not None and new_password != confirm_password:
        record_event(
            db,
            action="PASSWORD_CHANGE_FAILED",
            outcome="FAILURE",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"reason": "password_confirmation_mismatch"},
        )
        return False, 400, "New passwords do not match.", None

    pw_err = validate_password(new_password)
    if pw_err:
        record_event(
            db,
            action="PASSWORD_CHANGE_FAILED",
            outcome="FAILURE",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"reason": "password_policy_failed"},
        )
        return False, 400, pw_err, None

    ok, v_code, v_err = verify_existing_manage_credentials(
        user,
        current_password=current_password,
        predefined_answer_raw=predefined_answer_raw,
        custom_answer_raw=custom_answer_raw,
        db=db,
        operation="change_password",
        request_id=request_id,
    )
    if not ok:
        record_event(
            db,
            action="PASSWORD_CHANGE_FAILED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"reason": "invalid_credentials_or_security_answers"},
        )
        return False, v_code, v_err or "Verification failed. Check your current password and security answers.", None

    now = utc_now()
    new_hash = hash_password(new_password)
    client = get_client()

    def _commit(session):
        updated = db.users.find_one_and_update(
            {"_id": user["_id"]},
            {
                "$set": {"password_hash": new_hash, "password_updated_at": now, "updated_at": now},
                "$inc": {"session_version": 1},
            },
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        record_event(
            db,
            action="PASSWORD_CHANGED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"other_sessions_invalidated": True, "current_session_preserved": True},
            session=session,
        )
        create_notification(
            db,
            recipient_id=user["_id"],
            notif_type="PASSWORD_CHANGED",
            message="Your TrustVault password was successfully updated and all other active sessions were signed out.",
            session=session,
        )
        return int((updated or {}).get("session_version", int(user.get("session_version", 1)) + 1))

    new_version = run_in_transaction(client, _commit)
    return True, 200, "Your password has been updated successfully.", new_version


def start_forgot_password_recovery(db, *, email_raw: str) -> tuple[dict, int, str | None]:
    """
    Look up account by email for security-question recovery.
    Does not confirm unknown emails. Preserves any active 15-minute lockout across retries.
    """
    clean_email, email_err = validate_email(email_raw)
    if email_err:
        return {}, 400, email_err

    user = db.users.find_one({"email": clean_email})
    generic_msg = "If this account is eligible for recovery, please answer both configured security questions."
    if user is None or user.get("role") == "super_admin" or not user.get("is_active", False) or not is_v2_configured(user):
        return {"eligible": False, "questions": None, "message": generic_msg}, 200, None

    now = utc_now()
    locked_until = _ensure_utc(user.get("recovery_locked_until"))
    if locked_until and locked_until > now:
        remaining = max(1, int((locked_until - now).total_seconds()))
        return (
            {
                "eligible": False,
                "locked": True,
                "retry_after_seconds": remaining,
                "questions": None,
            },
            429,
            "Password recovery is temporarily locked for 15 minutes after 3 incorrect security answer attempts.",
        )

    challenge_id = secrets.token_urlsafe(24)
    challenge_hash = _hash_token(challenge_id)
    db.users.update_one(
        {"_id": user["_id"]},
        {
            "$set": {
                "recovery_challenge_hash": challenge_hash,
                "recovery_challenge_expires_at": now + timedelta(minutes=10),
                "updated_at": now,
            }
        },
    )

    sq = user["security_questions"]
    return (
        {
            "eligible": True,
            "locked": False,
            "challenge_id": challenge_id,
            "questions": {
                "predefined_question": sq["predefined_question"],
                "custom_question": sq["custom_question"],
            },
            "message": generic_msg,
        },
        200,
        None,
    )


def verify_recovery_security_answers(
    db,
    *,
    email_raw: str,
    predefined_answer_raw: str,
    custom_answer_raw: str,
    challenge_id: str | None = None,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Verify both configured security answers for forgot-password recovery.
    Enforces a strict backend 3-strike, 15-minute lockout across sessions/browsers.
    """
    clean_email, email_err = validate_email(email_raw)
    if email_err:
        return None, 400, email_err

    ans1, err1 = normalize_security_answer(predefined_answer_raw)
    ans2, err2 = normalize_security_answer(custom_answer_raw)
    if err1 or err2:
        return None, 400, "Both security question answers are required."

    user = db.users.find_one({"email": clean_email})
    if user is None or user.get("role") == "super_admin" or not user.get("is_active", False) or not is_v2_configured(user):
        return None, 403, "Unable to verify security answers."

    now = utc_now()
    locked_until = _ensure_utc(user.get("recovery_locked_until"))
    if locked_until and locked_until > now:
        remaining = max(1, int((locked_until - now).total_seconds()))
        return (
            {"locked": True, "retry_after_seconds": remaining},
            429,
            "Password recovery is locked for 15 minutes due to 3 consecutive failed attempts.",
        )

    # Clear expired lockout window cleanly before counting new attempt
    if locked_until and locked_until <= now:
        db.users.update_one(
            {"_id": user["_id"]},
            {"$set": {"recovery_failed_attempts": 0, "recovery_locked_until": None}},
        )

    if challenge_id is not None:
        stored_challenge_hash = user.get("recovery_challenge_hash") or ""
        challenge_exp = _ensure_utc(user.get("recovery_challenge_expires_at"))
        if (
            not isinstance(challenge_id, str)
            or not challenge_id.strip()
            or not stored_challenge_hash
            or not challenge_exp
            or challenge_exp <= now
            or not hmac.compare_digest(_hash_token(challenge_id.strip()), stored_challenge_hash)
        ):
            return None, 403, "Recovery session was cancelled or expired. Please start again."

    sq = user["security_questions"]
    a1_ok = verify_password(ans1, sq.get("predefined_answer_hash", ""))
    a2_ok = verify_password(ans2, sq.get("custom_answer_hash", ""))

    if not (a1_ok and a2_ok):
        updated = db.users.find_one_and_update(
            {"_id": user["_id"]},
            {"$inc": {"recovery_failed_attempts": 1}, "$set": {"updated_at": now}},
            return_document=ReturnDocument.AFTER,
        )
        attempts = int(updated.get("recovery_failed_attempts", 1))
        record_event(
            db,
            action="PASSWORD_RESET_FAILED",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"attempt_number": attempts},
        )

        if attempts >= RECOVERY_MAX_ATTEMPTS:
            lock_until = now + timedelta(minutes=RECOVERY_LOCKOUT_MINUTES)
            db.users.update_one(
                {"_id": user["_id"]},
                {
                    "$set": {
                        "recovery_locked_until": lock_until,
                        "recovery_verified": False,
                        "recovery_reset_token_hash": None,
                        "recovery_reset_expires_at": None,
                        "recovery_challenge_hash": None,
                        "recovery_challenge_expires_at": None,
                    }
                },
            )
            record_event(
                db,
                action="PASSWORD_RECOVERY_LOCKED",
                outcome="DENIED",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                target_user_id=user["_id"],
                request_id=request_id,
                details={"lockout_minutes": RECOVERY_LOCKOUT_MINUTES, "failed_attempts": attempts},
            )
            create_notification(
                db,
                recipient_id=user["_id"],
                notif_type="PASSWORD_RECOVERY_LOCKED",
                message="Security alert: Password recovery was locked for 15 minutes after 3 failed security answer attempts.",
            )
            return (
                {"locked": True, "retry_after_seconds": RECOVERY_LOCKOUT_MINUTES * 60},
                429,
                "Maximum security-answer attempts exceeded. Password recovery is locked for 15 minutes.",
            )

        remaining_attempts = RECOVERY_MAX_ATTEMPTS - attempts
        return (
            {"locked": False, "attempts_remaining": remaining_attempts},
            403,
            f"Incorrect security answers. {remaining_attempts} attempt(s) remaining before temporary lockout.",
        )

    reset_token = secrets.token_urlsafe(32)
    token_hash = _hash_token(reset_token)
    expires_at = now + timedelta(minutes=10)
    db.users.update_one(
        {"_id": user["_id"]},
        {
            "$set": {
                "recovery_failed_attempts": 0,
                "recovery_locked_until": None,
                "recovery_verified": True,
                "recovery_reset_token_hash": token_hash,
                "recovery_reset_expires_at": expires_at,
                "recovery_challenge_hash": None,
                "recovery_challenge_expires_at": None,
                "updated_at": now,
            }
        },
    )
    return {"verified": True, "reset_token": reset_token}, 200, None


def complete_forgot_password_reset(
    db,
    *,
    email_raw: str,
    reset_token: str,
    new_password: str,
    confirm_password: str | None = None,
    request_id: str | None = None,
) -> tuple[bool, int, str]:
    """Complete password reset using an active verified recovery token; invalidates sessions & transaction."""
    clean_email, email_err = validate_email(email_raw)
    if email_err:
        return False, 400, email_err

    if not isinstance(reset_token, str) or not reset_token.strip():
        return False, 400, "Valid recovery verification is required."

    if confirm_password is not None and new_password != confirm_password:
        return False, 400, "Passwords do not match."

    pw_err = validate_password(new_password)
    if pw_err:
        return False, 400, pw_err

    user = db.users.find_one({"email": clean_email})
    if user is None or user.get("role") == "super_admin" or not user.get("is_active", False):
        return False, 403, "Invalid or expired recovery session."

    now = utc_now()
    locked_until = _ensure_utc(user.get("recovery_locked_until"))
    if locked_until and locked_until > now:
        return False, 429, "Password recovery is locked for 15 minutes."

    stored_hash = user.get("recovery_reset_token_hash") or ""
    expires_at = _ensure_utc(user.get("recovery_reset_expires_at"))
    if (
        not user.get("recovery_verified")
        or not stored_hash
        or not expires_at
        or expires_at <= now
        or not hmac.compare_digest(_hash_token(reset_token.strip()), stored_hash)
    ):
        return False, 403, "Recovery verification has expired or is invalid. Please start again."

    new_pw_hash = hash_password(new_password)
    client = get_client()

    def _commit(session):
        updated = db.users.find_one_and_update(
            {
                "_id": user["_id"],
                "recovery_verified": True,
                "recovery_reset_token_hash": stored_hash,
            },
            {
                "$set": {
                    "password_hash": new_pw_hash,
                    "password_updated_at": now,
                    "updated_at": now,
                    "recovery_verified": False,
                    "recovery_reset_token_hash": None,
                    "recovery_reset_expires_at": None,
                    "recovery_challenge_hash": None,
                    "recovery_challenge_expires_at": None,
                    "recovery_failed_attempts": 0,
                    "recovery_locked_until": None,
                },
                "$inc": {"session_version": 1},
            },
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        if updated is None:
            return False

        record_event(
            db,
            action="PASSWORD_RESET_COMPLETED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            target_user_id=user["_id"],
            request_id=request_id,
            details={"sessions_invalidated": True},
            session=session,
        )
        create_notification(
            db,
            recipient_id=user["_id"],
            notif_type="PASSWORD_RESET_COMPLETED",
            message="Your TrustVault password was reset and all previous sessions were signed out.",
            session=session,
        )
        return True

    ok = run_in_transaction(client, _commit)
    if not ok:
        return False, 403, "Recovery session already used or expired."
    return True, 200, "Your password has been reset successfully. Please sign in using your new password."


def cancel_forgot_password_recovery(
    db,
    *,
    email_raw: str | None = None,
    reset_token: str | None = None,
    challenge_id: str | None = None,
) -> dict:
    """
    Invalidate active forgot-password verification/challenge tokens on backend cancellation.
    Preserves any active lockout/attempt counters and never discloses unregistered emails.
    """
    now = utc_now()
    query = None
    if isinstance(email_raw, str) and email_raw.strip():
        clean_email, email_err = validate_email(email_raw)
        if not email_err and clean_email:
            query = {"email": clean_email}
    if query is None and isinstance(reset_token, str) and reset_token.strip():
        query = {"recovery_reset_token_hash": _hash_token(reset_token.strip())}
    if query is None and isinstance(challenge_id, str) and challenge_id.strip():
        query = {"recovery_challenge_hash": _hash_token(challenge_id.strip())}

    if query is not None:
        db.users.update_one(
            query,
            {
                "$set": {
                    "recovery_verified": False,
                    "recovery_reset_token_hash": None,
                    "recovery_reset_expires_at": None,
                    "recovery_challenge_hash": None,
                    "recovery_challenge_expires_at": None,
                    "updated_at": now,
                }
            },
        )
    return {"cancelled": True}
