from flask import Blueprint, g, request

from app.database.connection import get_db
from app.extensions import limiter
from app.middleware.authentication import login_required
from app.services.spam_service import (
    block_user,
    list_blocked_users,
    list_my_submitted_reports,
    list_user_spam_items,
    mark_document_as_spam,
    remove_from_spam,
    restore_from_spam,
    submit_user_report,
    unblock_user,
)
from app.utils.responses import error_response, ok_response
from app.utils.validators import require_json_dict

spam_bp = Blueprint("spam", __name__, url_prefix="/api")


@spam_bp.get("/spam")
@login_required
def list_spam():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    q = request.args.get("q", "")
    items = list_user_spam_items(db, user=g.current_user, query_text=q)
    return ok_response(data={"items": items, "total": len(items)}, items=items, total=len(items))


@spam_bp.post("/spam/documents")
@login_required
@limiter.limit("20 per minute")
def report_document_spam():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    item, status_code, spam_err = mark_document_as_spam(
        db,
        user=g.current_user,
        document_id_raw=data.get("document_id"),
        reason_raw=data.get("reason"),
        request_id=getattr(g, "request_id", None),
    )
    if spam_err:
        return error_response(spam_err, status_code)
    return ok_response(
        data={"item": item},
        message="Document moved to your Spam folder.",
        status_code=201,
        item=item,
    )


@spam_bp.post("/spam/<spam_id>/restore")
@login_required
@limiter.limit("20 per minute")
def restore_spam_item(spam_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    payload, status_code, msg = restore_from_spam(
        db,
        user=g.current_user,
        spam_id_raw=spam_id,
        request_id=getattr(g, "request_id", None),
    )
    if payload is None:
        return error_response(msg, status_code)
    return ok_response(data=payload, message=msg, **payload)


@spam_bp.delete("/spam/<spam_id>")
@login_required
@limiter.limit("20 per minute")
def delete_spam_item(spam_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    ok, status_code, msg = remove_from_spam(
        db,
        user=g.current_user,
        spam_id_raw=spam_id,
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(msg, status_code)
    return ok_response(message=msg)


@spam_bp.post("/reports/users")
@login_required
@limiter.limit("10 per minute")
def report_user_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    report, status_code, r_err = submit_user_report(
        db,
        reporter=g.current_user,
        reported_user_id_raw=data.get("reported_user_id"),
        reported_email_raw=data.get("reported_email"),
        document_id_raw=data.get("document_id"),
        reason_raw=data.get("reason"),
        description_raw=data.get("description"),
        request_id=getattr(g, "request_id", None),
    )
    if r_err:
        return error_response(r_err, status_code)
    return ok_response(
        data={"report": report},
        message="User report submitted for Super Admin review.",
        status_code=201,
        report=report,
    )


@spam_bp.get("/reports/users/mine")
@login_required
def my_submitted_reports():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    reports = list_my_submitted_reports(db, user=g.current_user)
    return ok_response(data={"reports": reports}, reports=reports)


@spam_bp.get("/spam/blocked-users")
@login_required
def get_blocked_users():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    blocked = list_blocked_users(db, user=g.current_user)
    return ok_response(data={"blocked_users": blocked}, blocked_users=blocked)


@spam_bp.post("/spam/blocked-users")
@login_required
@limiter.limit("20 per minute")
def block_user_route():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    entry, status_code, b_err = block_user(
        db,
        blocker=g.current_user,
        target_user_id_raw=data.get("user_id") or data.get("blocked_user_id"),
        request_id=getattr(g, "request_id", None),
    )
    if b_err:
        return error_response(b_err, status_code)
    return ok_response(
        data={"blocked": entry},
        message="User blocked from future document sharing.",
        status_code=201,
        blocked=entry,
    )


@spam_bp.delete("/spam/blocked-users/<target_user_id>")
@login_required
@limiter.limit("20 per minute")
def unblock_user_route(target_user_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    ok, status_code, msg = unblock_user(
        db,
        blocker=g.current_user,
        target_user_id_raw=target_user_id,
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(msg, status_code)
    return ok_response(message=msg)
