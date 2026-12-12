from flask import Blueprint, g, request

from app.database.connection import get_db
from app.middleware.authentication import admin_required
from app.models.audit_model import serialize_audit_events
from app.services.admin_service import (
    get_admin_spam_and_reports,
    list_all_users,
    review_user_report,
    update_user_active_status,
)
from app.services.audit_service import AUDIT_ACTIONS, record_event, verify_audit_chain
from app.utils.responses import error_response, ok_response
from app.utils.validators import require_json_dict

admin_bp = Blueprint("admin", __name__, url_prefix="/api/admin")


@admin_bp.get("/users")
@admin_required
def get_users():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    users = list_all_users(
        db,
        search=request.args.get("q", ""),
        status=request.args.get("status", "ALL"),
    )
    return ok_response(data={"users": users}, users=users)


@admin_bp.patch("/users/<user_id>/status")
@admin_required
def set_user_status(user_id):
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    raw_is_active = data.get("is_active") if "is_active" in data else data.get("active")
    user, status_code, update_err = update_user_active_status(
        db,
        admin_user=g.current_user,
        target_user_id_raw=user_id,
        is_active=raw_is_active,
        reason=data.get("reason", ""),
        request_id=getattr(g, "request_id", None),
    )
    if update_err:
        return error_response(update_err, status_code)
    return ok_response(data={"user": user}, user=user)


@admin_bp.get("/audit")
@admin_required
def admin_audit_view():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    try:
        limit = max(1, min(int(request.args.get("limit", 200)), 1000))
    except (TypeError, ValueError):
        limit = 200

    query = {}
    action_filter = request.args.get("action")
    outcome_filter = request.args.get("outcome")
    if isinstance(action_filter, str) and action_filter in AUDIT_ACTIONS:
        query["action"] = action_filter
    if isinstance(outcome_filter, str) and outcome_filter in ("SUCCESS", "FAILURE", "DENIED"):
        query["outcome"] = outcome_filter

    events = list(db.audit_logs.find(query).sort("sequence_number", -1).limit(limit))
    verification = verify_audit_chain(db)

    record_event(
        db,
        action="AUDIT_LOG_VIEW",
        outcome="SUCCESS",
        actor_id=g.current_user["_id"],
        actor_role=g.current_user.get("role", "ADMIN"),
        request_id=getattr(g, "request_id", None),
        details={"scope": "admin_global", "returned_count": len(events)},
    )

    serialized = serialize_audit_events(db, events)
    return ok_response(
        data={"events": serialized, "verification": verification},
        events=serialized,
        verification=verification,
    )


@admin_bp.get("/spam-reports")
@admin_required
def admin_spam_reports():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    status_filter = request.args.get("status", "ALL")
    try:
        limit = max(1, min(int(request.args.get("limit", 100)), 250))
    except (TypeError, ValueError):
        limit = 100

    payload = get_admin_spam_and_reports(db, status_filter=status_filter, limit=limit)
    return ok_response(data=payload, **payload)


@admin_bp.patch("/user-reports/<report_id>")
@admin_required
def admin_review_user_report(report_id):
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    report, status_code, review_err = review_user_report(
        db,
        admin_user=g.current_user,
        report_id_raw=report_id,
        action=data.get("action"),
        note=data.get("note", ""),
        request_id=getattr(g, "request_id", None),
    )
    if review_err:
        return error_response(review_err, status_code)
    return ok_response(
        data={"report": report},
        message="Report updated successfully.",
        report=report,
    )
