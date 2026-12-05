from flask import Blueprint, g, jsonify, request

from app.audit.service import (
    AUDIT_ACTIONS,
    create_checkpoint,
    record_event,
    serialize_audit_events,
    verify_audit_chain,
)
from app.authorization.service import can_view_audit_logs
from app.database import get_db
from app.middleware.auth import admin_required, login_required
from app.utils.validators import parse_object_id

audit_bp = Blueprint("audit", __name__, url_prefix="/api/audit")


def _parse_limit(raw_limit, default: int = 100, maximum: int = 500) -> int:
    try:
        val = int(raw_limit)
        return max(1, min(val, maximum))
    except (TypeError, ValueError):
        return default


@audit_bp.get("")
@login_required
def list_audit_events():
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    user = g.current_user
    limit = _parse_limit(request.args.get("limit"), default=100, maximum=500)
    action_filter = request.args.get("action")
    outcome_filter = request.args.get("outcome")

    query = {}
    if user.get("role") != "ADMIN":
        owned_doc_ids = [
            str(d["_id"])
            for d in db.documents.find({"owner_id": user["_id"]}, {"_id": 1})
        ]
        user_id_str = str(user["_id"])
        if owned_doc_ids:
            query["$or"] = [
                {"actor_id": user_id_str},
                {"document_id": {"$in": owned_doc_ids}},
            ]
        else:
            query["actor_id"] = user_id_str

    if isinstance(action_filter, str) and action_filter in AUDIT_ACTIONS:
        query["action"] = action_filter
    if isinstance(outcome_filter, str) and outcome_filter in ("SUCCESS", "FAILURE", "DENIED"):
        query["outcome"] = outcome_filter

    events = list(db.audit_logs.find(query).sort("sequence_number", -1).limit(limit))
    return jsonify({"events": serialize_audit_events(db, events)}), 200


@audit_bp.get("/documents/<document_id>")
@login_required
def list_document_audit_events(document_id):
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    doc_oid = parse_object_id(document_id)
    if doc_oid is None:
        return jsonify({"error": "Document not found."}), 404

    # Include soft-deleted docs so owners/admins can still inspect historical audit logs
    doc = db.documents.find_one({"_id": doc_oid})
    allowed, status_code, err = can_view_audit_logs(g.current_user, doc)
    if not allowed:
        return jsonify({"error": err}), status_code

    limit = _parse_limit(request.args.get("limit"), default=100, maximum=500)
    events = list(
        db.audit_logs.find({"document_id": str(doc["_id"])})
        .sort("sequence_number", -1)
        .limit(limit)
    )

    # Record non-recursive AUDIT_LOG_VIEW
    record_event(
        db,
        action="AUDIT_LOG_VIEW",
        outcome="SUCCESS",
        actor_id=g.current_user["_id"],
        actor_role=g.current_user["role"],
        document_id=doc["_id"],
        request_id=getattr(g, "request_id", None),
        metadata={"scope": "document", "returned_count": len(events)},
    )

    return jsonify({"events": serialize_audit_events(db, events)}), 200


@audit_bp.get("/verify")
@login_required
def verify_integrity():
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    report = verify_audit_chain(db)

    record_event(
        db,
        action="AUDIT_INTEGRITY_CHECK",
        outcome="SUCCESS" if report["valid"] else "FAILURE",
        actor_id=g.current_user["_id"],
        actor_role=g.current_user["role"],
        request_id=getattr(g, "request_id", None),
        metadata={
            "valid": report["valid"],
            "event_count": report["event_count"],
            "checkpoints_verified": report["checkpoints_verified"],
        },
    )

    return jsonify({"verification": report}), 200


@audit_bp.post("/checkpoints")
@admin_required
def trigger_checkpoint():
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    cp = create_checkpoint(db)
    if cp is None:
        return jsonify({"error": "No events to checkpoint or signing key not configured."}), 400

    return (
        jsonify(
            {
                "checkpoint": {
                    "id": str(cp["_id"]),
                    "sequence_number": cp["sequence_number"],
                    "chain_head_hash": cp["chain_head_hash"],
                    "signed_at": cp["signed_at"],
                    "signing_key_id": cp["signing_key_id"],
                }
            }
        ),
        201,
    )
