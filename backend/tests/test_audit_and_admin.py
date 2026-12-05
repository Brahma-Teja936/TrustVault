import io
from concurrent.futures import ThreadPoolExecutor

from app.audit.service import record_event, verify_audit_chain
from app.config import TestConfig
from tests.conftest import get_csrf_headers, register_and_login


def _bootstrap_and_login_admin(app):
    c = app.test_client()
    boot = c.post(
        "/api/auth/bootstrap-admin",
        json={
            "name": "System Admin",
            "email": "admin@example.com",
            "password": "AdminStrong1!",
            "bootstrap_secret": TestConfig.ADMIN_BOOTSTRAP_SECRET,
        },
        headers=get_csrf_headers(c),
    )
    assert boot.status_code == 201
    login = c.post(
        "/api/auth/login",
        json={"email": "admin@example.com", "password": "AdminStrong1!"},
        headers=get_csrf_headers(c),
    )
    assert login.status_code == 200
    data = login.get_json()
    return c, data["user"], data["csrf_token"]


def _upload_pdf(client, csrf_token, name="audit-doc.pdf"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"%PDF-1.4\n%Audit\n%%EOF\n"), name, "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_g5_audit_chain_checkpoints_and_tamper_detection(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, _, _ = register_and_login(app, "Bob", "bob@example.com")

    doc = _upload_pdf(alice_client, alice_csrf)
    share = alice_client.post(
        f"/api/documents/{doc['id']}/share",
        json={"email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]
    assert bob_client.get(f"/api/documents/{doc['id']}/view").status_code == 200
    assert alice_client.post(f"/api/shares/{share['id']}/revoke", headers={"X-CSRFToken": alice_csrf}).status_code == 200

    # Verify chain is valid and automatic checkpoints (interval=5) were created & signed
    verify_resp = alice_client.get("/api/audit/verify")
    assert verify_resp.status_code == 200
    report = verify_resp.get_json()["verification"]
    assert report["valid"] is True
    assert report["event_count"] >= 8
    assert report["checkpoint_count"] >= 1
    assert report["checkpoints_verified"] == report["checkpoint_count"]
    assert report["signature_verification_enabled"] is True

    db = app.extensions["mongo_db"]

    with app.app_context():
        # 1. Tampering with a checkpoint signature fails verification even while logs are untouched
        cp = db.audit_checkpoints.find_one()
        assert cp is not None
        orig_sig = cp["signature"]
        db.audit_checkpoints.update_one(
            {"_id": cp["_id"]},
            {"$set": {"signature": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}},
        )
        cp_tampered = verify_audit_chain(db)
        assert cp_tampered["valid"] is False
        assert any("Invalid checkpoint signature" in e for e in cp_tampered["errors"])

        # Restore signature and verify chain passes again
        db.audit_checkpoints.update_one({"_id": cp["_id"]}, {"$set": {"signature": orig_sig}})
        assert verify_audit_chain(db)["valid"] is True

        # 2. Tamper detection: modifying an event breaks verification
        db.audit_logs.update_one({"sequence_number": 2}, {"$set": {"outcome": "TAMPERED"}})
        tampered = verify_audit_chain(db)
        assert tampered["valid"] is False
        assert any("Entry hash mismatch" in e for e in tampered["errors"])

        # 3. Deleting an event breaks sequence continuity & hash links
        db.audit_logs.delete_one({"sequence_number": 3})
        deleted_report = verify_audit_chain(db)
        assert deleted_report["valid"] is False
        assert any("Sequence discontinuity" in e for e in deleted_report["errors"])


def test_g5_concurrent_audit_writes_and_idempotency_and_no_edit_delete_api(app):
    db = app.extensions["mongo_db"]

    def worker(i: int):
        return record_event(
            db,
            action="DOCUMENT_VIEW",
            outcome="SUCCESS",
            actor_id=f"user-{i}",
            actor_role="USER",
            document_id="doc-concurrent",
            metadata={"worker": i},
        )

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(worker, range(24)))

    assert len(results) == 24
    # Idempotency: retrying same event_id does not duplicate
    first = record_event(
        db,
        action="LOGIN_SUCCESS",
        outcome="SUCCESS",
        actor_id="user-idem",
        actor_role="USER",
        event_id="retry-event-001",
    )
    second = record_event(
        db,
        action="LOGIN_SUCCESS",
        outcome="SUCCESS",
        actor_id="user-idem",
        actor_role="USER",
        event_id="retry-event-001",
    )
    assert first["_id"] == second["_id"]
    assert db.audit_logs.count_documents({"event_id": "retry-event-001"}) == 1

    # Chain remains 100% valid across concurrent writes
    report = verify_audit_chain(db)
    assert report["valid"] is True
    assert report["event_count"] == 25

    # Append-only enforcement: no PUT/PATCH/DELETE endpoints exist for audit records
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    assert alice_client.delete("/api/audit", headers={"X-CSRFToken": alice_csrf}).status_code in (404, 405)
    assert alice_client.patch("/api/audit", json={}, headers={"X-CSRFToken": alice_csrf}).status_code in (404, 405)
    assert alice_client.put("/api/audit", json={}, headers={"X-CSRFToken": alice_csrf}).status_code in (404, 405)


def test_audit_scoping_and_idor_protection(app):
    alice_client, alice, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, bob, _ = register_and_login(app, "Bob", "bob@example.com")
    david_client, _, _ = register_and_login(app, "David", "david@example.com")

    doc = _upload_pdf(alice_client, alice_csrf)
    alice_client.post(
        f"/api/documents/{doc['id']}/share",
        json={"email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    bob_client.get(f"/api/documents/{doc['id']}/view")

    # Alice (owner) can view her document's audit trail, including Bob's view event
    alice_doc_logs = alice_client.get(f"/api/audit/documents/{doc['id']}")
    assert alice_doc_logs.status_code == 200
    events = alice_doc_logs.get_json()["events"]
    assert any(e["action"] == "DOCUMENT_VIEW" and e["actor_id"] == bob["id"] for e in events)

    # Bob (recipient, not owner) and David (unrelated) cannot view Alice's document audit log
    assert bob_client.get(f"/api/audit/documents/{doc['id']}").status_code == 404
    assert david_client.get(f"/api/audit/documents/{doc['id']}").status_code == 404

    # David's general /api/audit never includes Alice's or Bob's events
    david_events = david_client.get("/api/audit").get_json()["events"]
    assert all(e["actor_id"] != alice["id"] and e["actor_id"] != bob["id"] for e in david_events)


def test_admin_endpoints_and_content_isolation(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, bob, _ = register_and_login(app, "Bob", "bob@example.com")
    admin_client, admin_user, admin_csrf = _bootstrap_and_login_admin(app)

    doc = _upload_pdf(alice_client, alice_csrf, name="ceo-comp.pdf")

    # Regular users cannot access admin endpoints or checkpoint trigger
    assert alice_client.get("/api/admin/users").status_code == 403
    assert alice_client.get("/api/admin/audit").status_code == 403
    assert alice_client.patch(
        f"/api/admin/users/{bob['id']}/status",
        json={"is_active": False},
        headers={"X-CSRFToken": alice_csrf},
    ).status_code == 403
    assert alice_client.post("/api/audit/checkpoints", headers={"X-CSRFToken": alice_csrf}).status_code == 403

    # Admin CANNOT read confidential document contents merely because of ADMIN role
    assert admin_client.get(f"/api/documents/{doc['id']}/view").status_code == 404
    assert admin_client.get(f"/api/documents/{doc['id']}/download").status_code == 404

    # Admin can list users (without password_hash) and cannot disable self
    users_resp = admin_client.get("/api/admin/users")
    assert users_resp.status_code == 200
    users_list = users_resp.get_json()["users"]
    assert len(users_list) == 3
    assert all("password_hash" not in u for u in users_list)

    self_disable = admin_client.patch(
        f"/api/admin/users/{admin_user['id']}/status",
        json={"is_active": False},
        headers={"X-CSRFToken": admin_csrf},
    )
    assert self_disable.status_code == 400

    # Admin disables Bob -> Bob's active session is invalidated immediately
    assert bob_client.get("/api/auth/me").status_code == 200
    disable_bob = admin_client.patch(
        f"/api/admin/users/{bob['id']}/status",
        json={"is_active": False},
        headers={"X-CSRFToken": admin_csrf},
    )
    assert disable_bob.status_code == 200
    assert disable_bob.get_json()["user"]["is_active"] is False
    assert bob_client.get("/api/auth/me").status_code == 403

    # Admin triggers manual checkpoint and views global audit
    cp_resp = admin_client.post("/api/audit/checkpoints", headers={"X-CSRFToken": admin_csrf})
    assert cp_resp.status_code == 201
    admin_audit = admin_client.get("/api/admin/audit")
    assert admin_audit.status_code == 200
    assert admin_audit.get_json()["verification"]["valid"] is True
