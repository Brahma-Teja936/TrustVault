import time
from flask import Blueprint, current_app, g, request, session
from flask_wtf.csrf import generate_csrf

from app.database.connection import get_db
from app.extensions import limiter
from app.middleware.authentication import login_required
from app.models.user_model import serialize_user
from app.services.audit_service import record_event
from app.services.archive_service import invalidate_user_archive_sessions
from app.services.account_recovery_service import (
    cancel_account_recovery,
    complete_account_recovery,
    configure_recovery_security_questions,
    start_account_recovery,
    verify_recovery_password,
)
from app.services.auth_service import authenticate_user, bootstrap_admin, create_user
from app.services.notification_service import create_notification
from app.services.security_question_service import (
    PREDEFINED_SECURITY_QUESTIONS,
    cancel_forgot_password_recovery,
    change_password_with_security_questions,
    complete_forgot_password_reset,
    get_security_question_status,
    setup_security_questions,
    start_forgot_password_recovery,
    update_security_questions,
    verify_current_password_for_change,
    verify_existing_manage_credentials,
    verify_recovery_security_answers,
    verify_security_answers_for_change,
)
from app.utils.responses import error_response, ok_response
from app.utils.validators import require_json_dict, utc_now

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


def _safe_top_level(payload: dict | None, *reserved: str) -> dict:
    if not isinstance(payload, dict):
        return {}
    blocked = set(reserved)
    return {k: v for k, v in payload.items() if k not in blocked}


@auth_bp.get("/csrf-token")
def get_csrf_token():
    token = generate_csrf()
    return ok_response(data={"csrf_token": token}, csrf_token=token)


@auth_bp.post("/register")
@limiter.limit("10 per minute")
def register():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    if "role" in data and data["role"] != "USER":
        return error_response("Self-assignment of privileged roles is forbidden.", 403)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    full_name = data.get("full_name") if data.get("full_name") is not None else data.get("name")
    user_doc, create_err, status_code = create_user(
        db,
        full_name=full_name,
        email=data.get("email"),
        password=data.get("password"),
        role="USER",
    )
    if create_err:
        return error_response(create_err, status_code)

    record_event(
        db,
        action="USER_REGISTERED",
        outcome="SUCCESS",
        actor_id=user_doc["_id"],
        actor_role=user_doc["role"],
        request_id=getattr(g, "request_id", None),
        details={"email": user_doc["email"]},
    )

    serialized = serialize_user(user_doc)
    return ok_response(data={"user": serialized}, message="Registration successful.", status_code=201, user=serialized)


@auth_bp.post("/login")
@limiter.limit("5 per minute")
def login():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    email = data.get("email")
    password = data.get("password")
    if not isinstance(email, str) or not isinstance(password, str) or not email.strip() or not password:
        return error_response("Email and password are required.", 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    user, auth_err = authenticate_user(db, email=email, password=password)
    if auth_err == "invalid_credentials":
        record_event(
            db,
            action="LOGIN_FAILURE",
            outcome="FAILURE",
            actor_id=user["_id"] if user else None,
            actor_role=user.get("role") if user else None,
            request_id=getattr(g, "request_id", None),
            details={"reason": "invalid_credentials"},
        )
        return error_response("Invalid email or password.", 401)

    if auth_err == "super_admin_portal_required":
        record_event(
            db,
            action="LOGIN_FAILURE",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role"),
            request_id=getattr(g, "request_id", None),
            details={"reason": "super_admin_must_use_admin_portal"},
        )
        return error_response("Super Admin must sign in using the Super Admin Login portal.", 403)

    if auth_err == "account_disabled":
        record_event(
            db,
            action="LOGIN_FAILURE",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user.get("role"),
            request_id=getattr(g, "request_id", None),
            details={"reason": "account_disabled"},
        )
        return error_response("Account is disabled.", 403)

    session.clear()
    session.permanent = True
    session["user_id"] = str(user["_id"])
    session["session_version"] = int(user.get("session_version", 1))
    if hasattr(current_app.session_interface, "regenerate"):
        current_app.session_interface.regenerate(session)

    now = utc_now()
    req_ip = request.headers.get("X-Forwarded-For", request.remote_addr or "").split(",")[0].strip()
    req_ua = (request.headers.get("User-Agent") or "")[:200]
    prev_login = user.get("last_login")
    prev_ip = user.get("last_login_ip")
    prev_ua = user.get("last_login_ua")

    db.users.update_one(
        {"_id": user["_id"]},
        {
            "$set": {
                "last_login": now,
                "last_login_ip": req_ip,
                "last_login_ua": req_ua,
                "updated_at": now,
            }
        },
    )
    user["last_login"] = now
    user["updated_at"] = now

    if prev_login is not None and (req_ip != prev_ip or req_ua != prev_ua):
        create_notification(
            db,
            recipient_id=user["_id"],
            notif_type="NEW_LOGIN_DETECTED",
            message="A new sign-in to your TrustVault account was detected from a different session or device.",
        )

    record_event(
        db,
        action="USER_LOGIN",
        outcome="SUCCESS",
        actor_id=user["_id"],
        actor_role=user.get("role", "USER"),
        request_id=getattr(g, "request_id", None),
    )

    serialized = serialize_user(user)
    csrf_tok = generate_csrf()
    return ok_response(
        data={"user": serialized, "csrf_token": csrf_tok},
        message="Login successful.",
        user=serialized,
        csrf_token=csrf_tok,
    )


@auth_bp.post("/logout")
@login_required
def logout():
    db = get_db()
    user = g.current_user
    if db is not None and user is not None:
        invalidate_user_archive_sessions(db, user["_id"], reason="logout")
        record_event(
            db,
            action="USER_LOGOUT",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            request_id=getattr(g, "request_id", None),
        )
    session.clear()
    return ok_response(message="Logged out successfully.")


@auth_bp.get("/me")
@login_required
def me():
    serialized = serialize_user(g.current_user)
    csrf_tok = generate_csrf()
    return ok_response(
        data={"user": serialized, "csrf_token": csrf_tok},
        user=serialized,
        csrf_token=csrf_tok,
    )


@auth_bp.post("/bootstrap-admin")
@limiter.limit("5 per minute")
def bootstrap_admin_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    full_name = data.get("full_name") if data.get("full_name") is not None else data.get("name")
    configured_secret = current_app.config.get("ADMIN_BOOTSTRAP_SECRET", "")
    user_doc, create_err, status_code = bootstrap_admin(
        db,
        full_name=full_name,
        email=data.get("email"),
        password=data.get("password"),
        provided_secret=data.get("bootstrap_secret"),
        configured_secret=configured_secret,
    )
    if create_err:
        return error_response(create_err, status_code)

    record_event(
        db,
        action="ADMIN_ACTION",
        outcome="SUCCESS",
        actor_id=user_doc["_id"],
        actor_role="ADMIN",
        target_user_id=user_doc["_id"],
        request_id=getattr(g, "request_id", None),
        details={"operation": "bootstrap_admin", "email": user_doc["email"]},
    )

    serialized = serialize_user(user_doc)
    return ok_response(data={"user": serialized}, message="Administrator bootstrapped.", status_code=201, user=serialized)


@auth_bp.get("/security-questions/predefined")
def get_predefined_questions():
    return ok_response(
        data={"questions": PREDEFINED_SECURITY_QUESTIONS},
        questions=PREDEFINED_SECURITY_QUESTIONS,
    )


@auth_bp.get("/security-questions/status")
@login_required
def security_questions_status():
    status = get_security_question_status(g.current_user)
    return ok_response(data={"security_questions": status}, security_questions=status)


@auth_bp.post("/security-questions/setup")
@login_required
@limiter.limit("10 per minute")
def setup_security_questions_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    status, status_code, setup_err = setup_security_questions(
        db,
        user=g.current_user,
        predefined_id_raw=data.get("predefined_id"),
        predefined_answer_raw=data.get("predefined_answer"),
        custom_question_raw=data.get("custom_question"),
        custom_answer_raw=data.get("custom_answer"),
        request_id=getattr(g, "request_id", None),
    )
    if setup_err:
        return error_response(setup_err, status_code)
    return ok_response(
        data={"security_questions": status},
        message="Security questions saved.",
        security_questions=status,
    )


@auth_bp.post("/security-questions/verify-manage")
@login_required
@limiter.limit("10 per minute")
def verify_manage_security_questions_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    ok, status_code, verify_err = verify_existing_manage_credentials(
        g.current_user,
        current_password=data.get("current_password"),
        predefined_answer_raw=data.get("predefined_answer"),
        custom_answer_raw=data.get("custom_answer"),
        db=get_db(),
        operation="verify_manage_security_questions",
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        session.pop("sq_manage_verified_at", None)
        session.pop("sq_manage_user_id", None)
        return error_response(verify_err, status_code)

    session["sq_manage_verified_at"] = time.time()
    session["sq_manage_user_id"] = str(g.current_user["_id"])
    return ok_response(data={"verified": True}, message="Credentials verified.", verified=True)


@auth_bp.put("/security-questions")
@auth_bp.post("/security-questions/update")
@login_required
@limiter.limit("10 per minute")
def update_security_questions_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    verified_ts = session.get("sq_manage_verified_at")
    verified_uid = session.get("sq_manage_user_id")
    session_ok = bool(
        not isinstance(verified_ts, bool)
        and isinstance(verified_ts, (int, float))
        and (time.time() - verified_ts) <= 600
        and verified_uid == str(g.current_user["_id"])
    )

    if not session_ok:
        # Also allow single-request verification when existing credentials are provided inline
        if any(k in data for k in ("current_password", "existing_predefined_answer", "existing_custom_answer")):
            ok, v_code, v_err = verify_existing_manage_credentials(
                g.current_user,
                current_password=data.get("current_password"),
                predefined_answer_raw=data.get("existing_predefined_answer"),
                custom_answer_raw=data.get("existing_custom_answer"),
                db=db,
                operation="verify_manage_security_questions_inline",
                request_id=getattr(g, "request_id", None),
            )
            if not ok:
                return error_response(v_err, v_code)
        else:
            return error_response("Please verify your current password and existing security answers first.", 403)

    status, status_code, upd_err = update_security_questions(
        db,
        user=g.current_user,
        predefined_id_raw=data.get("predefined_id"),
        predefined_answer_raw=data.get("predefined_answer"),
        custom_question_raw=data.get("custom_question"),
        custom_answer_raw=data.get("custom_answer"),
        request_id=getattr(g, "request_id", None),
    )
    if upd_err:
        return error_response(upd_err, status_code)

    session.pop("sq_manage_verified_at", None)
    session.pop("sq_manage_user_id", None)
    return ok_response(
        data={"security_questions": status},
        message="Security questions updated successfully.",
        security_questions=status,
    )


@auth_bp.post("/change-password/verify-password")
@login_required
@limiter.limit("10 per minute")
def verify_change_password_step1_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    ok, status_code, v_err = verify_current_password_for_change(
        g.current_user,
        current_password=data.get("current_password"),
        db=get_db(),
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(v_err, status_code)
    return ok_response(data={"verified": True}, message="Current password verified.", verified=True)


@auth_bp.post("/change-password/verify-answers")
@auth_bp.post("/verify-answers")
@login_required
@limiter.limit("10 per minute")
def verify_change_password_step2_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    ok, status_code, v_err = verify_security_answers_for_change(
        g.current_user,
        predefined_answer_raw=data.get("predefined_answer"),
        custom_answer_raw=data.get("custom_answer"),
        db=get_db(),
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(v_err, status_code)
    return ok_response(data={"verified": True}, message="Security answers verified.", verified=True)


@auth_bp.post("/change-password")
@login_required
@limiter.limit("10 per minute")
def change_password_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    ok, status_code, msg, new_session_version = change_password_with_security_questions(
        db,
        user=g.current_user,
        current_password=data.get("current_password"),
        predefined_answer_raw=data.get("predefined_answer"),
        custom_answer_raw=data.get("custom_answer"),
        new_password=data.get("new_password"),
        confirm_password=data.get("confirm_password"),
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(msg, status_code)

    # Keep the current browser session authenticated, rotate its session ID,
    # and advance its session_version so all OTHER active sessions are revoked.
    session.pop("sq_manage_verified_at", None)
    session.pop("sq_manage_user_id", None)
    session.permanent = True
    session["user_id"] = str(g.current_user["_id"])
    session["session_version"] = int(new_session_version)
    if hasattr(current_app.session_interface, "regenerate"):
        current_app.session_interface.regenerate(session)
    csrf_tok = generate_csrf()
    return ok_response(data={"csrf_token": csrf_tok}, message=msg, csrf_token=csrf_tok)


@auth_bp.post("/forgot-password")
@limiter.limit("15 per minute")
def forgot_password_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload, status_code, rec_err = start_forgot_password_recovery(db, email_raw=data.get("email"))
    if rec_err:
        return error_response(rec_err, status_code, **_safe_top_level(payload, "success", "error", "message"))
    top_level = _safe_top_level(payload, "data", "message", "status_code", "success")
    return ok_response(data=payload, message=payload.get("message"), **top_level)


@auth_bp.post("/forgot-password/verify")
@limiter.limit("15 per minute")
def verify_forgot_password_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload, status_code, v_err = verify_recovery_security_answers(
        db,
        email_raw=data.get("email"),
        predefined_answer_raw=data.get("predefined_answer"),
        custom_answer_raw=data.get("custom_answer"),
        challenge_id=data.get("challenge_id"),
        request_id=getattr(g, "request_id", None),
    )
    if v_err:
        return error_response(v_err, status_code, **_safe_top_level(payload, "success", "error", "message"))
    top_level = _safe_top_level(payload, "data", "message", "status_code", "success")
    return ok_response(data=payload, message="Security answers verified.", **top_level)


@auth_bp.post("/forgot-password/cancel")
@limiter.limit("15 per minute")
def cancel_forgot_password_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload = cancel_forgot_password_recovery(
        db,
        email_raw=data.get("email"),
        reset_token=data.get("reset_token"),
        challenge_id=data.get("challenge_id"),
    )
    return ok_response(data=payload, message="Password recovery cancelled.", cancelled=True)


@auth_bp.post("/reset-password")
@limiter.limit("10 per minute")
def reset_password_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    new_pw = data.get("new_password") if data.get("new_password") is not None else data.get("password")
    ok, status_code, msg = complete_forgot_password_reset(
        db,
        email_raw=data.get("email"),
        reset_token=data.get("reset_token") or data.get("token"),
        new_password=new_pw,
        confirm_password=data.get("confirm_password"),
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(msg, status_code)
    if db is not None:
        target_u = db.users.find_one({"email": str(data.get("email") or "").strip().lower()}, {"_id": 1})
        if target_u is not None:
            invalidate_user_archive_sessions(db, target_u["_id"], reason="password_reset")
    if session.get("user_id"):
        session.clear()
    csrf_tok = generate_csrf()
    return ok_response(data={"csrf_token": csrf_tok}, message=msg, csrf_token=csrf_tok)


@auth_bp.post("/account-recovery/start")
@limiter.limit("10 per minute")
def start_deleted_account_recovery_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload, status_code, rec_err = start_account_recovery(
        db,
        email_raw=data.get("email"),
        request_id=getattr(g, "request_id", None),
    )
    if rec_err:
        return error_response(rec_err, status_code)
    top_level = _safe_top_level(payload, "data", "message", "status_code", "success")
    return ok_response(data=payload, message=payload.get("message", "Recovery started."), **top_level)


@auth_bp.post("/account-recovery/verify-password")
@limiter.limit("10 per minute")
def verify_deleted_account_password_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload, status_code, v_err = verify_recovery_password(
        db,
        recovery_token=data.get("recovery_token"),
        email_raw=data.get("email"),
        password=data.get("password"),
        request_id=getattr(g, "request_id", None),
    )
    if v_err:
        return error_response(v_err, status_code, **_safe_top_level(payload, "success", "error", "message"))
    top_level = _safe_top_level(payload, "data", "message", "status_code", "success")
    return ok_response(data=payload, message="Password verified.", **top_level)


@auth_bp.post("/account-recovery/setup-security-questions")
@limiter.limit("10 per minute")
def setup_deleted_account_sq_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload, status_code, setup_err = configure_recovery_security_questions(
        db,
        recovery_token=data.get("recovery_token"),
        predefined_id_raw=data.get("predefined_id"),
        predefined_answer_raw=data.get("predefined_answer"),
        custom_question_raw=data.get("custom_question"),
        custom_answer_raw=data.get("custom_answer"),
        confirm_custom_answer_raw=data.get("confirm_custom_answer"),
        request_id=getattr(g, "request_id", None),
    )
    if setup_err:
        return error_response(setup_err, status_code, **_safe_top_level(payload, "success", "error", "message"))
    top_level = _safe_top_level(payload, "data", "message", "status_code", "success")
    return ok_response(data=payload, message=payload.get("message", "Security questions saved."), **top_level)


@auth_bp.post("/account-recovery/verify-security-questions")
@limiter.limit("10 per minute")
def verify_deleted_account_sq_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload, status_code, rec_err = complete_account_recovery(
        db,
        recovery_token=data.get("recovery_token"),
        predefined_answer_raw=data.get("predefined_answer"),
        custom_answer_raw=data.get("custom_answer"),
        request_id=getattr(g, "request_id", None),
    )
    if rec_err:
        return error_response(rec_err, status_code, **_safe_top_level(payload, "success", "error", "message"))
    top_level = _safe_top_level(payload, "data", "message", "status_code", "success")
    return ok_response(data=payload, message=payload.get("message", "Account restored."), **top_level)


@auth_bp.post("/account-recovery/cancel")
@limiter.limit("15 per minute")
def cancel_deleted_account_recovery_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload = cancel_account_recovery(db, recovery_token=data.get("recovery_token"))
    return ok_response(data=payload, message="Account recovery cancelled.", cancelled=True)
