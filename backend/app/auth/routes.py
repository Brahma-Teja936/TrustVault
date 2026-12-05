from flask import Blueprint, current_app, g, jsonify, request, session
from flask_wtf.csrf import generate_csrf

from app.audit.service import record_event
from app.database import get_db
from app.extensions import limiter
from app.middleware.auth import login_required
from app.users.service import authenticate_user, bootstrap_admin, create_user, serialize_user
from app.utils.validators import require_json_dict, utc_now

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


@auth_bp.get("/csrf-token")
def get_csrf_token():
    """Issue a CSRF token bound to the server-side session."""
    token = generate_csrf()
    return jsonify({"csrf_token": token}), 200


@auth_bp.post("/register")
@limiter.limit("10 per minute")
def register():
    data, err = require_json_dict(request)
    if err:
        return jsonify({"error": err}), 400

    # Reject attempts to self-assign privileged roles
    if "role" in data and data["role"] != "USER":
        return jsonify({"error": "Self-assignment of privileged roles is forbidden."}), 403

    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    user_doc, create_err, status_code = create_user(
        db,
        name=data.get("name"),
        email=data.get("email"),
        password=data.get("password"),
        role="USER",
    )
    if create_err:
        return jsonify({"error": create_err}), status_code

    record_event(
        db,
        action="REGISTER",
        outcome="SUCCESS",
        actor_id=user_doc["_id"],
        actor_role=user_doc["role"],
        request_id=getattr(g, "request_id", None),
        metadata={"email": user_doc["email"]},
    )

    return jsonify({"user": serialize_user(user_doc), "message": "Registration successful."}), 201


@auth_bp.post("/login")
@limiter.limit("5 per minute")
def login():
    data, err = require_json_dict(request)
    if err:
        return jsonify({"error": err}), 400

    email = data.get("email")
    password = data.get("password")
    if not isinstance(email, str) or not isinstance(password, str) or not email.strip() or not password:
        return jsonify({"error": "Email and password are required."}), 400

    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    user, auth_err = authenticate_user(db, email=email, password=password)
    if auth_err == "invalid_credentials":
        record_event(
            db,
            action="LOGIN_FAILURE",
            outcome="FAILURE",
            actor_id=user["_id"] if user else None,
            actor_role=user["role"] if user else None,
            request_id=getattr(g, "request_id", None),
            metadata={"reason": "invalid_credentials"},
        )
        return jsonify({"error": "Invalid email or password."}), 401

    if auth_err == "account_disabled":
        record_event(
            db,
            action="LOGIN_FAILURE",
            outcome="DENIED",
            actor_id=user["_id"],
            actor_role=user["role"],
            request_id=getattr(g, "request_id", None),
            metadata={"reason": "account_disabled"},
        )
        return jsonify({"error": "Account is disabled."}), 403

    # Mitigate session fixation: clear any old session state and regenerate session ID
    session.clear()
    session.permanent = True
    session["user_id"] = str(user["_id"])
    if hasattr(current_app.session_interface, "regenerate"):
        current_app.session_interface.regenerate(session)

    now = utc_now()
    db.users.update_one({"_id": user["_id"]}, {"$set": {"last_login_at": now, "updated_at": now}})
    user["last_login_at"] = now
    user["updated_at"] = now

    record_event(
        db,
        action="LOGIN_SUCCESS",
        outcome="SUCCESS",
        actor_id=user["_id"],
        actor_role=user["role"],
        request_id=getattr(g, "request_id", None),
    )

    return (
        jsonify(
            {
                "user": serialize_user(user),
                "csrf_token": generate_csrf(),
            }
        ),
        200,
    )


@auth_bp.post("/logout")
@login_required
def logout():
    db = get_db()
    user = g.current_user
    if db is not None and user is not None:
        record_event(
            db,
            action="LOGOUT",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user["role"],
            request_id=getattr(g, "request_id", None),
        )

    session.clear()
    return jsonify({"message": "Logged out successfully."}), 200


@auth_bp.get("/me")
@login_required
def me():
    return (
        jsonify(
            {
                "user": serialize_user(g.current_user),
                "csrf_token": generate_csrf(),
            }
        ),
        200,
    )


@auth_bp.post("/bootstrap-admin")
@limiter.limit("5 per minute")
def bootstrap_admin_route():
    data, err = require_json_dict(request)
    if err:
        return jsonify({"error": err}), 400

    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    configured_secret = current_app.config.get("ADMIN_BOOTSTRAP_SECRET", "")
    user_doc, create_err, status_code = bootstrap_admin(
        db,
        name=data.get("name"),
        email=data.get("email"),
        password=data.get("password"),
        provided_secret=data.get("bootstrap_secret"),
        configured_secret=configured_secret,
    )
    if create_err:
        return jsonify({"error": create_err}), status_code

    record_event(
        db,
        action="ADMIN_ACTION",
        outcome="SUCCESS",
        actor_id=user_doc["_id"],
        actor_role="ADMIN",
        target_user_id=user_doc["_id"],
        request_id=getattr(g, "request_id", None),
        metadata={"operation": "bootstrap_admin", "email": user_doc["email"]},
    )

    return jsonify({"user": serialize_user(user_doc), "message": "Administrator bootstrapped."}), 201
