from flask import Blueprint, g, request

from app.database.connection import get_db
from app.middleware.authentication import login_required
from app.services.notification_service import list_user_notifications, mark_notification_read
from app.utils.responses import error_response, ok_response

notifications_bp = Blueprint("notifications", __name__, url_prefix="/api/notifications")


@notifications_bp.get("")
@login_required
def get_notifications():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    try:
        limit = max(1, min(int(request.args.get("limit", 50)), 200))
    except (TypeError, ValueError):
        limit = 50
    items = list_user_notifications(db, g.current_user["_id"], limit=limit)
    return ok_response(data={"notifications": items}, notifications=items)


@notifications_bp.patch("/<notification_id>/read")
@login_required
def mark_read(notification_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    notif, status_code, err = mark_notification_read(
        db,
        user_id=g.current_user["_id"],
        notification_id_raw=notification_id,
    )
    if err:
        return error_response(err, status_code)
    return ok_response(data={"notification": notif}, message="Notification marked as read.", notification=notif)
