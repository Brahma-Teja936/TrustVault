from flask import Blueprint, g, request

from app.database.connection import get_db
from app.middleware.authentication import login_required
from app.services.notification_service import (
    bulk_delete_user_notifications,
    clear_read_user_notifications,
    count_unread_notifications,
    delete_all_user_notifications,
    delete_user_notification,
    list_user_notifications,
    mark_all_notifications_read,
    set_notification_read_state,
)
from app.utils.responses import error_response, ok_response
from app.utils.validators import require_json_dict

notifications_bp = Blueprint("notifications", __name__, url_prefix="/api/notifications")


@notifications_bp.get("")
@login_required
def get_notifications():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    try:
        limit = max(1, min(int(request.args.get("limit", 100)), 250))
    except (TypeError, ValueError):
        limit = 100
    items = list_user_notifications(db, g.current_user["_id"], limit=limit)
    unread_count = count_unread_notifications(db, g.current_user["_id"])
    return ok_response(
        data={"notifications": items, "unread_count": unread_count},
        notifications=items,
        unread_count=unread_count,
    )


@notifications_bp.patch("/<notification_id>/read")
@login_required
def mark_read(notification_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    notif, status_code, err = set_notification_read_state(
        db,
        user_id=g.current_user["_id"],
        notification_id_raw=notification_id,
        is_read=True,
    )
    if err:
        return error_response(err, status_code)
    unread_count = count_unread_notifications(db, g.current_user["_id"])
    return ok_response(
        data={"notification": notif, "unread_count": unread_count},
        message="Notification marked as read.",
        notification=notif,
        unread_count=unread_count,
    )


@notifications_bp.patch("/<notification_id>/unread")
@login_required
def mark_unread(notification_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    notif, status_code, err = set_notification_read_state(
        db,
        user_id=g.current_user["_id"],
        notification_id_raw=notification_id,
        is_read=False,
    )
    if err:
        return error_response(err, status_code)
    unread_count = count_unread_notifications(db, g.current_user["_id"])
    return ok_response(
        data={"notification": notif, "unread_count": unread_count},
        message="Notification marked as unread.",
        notification=notif,
        unread_count=unread_count,
    )


@notifications_bp.patch("/read-all")
@login_required
def mark_all_read():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    updated_count = mark_all_notifications_read(db, user_id=g.current_user["_id"])
    unread_count = count_unread_notifications(db, g.current_user["_id"])
    return ok_response(
        data={"updated_count": updated_count, "unread_count": unread_count},
        message="All notifications marked as read.",
        updated_count=updated_count,
        unread_count=unread_count,
    )


@notifications_bp.post("/bulk-delete")
@login_required
def bulk_delete_notifications():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    result, status_code, del_err = bulk_delete_user_notifications(
        db,
        user_id=g.current_user["_id"],
        notification_ids=data.get("notification_ids"),
    )
    if del_err:
        return error_response(del_err, status_code)

    unread_count = count_unread_notifications(db, g.current_user["_id"])
    return ok_response(
        data={**result, "unread_count": unread_count},
        message=f"Deleted {result['deleted_count']} notification(s).",
        unread_count=unread_count,
        deleted_count=result["deleted_count"],
        requested_count=result["requested_count"],
        ignored_invalid_count=result["ignored_invalid_count"],
    )


@notifications_bp.delete("/read")
@login_required
def clear_read_notifications():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    deleted_count = clear_read_user_notifications(db, user_id=g.current_user["_id"])
    unread_count = count_unread_notifications(db, g.current_user["_id"])
    return ok_response(
        data={"deleted_count": deleted_count, "unread_count": unread_count},
        message=f"Cleared {deleted_count} read notification(s).",
        deleted_count=deleted_count,
        unread_count=unread_count,
    )


@notifications_bp.delete("")
@login_required
def delete_all_notifications():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    deleted_count = delete_all_user_notifications(db, user_id=g.current_user["_id"])
    return ok_response(
        data={"deleted_count": deleted_count, "unread_count": 0},
        message=f"Deleted {deleted_count} notification(s).",
        deleted_count=deleted_count,
        unread_count=0,
    )


@notifications_bp.delete("/<notification_id>")
@login_required
def delete_single_notification(notification_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    ok, status_code, msg = delete_user_notification(
        db,
        user_id=g.current_user["_id"],
        notification_id_raw=notification_id,
    )
    if not ok:
        return error_response(msg, status_code)
    unread_count = count_unread_notifications(db, g.current_user["_id"])
    return ok_response(
        data={"unread_count": unread_count},
        message=msg,
        unread_count=unread_count,
    )
