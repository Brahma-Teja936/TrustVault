from flask import Blueprint, current_app, g, request

from app.database.connection import get_db
from app.middleware.authentication import login_required
from app.models.document_model import serialize_document
from app.services.document_service import (
    delete_document,
    get_document_metadata,
    list_deleted_documents,
    list_owner_documents,
    list_shared_with_user,
    permanently_delete_document,
    restore_deleted_document,
    stream_document_response,
    upload_document,
)
from app.utils.responses import error_response, ok_response

documents_bp = Blueprint("documents", __name__, url_prefix="/api/documents")


@documents_bp.post("/upload")
@login_required
def upload():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)

    file_storage = request.files.get("file")
    description = request.form.get("description", "")
    max_size = int(current_app.config.get("MAX_UPLOAD_SIZE", 10 * 1024 * 1024))
    bucket_name = current_app.config.get("GRIDFS_BUCKET_NAME", "fs")

    doc, err, status_code = upload_document(
        db,
        owner=g.current_user,
        file_storage=file_storage,
        max_size=max_size,
        description=description,
        bucket_name=bucket_name,
        request_id=getattr(g, "request_id", None),
    )
    if err:
        return error_response(err, status_code)

    serialized = serialize_document(doc, permission="OWNER", share_count=0)
    return ok_response(
        data=serialized,
        message="Document uploaded successfully.",
        status_code=201,
        document=serialized,
    )


@documents_bp.get("")
@login_required
def list_my_documents():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    docs = list_owner_documents(db, g.current_user["_id"])
    return ok_response(data={"documents": docs}, documents=docs)


@documents_bp.get("/shared-with-me")
@login_required
def shared_with_me():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    docs = list_shared_with_user(db, g.current_user["_id"])
    return ok_response(data={"documents": docs}, documents=docs)


@documents_bp.get("/deleted")
@login_required
def list_deleted():
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    bucket_name = current_app.config.get("GRIDFS_BUCKET_NAME", "fs")
    docs = list_deleted_documents(db, g.current_user, bucket_name=bucket_name)
    return ok_response(data={"documents": docs}, documents=docs)


@documents_bp.get("/<document_id>")
@login_required
def get_document(document_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    doc, status_code, err = get_document_metadata(db, g.current_user, document_id)
    if err:
        return error_response(err, status_code)
    return ok_response(data=doc, document=doc)


@documents_bp.get("/<document_id>/view")
@login_required
def view_document(document_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    bucket_name = current_app.config.get("GRIDFS_BUCKET_NAME", "fs")

    resp, status_code, err = stream_document_response(
        db,
        user=g.current_user,
        document_id_raw=document_id,
        mode="view",
        bucket_name=bucket_name,
        request_id=getattr(g, "request_id", None),
    )
    if err:
        return error_response(err, status_code)
    return resp


@documents_bp.get("/<document_id>/download")
@login_required
def download_document(document_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    bucket_name = current_app.config.get("GRIDFS_BUCKET_NAME", "fs")

    resp, status_code, err = stream_document_response(
        db,
        user=g.current_user,
        document_id_raw=document_id,
        mode="download",
        bucket_name=bucket_name,
        request_id=getattr(g, "request_id", None),
    )
    if err:
        return error_response(err, status_code)
    return resp


@documents_bp.delete("/<document_id>")
@login_required
def remove_document(document_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    bucket_name = current_app.config.get("GRIDFS_BUCKET_NAME", "fs")

    ok, status_code, msg = delete_document(
        db,
        user=g.current_user,
        document_id_raw=document_id,
        bucket_name=bucket_name,
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(msg, status_code)
    return ok_response(message=msg)


@documents_bp.post("/<document_id>/restore")
@login_required
def restore_document_route(document_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    bucket_name = current_app.config.get("GRIDFS_BUCKET_NAME", "fs")

    doc, status_code, msg = restore_deleted_document(
        db,
        user=g.current_user,
        document_id_raw=document_id,
        bucket_name=bucket_name,
        request_id=getattr(g, "request_id", None),
    )
    if doc is None:
        return error_response(msg, status_code)
    return ok_response(data={"document": doc}, message=msg, document=doc)


@documents_bp.delete("/<document_id>/permanent")
@login_required
def permanently_delete_document_route(document_id):
    db = get_db()
    if db is None:
        return error_response("Database unavailable.", 503)
    bucket_name = current_app.config.get("GRIDFS_BUCKET_NAME", "fs")

    ok, status_code, msg = permanently_delete_document(
        db,
        user=g.current_user,
        document_id_raw=document_id,
        bucket_name=bucket_name,
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return error_response(msg, status_code)
    return ok_response(message=msg)
