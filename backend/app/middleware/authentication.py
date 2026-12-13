import uuid
from functools import wraps
from flask import current_app, g, request, session

from app.database.connection import get_db
from app.services.auth_service import get_user_by_id
from app.services.authorization_service import is_admin_role
from app.utils.responses import error_response


def register_request_middleware(app):
    """Attach per-request ID generation, strict Origin verification, and live user validation."""

    @app.before_request
    def _attach_request_context():
        g.request_id = str(uuid.uuid4())
        g.current_user = None
        g.session_revoked_reason = None

        if request.method in ("POST", "PUT", "PATCH", "DELETE"):
            origin = (request.headers.get("Origin") or "").rstrip("/")
            allowed_origin = (
                current_app.config.get("FRONTEND_URL") or current_app.config.get("FRONTEND_ORIGIN") or ""
            ).rstrip("/")
            allowed_origins = {allowed_origin} if allowed_origin else set()
            if current_app.config.get("ENV") != "production":
                allowed_origins.update({"http://localhost:5173", "http://127.0.0.1:5173"})
            if origin and allowed_origins and origin not in allowed_origins:
                return error_response("Cross-origin request rejected.", 403)

        user_id = session.get("user_id")
        if not user_id:
            return

        db = get_db()
        if db is None:
            return

        user = get_user_by_id(db, user_id)
        if user is None:
            session.clear()
            g.session_revoked_reason = "account_not_found"
            return

        if not user.get("is_active", False):
            session.clear()
            g.session_revoked_reason = "account_disabled"
            return

        if int(session.get("session_version", 1)) != int(user.get("session_version", 1)):
            session.clear()
            g.session_revoked_reason = "session_invalidated"
            return

        g.current_user = user


def login_required(fn):
    """Require an authenticated, active user loaded from MongoDB."""

    @wraps(fn)
    def wrapper(*args, **kwargs):
        if getattr(g, "session_revoked_reason", None) == "account_disabled":
            return error_response("Account is disabled.", 403)
        if getattr(g, "current_user", None) is None:
            return error_response("Authentication required.", 401)
        return fn(*args, **kwargs)

    return wrapper


def admin_required(fn):
    """Require an authenticated, active user with ADMIN or super_admin role."""

    @wraps(fn)
    @login_required
    def wrapper(*args, **kwargs):
        if not is_admin_role(g.current_user):
            return error_response("Administrator privileges required.", 403)
        return fn(*args, **kwargs)

    return wrapper


def super_admin_required(fn):
    """Strictly require an authenticated, active user whose DB role is exactly 'super_admin'."""

    @wraps(fn)
    @login_required
    def wrapper(*args, **kwargs):
        if g.current_user.get("role") != "super_admin":
            return error_response("Super Admin privileges required.", 403)
        return fn(*args, **kwargs)

    return wrapper
