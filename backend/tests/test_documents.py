import hashlib
import io
import zipfile
from datetime import timedelta

from app.config import TestConfig
from app.documents.s3_client import verify_bucket_is_private
from app.documents.service import reconcile_incomplete_uploads
from app.utils.validators import utc_now
from tests.conftest import get_csrf_headers, register_and_login


def _sample_pdf_bytes() -> bytes:
    return b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"


def _sample_docx_bytes() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            "<w:body><w:p><w:r><w:t>Confidential Merger Plan</w:t></w:r></w:p></w:body>"
            "</w:document>",
        )
    return buf.getvalue()


def test_private_s3_bucket_check(s3_client):
    is_priv, details = verify_bucket_is_private(s3_client, TestConfig.S3_BUCKET_NAME)
    assert is_priv is True
    assert details["public_access_block"]["BlockPublicAcls"] is True

    s3_client.delete_public_access_block(Bucket=TestConfig.S3_BUCKET_NAME)
    is_priv_after, _ = verify_bucket_is_private(s3_client, TestConfig.S3_BUCKET_NAME)
    assert is_priv_after is False


def test_upload_valid_pdf_to_private_s3_and_stream(app, s3_client):
    alice_client, alice, csrf_token = register_and_login(app, "Alice", "alice@example.com")
    pdf_bytes = _sample_pdf_bytes()

    resp = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(pdf_bytes), "secret-plan.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    doc = resp.get_json()["document"]
    assert doc["original_filename"] == "secret-plan.pdf"
    assert doc["upload_status"] == "AVAILABLE"
    assert doc["sha256_checksum"] == hashlib.sha256(pdf_bytes).hexdigest()
    # S3 key and stored filename must NEVER be exposed to frontend
    assert "s3_key" not in doc
    assert "stored_filename" not in doc

    # Verify S3 object exists with unpredictable key (not original filename) and SSE-AES256
    objs = s3_client.list_objects_v2(Bucket=TestConfig.S3_BUCKET_NAME).get("Contents", [])
    assert len(objs) == 1
    assert "secret-plan.pdf" not in objs[0]["Key"]
    head = s3_client.head_object(Bucket=TestConfig.S3_BUCKET_NAME, Key=objs[0]["Key"])
    assert head.get("ServerSideEncryption") == "AES256"

    # Owner view stream
    view_resp = alice_client.get(f"/api/documents/{doc['id']}/view")
    assert view_resp.status_code == 200
    assert view_resp.data == pdf_bytes
    assert view_resp.headers.get("Cache-Control") == "private, no-store"
    assert view_resp.headers.get("X-Content-Type-Options") == "nosniff"
    assert view_resp.headers.get("Content-Disposition", "").startswith("inline;")

    # Owner download stream
    dl_resp = alice_client.get(f"/api/documents/{doc['id']}/download")
    assert dl_resp.status_code == 200
    assert dl_resp.data == pdf_bytes
    assert dl_resp.headers.get("Content-Disposition", "").startswith("attachment;")

    # Audit events created for upload, view, download
    db = app.extensions["mongo_db"]
    actions = [e["action"] for e in db.audit_logs.find({"document_id": doc["id"]}).sort("sequence_number", 1)]
    assert actions == ["DOCUMENT_UPLOAD", "DOCUMENT_VIEW", "DOCUMENT_DOWNLOAD"]


def test_upload_rejects_malicious_files_spoofing_traversal_and_oversize(app, s3_client):
    alice_client, _, csrf_token = register_and_login(app, "Alice", "alice@example.com")

    # 1. Disallowed extension (.html / .exe)
    bad_ext = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"<script>alert(1)</script>"), "xss.html", "text/html")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert bad_ext.status_code == 400

    # 2. MIME spoofing (.pdf with text/html MIME)
    bad_mime = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(_sample_pdf_bytes()), "fake.pdf", "text/html")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert bad_mime.status_code == 400

    # 3. Magic-byte spoofing (PE executable renamed to .pdf with application/pdf)
    bad_sig = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"MZ\x90\x00not-a-pdf"), "malware.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert bad_sig.status_code == 400

    # 4. Path traversal filename
    traversal = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(_sample_pdf_bytes()), "../../etc/passwd.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert traversal.status_code == 400

    # 5. Empty file
    empty = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b""), "empty.txt", "text/plain")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert empty.status_code == 400

    # 6. Oversized upload (> TestConfig.MAX_UPLOAD_SIZE)
    oversized = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"A" * (TestConfig.MAX_UPLOAD_SIZE + 100)), "big.txt", "text/plain")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert oversized.status_code == 413

    # None of the rejected uploads should leave objects in S3
    assert s3_client.list_objects_v2(Bucket=TestConfig.S3_BUCKET_NAME).get("Contents", []) == []


def test_upload_rollback_and_reconciliation_on_partial_failure(app, s3_client, monkeypatch):
    alice_client, _, csrf_token = register_and_login(app, "Alice", "alice@example.com")

    # Simulate audit write failure AFTER S3 upload succeeds
    from app.documents import service as doc_service

    def broken_record_event(*args, **kwargs):
        if kwargs.get("action") == "DOCUMENT_UPLOAD" and kwargs.get("outcome") == "SUCCESS":
            raise RuntimeError("Simulated audit write outage")
        return {}

    monkeypatch.setattr(doc_service, "record_event", broken_record_event)

    resp = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(_sample_pdf_bytes()), "partial.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 500
    # S3 object must be rolled back and document must NOT be AVAILABLE
    assert s3_client.list_objects_v2(Bucket=TestConfig.S3_BUCKET_NAME).get("Contents", []) == []
    assert alice_client.get("/api/documents").get_json()["documents"] == []

    # Now test reconciliation of an orphaned stale UPLOADED object
    db = app.extensions["mongo_db"]
    orphan_key = "vault/orphan/test.encbin"
    s3_client.put_object(Bucket=TestConfig.S3_BUCKET_NAME, Key=orphan_key, Body=b"orphan")
    db.documents.insert_one(
        {
            "owner_id": "u1",
            "original_filename": "orphan.pdf",
            "stored_filename": "test.encbin",
            "s3_key": orphan_key,
            "file_extension": ".pdf",
            "mime_type": "application/pdf",
            "file_size": 6,
            "sha256_checksum": "0" * 64,
            "upload_status": "UPLOADED",
            "created_at": utc_now() - timedelta(minutes=15),
            "updated_at": utc_now() - timedelta(minutes=15),
            "deleted_at": None,
        }
    )
    cleaned = reconcile_incomplete_uploads(db, s3_client, TestConfig.S3_BUCKET_NAME, older_than_seconds=60)
    assert cleaned == 1
    assert s3_client.list_objects_v2(Bucket=TestConfig.S3_BUCKET_NAME).get("Contents", []) == []


def test_mandatory_audit_blocks_stream_if_audit_fails(app, monkeypatch):
    alice_client, _, csrf_token = register_and_login(app, "Alice", "alice@example.com")
    up = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(_sample_pdf_bytes()), "audited.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    doc_id = up.get_json()["document"]["id"]

    from app.documents import service as doc_service

    monkeypatch.setattr(doc_service, "record_event", lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("Audit down")))
    view_resp = alice_client.get(f"/api/documents/{doc_id}/view")
    assert view_resp.status_code == 500


def test_unauthorized_access_malformed_id_and_delete(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    david_client, _, david_csrf = register_and_login(app, "David", "david@example.com")

    up = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(_sample_docx_bytes()), "board.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": alice_csrf},
    )
    assert up.status_code == 201
    doc_id = up.get_json()["document"]["id"]

    # Safe plain-text preview on /view for .docx
    view_docx = alice_client.get(f"/api/documents/{doc_id}/view")
    assert view_docx.status_code == 200
    assert b"Confidential Merger Plan" in view_docx.data

    # David cannot view, download, inspect metadata, or delete
    assert david_client.get(f"/api/documents/{doc_id}").status_code == 404
    assert david_client.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert david_client.get(f"/api/documents/{doc_id}/download").status_code == 404
    assert david_client.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": david_csrf}).status_code == 404

    # Malformed IDs return 404
    assert alice_client.get("/api/documents/not-a-valid-object-id").status_code == 404
    assert alice_client.get("/api/documents/../../etc/passwd/view").status_code == 404

    # Alice deletes document -> subsequent access denied
    del_resp = alice_client.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf})
    assert del_resp.status_code == 200
    assert alice_client.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert alice_client.get("/api/documents").get_json()["documents"] == []
