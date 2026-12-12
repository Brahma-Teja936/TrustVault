import io
from concurrent.futures import ThreadPoolExecutor

from app.services.dashboard_service import MAX_USER_STORAGE_BYTES
from tests.conftest import get_csrf_headers, register_and_login


def _upload_bytes(client, csrf_token, filename="file.pdf", payload_len=200, mime="application/pdf"):
    body = b"%PDF-1.4\n%" + (b"X" * payload_len) + b"\n%%EOF\n"
    return (
        client.post(
            "/api/documents/upload",
            data={"file": (io.BytesIO(body), filename, mime)},
            content_type="multipart/form-data",
            headers={"X-CSRFToken": csrf_token},
        ),
        len(body),
    )


def test_dashboard_analytics_endpoints_accurate_storage_and_strict_user_scoping(app):
    alice_c, alice, alice_csrf = register_and_login(app, "Alice Analytics", "alice_dash@example.com")
    bob_c, bob, bob_csrf = register_and_login(app, "Bob Recipient", "bob_dash@example.com")

    # 1. Newly registered user starts at 0 usage and full 1 GB allocation (1,073,741,824 bytes)
    init_storage = alice_c.get("/api/user/dashboard/storage").get_json()
    assert init_storage["used_bytes"] == 0
    assert init_storage["limit_bytes"] == MAX_USER_STORAGE_BYTES == 1073741824
    assert init_storage["remaining_bytes"] == 1073741824
    assert init_storage["usage_percentage"] == 0

    # 2. Upload increases used storage and updates summary/documents analytics
    r_pdf, pdf_len = _upload_bytes(alice_c, alice_csrf, filename="q1.pdf", payload_len=500)
    assert r_pdf.status_code == 201
    doc_pdf = r_pdf.get_json()["document"]

    png_bytes = b"\x89PNG\r\n\x1a\n" + b"Z" * 150
    png_len = len(png_bytes)
    r_png = alice_c.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(png_bytes), "chart.png", "image/png")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": get_csrf_headers(alice_c)["X-CSRFToken"]},
    )
    assert r_png.status_code == 201
    doc_png = r_png.get_json()["document"]

    st_after = alice_c.get("/api/user/dashboard/storage").get_json()
    assert st_after["used_bytes"] == pdf_len + png_len
    assert st_after["remaining_bytes"] == 1073741824 - (pdf_len + png_len)
    assert st_after["file_count"] == 2

    # 3. Sharing, viewing, downloading, and marking spam do NOT change recipient's or owner's storage
    s_view = alice_c.post(
        "/api/shares",
        json={"document_id": doc_pdf["id"], "recipient_email": "bob_dash@example.com", "permission": "VIEW"},
        headers=get_csrf_headers(alice_c),
    ).get_json()["share"]
    s_dl = alice_c.post(
        "/api/shares",
        json={"document_id": doc_png["id"], "recipient_email": "bob_dash@example.com", "permission": "DOWNLOAD"},
        headers=get_csrf_headers(alice_c),
    ).get_json()["share"]
    assert bob_c.get(f"/api/documents/{doc_pdf['id']}/view").status_code == 200
    assert bob_c.get(f"/api/documents/{doc_png['id']}/download").status_code == 200
    assert (
        bob_c.post(
            "/api/spam/documents",
            json={"document_id": doc_png["id"], "reason": "Unwanted document"},
            headers=get_csrf_headers(bob_c),
        ).status_code
        == 201
    )

    bob_storage = bob_c.get("/api/user/dashboard/storage").get_json()
    assert bob_storage["used_bytes"] == 0
    assert alice_c.get("/api/user/dashboard/storage").get_json()["used_bytes"] == pdf_len + png_len

    # 4. Revoke VIEW share and confirm Sharing Analytics separates VIEW, DOWNLOAD & Revoked strictly
    assert alice_c.delete(f"/api/shares/{s_view['id']}", headers=get_csrf_headers(alice_c)).status_code == 200
    sharing = alice_c.get("/api/user/dashboard/sharing").get_json()
    assert sharing["active_view_permissions"] == 0
    assert sharing["active_download_permissions"] == 1
    assert sharing["revoked_permissions"] == 1
    assert sharing["total_active_shares"] == 1

    # Bob's summary reflects 1 spam item & 0 active received (since png was marked spam and pdf was revoked)
    bob_sum = bob_c.get("/api/user/dashboard/summary").get_json()
    assert bob_sum["personal_overview"]["spam_documents"] == 1
    assert bob_sum["personal_overview"]["documents_shared_with_user"] == 0
    # Bob's dashboard analytics MUST NOT contain Alice's uploaded docs
    bob_docs_an = bob_c.get("/api/user/dashboard/documents").get_json()
    assert bob_docs_an["total_uploaded"] == 0

    # 5. Soft deletion retains GridFS -> counts toward quota; permanent deletion frees storage
    assert alice_c.delete(f"/api/documents/{doc_png['id']}", headers=get_csrf_headers(alice_c)).status_code == 200
    assert alice_c.get("/api/user/dashboard/storage").get_json()["used_bytes"] == pdf_len + png_len

    assert alice_c.delete(f"/api/documents/{doc_png['id']}/permanent", headers=get_csrf_headers(alice_c)).status_code == 200
    assert alice_c.get("/api/user/dashboard/storage").get_json()["used_bytes"] == pdf_len

    # 6. Verify document, activity, and security overview endpoints return real authenticated events
    docs_an = alice_c.get("/api/user/dashboard/documents").get_json()
    assert docs_an["total_uploaded"] == 1
    act = alice_c.get("/api/user/dashboard/activity").get_json()["events"]
    assert any(ev["action"] == "DOCUMENT_UPLOADED" for ev in act)
    sec = alice_c.get("/api/user/dashboard/security").get_json()
    assert len(sec["recent_logins"]) >= 1
    assert len(sec["recent_revocations"]) == 2


def test_storage_quota_enforcement_and_concurrent_upload_protection(app):
    # Configure tight test quota (1000 bytes) to deterministically test boundary & concurrent upload guard
    app.config["MAX_USER_STORAGE_BYTES"] = 1000
    c, _, csrf = register_and_login(app, "Quota Tester", "quota_test@example.com")

    # First upload (~600 bytes) succeeds
    r1, len1 = _upload_bytes(c, csrf, filename="first.pdf", payload_len=585)
    assert r1.status_code == 201 and 590 <= len1 <= 620

    # Single upload exceeding remaining (~400 bytes) rejected with 413 & remaining-storage explanation
    r_too_big, _ = _upload_bytes(c, csrf, filename="overflow.pdf", payload_len=500)
    assert r_too_big.status_code == 413
    assert "Storage quota exceeded" in r_too_big.get_json()["error"]

    # Concurrent uploads (~300 bytes each when ~400 bytes remain): AT MOST ONE can succeed!
    results = []

    def _worker(idx):
        local_c = app.test_client()
        assert (
            local_c.post(
                "/api/auth/login",
                json={"email": "quota_test@example.com", "password": "StrongPass1!"},
                headers=get_csrf_headers(local_c),
            ).status_code
            == 200
        )
        local_csrf = get_csrf_headers(local_c)["X-CSRFToken"]
        resp, _ = _upload_bytes(local_c, local_csrf, filename=f"race_{idx}.pdf", payload_len=280)
        return resp.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(_worker, [1, 2]))

    assert sorted(results) == [201, 413]
    final_storage = c.get("/api/user/dashboard/storage").get_json()
    assert final_storage["used_bytes"] <= 1000
