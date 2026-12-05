import io
from tests.conftest import register_and_login


def _upload_sample_pdf(client, csrf_token, filename="q4-report.pdf", content=b"%PDF-1.4\n%Q4\n%%EOF\n"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(content), filename, "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_g3_view_vs_download_permissions_and_shared_with_me(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, bob, bob_csrf = register_and_login(app, "Bob", "bob@example.com")
    charlie_client, charlie, charlie_csrf = register_and_login(app, "Charlie", "charlie@example.com")

    pdf_content = b"%PDF-1.4\n%Confidential Board Deck\n%%EOF\n"
    doc = _upload_sample_pdf(alice_client, alice_csrf, content=pdf_content)
    doc_id = doc["id"]

    # Share with Bob as VIEW and Charlie as DOWNLOAD
    s_bob = alice_client.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert s_bob.status_code == 201
    bob_share_id = s_bob.get_json()["share"]["id"]

    s_charlie = alice_client.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "charlie@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert s_charlie.status_code == 201

    # Bob sees document in Shared With Me as VIEW
    bob_shared = bob_client.get("/api/documents/shared-with-me").get_json()["documents"]
    assert len(bob_shared) == 1
    assert bob_shared[0]["id"] == doc_id
    assert bob_shared[0]["permission"] == "VIEW"
    assert "s3_key" not in bob_shared[0]

    # Bob CAN view, CANNOT download (even with query parameter tampering)
    assert bob_client.get(f"/api/documents/{doc_id}/view").status_code == 200
    dl_bob = bob_client.get(f"/api/documents/{doc_id}/download")
    assert dl_bob.status_code == 403
    dl_bob_tamper = bob_client.get(f"/api/documents/{doc_id}/download?permission=DOWNLOAD")
    assert dl_bob_tamper.status_code == 403

    # Bob cannot upgrade his own share permission via PATCH
    upgrade_attempt = bob_client.patch(
        f"/api/shares/{bob_share_id}",
        json={"permission": "DOWNLOAD"},
        headers={"X-CSRFToken": bob_csrf},
    )
    assert upgrade_attempt.status_code == 403

    # Charlie CAN both view and download
    assert charlie_client.get(f"/api/documents/{doc_id}/view").status_code == 200
    dl_charlie = charlie_client.get(f"/api/documents/{doc_id}/download")
    assert dl_charlie.status_code == 200
    assert dl_charlie.data == pdf_content

    # Denied download attempt by Bob was recorded in audit_logs
    db = app.extensions["mongo_db"]
    denied_dl = db.audit_logs.find_one(
        {"actor_id": bob["id"], "document_id": doc_id, "action": "DOCUMENT_DOWNLOAD", "outcome": "DENIED"}
    )
    assert denied_dl is not None


def test_g1_and_g4_unauthorized_access_and_owner_only_share_management(app):
    alice_client, alice, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, bob, bob_csrf = register_and_login(app, "Bob", "bob@example.com")
    charlie_client, _, charlie_csrf = register_and_login(app, "Charlie", "charlie@example.com")
    david_client, _, david_csrf = register_and_login(app, "David", "david@example.com")

    doc_shared_bob = _upload_sample_pdf(alice_client, alice_csrf, filename="for-bob.pdf")
    doc_shared_charlie = _upload_sample_pdf(alice_client, alice_csrf, filename="for-charlie.pdf")

    alice_client.post(
        f"/api/documents/{doc_shared_bob['id']}/share",
        json={"email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    alice_client.post(
        f"/api/documents/{doc_shared_charlie['id']}/share",
        json={"email": "charlie@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    )

    # David (unauthorized) cannot view, download, inspect metadata, list shares, or share
    assert david_client.get("/api/documents/shared-with-me").get_json()["documents"] == []
    assert david_client.get(f"/api/documents/{doc_shared_bob['id']}").status_code == 404
    assert david_client.get(f"/api/documents/{doc_shared_bob['id']}/view").status_code == 404
    assert david_client.get(f"/api/documents/{doc_shared_bob['id']}/download").status_code == 404
    assert david_client.get(f"/api/documents/{doc_shared_bob['id']}/shares").status_code == 404
    # Even if David spoofs owner_id in payload, sharing is denied
    spoof_share = david_client.post(
        f"/api/documents/{doc_shared_bob['id']}/share",
        json={"email": "david@example.com", "permission": "DOWNLOAD", "owner_id": alice["id"]},
        headers={"X-CSRFToken": david_csrf},
    )
    assert spoof_share.status_code == 404

    # Bob cannot access document shared only with Charlie
    assert bob_client.get(f"/api/documents/{doc_shared_charlie['id']}/view").status_code == 404
    assert bob_client.get(f"/api/documents/{doc_shared_charlie['id']}/download").status_code == 404

    # Bob (recipient of doc_shared_bob) cannot re-share or list shares of Alice's document (403)
    assert bob_client.get(f"/api/documents/{doc_shared_bob['id']}/shares").status_code == 403
    assert (
        bob_client.post(
            f"/api/documents/{doc_shared_bob['id']}/share",
            json={"email": "david@example.com", "permission": "VIEW"},
            headers={"X-CSRFToken": bob_csrf},
        ).status_code
        == 403
    )

    # Logged-out client cannot access shared-with-me or documents
    anon = app.test_client()
    assert anon.get("/api/documents/shared-with-me").status_code == 401
    assert anon.get(f"/api/documents/{doc_shared_bob['id']}/view").status_code == 401


def test_no_duplicate_active_shares_and_permission_update_by_owner(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, bob, _ = register_and_login(app, "Bob", "bob@example.com")

    doc = _upload_sample_pdf(alice_client, alice_csrf)
    doc_id = doc["id"]

    r1 = alice_client.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert r1.status_code == 201
    share_id = r1.get_json()["share"]["id"]

    # Sharing again with same recipient updates active share rather than creating duplicate
    r2 = alice_client.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "bob@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert r2.status_code == 200
    assert r2.get_json()["share"]["permission"] == "DOWNLOAD"

    shares_list = alice_client.get(f"/api/documents/{doc_id}/shares").get_json()["shares"]
    assert len(shares_list) == 1

    # Bob now has DOWNLOAD access
    assert bob_client.get(f"/api/documents/{doc_id}/download").status_code == 200

    # Alice downgrades Bob back to VIEW via PATCH /api/shares/<share_id>
    downgrade = alice_client.patch(
        f"/api/shares/{share_id}",
        json={"permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert downgrade.status_code == 200
    assert downgrade.get_json()["share"]["permission"] == "VIEW"

    # Bob immediately loses download ability
    assert bob_client.get(f"/api/documents/{doc_id}/download").status_code == 403
    assert bob_client.get(f"/api/documents/{doc_id}/view").status_code == 200

    # Sharing edge cases: self, disabled user, invalid permission
    assert (
        alice_client.post(
            f"/api/documents/{doc_id}/share",
            json={"email": "alice@example.com", "permission": "VIEW"},
            headers={"X-CSRFToken": alice_csrf},
        ).status_code
        == 400
    )
    assert (
        alice_client.post(
            f"/api/documents/{doc_id}/share",
            json={"email": "bob@example.com", "permission": "ADMIN"},
            headers={"X-CSRFToken": alice_csrf},
        ).status_code
        == 400
    )


def test_user_search_for_sharing_is_safe_and_excludes_sensitive_fields(app):
    alice_client, _, _ = register_and_login(app, "Alice", "alice@example.com")
    register_and_login(app, "Bob Colleague", "bob.smith@example.com")

    # Too short query returns empty
    short = alice_client.get("/api/users/search?email=bo").get_json()["users"]
    assert short == []

    # Valid query finds Bob, excludes self, never leaks role/password_hash
    res = alice_client.get("/api/users/search?email=bob.smith").get_json()["users"]
    assert len(res) == 1
    assert res[0]["email"] == "bob.smith@example.com"
    assert "password_hash" not in res[0]
    assert "role" not in res[0]

    # Regex special chars escaped safely (no ReDoS / crash)
    regex_probe = alice_client.get("/api/users/search?email=.*+?^$()[]")
    assert regex_probe.status_code == 200
    assert regex_probe.get_json()["users"] == []
