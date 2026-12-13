from flask import Blueprint, current_app, g, request, session

from app.database.connection import get_db
from app.extensions import limiter
from app.middleware.authentication import login_required
from app.services.archive_service import (
    ensure_flask_archive_sid,
    get_archive_status,
    list_archived_documents,
    lock_archive,
    reset_archive_password,
    restore_archived_document,
    setup_archive_password,
    stream_archived_document,
    unlock_archive,
)
from app.utils.responses import error_response, ok_response
from app.utils.validators import require_json_dict

archive_bp = Blueprint("archive", __name__, url_prefix="/api/archive")


def _extract_archive_grant() -> str | None:
    hdr = request.headers.get("X-Archive-Grant")
    if isinstance(hdr, str) and hdr.strip():
        return hdr.strip()
    if request.method == "POST":
        payload = request.get_json(silent=True)
        if isinstance(payload, dict) and isinstance(payload.get("archive_grant"), str):
            return payload["archive_grant"].strip()
    return None


def _extract_doc_password() -> str | None:
    hdr = request.headers.get("X-Document-Password")
    if isinstance(hdr, str) and hdr:
        return hdr
    if request.method == "POST":
        payload = request.get_json(silent=True)
        if isinstance(payload, dict):
            pw = payload.get("password") if payload.get("password") is not None else payload.get("document_password")
            if isinstance(pw, str):
                return pw
    return None


@archive_bp.get("/status")
@login_required
def archive_status_route():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    sid = session.get("archive_sid")
    status = get_archive_status(
        db,
        user=g.current_user,
        flask_session_sid=sid,
        grant_token=_extract_archive_grant(),
    )
    return ok_response(data=status, **status)


@archive_bp.post("/setup-password")
@login_required
@limiter.limit("10 per minute")
def archive_setup_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    sid = ensure_flask_archive_sid(session)
    payload, status_code, setup_err = setup_archive_password(
        db,
        user=g.current_user,
        flask_session_sid=sid,
        password=data.get("password"),
        confirm_password=data.get("confirm_password"),
        request_id=getattr(g, "request_id", None),
    )
    if setup_err:
        return error_response(setup_err, status_code)
    return ok_response(
        data=payload,
        message="Archive password configured and unlocked.",
        status_code=status_code,
        **payload,
    )


@archive_bp.post("/unlock")
@login_required
@limiter.limit("10 per minute")
def archive_unlock_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    sid = ensure_flask_archive_sid(session)
    payload, status_code, unlock_err = unlock_archive(
        db,
        user=g.current_user,
        flask_session_sid=sid,
        password=data.get("password"),
        request_id=getattr(g, "request_id", None),
    )
    if unlock_err:
        extra = {k: v for k, v in (payload or {}).items() if k not in ("success", "error", "message")}
        return error_response(unlock_err, status_code, **extra)
    return ok_response(data=payload, message="Archive unlocked.", **payload)


@archive_bp.post("/lock")
@login_required
def archive_lock_route():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    payload_body = request.get_json(silent=True) or {}
    reason = payload_body.get("reason") if isinstance(payload_body, dict) else "navigation"
    result = lock_archive(
        db,
        user=g.current_user,
        flask_session_sid=session.get("archive_sid"),
        grant_token=_extract_archive_grant(),
        reason=reason or "navigation",
        request_id=getattr(g, "request_id", None),
    )
    return ok_response(data=result, message="Archive locked.", **result)


@archive_bp.post("/password/reset")
@login_required
@limiter.limit("10 per minute")
def archive_reset_password_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    ok, status_code, msg = reset_archive_password(
        db,
        user=g.current_user,
        account_password=data.get("account_password"),
        new_password=data.get("new_password"),
        confirm_password=data.get("confirm_password"),
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(msg, status_code)
    return ok_response(message=msg)


@archive_bp.get("/documents")
@login_required
def list_archived_route():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    docs, status_code, err = list_archived_documents(
        db,
        user=g.current_user,
        flask_session_sid=session.get("archive_sid"),
        grant_token=_extract_archive_grant(),
        request_id=getattr(g, "request_id", None),
    )
    if err:
        return error_response(err, status_code, archive_locked=True)
    return ok_response(data={"documents": docs}, documents=docs)


@archive_bp.post("/documents/<document_id>/restore")
@login_required
def restore_archived_route(document_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    doc, status_code, msg = restore_archived_document(
        db,
        user=g.current_user,
        flask_session_sid=session.get("archive_sid"),
        grant_token=_extract_archive_grant(),
        document_id_raw=document_id,
        request_id=getattr(g, "request_id", None),
    )
    if doc is None:
        return error_response(msg, status_code, archive_locked=(status_code == 403))
    return ok_response(data={"document": doc}, message=msg, document=doc)


@archive_bp.route("/documents/<document_id>/view", methods=["GET", "POST"])
@login_required
def view_archived_document_route(document_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    bucket_name = current_app.config.get("GRIDFS_BUCKET_NAME", "fs")
    resp, status_code, err, extra = stream_archived_document(
        db,
        user=g.current_user,
        flask_session_sid=session.get("archive_sid"),
        grant_token=_extract_archive_grant(),
        document_id_raw=document_id,
        mode="view",
        supplied_password=_extract_doc_password(),
        bucket_name=bucket_name,
        request_id=getattr(g, "request_id", None),
    )
    if err:
        return error_response(err, status_code, **extra)
    return resp


@archive_bp.route("/documents/<document_id>/download", methods=["GET", "POST"])
@login_required
def download_archived_document_route(document_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    bucket_name = current_app.config.get("GRIDFS_BUCKET_NAME", "fs")
    resp, status_code, err, extra = stream_archived_document(
        db,
        user=g.current_user,
        flask_session_sid=session.get("archive_sid"),
        grant_token=_extract_archive_grant(),
        document_id_raw=document_id,
        mode="download",
        supplied_password=_extract_doc_password(),
        bucket_name=bucket_name,
        request_id=getattr(g, "request_id", None),
    )
    if err:
        return error_response(err, status_code, **extra)
    return resp
