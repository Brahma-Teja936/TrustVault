from flask import Blueprint, g, request

from app.database.connection import get_db
from app.extensions import limiter
from app.middleware.authentication import login_required
from app.services.auth_service import search_active_users
from app.services.profile_service import get_profile, update_profile
from app.utils.responses import error_response, ok_response
from app.utils.validators import require_json_dict

profile_bp = Blueprint("profile", __name__, url_prefix="/api/users")


@profile_bp.get("/profile")
@login_required
def get_my_profile():
    user_data = get_profile(g.current_user)
    return ok_response(data={"user": user_data}, user=user_data)


@profile_bp.patch("/profile")
@login_required
def patch_my_profile():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    updated_user, status_code, update_err = update_profile(
        db,
        user=g.current_user,
        payload=data,
        request_id=getattr(g, "request_id", None),
    )
    if update_err:
        return error_response(update_err, status_code)
    return ok_response(data={"user": updated_user}, message="Profile updated.", user=updated_user)


@profile_bp.get("/search")
@login_required
@limiter.limit("30 per minute")
def search_users_by_email():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    users = search_active_users(
        db,
        current_user_id=g.current_user["_id"],
        query_str=request.args.get("email", ""),
    )
    return ok_response(data={"users": users}, users=users)
