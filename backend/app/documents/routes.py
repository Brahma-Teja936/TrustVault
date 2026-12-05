from flask import Blueprint, current_app, g, jsonify, request

from app.database import get_db
from app.documents.s3_client import build_s3_client
from app.documents.service import (
    delete_document,
    get_document_metadata,
    list_owner_documents,
    list_shared_with_user,
    serialize_document,
    stream_document_response,
    upload_document,
)
from app.middleware.auth import login_required

documents_bp = Blueprint("documents", __name__, url_prefix="/api/documents")


@documents_bp.post("/upload")
@login_required
def upload():
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    file_storage = request.files.get("file")
    s3_client = build_s3_client(current_app)
    bucket = current_app.config.get("S3_BUCKET_NAME", "")
    max_size = int(current_app.config.get("MAX_UPLOAD_SIZE", 10 * 1024 * 1024))

    doc, err, status_code = upload_document(
        db,
        s3_client,
        bucket,
        owner=g.current_user,
        file_storage=file_storage,
        max_size=max_size,
        request_id=getattr(g, "request_id", None),
    )
    if err:
        return jsonify({"error": err}), status_code

    return jsonify({"document": serialize_document(doc, permission="OWNER", share_count=0)}), 201


@documents_bp.get("")
@login_required
def list_my_documents():
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503
    docs = list_owner_documents(db, g.current_user["_id"])
    return jsonify({"documents": docs}), 200


@documents_bp.get("/shared-with-me")
@login_required
def shared_with_me():
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503
    docs = list_shared_with_user(db, g.current_user["_id"])
    return jsonify({"documents": docs}), 200


@documents_bp.get("/<document_id>")
@login_required
def get_document(document_id):
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503
    doc, status_code, err = get_document_metadata(db, g.current_user, document_id)
    if err:
        return jsonify({"error": err}), status_code
    return jsonify({"document": doc}), 200


@documents_bp.get("/<document_id>/view")
@login_required
def view_document(document_id):
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503
    s3_client = build_s3_client(current_app)
    bucket = current_app.config.get("S3_BUCKET_NAME", "")

    resp, status_code, err = stream_document_response(
        db,
        s3_client,
        bucket,
        user=g.current_user,
        document_id_raw=document_id,
        mode="view",
        request_id=getattr(g, "request_id", None),
    )
    if err:
        return jsonify({"error": err}), status_code
    return resp


@documents_bp.get("/<document_id>/download")
@login_required
def download_document(document_id):
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503
    s3_client = build_s3_client(current_app)
    bucket = current_app.config.get("S3_BUCKET_NAME", "")

    resp, status_code, err = stream_document_response(
        db,
        s3_client,
        bucket,
        user=g.current_user,
        document_id_raw=document_id,
        mode="download",
        request_id=getattr(g, "request_id", None),
    )
    if err:
        return jsonify({"error": err}), status_code
    return resp


@documents_bp.delete("/<document_id>")
@login_required
def remove_document(document_id):
    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503
    s3_client = build_s3_client(current_app)
    bucket = current_app.config.get("S3_BUCKET_NAME", "")

    ok, status_code, msg = delete_document(
        db,
        s3_client,
        bucket,
        user=g.current_user,
        document_id_raw=document_id,
        request_id=getattr(g, "request_id", None),
    )
    if not ok:
        return jsonify({"error": msg}), status_code
    return jsonify({"message": msg}), 200
