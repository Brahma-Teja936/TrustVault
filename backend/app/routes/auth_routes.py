from flask import Blueprint, current_app, g, request, session
from flask_wtf.csrf import generate_csrf

from app.database.connection import get_db
from app.extensions import limiter
from app.middleware.authentication import login_required
from app.models.user_model import serialize_user
from app.services.audit_service import record_event
from app.services.auth_service import authenticate_user, bootstrap_admin, create_user
from app.utils.responses import error_response, ok_response
from app.utils.validators import require_json_dict, utc_now

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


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
    if hasattr(current_app.session_interface, "regenerate"):
        current_app.session_interface.regenerate(session)

    now = utc_now()
    db.users.update_one({"_id": user["_id"]}, {"$set": {"last_login": now, "updated_at": now}})
    user["last_login"] = now
    user["updated_at"] = now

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
