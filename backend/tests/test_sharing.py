import io
from tests.conftest import register_and_login


def _upload_pdf(client, csrf_token, filename="q4.pdf", content=b"%PDF-1.4\n%Q4\n%%EOF\n"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(content), filename, "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_canonical_sharing_endpoints_and_view_vs_download(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, bob, bob_csrf = register_and_login(app, "Bob", "bob@example.com")
    charlie_client, _, _ = register_and_login(app, "Charlie", "charlie@example.com")

    pdf_content = b"%PDF-1.4\n%Confidential Deck\n%%EOF\n"
    doc = _upload_pdf(alice_client, alice_csrf, content=pdf_content)
    doc_id = doc["id"]

    # Canonical POST /api/shares
    s_bob = alice_client.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert s_bob.status_code == 201
    bob_share_id = s_bob.get_json()["share"]["id"]

    s_charlie = alice_client.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "charlie@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert s_charlie.status_code == 201

    # GET /api/shares/sent & GET /api/shares/received
    sent = alice_client.get("/api/shares/sent").get_json()["shares"]
    assert len(sent) == 2
    bob_received = bob_client.get("/api/shares/received").get_json()["shares"]
    assert len(bob_received) == 1
    assert bob_received[0]["permission"] == "VIEW"

    # Bob CAN view, CANNOT download
    assert bob_client.get(f"/api/documents/{doc_id}/view").status_code == 200
    assert bob_client.get(f"/api/documents/{doc_id}/download").status_code == 403

    # Bob CANNOT upgrade his own permission via PATCH /api/shares/:id/permission
    assert (
        bob_client.patch(
            f"/api/shares/{bob_share_id}/permission",
            json={"permission": "DOWNLOAD"},
            headers={"X-CSRFToken": bob_csrf},
        ).status_code
        == 403
    )

    # Charlie CAN view and download
    assert charlie_client.get(f"/api/documents/{doc_id}/view").status_code == 200
    dl = charlie_client.get(f"/api/documents/{doc_id}/download")
    assert dl.status_code == 200
    assert dl.data == pdf_content

    # Denied download recorded as ACCESS_DENIED in audit_logs
    db = app.extensions["mongo_db"]
    denied = db.audit_logs.find_one({"actor_id": bob["id"], "document_id": doc_id, "action": "ACCESS_DENIED"})
    assert denied is not None


def test_unauthorized_sharing_self_share_and_duplicate_prevention(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, _, bob_csrf = register_and_login(app, "Bob", "bob@example.com")
    david_client, _, david_csrf = register_and_login(app, "David", "david@example.com")

    doc = _upload_pdf(alice_client, alice_csrf)
    doc_id = doc["id"]

    # Self-share blocked
    assert (
        alice_client.post(
            "/api/shares",
            json={"document_id": doc_id, "recipient_email": "alice@example.com", "permission": "VIEW"},
            headers={"X-CSRFToken": alice_csrf},
        ).status_code
        == 400
    )

    # David (unrelated) cannot share Alice's doc
    assert (
        david_client.post(
            "/api/shares",
            json={"document_id": doc_id, "recipient_email": "david@example.com", "permission": "DOWNLOAD"},
            headers={"X-CSRFToken": david_csrf},
        ).status_code
        == 404
    )

    # Share with Bob, then confirm Bob cannot re-share Alice's doc
    alice_client.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert (
        bob_client.post(
            "/api/shares",
            json={"document_id": doc_id, "recipient_email": "david@example.com", "permission": "VIEW"},
            headers={"X-CSRFToken": bob_csrf},
        ).status_code
        == 403
    )

    # Re-sharing with Bob updates active share instead of duplicating
    upd = alice_client.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert upd.status_code == 200
    assert upd.get_json()["share"]["permission"] == "DOWNLOAD"
    assert len(alice_client.get(f"/api/documents/{doc_id}/shares").get_json()["shares"]) == 1
