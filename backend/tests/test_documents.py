import io

from app.config import TestConfig
from tests.conftest import register_and_login


def _sample_pdf():
    return b"%PDF-1.4\n%DocumentTest\n%%EOF\n"


def test_owner_view_download_and_unauthorized_rejection(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    david_client, _, david_csrf = register_and_login(app, "David", "david@example.com")

    up = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(_sample_pdf()), "secret.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": alice_csrf},
    )
    assert up.status_code == 201
    doc_id = up.get_json()["document"]["id"]

    # Owner can view & download
    v = alice_client.get(f"/api/documents/{doc_id}/view")
    assert v.status_code == 200
    assert v.data == _sample_pdf()
    assert v.headers.get("Cache-Control") == "private, no-store"
    assert v.headers.get("X-Content-Type-Options") == "nosniff"
    assert v.headers.get("Content-Disposition", "").startswith("inline;")

    d = alice_client.get(f"/api/documents/{doc_id}/download")
    assert d.status_code == 200
    assert d.data == _sample_pdf()
    assert d.headers.get("Content-Disposition", "").startswith("attachment;")

    # David (unrelated) cannot view, download, inspect, or delete even with known ID
    assert david_client.get(f"/api/documents/{doc_id}").status_code == 404
    assert david_client.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert david_client.get(f"/api/documents/{doc_id}/download").status_code == 404
    assert david_client.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": david_csrf}).status_code == 404

    # Guessing ObjectId does not bypass authorization
    assert david_client.get("/api/documents/0123456789abcdef01234567/view").status_code == 404
    assert david_client.get("/api/documents/bad-id").status_code == 404


def test_rejects_unsupported_spoofed_traversal_and_oversized_uploads(app):
    alice_client, _, csrf_token = register_and_login(app, "Alice", "alice@example.com")

    # Unsupported (.html / .exe)
    assert (
        alice_client.post(
            "/api/documents/upload",
            data={"file": (io.BytesIO(b"<script>alert(1)</script>"), "bad.html", "text/html")},
            content_type="multipart/form-data",
            headers={"X-CSRFToken": csrf_token},
        ).status_code
        == 400
    )
    # MIME spoofing
    assert (
        alice_client.post(
            "/api/documents/upload",
            data={"file": (io.BytesIO(_sample_pdf()), "fake.pdf", "text/html")},
            content_type="multipart/form-data",
            headers={"X-CSRFToken": csrf_token},
        ).status_code
        == 400
    )
    # Magic-byte spoofing
    assert (
        alice_client.post(
            "/api/documents/upload",
            data={"file": (io.BytesIO(b"MZ\x90\x00exe"), "bad.pdf", "application/pdf")},
            content_type="multipart/form-data",
            headers={"X-CSRFToken": csrf_token},
        ).status_code
        == 400
    )
    # Path traversal
    assert (
        alice_client.post(
            "/api/documents/upload",
            data={"file": (io.BytesIO(_sample_pdf()), "../../etc/passwd.pdf", "application/pdf")},
            content_type="multipart/form-data",
            headers={"X-CSRFToken": csrf_token},
        ).status_code
        == 400
    )
    # Oversized
    assert (
        alice_client.post(
            "/api/documents/upload",
            data={"file": (io.BytesIO(b"A" * (TestConfig.MAX_UPLOAD_SIZE + 100)), "big.txt", "text/plain")},
            content_type="multipart/form-data",
            headers={"X-CSRFToken": csrf_token},
        ).status_code
        == 413
    )


def test_mandatory_audit_blocks_stream_if_audit_fails(app, monkeypatch):
    alice_client, _, csrf_token = register_and_login(app, "Alice", "alice@example.com")
    up = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(_sample_pdf()), "audited.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    doc_id = up.get_json()["document"]["id"]

    from app.services import document_service

    monkeypatch.setattr(
        document_service,
        "record_event",
        lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("Audit write failed")),
    )
    assert alice_client.get(f"/api/documents/{doc_id}/view").status_code == 500
