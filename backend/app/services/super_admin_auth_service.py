import hmac
import secrets
from datetime import timedelta
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.services.audit_service import record_event
from app.services.auth_service import _DUMMY_HASH, create_user, hash_password, verify_password
from app.services.notification_service import create_notification
from app.services.security_question_service import _ensure_utc, _hash_token, normalize_security_answer
from app.utils.validators import iso_utc, utc_now, validate_email

SUPER_ADMIN_SECURITY_QUESTIONS = [
    {"id": "saq1", "question": "What was the name of the first organization where you held a professional role?"},
    {"id": "saq2", "question": "What was the title of the first technical project you independently completed?"},
    {"id": "saq3", "question": "What was the name of the first professional certification you earned?"},
    {"id": "saq4", "question": "What was the first programming language you used in a completed project?"},
    {"id": "saq5", "question": "What was the name of the first technical institution or training program you completed?"},
    {"id": "saq6", "question": "What was the title of your first published technical work?"},
    {"id": "saq7", "question": "What was the name of the first software development tool you used professionally?"},
    {"id": "saq8", "question": "What was the name of the first technical competition or hackathon you participated in?"},
    {"id": "saq9", "question": "What was the title of the first application you developed independently?"},
    {"id": "saq10", "question": "What was the name of the first professional technology event you attended?"},
]

SA_QUESTIONS_BY_ID = {item["id"]: item["question"] for item in SUPER_ADMIN_SECURITY_QUESTIONS}
SA_AUTH_TOKEN_MINUTES = 10
SA_MAX_ATTEMPTS = 3
SA_LOCKOUT_MINUTES = 15


def resolve_super_admin_question(raw_id) -> tuple[str | None, str | None]:
    if not isinstance(raw_id, str):
        return None, None
    key = raw_id.strip()
    if key in SA_QUESTIONS_BY_ID:
        return key, SA_QUESTIONS_BY_ID[key]
    return None, None


def is_super_admin_sq_configured(user: dict | None) -> bool:
    if not user or user.get("role") != "super_admin":
        return False
    sq = user.get("super_admin_sq")
    return bool(
        isinstance(sq, dict)
        and sq.get("schema_version") == 2
        and sq.get("q1_id") in SA_QUESTIONS_BY_ID
        and sq.get("q2_id") in SA_QUESTIONS_BY_ID
        and sq.get("q1_id") != sq.get("q2_id")
        and sq.get("a1_hash")
        and sq.get("a2_hash")
    )


def provision_super_admin(
    db,
    *,
    full_name: str,
    email: str,
    password: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Create the SINGLE Super Admin account once.
    Permanently locks initialization via `db.system_config` and `uq_single_super_admin`.
    Rejects any repeated or unauthorized bootstrap attempt.
    """
    if db is None:
        return None, 503, "Database unavailable."

    lock_doc = db.system_config.find_one({"_id": "super_admin_bootstrap"})
    if lock_doc and lock_doc.get("initialized"):
        return None, 403, "Super Admin has already been provisioned and bootstrap is permanently disabled."

    if db.users.find_one({"role": "super_admin"}, {"_id": 1}) is not None:
        db.system_config.update_one(
            {"_id": "super_admin_bootstrap"},
            {"$set": {"initialized": True, "completed_at": utc_now()}},
            upsert=True,
        )
        return None, 403, "Super Admin account already exists."

    user_doc, create_err, status_code = create_user(
        db,
        full_name=full_name or "TrustVault Super Admin",
        email=email,
        password=password,
        role="super_admin",
    )
    if create_err:
        return None, status_code, create_err

    now = utc_now()
    try:
        db.system_config.update_one(
            {"_id": "super_admin_bootstrap"},
            {"$set": {"initialized": True, "completed_at": now, "super_admin_id": str(user_doc["_id"])}},
            upsert=True,
        )
    except DuplicateKeyError:
        pass

    record_event(
        db,
        action="ADMIN_PROVISIONED",
        outcome="SUCCESS",
        actor_id=user_doc["_id"],
        actor_role="super_admin",
        target_user_id=user_doc["_id"],
        request_id=request_id,
        details={"email": user_doc["email"], "single_super_admin_locked": True},
    )
    return user_doc, 201, None


def maybe_provision_super_admin_from_env(app) -> None:
    """Safely provision the single Super Admin at startup if env credentials are configured and uninitialized."""
    email = (app.config.get("SUPER_ADMIN_EMAIL") or "").strip()
    password = app.config.get("SUPER_ADMIN_PASSWORD") or ""
    name = (app.config.get("SUPER_ADMIN_NAME") or "TrustVault Super Admin").strip()
    if not email or not password:
        return

    db = app.extensions.get("mongo_db")
    if db is None:
        return
    if db.system_config.find_one({"_id": "super_admin_bootstrap", "initialized": True}):
        return
    if db.users.find_one({"role": "super_admin"}, {"_id": 1}):
        return

    user_doc, _, err = provision_super_admin(db, full_name=name, email=email, password=password)
    if err:
        app.logger.warning("Super Admin environment provisioning skipped: %s", err)
    elif user_doc:
        app.logger.info("Provisioned single Super Admin account: %s", user_doc["email"])


def _check_sa_lockout(db, user: dict, *, now) -> tuple[bool, int, str | None]:
    locked_until = _ensure_utc(user.get("sa_locked_until"))
    if locked_until is None:
        return True, 200, None
    if locked_until > now:
        mins = max(1, (int((locked_until - now).total_seconds()) + 59) // 60)
        return (
            False,
            429,
            f"Super Admin authentication is temporarily locked after repeated failures. Try again in {mins} minute(s).",
        )
    db.users.update_one(
        {"_id": user["_id"]},
        {"$set": {"sa_failed_attempts": 0, "sa_locked_until": None}},
    )
    return True, 200, None


def _record_sa_auth_failure(
    db,
    user: dict,
    *,
    action: str,
    stage: str,
    generic_msg: str,
    request_id: str | None = None,
) -> tuple[dict, int, str]:
    now = utc_now()
    updated = db.users.find_one_and_update(
        {"_id": user["_id"]},
        {"$inc": {"sa_failed_attempts": 1}, "$set": {"updated_at": now}},
        return_document=ReturnDocument.AFTER,
    )
    attempts = int((updated or {}).get("sa_failed_attempts", 1))
    locked = attempts >= SA_MAX_ATTEMPTS
    if locked:
        lock_until = now + timedelta(minutes=SA_LOCKOUT_MINUTES)
        db.users.update_one(
            {"_id": user["_id"]},
            {"$set": {"sa_locked_until": lock_until, "updated_at": now}},
        )
        db.super_admin_auth_sessions.delete_many({"user_id": user["_id"]})
        # Log a security incident & admin alert automatically on repeated Super Admin auth failure
        db.security_incidents.insert_one(
            {
                "title": "Repeated failed Super Admin login attempts",
                "severity": "high",
                "category": "super_admin_auth_lockout",
                "description": f"Super Admin authentication was locked for {SA_LOCKOUT_MINUTES} minutes after {attempts} failed attempts at stage '{stage}'.",
                "related_user_id": user["_id"],
                "status": "Open",
                "notes": [],
                "created_at": now,
                "updated_at": now,
            }
        )
        create_notification(
            db,
            recipient_id=user["_id"],
            notif_type="NEW_LOGIN_DETECTED",
            title="Super Admin authentication locked",
            category="Security Alerts",
            message=f"Repeated failed Super Admin verification attempts at stage '{stage}' triggered a {SA_LOCKOUT_MINUTES}-minute lockout.",
        )

    record_event(
        db,
        action=action,
        outcome="DENIED",
        actor_id=user["_id"],
        actor_role="super_admin",
        target_user_id=user["_id"],
        request_id=request_id,
        details={"stage": stage, "attempt_number": attempts, "locked": locked},
    )
    if locked:
        return (
            {"locked": True, "retry_after_seconds": SA_LOCKOUT_MINUTES * 60},
            429,
            f"Maximum Super Admin attempts exceeded. Locked for {SA_LOCKOUT_MINUTES} minutes.",
        )
    return (
        {"locked": False, "attempts_remaining": SA_MAX_ATTEMPTS - attempts},
        403,
        generic_msg,
    )


def _load_sa_challenge(db, raw_token: str | None, *, expected_stage: str, now):
    if not isinstance(raw_token, str) or not raw_token.strip():
        return None, None
    token_hash = _hash_token(raw_token.strip())
    sess = db.super_admin_auth_sessions.find_one({"token_hash": token_hash})
    if sess is None:
        return None, None
    exp = _ensure_utc(sess.get("expires_at"))
    if exp is None or exp <= now or sess.get("stage") != expected_stage:
        return None, token_hash
    return sess, token_hash


def verify_super_admin_email(
    db,
    *,
    email_raw: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Step 1: Verify email belongs to the single provisioned active super_admin."""
    clean_email, email_err = validate_email(email_raw)
    if email_err:
        return None, 400, "Please enter a valid email address."

    now = utc_now()
    sa = db.users.find_one({"email": clean_email, "role": "super_admin", "is_active": True})
    if sa is None:
        # Clean non-enumerating failure; match work minimally & record security failure
        sa_any = db.users.find_one({"role": "super_admin"}, {"_id": 1})
        record_event(
            db,
            action="ADMIN_AUTH_FAILURE",
            outcome="DENIED",
            actor_id=sa_any["_id"] if sa_any else None,
            actor_role="super_admin",
            request_id=request_id,
            details={"stage": "email_verify", "reason": "unrecognized_admin_email"},
        )
        return None, 403, "Super Admin verification failed. Please check your credentials."

    ok_lock, lock_code, lock_err = _check_sa_lockout(db, sa, now=now)
    if not ok_lock:
        return {"locked": True}, lock_code, lock_err

    raw_token = secrets.token_urlsafe(32)
    token_hash = _hash_token(raw_token)
    db.super_admin_auth_sessions.delete_many({"user_id": sa["_id"], "expires_at": {"$lte": now}})
    db.super_admin_auth_sessions.insert_one(
        {
            "token_hash": token_hash,
            "user_id": sa["_id"],
            "stage": "EMAIL_VERIFIED",
            "created_at": now,
            "expires_at": now + timedelta(minutes=SA_AUTH_TOKEN_MINUTES),
        }
    )

    record_event(
        db,
        action="ADMIN_AUTH_EMAIL_VERIFIED",
        outcome="SUCCESS",
        actor_id=sa["_id"],
        actor_role="super_admin",
        request_id=request_id,
    )
    return {"auth_token": raw_token, "expires_in_seconds": SA_AUTH_TOKEN_MINUTES * 60}, 200, None


def verify_super_admin_password(
    db,
    *,
    auth_token: str,
    password: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Step 2: Verify Super Admin password hash and rotate challenge into SQ setup or SQ verify."""
    if not isinstance(password, str) or not password:
        return None, 400, "Password is required."

    now = utc_now()
    sess, old_hash = _load_sa_challenge(db, auth_token, expected_stage="EMAIL_VERIFIED", now=now)
    if sess is None:
        return None, 403, "Authentication session expired or invalid. Please start again."

    sa = db.users.find_one({"_id": sess["user_id"], "role": "super_admin", "is_active": True})
    if sa is None:
        return None, 403, "Super Admin verification failed."

    ok_lock, lock_code, lock_err = _check_sa_lockout(db, sa, now=now)
    if not ok_lock:
        return {"locked": True}, lock_code, lock_err

    if not verify_password(password, sa.get("password_hash", "")):
        return _record_sa_auth_failure(
            db,
            sa,
            action="ADMIN_AUTH_FAILURE",
            stage="password_verify",
            generic_msg="Invalid Super Admin credentials.",
            request_id=request_id,
        )

    db.users.update_one(
        {"_id": sa["_id"]},
        {"$set": {"sa_failed_attempts": 0, "sa_locked_until": None, "updated_at": now}},
    )

    configured = is_super_admin_sq_configured(sa)
    next_stage = "PASSWORD_VERIFIED" if configured else "NEEDS_SQ_SETUP"
    next_token = secrets.token_urlsafe(32)
    next_hash = _hash_token(next_token)

    rotated = db.super_admin_auth_sessions.find_one_and_update(
        {"_id": sess["_id"], "token_hash": old_hash, "stage": "EMAIL_VERIFIED"},
        {
            "$set": {
                "token_hash": next_hash,
                "stage": next_stage,
                "expires_at": now + timedelta(minutes=SA_AUTH_TOKEN_MINUTES),
            }
        },
        return_document=ReturnDocument.AFTER,
    )
    if rotated is None:
        return None, 403, "Authentication session already consumed. Please start again."

    if not configured:
        return (
            {
                "needs_security_questions_setup": True,
                "step_token": next_token,
                "predefined_questions": SUPER_ADMIN_SECURITY_QUESTIONS,
            },
            200,
            None,
        )

    sq = sa["super_admin_sq"]
    return (
        {
            "needs_security_questions_setup": False,
            "step_token": next_token,
            "questions": [
                {"id": sq["q1_id"], "question": sq["q1_text"]},
                {"id": sq["q2_id"], "question": sq["q2_text"]},
            ],
        },
        200,
        None,
    )


def setup_super_admin_security_questions(
    db,
    *,
    step_token: str,
    q1_id_raw: str,
    a1_raw: str,
    q2_id_raw: str,
    a2_raw: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Mandatory first-login setup of two distinct professional security questions."""
    now = utc_now()
    sess, old_hash = _load_sa_challenge(db, step_token, expected_stage="NEEDS_SQ_SETUP", now=now)
    if sess is None:
        return None, 403, "Security question setup session invalid or expired. Please start login again."

    sa = db.users.find_one({"_id": sess["user_id"], "role": "super_admin", "is_active": True})
    if sa is None:
        return None, 403, "Super Admin account not found."
    if is_super_admin_sq_configured(sa):
        return None, 409, "Security questions are already configured."

    q1_id, q1_text = resolve_super_admin_question(q1_id_raw)
    q2_id, q2_text = resolve_super_admin_question(q2_id_raw)
    if not q1_id or not q2_id:
        return None, 400, "Please select two valid questions from the professional question bank."
    if q1_id == q2_id:
        return None, 400, "The two security questions must be different."

    ans1, err1 = normalize_security_answer(a1_raw)
    ans2, err2 = normalize_security_answer(a2_raw)
    if err1 or err2:
        return None, 400, "Both security question answers are mandatory."

    consumed = db.super_admin_auth_sessions.find_one_and_delete(
        {"_id": sess["_id"], "token_hash": old_hash, "stage": "NEEDS_SQ_SETUP"}
    )
    if consumed is None:
        return None, 403, "Setup session already used or expired."

    sq_doc = {
        "schema_version": 2,
        "q1_id": q1_id,
        "q1_text": q1_text,
        "a1_hash": hash_password(ans1),
        "q2_id": q2_id,
        "q2_text": q2_text,
        "a2_hash": hash_password(ans2),
        "configured_at": now,
        "updated_at": now,
    }
    db.users.update_one(
        {"_id": sa["_id"]},
        {
            "$set": {
                "super_admin_sq": sq_doc,
                "sa_failed_attempts": 0,
                "sa_locked_until": None,
                "last_login": now,
                "updated_at": now,
            }
        },
    )
    db.super_admin_auth_sessions.delete_many({"user_id": sa["_id"]})

    record_event(
        db,
        action="ADMIN_SQ_CONFIGURED",
        outcome="SUCCESS",
        actor_id=sa["_id"],
        actor_role="super_admin",
        target_user_id=sa["_id"],
        request_id=request_id,
        details={"q1_id": q1_id, "q2_id": q2_id},
    )
    record_event(
        db,
        action="ADMIN_LOGIN",
        outcome="SUCCESS",
        actor_id=sa["_id"],
        actor_role="super_admin",
        request_id=request_id,
        details={"first_login_setup": True},
    )
    return db.users.find_one({"_id": sa["_id"]}), 200, None


def verify_super_admin_security_questions(
    db,
    *,
    step_token: str,
    a1_raw: str,
    a2_raw: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Subsequent login Stage 3: Verify BOTH security answers before granting authenticated session."""
    now = utc_now()
    sess, old_hash = _load_sa_challenge(db, step_token, expected_stage="PASSWORD_VERIFIED", now=now)
    if sess is None:
        return None, 403, "Verification session invalid or expired. Please start login again."

    sa = db.users.find_one({"_id": sess["user_id"], "role": "super_admin", "is_active": True})
    if sa is None or not is_super_admin_sq_configured(sa):
        return None, 403, "Super Admin verification failed."

    ok_lock, lock_code, lock_err = _check_sa_lockout(db, sa, now=now)
    if not ok_lock:
        return {"locked": True}, lock_code, lock_err

    ans1, err1 = normalize_security_answer(a1_raw)
    ans2, err2 = normalize_security_answer(a2_raw)
    if err1 or err2:
        return None, 400, "Both security question answers are required."

    sq = sa["super_admin_sq"]
    a1_ok = verify_password(ans1, sq.get("a1_hash", ""))
    a2_ok = verify_password(ans2, sq.get("a2_hash", ""))
    if not (a1_ok and a2_ok):
        payload, code, msg = _record_sa_auth_failure(
            db,
            sa,
            action="ADMIN_SQ_FAILURE",
            stage="security_questions",
            generic_msg="Security question verification failed. Both answers must match.",
            request_id=request_id,
        )
        return payload, code, msg

    consumed = db.super_admin_auth_sessions.find_one_and_delete(
        {"_id": sess["_id"], "token_hash": old_hash, "stage": "PASSWORD_VERIFIED"}
    )
    if consumed is None:
        return None, 403, "Authentication token already consumed. Please start again."

    db.users.update_one(
        {"_id": sa["_id"]},
        {
            "$set": {
                "sa_failed_attempts": 0,
                "sa_locked_until": None,
                "last_login": now,
                "updated_at": now,
            }
        },
    )
    db.super_admin_auth_sessions.delete_many({"user_id": sa["_id"]})

    record_event(
        db,
        action="ADMIN_SQ_VERIFIED",
        outcome="SUCCESS",
        actor_id=sa["_id"],
        actor_role="super_admin",
        target_user_id=sa["_id"],
        request_id=request_id,
    )
    record_event(
        db,
        action="ADMIN_LOGIN",
        outcome="SUCCESS",
        actor_id=sa["_id"],
        actor_role="super_admin",
        request_id=request_id,
    )
    return db.users.find_one({"_id": sa["_id"]}), 200, None


def update_super_admin_security_questions(
    db,
    *,
    admin_user: dict,
    current_password: str,
    q1_id_raw: str,
    a1_raw: str,
    q2_id_raw: str,
    a2_raw: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Allow authenticated Super Admin to update security questions after password verification."""
    if not isinstance(current_password, str) or not current_password:
        return None, 400, "Current password is required to update security questions."
    if not verify_password(current_password, admin_user.get("password_hash", "")):
        record_event(
            db,
            action="ADMIN_SQ_FAILURE",
            outcome="DENIED",
            actor_id=admin_user["_id"],
            actor_role="super_admin",
            target_user_id=admin_user["_id"],
            request_id=request_id,
            details={"stage": "settings_update_password_check"},
        )
        return None, 403, "Current password is incorrect."

    q1_id, q1_text = resolve_super_admin_question(q1_id_raw)
    q2_id, q2_text = resolve_super_admin_question(q2_id_raw)
    if not q1_id or not q2_id:
        return None, 400, "Please select two valid questions from the question bank."
    if q1_id == q2_id:
        return None, 400, "The two security questions must be different."

    ans1, err1 = normalize_security_answer(a1_raw)
    ans2, err2 = normalize_security_answer(a2_raw)
    if err1 or err2:
        return None, 400, "Both new answers are required."

    now = utc_now()
    existing = admin_user.get("super_admin_sq") or {}
    new_sq = {
        "schema_version": 2,
        "q1_id": q1_id,
        "q1_text": q1_text,
        "a1_hash": hash_password(ans1),
        "q2_id": q2_id,
        "q2_text": q2_text,
        "a2_hash": hash_password(ans2),
        "configured_at": existing.get("configured_at") or now,
        "updated_at": now,
    }
    db.users.update_one(
        {"_id": admin_user["_id"]},
        {"$set": {"super_admin_sq": new_sq, "updated_at": now}},
    )
    db.super_admin_auth_sessions.delete_many({"user_id": admin_user["_id"]})

    record_event(
        db,
        action="ADMIN_SQ_UPDATED",
        outcome="SUCCESS",
        actor_id=admin_user["_id"],
        actor_role="super_admin",
        target_user_id=admin_user["_id"],
        request_id=request_id,
        details={"q1_id": q1_id, "q2_id": q2_id},
    )
    return (
        {
            "questions": [
                {"id": q1_id, "question": q1_text},
                {"id": q2_id, "question": q2_text},
            ],
            "updated_at": iso_utc(now),
        },
        200,
        None,
    )
