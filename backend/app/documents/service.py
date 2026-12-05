import io
import os
import xml.etree.ElementTree as ET
import zipfile
from datetime import timedelta
from botocore.exceptions import BotoCoreError, ClientError
from flask import Response, stream_with_context

from app.audit.service import record_event
from app.authorization.service import (
    can_delete_document,
    can_download_document,
    can_view_document,
)
from app.documents.s3_client import (
    delete_private_object,
    generate_random_s3_key,
    get_private_object,
    upload_private_object,
)
from app.documents.validation import INLINE_VIEWABLE_EXTENSIONS, validate_uploaded_file
from app.utils.validators import iso_utc, parse_object_id, utc_now


def serialize_document(doc: dict | None, *, permission: str | None = None, share_count: int | None = None) -> dict | None:
    """Serialize document metadata safely (never expose s3_key or stored_filename)."""
    if not doc:
        return None
    data = {
        "id": str(doc["_id"]),
        "owner_id": str(doc["owner_id"]),
        "original_filename": doc["original_filename"],
        "file_extension": doc["file_extension"],
        "mime_type": doc["mime_type"],
        "file_size": doc["file_size"],
        "sha256_checksum": doc["sha256_checksum"],
        "upload_status": doc["upload_status"],
        "created_at": iso_utc(doc.get("created_at")),
        "updated_at": iso_utc(doc.get("updated_at")),
    }
    if permission is not None:
        data["permission"] = permission
    if share_count is not None:
        data["share_count"] = share_count
    return data


def _extract_office_preview_text(ext: str, raw_bytes: bytes) -> str:
    """Safely extract plain-text preview for .docx / .xlsx without serving downloadable binary."""
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            if ext == ".docx":
                xml_bytes = zf.read("word/document.xml")
                root = ET.fromstring(xml_bytes)
                paragraphs = []
                for p in root.iter():
                    if p.tag.endswith("}p"):
                        texts = [node.text for node in p.iter() if node.tag.endswith("}t") and node.text]
                        if texts:
                            paragraphs.append("".join(texts))
                return "\n".join(paragraphs) or "(Empty document)"
            if ext == ".xlsx":
                lines = []
                shared = []
                if "xl/sharedStrings.xml" in zf.namelist():
                    ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
                    for si in ss_root.iter():
                        if si.tag.endswith("}si"):
                            t_parts = [n.text for n in si.iter() if n.tag.endswith("}t") and n.text]
                            shared.append("".join(t_parts))
                sheet_names = sorted(n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"))
                for sname in sheet_names[:5]:
                    lines.append(f"--- {os.path.basename(sname)} ---")
                    s_root = ET.fromstring(zf.read(sname))
                    for row in s_root.iter():
                        if row.tag.endswith("}row"):
                            cells = []
                            for c in row:
                                if not c.tag.endswith("}c"):
                                    continue
                                c_type = c.attrib.get("t", "")
                                v_node = next((child for child in c if child.tag.endswith("}v")), None)
                                if v_node is None or v_node.text is None:
                                    cells.append("")
                                elif c_type == "s" and v_node.text.isdigit():
                                    idx = int(v_node.text)
                                    cells.append(shared[idx] if idx < len(shared) else "")
                                else:
                                    cells.append(v_node.text)
                            if any(cells):
                                lines.append(" | ".join(cells))
                return "\n".join(lines) or "(Empty workbook)"
    except Exception:
        return "(Preview unavailable for this document structure)"
    return "(Preview unavailable)"


def upload_document(db, s3_client, bucket_name: str, *, owner: dict, file_storage, max_size: int, request_id: str | None = None):
    """
    Recoverable upload state machine: PENDING -> UPLOADED -> AVAILABLE (or FAILED).
    Never marks a document AVAILABLE unless S3 upload, metadata update, and audit log succeed.
    """
    validated, err, status_code = validate_uploaded_file(file_storage, max_size=max_size)
    if err:
        record_event(
            db,
            action="DOCUMENT_UPLOAD",
            outcome="FAILURE",
            actor_id=owner["_id"],
            actor_role=owner["role"],
            request_id=request_id,
            metadata={"reason": err},
        )
        return None, err, status_code

    s3_key = generate_random_s3_key()
    stored_filename = os.path.basename(s3_key)
    now = utc_now()

    doc_record = {
        "owner_id": owner["_id"],
        "original_filename": validated["original_filename"],
        "stored_filename": stored_filename,
        "s3_key": s3_key,
        "file_extension": validated["file_extension"],
        "mime_type": validated["mime_type"],
        "file_size": validated["file_size"],
        "sha256_checksum": validated["sha256_checksum"],
        "upload_status": "PENDING",
        "created_at": now,
        "updated_at": now,
        "deleted_at": None,
    }
    insert_res = db.documents.insert_one(doc_record)
    doc_record["_id"] = insert_res.inserted_id

    # Step 1: Upload object to private S3 bucket
    try:
        upload_private_object(
            s3_client,
            bucket_name,
            s3_key,
            validated["content"],
            validated["mime_type"],
        )
    except (BotoCoreError, ClientError, RuntimeError):
        db.documents.update_one(
            {"_id": doc_record["_id"]},
            {"$set": {"upload_status": "FAILED", "updated_at": utc_now(), "cleanup_completed": True}},
        )
        record_event(
            db,
            action="DOCUMENT_UPLOAD",
            outcome="FAILURE",
            actor_id=owner["_id"],
            actor_role=owner["role"],
            document_id=doc_record["_id"],
            request_id=request_id,
            metadata={"reason": "s3_upload_failed"},
        )
        return None, "Failed to store document in private storage.", 502

    # Step 2: Mark UPLOADED, record audit event, then promote to AVAILABLE
    try:
        db.documents.update_one(
            {"_id": doc_record["_id"]},
            {"$set": {"upload_status": "UPLOADED", "updated_at": utc_now()}},
        )
        record_event(
            db,
            action="DOCUMENT_UPLOAD",
            outcome="SUCCESS",
            actor_id=owner["_id"],
            actor_role=owner["role"],
            document_id=doc_record["_id"],
            request_id=request_id,
            metadata={
                "filename": validated["original_filename"],
                "file_size": validated["file_size"],
                "sha256_checksum": validated["sha256_checksum"],
            },
        )
        final_ts = utc_now()
        db.documents.update_one(
            {"_id": doc_record["_id"]},
            {"$set": {"upload_status": "AVAILABLE", "updated_at": final_ts}},
        )
        doc_record["upload_status"] = "AVAILABLE"
        doc_record["updated_at"] = final_ts
        return doc_record, None, 201
    except Exception:
        # Compensating cleanup: never leave an unaudited/partial object exposed
        cleaned = delete_private_object(s3_client, bucket_name, s3_key)
        db.documents.update_one(
            {"_id": doc_record["_id"]},
            {
                "$set": {
                    "upload_status": "FAILED",
                    "updated_at": utc_now(),
                    "cleanup_completed": cleaned,
                }
            },
        )
        return None, "Document upload failed during metadata finalization.", 500


def reconcile_incomplete_uploads(db, s3_client, bucket_name: str, older_than_seconds: int = 300) -> int:
    """Clean up orphaned S3 objects from PENDING, UPLOADED, or uncleaned FAILED uploads."""
    cutoff = utc_now() - timedelta(seconds=older_than_seconds)
    stale = db.documents.find(
        {
            "upload_status": {"$in": ["PENDING", "UPLOADED", "FAILED"]},
            "cleanup_completed": {"$ne": True},
            "updated_at": {"$lte": cutoff},
        }
    )
    cleaned_count = 0
    for doc in stale:
        ok = delete_private_object(s3_client, bucket_name, doc["s3_key"])
        if ok:
            db.documents.update_one(
                {"_id": doc["_id"]},
                {"$set": {"upload_status": "FAILED", "cleanup_completed": True, "updated_at": utc_now()}},
            )
            cleaned_count += 1
    return cleaned_count


def list_owner_documents(db, owner_id) -> list[dict]:
    """List AVAILABLE, non-deleted documents owned by the user with active share counts."""
    docs = list(
        db.documents.find(
            {
                "owner_id": owner_id,
                "upload_status": "AVAILABLE",
                "deleted_at": None,
            }
        ).sort("created_at", -1)
    )
    result = []
    for doc in docs:
        active_shares = db.shares.count_documents({"document_id": doc["_id"], "status": "ACTIVE"})
        result.append(serialize_document(doc, permission="OWNER", share_count=active_shares))
    return result


def list_shared_with_user(db, user_id) -> list[dict]:
    """List AVAILABLE, non-deleted documents with an ACTIVE share for this recipient."""
    shares = list(
        db.shares.find(
            {
                "shared_with_user_id": user_id,
                "status": "ACTIVE",
            }
        ).sort("created_at", -1)
    )
    if not shares:
        return []

    doc_ids = [s["document_id"] for s in shares]
    docs_by_id = {
        d["_id"]: d
        for d in db.documents.find(
            {
                "_id": {"$in": doc_ids},
                "upload_status": "AVAILABLE",
                "deleted_at": None,
            }
        )
    }
    owner_ids = list({d["owner_id"] for d in docs_by_id.values()})
    owners_by_id = {
        u["_id"]: u
        for u in db.users.find({"_id": {"$in": owner_ids}}, {"name": 1, "email": 1})
    }

    items = []
    for share in shares:
        doc = docs_by_id.get(share["document_id"])
        if doc is None:
            continue
        owner = owners_by_id.get(doc["owner_id"])
        serialized = serialize_document(doc, permission=share["permission"])
        serialized["share_id"] = str(share["_id"])
        serialized["shared_at"] = iso_utc(share.get("created_at"))
        serialized["owner"] = {
            "id": str(doc["owner_id"]),
            "name": owner["name"] if owner else "Unknown",
            "email": owner["email"] if owner else "",
        }
        items.append(serialized)
    return items


def get_document_metadata(db, user: dict, document_id_raw: str) -> tuple[dict | None, int, str | None]:
    """Retrieve document metadata only if user is authorized to view it."""
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Document not found."

    doc = db.documents.find_one({"_id": doc_oid, "deleted_at": None, "upload_status": "AVAILABLE"})
    allowed, status_code, reason = can_view_document(db, user, doc)
    if not allowed:
        return None, status_code, reason

    permission = "OWNER" if reason == "owner" else reason.split(":", 1)[-1]
    share_count = None
    if permission == "OWNER":
        share_count = db.shares.count_documents({"document_id": doc["_id"], "status": "ACTIVE"})
    return serialize_document(doc, permission=permission, share_count=share_count), 200, None


def stream_document_response(
    db,
    s3_client,
    bucket_name: str,
    *,
    user: dict,
    document_id_raw: str,
    mode: str,
    request_id: str | None = None,
) -> tuple[Response | None, int, str | None]:
    """
    Authorize, fetch from private S3, record mandatory audit event, and stream through Flask.
    Never exposes S3 URLs. Never serves a document if audit recording fails.
    """
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Document not found."

    doc = db.documents.find_one({"_id": doc_oid, "deleted_at": None, "upload_status": "AVAILABLE"})

    if mode == "view":
        allowed, status_code, reason = can_view_document(db, user, doc)
        audit_action = "DOCUMENT_VIEW"
    elif mode == "download":
        allowed, status_code, reason = can_download_document(db, user, doc)
        audit_action = "DOCUMENT_DOWNLOAD"
    else:
        return None, 400, "Invalid access mode."

    if not allowed:
        if doc is not None:
            record_event(
                db,
                action=audit_action,
                outcome="DENIED",
                actor_id=user["_id"],
                actor_role=user["role"],
                document_id=doc["_id"],
                request_id=request_id,
                metadata={"reason": reason},
            )
        return None, status_code, reason

    try:
        s3_obj = get_private_object(s3_client, bucket_name, doc["s3_key"])
    except (BotoCoreError, ClientError, RuntimeError):
        return None, 502, "Unable to retrieve document from secure storage."

    # Mandatory audit write before streaming any bytes
    try:
        record_event(
            db,
            action=audit_action,
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user["role"],
            document_id=doc["_id"],
            request_id=request_id,
            metadata={
                "delivery_stage": "stream_dispatched",
                "access_basis": reason,
                "file_size": doc["file_size"],
            },
        )
    except Exception:
        body = s3_obj.get("Body")
        if body is not None and hasattr(body, "close"):
            body.close()
        return None, 500, "Audit logging failed; access denied."

    body_stream = s3_obj["Body"]
    safe_name = doc["original_filename"].replace('"', "_")

    # For VIEW mode on non-inline Office docs, return safe extracted plain-text preview
    if mode == "view" and doc["file_extension"] not in INLINE_VIEWABLE_EXTENSIONS:
        raw_bytes = body_stream.read()
        if hasattr(body_stream, "close"):
            body_stream.close()
        preview_text = _extract_office_preview_text(doc["file_extension"], raw_bytes)
        resp = Response(preview_text.encode("utf-8"), status=200, mimetype="text/plain; charset=utf-8")
        resp.headers["Content-Disposition"] = f'inline; filename="{safe_name}.txt"'
        resp.headers["Cache-Control"] = "private, no-store"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        return resp, 200, None

    disposition = "inline" if mode == "view" else "attachment"

    def _generate():
        try:
            for chunk in body_stream.iter_chunks(chunk_size=65536):
                if chunk:
                    yield chunk
        finally:
            if hasattr(body_stream, "close"):
                body_stream.close()

    resp = Response(stream_with_context(_generate()), status=200, mimetype=doc["mime_type"])
    resp.headers["Content-Disposition"] = f'{disposition}; filename="{safe_name}"'
    resp.headers["Cache-Control"] = "private, no-store"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Content-Length"] = str(doc["file_size"])
    return resp, 200, None


def delete_document(db, s3_client, bucket_name: str, *, user: dict, document_id_raw: str, request_id: str | None = None):
    """Soft-delete document, revoke active shares, remove private S3 object, and audit."""
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return False, 404, "Document not found."

    doc = db.documents.find_one({"_id": doc_oid, "deleted_at": None})
    allowed, status_code, reason = can_delete_document(db, user, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="DOCUMENT_DELETE",
                outcome="DENIED",
                actor_id=user["_id"],
                actor_role=user["role"],
                document_id=doc["_id"],
                request_id=request_id,
                metadata={"reason": reason},
            )
        return False, status_code, reason

    now = utc_now()
    db.documents.update_one(
        {"_id": doc["_id"]},
        {"$set": {"deleted_at": now, "updated_at": now}},
    )
    db.shares.update_many(
        {"document_id": doc["_id"], "status": "ACTIVE"},
        {"$set": {"status": "REVOKED", "revoked_at": now, "revoked_by": user["_id"], "updated_at": now}},
    )

    s3_deleted = delete_private_object(s3_client, bucket_name, doc["s3_key"])
    record_event(
        db,
        action="DOCUMENT_DELETE",
        outcome="SUCCESS",
        actor_id=user["_id"],
        actor_role=user["role"],
        document_id=doc["_id"],
        request_id=request_id,
        metadata={"s3_deleted": s3_deleted, "access_basis": reason},
    )
    return True, 200, "Document deleted."
