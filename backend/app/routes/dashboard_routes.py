from flask import Blueprint, current_app, g, request

from app.database.connection import get_db
from app.middleware.authentication import login_required
from app.services.dashboard_service import (
    MAX_USER_STORAGE_BYTES,
    get_dashboard_activity,
    get_dashboard_documents_analytics,
    get_dashboard_security,
    get_dashboard_sharing_analytics,
    get_dashboard_storage,
    get_dashboard_summary,
)
from app.utils.responses import error_response, ok_response

dashboard_bp = Blueprint("dashboard", __name__, url_prefix="/api/user/dashboard")


def _quota_limit() -> int:
    return int(current_app.config.get("MAX_USER_STORAGE_BYTES", MAX_USER_STORAGE_BYTES))


@dashboard_bp.get("/summary")
@login_required
def summary():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload = get_dashboard_summary(db, user=g.current_user, limit_bytes=_quota_limit())
    return ok_response(data=payload, **payload)


@dashboard_bp.get("/documents")
@login_required
def documents_analytics():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload = get_dashboard_documents_analytics(db, user=g.current_user)
    return ok_response(data=payload, **payload)


@dashboard_bp.get("/sharing")
@login_required
def sharing_analytics():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload = get_dashboard_sharing_analytics(db, user=g.current_user)
    return ok_response(data=payload, **payload)


@dashboard_bp.get("/activity")
@login_required
def activity_timeline():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    try:
        limit = max(1, min(int(request.args.get("limit", 20)), 100))
    except (TypeError, ValueError):
        limit = 20
    events = get_dashboard_activity(db, user=g.current_user, limit=limit)
    return ok_response(data={"events": events}, events=events)


@dashboard_bp.get("/storage")
@login_required
def storage_analytics():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload = get_dashboard_storage(db, user=g.current_user, limit_bytes=_quota_limit())
    return ok_response(data=payload, **payload)


@dashboard_bp.get("/security")
@login_required
def security_overview():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload = get_dashboard_security(db, user=g.current_user)
    return ok_response(data=payload, **payload)
