from flask import Blueprint, g, request

from app.database.connection import get_db
from app.middleware.authentication import login_required
from app.services.sharing_service import (
    bulk_revoke_shares,
    bulk_share_document,
    list_document_shares,
    list_shares_received,
    list_shares_sent,
    revoke_share,
    share_document,
    update_share_permission,
)
from app.utils.responses import error_response, ok_response
from app.utils.validators import require_json_dict

sharing_bp = Blueprint("sharing", __name__, url_prefix="/api")


@sharing_bp.post("/shares")
@login_required
def create_share_canonical():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    doc_id = data.get("document_id")
    recipient_email = data.get("recipient_email") or data.get("email")
    permission = data.get("permission")

    share, status_code, share_err = share_document(
        db,
        actor=g.current_user,
        document_id_raw=doc_id,
        recipient_email=recipient_email,
        permission=permission,
        request_id=getattr(g, "request_id", None),
    )
    if share_err:
        return error_response(share_err, status_code)
    return ok_response(data={"share": share}, message="Document shared successfully.", status_code=status_code, share=share)


@sharing_bp.post("/documents/<document_id>/share")
@login_required
def create_or_update_share_by_doc(document_id):
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    recipient_email = data.get("recipient_email") or data.get("email")
    share, status_code, share_err = share_document(
        db,
        actor=g.current_user,
        document_id_raw=document_id,
        recipient_email=recipient_email,
        permission=data.get("permission"),
        request_id=getattr(g, "request_id", None),
    )
    if share_err:
        return error_response(share_err, status_code)
    return ok_response(data={"share": share}, message="Share updated.", status_code=status_code, share=share)


@sharing_bp.get("/shares/sent")
@login_required
def get_sent_shares():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    shares = list_shares_sent(db, owner=g.current_user)
    return ok_response(data={"shares": shares}, shares=shares)


@sharing_bp.get("/shares/received")
@login_required
def get_received_shares():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    shares = list_shares_received(db, recipient=g.current_user)
    return ok_response(data={"shares": shares}, shares=shares)


@sharing_bp.get("/documents/<document_id>/shares")
@login_required
def get_document_shares(document_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    include_revoked = request.args.get("include_revoked", "false").lower() == "true"
    shares, status_code, err = list_document_shares(
        db,
        actor=g.current_user,
        document_id_raw=document_id,
        include_revoked=include_revoked,
    )
    if err:
        return error_response(err, status_code)
    return ok_response(data={"shares": shares}, shares=shares)


@sharing_bp.patch("/shares/<share_id>/permission")
@sharing_bp.patch("/shares/<share_id>")
@login_required
def patch_share_permission(share_id):
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    share, status_code, update_err = update_share_permission(
        db,
        actor=g.current_user,
        share_id_raw=share_id,
        new_permission=data.get("permission"),
        request_id=getattr(g, "request_id", None),
    )
    if update_err:
        return error_response(update_err, status_code)
    return ok_response(data={"share": share}, message="Permission updated.", share=share)


@sharing_bp.delete("/shares/<share_id>")
@sharing_bp.post("/shares/<share_id>/revoke")
@login_required
def revoke_share_route(share_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    share, status_code, err = revoke_share(
        db,
        actor=g.current_user,
        share_id_raw=share_id,
        request_id=getattr(g, "request_id", None),
    )
    if err:
        return error_response(err, status_code)
    return ok_response(data={"share": share}, message="Access revoked immediately.", share=share)


@sharing_bp.post("/shares/bulk")
@sharing_bp.post("/documents/<document_id>/share/bulk")
@login_required
def bulk_share_route(document_id=None):
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    target_doc_id = document_id or data.get("document_id")
    result, status_code, bulk_err = bulk_share_document(
        db,
        actor=g.current_user,
        document_id_raw=target_doc_id,
        recipients=data.get("recipients"),
        default_permission=data.get("default_permission"),
        request_id=getattr(g, "request_id", None),
    )
    if result is None or result.get("granted_count", 0) == 0:
        return error_response(bulk_err or "Failed to share document.", status_code, **(result or {}))

    msg = f"Granted access to {result['granted_count']} recipient(s)."
    if result["failed_count"] > 0:
        msg += f" {result['failed_count']} could not be shared."
    return ok_response(data=result, message=msg, status_code=status_code, **result)


@sharing_bp.post("/shares/bulk-revoke")
@sharing_bp.post("/documents/<document_id>/shares/bulk-revoke")
@login_required
def bulk_revoke_route(document_id=None):
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    result, status_code, bulk_err = bulk_revoke_shares(
        db,
        actor=g.current_user,
        share_ids=data.get("share_ids"),
        document_id_raw=document_id,
        request_id=getattr(g, "request_id", None),
    )
    if result is None or result.get("revoked_count", 0) == 0:
        return error_response(bulk_err or "Failed to revoke selected shares.", status_code, **(result or {}))

    msg = f"Revoked access for {result['revoked_count']} recipient(s)."
    if result["failed_count"] > 0:
        msg += f" {result['failed_count']} could not be revoked."
    return ok_response(data=result, message=msg, status_code=status_code, **result)
