import io
from bson import ObjectId
from cachelib.simple import SimpleCache

from app import create_app
from app.config import TestConfig
from app.services.audit_service import verify_audit_chain
from tests.conftest import get_csrf_headers, register_and_login


def _upload_sample(client, csrf_token, filename="secret.pdf", content=b"%PDF-1.4\n%TopSecret\n%%EOF\n"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(content), filename, "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_g1_unauthenticated_and_document_id_manipulation_blocked(app):
    # Unauthenticated checks across protected endpoints
    anon = app.test_client()
    for path in (
        "/api/auth/me",
        "/api/documents",
        "/api/documents/shared-with-me",
        f"/api/documents/{ObjectId()}",
        f"/api/documents/{ObjectId()}/view",
        f"/api/documents/{ObjectId()}/download",
        "/api/shares/sent",
        "/api/shares/received",
        "/api/audit-logs",
        "/api/audit-logs/verify",
        "/api/notifications",
        "/api/users/profile",
        "/api/admin/users",
    ):
        assert anon.get(path).status_code == 401, f"Expected 401 for unauthenticated GET {path}"

    csrf = get_csrf_headers(anon)["X-CSRFToken"]
    assert anon.post("/api/shares", json={}, headers={"X-CSRFToken": csrf}).status_code == 401
    assert anon.delete("/api/users/account", json={"password": "x"}, headers={"X-CSRFToken": csrf}).status_code == 401

    # Private-by-default uploads and Document ID manipulation
    owner_c, _, owner_csrf = register_and_login(app, "Owner Alice", "owner_g1@example.com")
    other_c, _, other_csrf = register_and_login(app, "Outsider Bob", "outsider_g1@example.com")
    third_c, _, _ = register_and_login(app, "Outsider Charlie", "outsider2_g1@example.com")

    doc = _upload_sample(owner_c, owner_csrf)
    doc_id = doc["id"]

    # Non-owner cannot list, read metadata, view, download, list shares, or read audit logs
    for client in (other_c, third_c):
        assert client.get("/api/documents").get_json()["documents"] == []
        assert client.get("/api/documents/shared-with-me").get_json()["documents"] == []
        assert client.get(f"/api/documents/{doc_id}").status_code == 404
        assert client.get(f"/api/documents/{doc_id}/view").status_code == 404
        assert client.get(f"/api/documents/{doc_id}/download").status_code == 404
        assert client.get(f"/api/documents/{doc_id}/shares").status_code == 404
        assert client.get(f"/api/audit/documents/{doc_id}").status_code == 404

    # Sequential / malformed / fabricated ObjectIds rejected safely
    assert other_c.get("/api/documents/000000000000000000000001/view").status_code == 404
    assert other_c.get("/api/documents/not-an-objectid/download").status_code == 404

    # Neither owner response nor GridFS metadata exposes public storage URLs or credentials
    assert "url" not in doc and "public_url" not in doc and "presigned_url" not in doc and "s3_key" not in doc
    if doc.get("file_id"):
        assert other_c.get(f"/api/documents/{doc['file_id']}/view").status_code == 404
        assert other_c.get(f"/fs/{doc['file_id']}").status_code == 404

    # Recipient view of metadata must not receive internal GridFS storage identifiers
    assert (
        owner_c.post(
            "/api/shares",
            json={"document_id": doc_id, "recipient_email": "outsider_g1@example.com", "permission": "VIEW"},
            headers={"X-CSRFToken": owner_csrf},
        ).status_code
        == 201
    )
    recipient_doc = other_c.get(f"/api/documents/{doc_id}").get_json()["document"]
    assert "file_id" not in recipient_doc and "filename" not in recipient_doc

    # Post-delete access rejected even for owner
    assert owner_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": owner_csrf}).status_code == 200
    assert owner_c.get(f"/api/documents/{doc_id}").status_code == 404
    assert owner_c.get(f"/api/documents/{doc_id}/view").status_code == 404


def test_g3_g4_permission_downgrade_invalid_payloads_and_owner_only_guards(app):
    alice_c, _, alice_csrf = register_and_login(app, "Alice", "alice_g34@example.com")
    bob_c, _, bob_csrf = register_and_login(app, "Bob", "bob_g34@example.com")
    david_c, _, david_csrf = register_and_login(app, "David", "david_g34@example.com")

    doc = _upload_sample(alice_c, alice_csrf)
    doc_id = doc["id"]

    # G3.4 Invalid permission values rejected safely
    for bad_perm in ("ADMIN", "WRITE", "", None, 123, ["DOWNLOAD"]):
        bad_resp = alice_c.post(
            "/api/shares",
            json={"document_id": doc_id, "recipient_email": "bob_g34@example.com", "permission": bad_perm},
            headers={"X-CSRFToken": alice_csrf},
        )
        assert bad_resp.status_code == 400

    # Grant DOWNLOAD, verify Bob can download
    share_resp = alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob_g34@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert share_resp.status_code == 201
    share_id = share_resp.get_json()["share"]["id"]
    assert bob_c.get(f"/api/documents/{doc_id}/download").status_code == 200

    # Owner downgrades permission DOWNLOAD -> VIEW; subsequent download immediately returns 403
    downgrade = alice_c.patch(
        f"/api/shares/{share_id}/permission",
        json={"permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert downgrade.status_code == 200
    assert bob_c.get(f"/api/documents/{doc_id}/view").status_code == 200
    assert bob_c.get(f"/api/documents/{doc_id}/download").status_code == 403

    # G4.1-G4.4 Recipient (Bob) & Outsider (David) cannot share, revoke, or delete
    assert bob_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "david_g34@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": bob_csrf},
    ).status_code == 403
    assert bob_c.delete(f"/api/shares/{share_id}", headers={"X-CSRFToken": bob_csrf}).status_code == 403
    assert bob_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": bob_csrf}).status_code == 403

    assert david_c.delete(f"/api/shares/{share_id}", headers={"X-CSRFToken": david_csrf}).status_code == 404
    assert david_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": david_csrf}).status_code == 404

    # Regular users cannot call admin routes
    assert bob_c.get("/api/admin/users").status_code == 403
    assert bob_c.get("/api/admin/audit").status_code == 403


def test_g5_audit_scoping_idor_and_doc_word_preview(app):
    alice_c, alice, alice_csrf = register_and_login(app, "Alice", "alice_g5@example.com")
    bob_c, bob, _ = register_and_login(app, "Bob", "bob_g5@example.com")
    david_c, _, _ = register_and_login(app, "David", "david_g5@example.com")

    doc = _upload_sample(alice_c, alice_csrf)
    doc_id = doc["id"]

    # Legacy .doc magic bytes (OLE2) should serve safe plain-text notice inline (not binary .doc)
    doc_legacy = alice_c.post(
        "/api/documents/upload",
        data={
            "file": (
                io.BytesIO(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1sample-doc"),
                "legacy.doc",
                "application/msword",
            )
        },
        content_type="multipart/form-data",
        headers={"X-CSRFToken": alice_csrf},
    )
    assert doc_legacy.status_code == 201
    legacy_id = doc_legacy.get_json()["document"]["id"]
    preview_resp = alice_c.get(f"/api/documents/{legacy_id}/view")
    assert preview_resp.status_code == 200
    assert preview_resp.mimetype == "text/plain"

    # Share secret.pdf with Bob; David tries to view audit logs
    alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob_g5@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert david_c.get(f"/api/audit/documents/{doc_id}").status_code == 404

    # David's /api/audit-logs never exposes Alice's owned document actions or Bob's share
    david_events = david_c.get("/api/audit-logs").get_json()["events"]
    assert all(ev.get("document_id") != doc_id for ev in david_events)

    # Alice sees full document audit trail
    alice_doc_events = alice_c.get(f"/api/audit/documents/{doc_id}").get_json()["events"]
    assert any(ev["action"] == "DOCUMENT_UPLOADED" and ev["actor_id"] == alice["id"] for ev in alice_doc_events)
    assert any(
        ev["action"] == "DOCUMENT_SHARED" and ev["target_user_id"] == bob["id"]
        for ev in alice_doc_events
    )


def test_self_service_account_deletion_revokes_shares_purges_gridfs_and_preserves_audit(app):
    alice_c, alice, alice_csrf = register_and_login(app, "Alice Delete", "alice_del@example.com")
    bob_c, _, _ = register_and_login(app, "Bob Recipient", "bob_del@example.com")

    doc = _upload_sample(alice_c, alice_csrf, filename="owned.pdf")
    doc_id = doc["id"]
    alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob_del@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert bob_c.get(f"/api/documents/{doc_id}/view").status_code == 200

    # Wrong password rejected (403)
    bad_del = alice_c.post(
        "/api/users/account/delete",
        json={"password": "WrongPassword!"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert bad_del.status_code == 403

    # Valid deletion
    ok_del = alice_c.post(
        "/api/users/account/delete",
        json={"password": "StrongPass1!"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert ok_del.status_code == 200

    # Session cleared immediately
    assert alice_c.get("/api/auth/me").status_code == 401

    # Deleted user cannot authenticate again
    relogin = alice_c.post(
        "/api/auth/login",
        json={"email": "alice_del@example.com", "password": "StrongPass1!"},
        headers=get_csrf_headers(alice_c),
    )
    assert relogin.status_code == 403

    # Recipient loses access immediately while soft-delete retains GridFS within 30-day recovery period
    assert bob_c.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert bob_c.get(f"/api/documents/{doc_id}/download").status_code == 404
    assert bob_c.get("/api/shares/received").get_json()["shares"] == []

    db = app.extensions["mongo_db"]
    assert db["fs.files"].count_documents({}) == 1

    # Premature permanent purge inside 30-day recovery window is blocked; after 30 days GridFS is purged
    from datetime import datetime, timedelta, timezone
    from bson import ObjectId
    from app.services.profile_service import permanently_delete_account

    ok_early, code_early, _ = permanently_delete_account(db, user_id=ObjectId(alice["id"]), enforce_30_day_grace=True)
    assert ok_early is False and code_early == 409

    db.users.update_one(
        {"_id": ObjectId(alice["id"])},
        {"$set": {"deleted_at": datetime.now(timezone.utc) - timedelta(days=31)}},
    )
    with app.app_context():
        ok_perm, code_perm, _ = permanently_delete_account(db, user_id=ObjectId(alice["id"]), enforce_30_day_grace=True)
        assert ok_perm is True and code_perm == 200
        assert db["fs.files"].count_documents({}) == 0
        assert db["fs.chunks"].count_documents({}) == 0

        # Audit history preserved and cryptographic hash chain remains valid
        assert db.audit_logs.count_documents({"actor_id": alice["id"], "action": "ACCOUNT_DELETED", "outcome": "SUCCESS"}) == 1
        assert db.audit_logs.count_documents({"actor_id": alice["id"], "action": "ACCOUNT_PERMANENTLY_DELETED", "outcome": "SUCCESS"}) == 1
        assert verify_audit_chain(db)["valid"] is True


def test_trailing_slash_frontend_url_origin_normalized(mongo_client):
    class TrailingSlashConfig(TestConfig):
        SESSION_CACHELIB = SimpleCache()
        FRONTEND_URL = "https://trustvault-demo.vercel.app/"
        FRONTEND_ORIGIN = FRONTEND_URL

    test_app = create_app(config_class=TrailingSlashConfig, mongo_client_override=mongo_client)
    c = test_app.test_client()
    token = c.get("/api/auth/csrf-token").get_json()["csrf_token"]

    ok_resp = c.post(
        "/api/auth/register",
        json={"full_name": "Slash Test", "email": "slash@example.com", "password": "StrongPass1!"},
        headers={"Origin": "https://trustvault-demo.vercel.app", "X-CSRFToken": token},
    )
    assert ok_resp.status_code == 201

    bad_resp = c.post(
        "/api/auth/login",
        json={"email": "slash@example.com", "password": "StrongPass1!"},
        headers={"Origin": "https://evil.vercel.app", "X-CSRFToken": token},
    )
    assert bad_resp.status_code == 403
