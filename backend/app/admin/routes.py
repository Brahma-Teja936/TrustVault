from flask import Blueprint, g, jsonify, request

from app.admin.service import list_all_users, update_user_active_status
from app.audit.service import AUDIT_ACTIONS, record_event, serialize_audit_events, verify_audit_chain
from app.database import get_db
from app.middleware.auth import admin_required
from app.utils.validators import require_json_dict

admin_bp = Blueprint("admin", __name__, url_prefix="/api/admin")


@admin_bp.get("/users")
@admin_required
def get_users():
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503
    return jsonify({"users": list_all_users(db)}), 200


@admin_bp.patch("/users/<user_id>/status")
@admin_required
def set_user_status(user_id):
    data, err = require_json_dict(request)
    if err:
        return jsonify({"error": err}), 400

    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    user, status_code, update_err = update_user_active_status(
        db,
        admin_user=g.current_user,
        target_user_id_raw=user_id,
        is_active=data.get("is_active"),
        request_id=getattr(g, "request_id", None),
    )
    if update_err:
        return jsonify({"error": update_err}), status_code
    return jsonify({"user": user}), 200


@admin_bp.get("/audit")
@admin_required
def admin_audit_view():
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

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
        actor_role=g.current_user["role"],
        request_id=getattr(g, "request_id", None),
        metadata={"scope": "admin_global", "returned_count": len(events)},
    )

    return jsonify({"events": serialize_audit_events(db, events), "verification": verification}), 200
