from flask import Blueprint, g, jsonify, request

from app.database import get_db
from app.middleware.auth import login_required
from app.sharing.service import list_document_shares, revoke_share, share_document, update_share_permission
from app.utils.validators import require_json_dict

sharing_bp = Blueprint("sharing", __name__, url_prefix="/api")


@sharing_bp.post("/documents/<document_id>/share")
@login_required
def create_or_update_share(document_id):
    data, err = require_json_dict(request)
    if err:
        return jsonify({"error": err}), 400

    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    # Explicitly ignore any client-supplied owner_id; owner is verified from DB document & current_user
    share, status_code, share_err = share_document(
        db,
        actor=g.current_user,
        document_id_raw=document_id,
        recipient_email=data.get("email"),
        permission=data.get("permission"),
        request_id=getattr(g, "request_id", None),
    )
    if share_err:
        return jsonify({"error": share_err}), status_code
    return jsonify({"share": share}), status_code


@sharing_bp.get("/documents/<document_id>/shares")
@login_required
def get_document_shares(document_id):
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    include_revoked = request.args.get("include_revoked", "false").lower() == "true"
    shares, status_code, err = list_document_shares(
        db,
        actor=g.current_user,
        document_id_raw=document_id,
        include_revoked=include_revoked,
    )
    if err:
        return jsonify({"error": err}), status_code
    return jsonify({"shares": shares}), 200


@sharing_bp.patch("/shares/<share_id>")
@login_required
def patch_share(share_id):
    data, err = require_json_dict(request)
    if err:
        return jsonify({"error": err}), 400

    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    share, status_code, update_err = update_share_permission(
        db,
        actor=g.current_user,
        share_id_raw=share_id,
        new_permission=data.get("permission"),
        request_id=getattr(g, "request_id", None),
    )
    if update_err:
        return jsonify({"error": update_err}), status_code
    return jsonify({"share": share}), 200


@sharing_bp.post("/shares/<share_id>/revoke")
@login_required
def revoke_share_route(share_id):
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    share, status_code, err = revoke_share(
        db,
        actor=g.current_user,
        share_id_raw=share_id,
        request_id=getattr(g, "request_id", None),
    )
    if err:
        return jsonify({"error": err}), status_code
    return jsonify({"share": share, "message": "Access revoked immediately."}), 200
