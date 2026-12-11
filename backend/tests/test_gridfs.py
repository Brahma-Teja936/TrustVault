import hashlib
import io
import zipfile
from datetime import timedelta

from app.services.document_service import reconcile_incomplete_uploads
from app.utils.validators import utc_now
from tests.conftest import register_and_login


def _sample_pdf_bytes() -> bytes:
    return b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"


def _sample_docx_bytes() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            "<w:body><w:p><w:r><w:t>GridFS Confidential Merger</w:t></w:r></w:p></w:body>"
            "</w:document>",
        )
    return buf.getvalue()


def test_gridfs_upload_stores_chunks_and_checksum(app):
    alice_client, _, csrf_token = register_and_login(app, "Alice", "alice@example.com")
    pdf_bytes = _sample_pdf_bytes()

    resp = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(pdf_bytes), "board-notes.pdf", "application/pdf"), "description": "Q4 notes"},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    doc = resp.get_json()["document"]
    assert doc["original_filename"] == "board-notes.pdf"
    assert doc["upload_status"] == "AVAILABLE"
    assert doc["checksum_sha256"] == hashlib.sha256(pdf_bytes).hexdigest()
    assert doc["filename"] != "board-notes.pdf"
    assert doc["file_id"] is not None

    # Verify GridFS collections fs.files and fs.chunks exist and hold the binary
    db = app.extensions["mongo_db"]
    assert db["fs.files"].count_documents({}) == 1
    assert db["fs.chunks"].count_documents({}) == 1
    grid_file = db["fs.files"].find_one()
    assert grid_file["filename"] == doc["filename"]
    assert grid_file["length"] == len(pdf_bytes)


def test_gridfs_rollback_and_reconciliation_on_partial_failure(app, monkeypatch):
    alice_client, _, csrf_token = register_and_login(app, "Alice", "alice@example.com")
    from app.services import document_service

    def broken_record_event(*args, **kwargs):
        if kwargs.get("action") == "DOCUMENT_UPLOADED" and kwargs.get("outcome") == "SUCCESS":
            raise RuntimeError("Audit store failure")
        return {}

    monkeypatch.setattr(document_service, "record_event", broken_record_event)
    resp = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(_sample_pdf_bytes()), "partial.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 500
    db = app.extensions["mongo_db"]
    assert db["fs.files"].count_documents({}) == 0
    assert db["fs.chunks"].count_documents({}) == 0
    assert alice_client.get("/api/documents").get_json()["documents"] == []

    # Test stale upload reconciliation
    from app.services.gridfs_service import store_file_in_gridfs

    orphan_fid = store_file_in_gridfs(
        db,
        generated_filename="orphan.pdf",
        content=b"orphan",
        content_type="application/pdf",
        owner_id="u1",
        checksum_sha256="0" * 64,
    )
    db.documents.insert_one(
        {
            "owner_id": "u1",
            "filename": "orphan.pdf",
            "original_filename": "orphan.pdf",
            "file_id": orphan_fid,
            "file_extension": ".pdf",
            "content_type": "application/pdf",
            "file_size": 6,
            "checksum_sha256": "0" * 64,
            "upload_status": "UPLOADED",
            "created_at": utc_now() - timedelta(minutes=15),
            "updated_at": utc_now() - timedelta(minutes=15),
            "deleted_at": None,
        }
    )
    cleaned = reconcile_incomplete_uploads(db, older_than_seconds=60)
    assert cleaned == 1
    assert db["fs.files"].count_documents({}) == 0


def test_gridfs_delete_removes_file_and_chunks_and_docx_preview(app):
    alice_client, _, csrf_token = register_and_login(app, "Alice", "alice@example.com")
    docx_bytes = _sample_docx_bytes()

    up = alice_client.post(
        "/api/documents/upload",
        data={
            "file": (
                io.BytesIO(docx_bytes),
                "merger.docx",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert up.status_code == 201
    doc_id = up.get_json()["document"]["id"]

    view_resp = alice_client.get(f"/api/documents/{doc_id}/view")
    assert view_resp.status_code == 200
    assert b"GridFS Confidential Merger" in view_resp.data

    dl_resp = alice_client.get(f"/api/documents/{doc_id}/download")
    assert dl_resp.status_code == 200
    assert dl_resp.data == docx_bytes

    db = app.extensions["mongo_db"]
    assert db["fs.files"].count_documents({}) == 1

    # Soft delete moves to Deleted Documents while retaining GridFS binary and blocking access
    del_resp = alice_client.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": csrf_token})
    assert del_resp.status_code == 200
    assert db["fs.files"].count_documents({}) == 1
    assert db["fs.chunks"].count_documents({}) == 1
    assert alice_client.get(f"/api/documents/{doc_id}/view").status_code == 404

    # Permanent delete removes GridFS file and chunks
    perm_resp = alice_client.delete(f"/api/documents/{doc_id}/permanent", headers={"X-CSRFToken": csrf_token})
    assert perm_resp.status_code == 200
    assert db["fs.files"].count_documents({}) == 0
    assert db["fs.chunks"].count_documents({}) == 0
    assert alice_client.get(f"/api/documents/{doc_id}/view").status_code == 404
