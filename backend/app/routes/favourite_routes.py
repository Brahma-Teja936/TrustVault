from flask import Blueprint, g, request

from app.database.connection import get_db
from app.middleware.authentication import login_required
from app.services.favourite_service import add_favourite, list_user_favourites, remove_favourite
from app.utils.responses import error_response, ok_response
from app.utils.validators import require_json_dict

favourites_bp = Blueprint("favourites", __name__, url_prefix="/api")


@favourites_bp.get("/favourites")
@login_required
def get_favourites():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    items = list_user_favourites(db, user=g.current_user)
    return ok_response(data={"favourites": items}, favourites=items)


@favourites_bp.post("/favourites")
@login_required
def create_favourite():
    data, err = require_json_dict(request)
    if err:
        return error_response(err, 400)

    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    item, status_code, fav_err = add_favourite(
        db,
        user=g.current_user,
        document_id_raw=data.get("document_id"),
        request_id=getattr(g, "request_id", None),
    )
    if fav_err:
        return error_response(fav_err, status_code)
    return ok_response(data={"favourite": item}, message="Added to favourites.", status_code=201, favourite=item)


@favourites_bp.post("/documents/<document_id>/favourite")
@login_required
def add_document_favourite(document_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    item, status_code, fav_err = add_favourite(
        db,
        user=g.current_user,
        document_id_raw=document_id,
        request_id=getattr(g, "request_id", None),
    )
    if fav_err:
        return error_response(fav_err, status_code)
    return ok_response(data={"favourite": item}, message="Added to favourites.", status_code=201, favourite=item)


@favourites_bp.delete("/favourites/<target_id>")
@favourites_bp.delete("/documents/<target_id>/favourite")
@login_required
def delete_favourite(target_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    ok, status_code, msg = remove_favourite(
        db,
        user=g.current_user,
        target_id_raw=target_id,
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(msg, status_code)
    return ok_response(message=msg)
