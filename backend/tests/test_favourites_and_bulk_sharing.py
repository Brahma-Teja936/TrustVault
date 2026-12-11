import io
from bson import ObjectId

from app.services.audit_service import verify_audit_chain
from tests.conftest import get_csrf_headers, register_and_login


def _upload_pdf(client, csrf_token, filename="roadmap.pdf", content=b"%PDF-1.4\n%Roadmap\n%%EOF\n"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(content), filename, "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_favourites_lifecycle_persistence_idor_and_revocation_cleanup(app):
    anon = app.test_client()
    assert anon.get("/api/favourites").status_code == 401
    anon_csrf = get_csrf_headers(anon)["X-CSRFToken"]
    assert anon.post("/api/favourites", json={"document_id": str(ObjectId())}, headers={"X-CSRFToken": anon_csrf}).status_code == 401
    assert anon.delete(f"/api/favourites/{ObjectId()}", headers={"X-CSRFToken": anon_csrf}).status_code == 401

    alice_c, _, alice_csrf = register_and_login(app, "Alice", "alice_fav@example.com")
    bob_c, bob, bob_csrf = register_and_login(app, "Bob", "bob_fav@example.com")
    david_c, _, david_csrf = register_and_login(app, "David", "david_fav@example.com")

    doc = _upload_pdf(alice_c, alice_csrf, filename="starred-secret.pdf")
    doc_id = doc["id"]

    # David (unshared) cannot favourite Alice's private document
    assert (
        david_c.post("/api/favourites", json={"document_id": doc_id}, headers={"X-CSRFToken": david_csrf}).status_code
        == 404
    )

    # Alice favourites her own document
    fav_alice = alice_c.post("/api/favourites", json={"document_id": doc_id}, headers={"X-CSRFToken": alice_csrf})
    assert fav_alice.status_code == 201
    alice_fav_id = fav_alice.get_json()["favourite"]["id"]

    # Duplicate favourite rejected (409)
    assert (
        alice_c.post("/api/favourites", json={"document_id": doc_id}, headers={"X-CSRFToken": alice_csrf}).status_code
        == 409
    )

    # Reflected in document metadata & persists across logout/login
    assert alice_c.get("/api/documents").get_json()["documents"][0]["is_favourite"] is True
    assert alice_c.post("/api/auth/logout", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    relogin = alice_c.post(
        "/api/auth/login",
        json={"email": "alice_fav@example.com", "password": "StrongPass1!"},
        headers=get_csrf_headers(alice_c),
    )
    assert relogin.status_code == 200
    alice_csrf = relogin.get_json()["csrf_token"]
    alice_favs = alice_c.get("/api/favourites").get_json()["favourites"]
    assert len(alice_favs) == 1 and alice_favs[0]["document_id"] == doc_id

    # Bob cannot delete Alice's favourite (IDOR blocked)
    assert bob_c.delete(f"/api/favourites/{alice_fav_id}", headers={"X-CSRFToken": bob_csrf}).status_code == 404

    # Share with Bob -> Bob favourites shared doc -> Alice revokes -> immediately gone from Bob's favourites
    share = alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob_fav@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]
    assert bob_c.post("/api/favourites", json={"document_id": doc_id}, headers={"X-CSRFToken": bob_csrf}).status_code == 201
    assert len(bob_c.get("/api/favourites").get_json()["favourites"]) == 1

    assert alice_c.delete(f"/api/shares/{share['id']}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert bob_c.get("/api/favourites").get_json()["favourites"] == []
    assert bob_c.post("/api/favourites", json={"document_id": doc_id}, headers={"X-CSRFToken": bob_csrf}).status_code == 404

    # Alice unfavourites explicitly, then verifies audit trail
    assert alice_c.delete(f"/api/favourites/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert alice_c.get("/api/favourites").get_json()["favourites"] == []

    # Re-favourite and permanently delete document -> favourite cleaned up
    assert alice_c.post("/api/favourites", json={"document_id": doc_id}, headers={"X-CSRFToken": alice_csrf}).status_code == 201
    assert alice_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert alice_c.get("/api/favourites").get_json()["favourites"] == []

    db = app.extensions["mongo_db"]
    assert db.audit_logs.count_documents({"action": "DOCUMENT_FAVOURITED", "outcome": "SUCCESS"}) == 3
    assert db.audit_logs.count_documents({"action": "DOCUMENT_UNFAVOURITED", "outcome": "SUCCESS"}) == 1
    assert bob is not None
    with app.app_context():
        assert verify_audit_chain(db)["valid"] is True


def test_multi_user_bulk_sharing_isolation_partial_failures_and_bulk_revoke(app):
    alice_c, _, alice_csrf = register_and_login(app, "Alice", "alice_bulk@example.com")
    bob_c, bob, bob_csrf = register_and_login(app, "Bob", "bob_bulk@example.com")
    charlie_c, charlie, _ = register_and_login(app, "Charlie", "charlie_bulk@example.com")
    david_c, _, david_csrf = register_and_login(app, "David", "david_bulk@example.com")

    pdf_bytes = b"%PDF-1.4\n%MultiShareDoc\n%%EOF\n"
    doc = _upload_pdf(alice_c, alice_csrf, filename="board-pack.pdf", content=pdf_bytes)
    doc_id = doc["id"]

    # Unauthorized David cannot bulk-share Alice's document
    assert (
        david_c.post(
            f"/api/documents/{doc_id}/share/bulk",
            json={"recipients": [{"email": "bob_bulk@example.com", "permission": "VIEW"}]},
            headers={"X-CSRFToken": david_csrf},
        ).status_code
        == 404
    )

    # Batch share with mixed valid, duplicate, self-share, invalid permission, and unregistered email
    bulk_resp = alice_c.post(
        f"/api/documents/{doc_id}/share/bulk",
        json={
            "recipients": [
                {"email": "bob_bulk@example.com", "permission": "VIEW"},
                {"email": "charlie_bulk@example.com", "permission": "DOWNLOAD"},
                {"email": "bob_bulk@example.com", "permission": "DOWNLOAD"},  # duplicate
                {"email": "alice_bulk@example.com", "permission": "VIEW"},    # self-share
                {"email": "nobody@example.com", "permission": "VIEW"},        # unregistered
                {"email": "david_bulk@example.com", "permission": "ADMIN"},   # invalid perm
            ]
        },
        headers={"X-CSRFToken": alice_csrf},
    )
    assert bulk_resp.status_code == 207
    body = bulk_resp.get_json()
    assert body["granted_count"] == 2
    assert body["failed_count"] == 4
    shares_by_email = {s["recipient"]["email"]: s for s in body["granted"]}
    bob_share_id = shares_by_email["bob_bulk@example.com"]["id"]
    charlie_share_id = shares_by_email["charlie_bulk@example.com"]["id"]

    # Bob (VIEW) can view, denied download; Charlie (DOWNLOAD) can view and download
    assert bob_c.get(f"/api/documents/{doc_id}/view").status_code == 200
    assert bob_c.get(f"/api/documents/{doc_id}/download").status_code == 403
    assert charlie_c.get(f"/api/documents/{doc_id}/view").status_code == 200
    dl = charlie_c.get(f"/api/documents/{doc_id}/download")
    assert dl.status_code == 200 and dl.data == pdf_bytes

    # Recipient notifications created for both
    assert len(bob_c.get("/api/notifications").get_json()["notifications"]) == 1
    assert len(charlie_c.get("/api/notifications").get_json()["notifications"]) == 1

    # Bob (recipient) cannot bulk-revoke his own share (403) or another recipient's share (404)
    assert (
        bob_c.post(
            f"/api/documents/{doc_id}/shares/bulk-revoke",
            json={"share_ids": [bob_share_id]},
            headers={"X-CSRFToken": bob_csrf},
        ).status_code
        == 403
    )
    assert (
        bob_c.post(
            f"/api/documents/{doc_id}/shares/bulk-revoke",
            json={"share_ids": [charlie_share_id]},
            headers={"X-CSRFToken": bob_csrf},
        ).status_code
        == 404
    )

    # Changing Bob's permission leaves Charlie unaffected
    assert (
        alice_c.patch(
            f"/api/shares/{bob_share_id}/permission",
            json={"permission": "DOWNLOAD"},
            headers={"X-CSRFToken": alice_csrf},
        ).status_code
        == 200
    )
    assert bob_c.get(f"/api/documents/{doc_id}/download").status_code == 200
    assert charlie_c.get(f"/api/documents/{doc_id}/download").status_code == 200

    # Add David, then revoke Bob & David together while leaving Charlie active
    david_share = alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "david_bulk@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]

    bulk_rev = alice_c.post(
        f"/api/documents/{doc_id}/shares/bulk-revoke",
        json={"share_ids": [bob_share_id, david_share["id"]]},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert bulk_rev.status_code == 200
    assert bulk_rev.get_json()["revoked_count"] == 2

    # Bob & David lose access immediately across view/download/metadata; Charlie retains DOWNLOAD
    assert bob_c.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert bob_c.get(f"/api/documents/{doc_id}/download").status_code == 404
    assert david_c.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert charlie_c.get(f"/api/documents/{doc_id}/download").status_code == 200

    # Verify audit trail events & chain validity
    db = app.extensions["mongo_db"]
    assert db.audit_logs.count_documents({"document_id": doc_id, "action": "BULK_DOCUMENT_SHARED"}) == 1
    assert db.audit_logs.count_documents({"document_id": doc_id, "action": "BULK_ACCESS_REVOKED"}) == 1
    assert db.audit_logs.count_documents({"document_id": doc_id, "action": "ACCESS_REVOKED"}) == 2
    assert bob is not None and charlie is not None
    with app.app_context():
        assert verify_audit_chain(db)["valid"] is True
