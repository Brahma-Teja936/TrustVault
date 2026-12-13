import io
import math
import os
import re
import secrets
import uuid
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timedelta, timezone
from flask import Response

from app.database.connection import get_client, run_in_transaction
from app.models.document_model import serialize_document
from app.services.audit_service import record_event
from app.services.authorization_service import (
    can_download_document,
    can_manage_deleted_document,
    can_manage_document,
    can_view_document,
    is_admin_role,
)
from app.services.gridfs_service import (
    delete_file_from_gridfs,
    open_gridfs_stream,
    store_file_in_gridfs,
)
from app.services.favourite_service import get_user_favourite_doc_ids
from app.services.dashboard_service import (
    MAX_USER_STORAGE_BYTES,
    calculate_user_storage,
    format_bytes_human,
    get_user_upload_lock,
)
from app.services.notification_service import create_notification
from app.services.spam_service import get_suppressed_spam_doc_ids
from app.utils.file_validation import INLINE_VIEWABLE_EXTENSIONS, validate_uploaded_file
from app.utils.validators import iso_utc, parse_object_id, utc_now


def _generate_internal_filename(ext: str) -> str:
    return f"{uuid.uuid4().hex}_{secrets.token_hex(8)}{ext}"


def _extract_word_preview_text(ext: str, raw_bytes: bytes) -> str:
    """Extract safe plain-text preview for .docx/.doc without triggering a binary download in /view."""
    if ext == ".docx":
        try:
            with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
                xml_bytes = zf.read("word/document.xml")
                root = ET.fromstring(xml_bytes)
                paragraphs = []
                for p in root.iter():
                    if p.tag.endswith("}p"):
                        texts = [node.text for node in p.iter() if node.tag.endswith("}t") and node.text]
                        if texts:
                            paragraphs.append("".join(texts))
                return "\n".join(paragraphs) or "(Empty document)"
        except Exception:
            return "(Preview unavailable for this DOCX structure)"
    return "(Legacy .doc binary preview unavailable inline; DOWNLOAD permission required to open locally.)"


def upload_document(
    db,
    *,
    owner: dict,
    file_storage,
    max_size: int,
    storage_quota_bytes: int = MAX_USER_STORAGE_BYTES,
    description: str = "",
    bucket_name: str = "fs",
    request_id: str | None = None,
):
    """
    Recoverable GridFS upload workflow with atomic per-user 1 GB quota enforcement:
    PENDING (quota-reserved under lock) -> UPLOADED -> AVAILABLE (or FAILED).
    Cleans up GridFS file if metadata persistence or audit logging fails.
    """
    validated, err, status_code = validate_uploaded_file(file_storage, max_size=max_size)
    if err:
        record_event(
            db,
            action="DOCUMENT_UPLOADED",
            outcome="FAILURE",
            actor_id=owner["_id"],
            actor_role=owner.get("role", "USER"),
            request_id=request_id,
            details={"reason": err},
        )
        return None, err, status_code

    safe_desc = description.strip()[:500] if isinstance(description, str) else ""
    generated_filename = _generate_internal_filename(validated["file_extension"])
    now = utc_now()

    doc_record = {
        "owner_id": owner["_id"],
        "filename": generated_filename,
        "original_filename": validated["original_filename"],
        "file_id": None,
        "file_extension": validated["file_extension"],
        "content_type": validated["content_type"],
        "file_size": validated["file_size"],
        "checksum_sha256": validated["checksum_sha256"],
        "description": safe_desc,
        "upload_status": "PENDING",
        "is_locked": False,
        "password_hash": None,
        "lock_version": 0,
        "created_at": now,
        "updated_at": now,
        "archived_at": None,
        "deleted_at": None,
        "account_deleted_at": None,
    }

    # Atomic per-user quota check + reservation prevents concurrent uploads from exceeding 1 GB
    with get_user_upload_lock(str(owner["_id"])):
        storage = calculate_user_storage(
            db,
            owner["_id"],
            include_pending=True,
            limit_bytes=storage_quota_bytes,
        )
        if storage["used_bytes"] + validated["file_size"] > storage_quota_bytes:
            remaining_str = format_bytes_human(storage["remaining_bytes"])
            needed_str = format_bytes_human(validated["file_size"])
            record_event(
                db,
                action="DOCUMENT_UPLOADED",
                outcome="FAILURE",
                actor_id=owner["_id"],
                actor_role=owner.get("role", "USER"),
                request_id=request_id,
                details={
                    "reason": "storage_quota_exceeded",
                    "remaining_bytes": storage["remaining_bytes"],
                    "requested_bytes": validated["file_size"],
                    "limit_bytes": storage_quota_bytes,
                },
            )
            return (
                None,
                f"Storage quota exceeded. You have {remaining_str} remaining out of 1 GB, and this file requires {needed_str}.",
                413,
            )

        insert_res = db.documents.insert_one(doc_record)
        doc_record["_id"] = insert_res.inserted_id

    file_id = None
    try:
        file_id = store_file_in_gridfs(
            db,
            generated_filename=generated_filename,
            content=validated["content"],
            content_type=validated["content_type"],
            owner_id=owner["_id"],
            checksum_sha256=validated["checksum_sha256"],
            bucket_name=bucket_name,
        )
    except Exception:
        db.documents.update_one(
            {"_id": doc_record["_id"]},
            {"$set": {"upload_status": "FAILED", "updated_at": utc_now(), "cleanup_completed": True}},
        )
        record_event(
            db,
            action="DOCUMENT_UPLOADED",
            outcome="FAILURE",
            actor_id=owner["_id"],
            actor_role=owner.get("role", "USER"),
            document_id=doc_record["_id"],
            request_id=request_id,
            details={"reason": "gridfs_upload_failed"},
        )
        return None, "Failed to store document in GridFS.", 502

    try:
        db.documents.update_one(
            {"_id": doc_record["_id"]},
            {"$set": {"file_id": file_id, "upload_status": "UPLOADED", "updated_at": utc_now()}},
        )
        record_event(
            db,
            action="DOCUMENT_UPLOADED",
            outcome="SUCCESS",
            actor_id=owner["_id"],
            actor_role=owner.get("role", "USER"),
            document_id=doc_record["_id"],
            request_id=request_id,
            details={
                "filename": validated["original_filename"],
                "file_size": validated["file_size"],
                "checksum_sha256": validated["checksum_sha256"],
            },
        )
        final_ts = utc_now()
        db.documents.update_one(
            {"_id": doc_record["_id"]},
            {"$set": {"upload_status": "AVAILABLE", "updated_at": final_ts}},
        )
        doc_record["file_id"] = file_id
        doc_record["upload_status"] = "AVAILABLE"
        doc_record["updated_at"] = final_ts
        create_notification(
            db,
            recipient_id=owner["_id"],
            notif_type="DOCUMENT_UPLOADED",
            message=f"Your document '{validated['original_filename']}' was uploaded privately to MongoDB GridFS.",
            related_document_id=doc_record["_id"],
        )
        return doc_record, None, 201
    except Exception:
        cleaned = delete_file_from_gridfs(db, file_id, bucket_name=bucket_name) if file_id else True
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


def reconcile_incomplete_uploads(db, bucket_name: str = "fs", older_than_seconds: int = 300) -> int:
    """Clean up orphaned GridFS files from incomplete or failed uploads."""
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
        ok = True
        if doc.get("file_id") is not None:
            ok = delete_file_from_gridfs(db, doc["file_id"], bucket_name=bucket_name)
        if ok:
            db.documents.update_one(
                {"_id": doc["_id"]},
                {"$set": {"upload_status": "FAILED", "cleanup_completed": True, "updated_at": utc_now()}},
            )
            cleaned_count += 1
    return cleaned_count


FILE_TYPE_GROUPS = {
    "pdf": frozenset({".pdf"}),
    "word": frozenset({".doc", ".docx"}),
    "excel": frozenset({".xls", ".xlsx", ".csv"}),
    "image": frozenset({".png", ".jpg", ".jpeg", ".gif", ".webp"}),
}
KNOWN_GROUPED_EXTENSIONS = frozenset().union(*FILE_TYPE_GROUPS.values())


def _parse_iso_date_boundary(raw_date: str | None, *, end_of_day: bool = False):
    if not raw_date or not isinstance(raw_date, str):
        return None, "Invalid date value."
    try:
        dt = datetime.strptime(raw_date.strip(), "%Y-%m-%d").replace(tzinfo=timezone.utc)
        if end_of_day:
            dt = dt + timedelta(days=1) - timedelta(microseconds=1)
        return dt, None
    except ValueError:
        return None, "Dates must follow YYYY-MM-DD format."


def search_owner_documents(
    db,
    owner_id,
    *,
    query_text: str = "",
    file_type: str = "all",
    date_range: str = "all",
    start_date: str | None = None,
    end_date: str | None = None,
    sharing: str = "ALL",
    sort_by: str = "newest",
    page: int | None = None,
    limit: int | None = None,
) -> tuple[dict | None, int, str | None]:
    """
    Search, filter, sort, and optionally paginate documents owned strictly by `owner_id`.
    Operates strictly on document metadata; never reads GridFS binary payloads.
    """
    base_query = {
        "owner_id": owner_id,
        "upload_status": "AVAILABLE",
        "archived_at": None,
        "deleted_at": None,
        "account_deleted_at": None,
    }

    query = dict(base_query)

    q_clean = query_text.strip() if isinstance(query_text, str) else ""
    if q_clean:
        escaped = re.escape(q_clean)
        regex = {"$regex": escaped, "$options": "i"}
        query["$or"] = [
            {"original_filename": regex},
            {"file_extension": regex},
            {"content_type": regex},
            {"description": regex},
        ]

    ftype = (file_type or "all").strip().lower()
    if ftype in FILE_TYPE_GROUPS:
        query["file_extension"] = {"$in": sorted(FILE_TYPE_GROUPS[ftype])}
    elif ftype == "other":
        query["file_extension"] = {"$nin": sorted(KNOWN_GROUPED_EXTENSIONS)}

    drange = (date_range or "all").strip().lower()
    now = utc_now()
    if drange == "today":
        start_today = now.replace(hour=0, minute=0, second=0, microsecond=0)
        query["created_at"] = {"$gte": start_today}
    elif drange == "7d":
        query["created_at"] = {"$gte": now - timedelta(days=7)}
    elif drange == "30d":
        query["created_at"] = {"$gte": now - timedelta(days=30)}
    elif drange == "custom":
        date_cond = {}
        if start_date:
            s_dt, s_err = _parse_iso_date_boundary(start_date, end_of_day=False)
            if s_err:
                return None, 400, s_err
            date_cond["$gte"] = s_dt
        if end_date:
            e_dt, e_err = _parse_iso_date_boundary(end_date, end_of_day=True)
            if e_err:
                return None, 400, e_err
            date_cond["$lte"] = e_dt
        if "$gte" in date_cond and "$lte" in date_cond and date_cond["$gte"] > date_cond["$lte"]:
            return None, 400, "Start date must be before or equal to end date."
        if date_cond:
            query["created_at"] = date_cond

    # Overall stats across owner's non-deleted documents
    all_owner_docs = list(db.documents.find(base_query, {"_id": 1}))
    all_owner_ids = [d["_id"] for d in all_owner_docs]
    share_counts_map = {}
    if all_owner_ids:
        for s in db.shares.find({"document_id": {"$in": all_owner_ids}, "status": "ACTIVE"}, {"document_id": 1}):
            did = s["document_id"]
            share_counts_map[did] = share_counts_map.get(did, 0) + 1
    total_all = len(all_owner_docs)
    shared_all = sum(1 for did in all_owner_ids if share_counts_map.get(did, 0) > 0)

    docs = list(db.documents.find(query))
    fav_ids = get_user_favourite_doc_ids(db, owner_id)

    sharing_mode = (sharing or "ALL").strip().upper()
    enriched = []
    for doc in docs:
        active_shares = share_counts_map.get(doc["_id"], 0)
        if sharing_mode == "SHARED" and active_shares == 0:
            continue
        if sharing_mode == "PRIVATE" and active_shares > 0:
            continue
        serialized = serialize_document(doc, permission="OWNER", share_count=active_shares)
        serialized["is_favourite"] = str(doc["_id"]) in fav_ids
        enriched.append(serialized)

    sort_key = (sort_by or "newest").strip().lower()
    if sort_key == "oldest":
        enriched.sort(key=lambda d: d.get("created_at") or "")
    elif sort_key in ("name_asc", "name"):
        enriched.sort(key=lambda d: (d.get("original_filename") or "").lower())
    elif sort_key == "name_desc":
        enriched.sort(key=lambda d: (d.get("original_filename") or "").lower(), reverse=True)
    elif sort_key in ("size_desc", "size"):
        enriched.sort(key=lambda d: d.get("file_size") or 0, reverse=True)
    elif sort_key == "size_asc":
        enriched.sort(key=lambda d: d.get("file_size") or 0)
    else:
        enriched.sort(key=lambda d: d.get("created_at") or "", reverse=True)

    total_filtered = len(enriched)
    if page is not None or limit is not None:
        safe_limit = max(1, min(int(limit or 8), 100))
        total_pages = max(1, math.ceil(total_filtered / safe_limit))
        safe_page = max(1, min(int(page or 1), total_pages))
        start_idx = (safe_page - 1) * safe_limit
        paged_docs = enriched[start_idx : start_idx + safe_limit]
    else:
        safe_limit = total_filtered or 8
        safe_page = 1
        total_pages = 1
        paged_docs = enriched

    return (
        {
            "documents": paged_docs,
            "total": total_filtered,
            "page": safe_page,
            "limit": safe_limit,
            "total_pages": total_pages,
            "stats": {
                "total": total_all,
                "shared": shared_all,
                "private": total_all - shared_all,
            },
        },
        200,
        None,
    )


def list_owner_documents(db, owner_id) -> list[dict]:
    payload, _, _ = search_owner_documents(db, owner_id)
    return payload["documents"] if payload else []


def list_shared_with_user(db, user_id) -> list[dict]:
    suppressed_doc_ids = get_suppressed_spam_doc_ids(db, user_id)
    shares = list(
        db.shares.find({"recipient_id": user_id, "status": "ACTIVE"}).sort("created_at", -1)
    )
    shares = [s for s in shares if s["document_id"] not in suppressed_doc_ids]
    if not shares:
        return []

    doc_ids = [s["document_id"] for s in shares]
    docs_by_id = {
        d["_id"]: d
        for d in db.documents.find(
            {
                "_id": {"$in": doc_ids},
                "upload_status": "AVAILABLE",
                "archived_at": None,
                "deleted_at": None,
                "account_deleted_at": None,
            }
        )
    }
    owner_ids = list({d["owner_id"] for d in docs_by_id.values()})
    owners_by_id = {
        u["_id"]: u
        for u in db.users.find({"_id": {"$in": owner_ids}}, {"full_name": 1, "name": 1, "email": 1})
    }
    fav_ids = get_user_favourite_doc_ids(db, user_id)

    items = []
    for share in shares:
        doc = docs_by_id.get(share["document_id"])
        if doc is None:
            continue
        owner = owners_by_id.get(doc["owner_id"])
        owner_name = (owner.get("full_name") or owner.get("name", "Unknown")) if owner else "Unknown"
        serialized = serialize_document(doc, permission=share["permission"])
        serialized["share_id"] = str(share["_id"])
        serialized["shared_at"] = iso_utc(share.get("created_at"))
        serialized["is_favourite"] = str(doc["_id"]) in fav_ids
        serialized["owner"] = {
            "id": str(doc["owner_id"]),
            "full_name": owner_name,
            "name": owner_name,
            "email": owner["email"] if owner else "",
        }
        items.append(serialized)
    return items


def get_document_metadata(db, user: dict, document_id_raw: str) -> tuple[dict | None, int, str | None]:
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Document not found."

    doc = db.documents.find_one(
        {
            "_id": doc_oid,
            "archived_at": None,
            "deleted_at": None,
            "account_deleted_at": None,
            "upload_status": "AVAILABLE",
        }
    )
    allowed, status_code, reason = can_view_document(db, user, doc)
    if not allowed:
        return None, status_code, reason

    permission = "OWNER" if reason == "owner" else reason.split(":", 1)[-1]
    share_count = None
    if permission == "OWNER":
        share_count = db.shares.count_documents({"document_id": doc["_id"], "status": "ACTIVE"})
    serialized = serialize_document(doc, permission=permission, share_count=share_count)
    serialized["is_favourite"] = bool(
        db.favourites.find_one({"user_id": user["_id"], "document_id": doc["_id"]}, {"_id": 1})
    )
    if permission != "OWNER":
        owner_doc = db.users.find_one({"_id": doc["owner_id"]}, {"full_name": 1, "name": 1, "email": 1})
        if owner_doc is not None:
            owner_name = owner_doc.get("full_name") or owner_doc.get("name") or owner_doc.get("email", "")
            serialized["owner"] = {
                "id": str(owner_doc["_id"]),
                "full_name": owner_name,
                "name": owner_name,
                "email": owner_doc.get("email", ""),
            }
    return serialized, 200, None


def stream_document_response(
    db,
    *,
    user: dict,
    document_id_raw: str,
    mode: str,
    supplied_password: str | None = None,
    bucket_name: str = "fs",
    request_id: str | None = None,
) -> tuple[Response | None, int, str | None]:
    """
    Authorize, verify per-request document lock password (if locked), open GridFS stream,
    record mandatory audit event, and stream chunks through Flask while checking live
    permission and lock_version between chunks.
    """
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Document not found."

    doc = db.documents.find_one(
        {
            "_id": doc_oid,
            "archived_at": None,
            "deleted_at": None,
            "account_deleted_at": None,
            "upload_status": "AVAILABLE",
        }
    )

    if mode == "view":
        allowed, status_code, reason = can_view_document(db, user, doc)
        audit_action = "DOCUMENT_VIEWED"
    elif mode == "download":
        allowed, status_code, reason = can_download_document(db, user, doc)
        audit_action = "DOCUMENT_DOWNLOADED"
    else:
        return None, 400, "Invalid access mode."

    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": audit_action, "reason": reason},
            )
        return None, status_code, reason

    from app.services.document_lock_service import verify_document_password_for_access

    pw_ok, pw_code, pw_err, _ = verify_document_password_for_access(
        db,
        user=user,
        doc=doc,
        supplied_password=supplied_password,
        mode=mode,
        request_id=request_id,
    )
    if not pw_ok:
        return None, pw_code, pw_err

    try:
        grid_stream = open_gridfs_stream(db, doc["file_id"], bucket_name=bucket_name)
    except Exception:
        return None, 502, "Unable to retrieve document from GridFS storage."

    try:
        record_event(
            db,
            action=audit_action,
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={
                "delivery_stage": "stream_dispatched",
                "access_basis": reason,
                "file_size": doc["file_size"],
            },
        )
    except Exception:
        grid_stream.close()
        return None, 500, "Audit logging failed; access denied."

    if reason != "owner":
        verb = "downloaded" if mode == "download" else "viewed"
        actor_label = user.get("full_name") or user.get("name") or user.get("email") or "A shared recipient"
        create_notification(
            db,
            recipient_id=doc["owner_id"],
            notif_type=audit_action,
            message=f"Your document {doc['original_filename']} was successfully {verb} by a shared recipient.",
            related_document_id=doc["_id"],
            actor_name=actor_label,
        )

    safe_name = doc["original_filename"].replace('"', "_")

    if mode == "view" and doc["file_extension"] not in INLINE_VIEWABLE_EXTENSIONS:
        raw_bytes = grid_stream.read()
        grid_stream.close()
        preview_text = _extract_word_preview_text(doc["file_extension"], raw_bytes)
        resp = Response(preview_text.encode("utf-8"), status=200, mimetype="text/plain; charset=utf-8")
        resp.headers["Content-Disposition"] = f'inline; filename="{safe_name}.txt"'
        resp.headers["Cache-Control"] = "private, no-store"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        return resp, 200, None

    disposition = "inline" if mode == "view" else "attachment"
    auth_checker = can_view_document if mode == "view" else can_download_document

    expected_lock_version = int(doc.get("lock_version", 0) or 0)

    def _generate():
        try:
            while True:
                # Re-verify live permission, archive/delete state, and lock version before emitting each 64 KiB chunk
                still_allowed, _, _ = auth_checker(db, user, doc["_id"])
                if not still_allowed:
                    break
                live_doc = db.documents.find_one(
                    {"_id": doc["_id"], "archived_at": None, "deleted_at": None},
                    {"lock_version": 1},
                )
                if not live_doc or int(live_doc.get("lock_version", 0) or 0) != expected_lock_version:
                    break
                chunk = grid_stream.read(65536)
                if not chunk:
                    break
                yield chunk
        finally:
            grid_stream.close()

    resp = Response(_generate(), status=200, mimetype=doc["content_type"])
    resp.headers["Content-Disposition"] = f'{disposition}; filename="{safe_name}"'
    resp.headers["Cache-Control"] = "private, no-store"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Content-Length"] = str(doc["file_size"])
    return resp, 200, None


def delete_document(
    db,
    *,
    user: dict,
    document_id_raw: str,
    bucket_name: str = "fs",
    request_id: str | None = None,
):
    """
    Soft deletion: keep GridFS binary and metadata for potential recovery,
    hide from active listings, revoke all active shares, and record separate audit events.
    """
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return False, 404, "Document not found."

    doc = db.documents.find_one({"_id": doc_oid, "archived_at": None, "deleted_at": None, "account_deleted_at": None})
    allowed, status_code, reason = can_manage_document(db, user, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "DOCUMENT_DELETED", "reason": reason},
            )
        return False, status_code, reason

    active_shares = list(db.shares.find({"document_id": doc["_id"], "status": "ACTIVE"}))
    now = utc_now()
    client = get_client()

    def _commit_soft_delete(session):
        db.documents.update_one(
            {"_id": doc["_id"], "deleted_at": None},
            {"$set": {"deleted_at": now, "deleted_by": user["_id"], "updated_at": now}},
            session=session,
        )
        if active_shares:
            db.shares.update_many(
                {"document_id": doc["_id"], "status": "ACTIVE"},
                {
                    "$set": {
                        "status": "REVOKED",
                        "revoked_at": now,
                        "revoked_by": user["_id"],
                        "revocation_reason": "document_soft_deleted",
                        "updated_at": now,
                    }
                },
                session=session,
            )
        db.favourites.delete_many({"document_id": doc["_id"]}, session=session)

        record_event(
            db,
            action="DOCUMENT_DELETED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={
                "deletion_mode": "soft_delete",
                "filename": doc.get("original_filename", ""),
                "gridfs_retained": True,
                "invalidated_share_count": len(active_shares),
                "access_basis": reason,
            },
            session=session,
        )
        create_notification(
            db,
            recipient_id=doc["owner_id"],
            notif_type="DOCUMENT_DELETED",
            message=f"Document '{doc['original_filename']}' was moved to Deleted Documents.",
            related_document_id=doc["_id"],
            session=session,
        )

        # Record separate audit event(s) for invalidated sharing permissions
        for share in active_shares:
            record_event(
                db,
                action="ACCESS_REVOKED",
                outcome="SUCCESS",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                target_user_id=share["recipient_id"],
                request_id=request_id,
                details={
                    "share_id": str(share["_id"]),
                    "previous_permission": share.get("permission"),
                    "reason": "document_soft_deleted",
                },
                session=session,
            )
            create_notification(
                db,
                recipient_id=share["recipient_id"],
                notif_type="ACCESS_REVOKED",
                title="Shared document unavailable",
                message=f"Previously shared document '{doc['original_filename']}' became unavailable because its owner deleted it.",
                related_document_id=doc["_id"],
                session=session,
            )

    run_in_transaction(client, _commit_soft_delete)
    return True, 200, "Document moved to Deleted Documents."


def list_deleted_documents(db, user: dict, bucket_name: str = "fs") -> list[dict]:
    """Return deleted documents owned by the user (or all deleted documents for authorized ADMIN/super_admin)."""
    query = {"deleted_at": {"$ne": None}, "archived_at": None, "account_deleted_at": None, "upload_status": "AVAILABLE"}
    if not is_admin_role(user):
        query["owner_id"] = user["_id"]

    docs = list(db.documents.find(query).sort("deleted_at", -1))
    if not docs:
        return []

    owner_ids = list({d["owner_id"] for d in docs})
    owners_by_id = {
        u["_id"]: u
        for u in db.users.find({"_id": {"$in": owner_ids}}, {"full_name": 1, "name": 1, "email": 1})
    }
    files_col = db[f"{bucket_name}.files"]

    items = []
    for doc in docs:
        owner = owners_by_id.get(doc["owner_id"])
        owner_name = (owner.get("full_name") or owner.get("name") or owner.get("email", "")) if owner else "Unknown"
        file_id = doc.get("file_id")
        recoverable = bool(file_id is not None and files_col.find_one({"_id": file_id}, {"_id": 1}) is not None)
        perm = "OWNER" if str(doc["owner_id"]) == str(user["_id"]) else "ADMIN"
        serialized = serialize_document(doc, permission=perm)
        serialized["owner"] = {
            "id": str(doc["owner_id"]),
            "full_name": owner_name,
            "name": owner_name,
            "email": owner.get("email", "") if owner else "",
        }
        serialized["recoverable"] = recoverable
        serialized["storage_status"] = "RECOVERABLE" if recoverable else "BINARY_PURGED"
        items.append(serialized)
    return items


def restore_deleted_document(
    db,
    *,
    user: dict,
    document_id_raw: str,
    bucket_name: str = "fs",
    request_id: str | None = None,
) -> tuple[dict | None, int, str]:
    """
    Restore a soft-deleted document exclusively as PRIVATE for its original owner.
    All prior sharing permissions remain revoked/invalidated; previous recipients do NOT regain access.
    """
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Deleted document not found."

    doc = db.documents.find_one({"_id": doc_oid, "deleted_at": {"$ne": None}, "account_deleted_at": None})
    allowed, status_code, reason = can_manage_deleted_document(db, user, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "DOCUMENT_RESTORE", "reason": reason},
            )
        return None, status_code, reason

    file_id = doc.get("file_id")
    if file_id is None or db[f"{bucket_name}.files"].find_one({"_id": file_id}, {"_id": 1}) is None:
        return None, 409, "Stored document binary is unavailable in GridFS and cannot be restored."

    now = utc_now()
    client = get_client()
    prior_shares = list(db.shares.find({"document_id": doc["_id"]}, {"_id": 1, "recipient_id": 1, "status": 1}))
    previous_recipient_ids = sorted({str(s["recipient_id"]) for s in prior_shares})

    def _commit_restore(session):
        res = db.documents.update_one(
            {"_id": doc["_id"], "deleted_at": {"$ne": None}},
            {
                "$set": {
                    "deleted_at": None,
                    "deleted_by": None,
                    "restored_at": now,
                    "restored_by": user["_id"],
                    "updated_at": now,
                }
            },
            session=session,
        )
        if res.modified_count == 0:
            return False

        # Ensure EVERY share record is invalidated so restored document returns strictly PRIVATE
        db.shares.update_many(
            {"document_id": doc["_id"]},
            {
                "$set": {
                    "status": "REVOKED",
                    "revoked_at": now,
                    "revoked_by": user["_id"],
                    "invalidated_on_restore": True,
                    "updated_at": now,
                }
            },
            session=session,
        )

        record_event(
            db,
            action="DOCUMENT_RESTORE",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={
                "filename": doc.get("original_filename", ""),
                "restored_status": "PRIVATE",
                "access_basis": reason,
            },
            session=session,
        )
        record_event(
            db,
            action="PERMISSION_CHANGED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={
                "operation": "restore_permissions_invalidated",
                "invalidated_share_count": len(prior_shares),
                "previous_recipient_ids": previous_recipient_ids,
                "restored_status": "PRIVATE",
            },
            session=session,
        )
        create_notification(
            db,
            recipient_id=doc["owner_id"],
            notif_type="DOCUMENT_RESTORE",
            message=f"Deleted document '{doc['original_filename']}' was restored as private. Previous sharing permissions were removed.",
            related_document_id=doc["_id"],
            session=session,
        )
        return True

    restored = run_in_transaction(client, _commit_restore)
    if not restored:
        return None, 404, "Deleted document not found."

    updated_doc = db.documents.find_one({"_id": doc["_id"]})
    serialized = serialize_document(updated_doc, permission="OWNER", share_count=0)
    return (
        serialized,
        200,
        "Document restored as private. Previous sharing permissions have been removed.",
    )


def permanently_delete_document(
    db,
    *,
    user: dict,
    document_id_raw: str,
    bucket_name: str = "fs",
    request_id: str | None = None,
) -> tuple[bool, int, str]:
    """
    Permanently remove a deleted document's GridFS file and metadata record
    while preserving immutable audit history. Owner or authorized ADMIN only.
    """
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return False, 404, "Deleted document not found."

    doc = db.documents.find_one({"_id": doc_oid, "deleted_at": {"$ne": None}, "account_deleted_at": None})
    allowed, status_code, reason = can_manage_deleted_document(db, user, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "DOCUMENT_PERMANENTLY_DELETED", "reason": reason},
            )
        return False, status_code, reason

    gridfs_deleted = True
    if doc.get("file_id") is not None:
        gridfs_deleted = delete_file_from_gridfs(db, doc["file_id"], bucket_name=bucket_name)

    now = utc_now()
    client = get_client()

    def _commit_permanent_delete(session):
        res = db.documents.delete_one(
            {"_id": doc["_id"], "deleted_at": {"$ne": None}},
            session=session,
        )
        if res.deleted_count == 0:
            return False
        db.shares.update_many(
            {"document_id": doc["_id"], "status": "ACTIVE"},
            {"$set": {"status": "REVOKED", "revoked_at": now, "revoked_by": user["_id"], "updated_at": now}},
            session=session,
        )
        db.favourites.delete_many({"document_id": doc["_id"]}, session=session)
        record_event(
            db,
            action="DOCUMENT_PERMANENTLY_DELETED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={
                "filename": doc.get("original_filename", ""),
                "checksum_sha256": doc.get("checksum_sha256", ""),
                "deleted_at": iso_utc(doc.get("deleted_at")),
                "gridfs_deleted": gridfs_deleted,
                "access_basis": reason,
            },
            session=session,
        )
        create_notification(
            db,
            recipient_id=doc["owner_id"],
            notif_type="DOCUMENT_PERMANENTLY_DELETED",
            message=f"Document '{doc['original_filename']}' was permanently deleted from TrustVault.",
            related_document_id=doc["_id"],
            session=session,
        )
        return True

    removed = run_in_transaction(client, _commit_permanent_delete)
    if not removed:
        return False, 404, "Deleted document not found."
    return True, 200, "Document permanently deleted."
