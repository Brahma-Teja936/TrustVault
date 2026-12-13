import io
from concurrent.futures import ThreadPoolExecutor
from bson import ObjectId

from app.services.audit_service import record_event, verify_audit_chain
from app.services.super_admin_auth_service import provision_super_admin
from tests.conftest import get_csrf_headers, register_and_login


def _upload_pdf(client, csrf_token, name="audit.pdf"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"%PDF-1.4\n%Audit\n%%EOF\n"), name, "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_audit_lifecycle_hash_chain_and_tamper_detection(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, _, _ = register_and_login(app, "Bob", "bob@example.com")

    doc = _upload_pdf(alice_client, alice_csrf)
    share = alice_client.post(
        "/api/shares",
        json={"document_id": doc["id"], "recipient_email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]
    assert bob_client.get(f"/api/documents/{doc['id']}/view").status_code == 200
    assert bob_client.get(f"/api/documents/{doc['id']}/download").status_code == 403
    assert alice_client.delete(f"/api/shares/{share['id']}", headers={"X-CSRFToken": alice_csrf}).status_code == 200

    # Canonical verify endpoint succeeds
    verify_resp = alice_client.get("/api/audit-logs/verify")
    assert verify_resp.status_code == 200
    report = verify_resp.get_json()["verification"]
    assert report["valid"] is True
    assert report["event_count"] >= 9
    assert report["checkpoints_verified"] >= 1

    # Check document-specific actions logged
    logs = alice_client.get("/api/audit-logs").get_json()["events"]
    actions = {e["action"] for e in logs}
    assert {
        "USER_REGISTERED",
        "USER_LOGIN",
        "DOCUMENT_UPLOADED",
        "DOCUMENT_SHARED",
        "DOCUMENT_VIEWED",
        "ACCESS_DENIED",
        "ACCESS_REVOKED",
    }.issubset(actions)

    db = app.extensions["mongo_db"]
    with app.app_context():
        # Tampering with checkpoint signature fails verification
        cp = db.audit_checkpoints.find_one()
        orig_sig = cp["signature"]
        db.audit_checkpoints.update_one(
            {"_id": cp["_id"]},
            {"$set": {"signature": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}},
        )
        assert verify_audit_chain(db)["valid"] is False
        db.audit_checkpoints.update_one({"_id": cp["_id"]}, {"$set": {"signature": orig_sig}})

        # Tampering with an event record breaks verification
        db.audit_logs.update_one({"sequence_number": 2}, {"$set": {"outcome": "TAMPERED"}})
        tampered = verify_audit_chain(db)
        assert tampered["valid"] is False
        assert any("Event hash mismatch" in e for e in tampered["errors"])


def test_concurrent_audit_writes_idempotency_and_append_only_routes(app):
    db = app.extensions["mongo_db"]

    def worker(i: int):
        return record_event(
            db,
            action="DOCUMENT_VIEWED",
            outcome="SUCCESS",
            actor_id=f"user-{i}",
            actor_role="USER",
            document_id="doc-concurrent",
            details={"worker": i},
        )

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(worker, range(20)))
    assert len(results) == 20

    # Idempotency check
    e1 = record_event(db, action="USER_LOGIN", actor_id="u1", event_id="idem-1")
    e2 = record_event(db, action="USER_LOGIN", actor_id="u1", event_id="idem-1")
    assert e1["_id"] == e2["_id"]
    assert db.audit_logs.count_documents({"event_id": "idem-1"}) == 1

    with app.app_context():
        assert verify_audit_chain(db)["valid"] is True

    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    assert alice_client.delete("/api/audit-logs", headers={"X-CSRFToken": alice_csrf}).status_code in (404, 405)
    assert alice_client.patch("/api/audit-logs", json={}, headers={"X-CSRFToken": alice_csrf}).status_code in (404, 405)


def test_document_audit_endpoint_missing_deleted_and_rbac_regression(app):
    """Regression coverage for VULN-02 (HTTP 500 on missing/deleted doc ID) & audit RBAC."""
    alice_c, _, alice_csrf = register_and_login(app, "Alice Audit", "alice_doc_audit@example.com")
    bob_c, _, _ = register_and_login(app, "Bob Outsider", "bob_doc_audit@example.com")
    charlie_c, _, _ = register_and_login(app, "Charlie Recipient", "charlie_doc_audit@example.com")

    doc = _upload_pdf(alice_c, alice_csrf, name="audit-target.pdf")
    doc_id = doc["id"]
    assert (
        alice_c.post(
            "/api/shares",
            json={"document_id": doc_id, "recipient_email": "charlie_doc_audit@example.com", "permission": "VIEW"},
            headers={"X-CSRFToken": alice_csrf},
        ).status_code
        == 201
    )

    # Bootstrap ADMIN
    adm_c = app.test_client()
    assert (
        adm_c.post(
            "/api/auth/bootstrap-admin",
            json={
                "full_name": "Audit Admin",
                "email": "admin_doc_audit@example.com",
                "password": "StrongPass1!",
                "bootstrap_secret": app.config["ADMIN_BOOTSTRAP_SECRET"],
            },
            headers=get_csrf_headers(adm_c),
        ).status_code
        == 201
    )
    assert (
        adm_c.post(
            "/api/auth/login",
            json={"email": "admin_doc_audit@example.com", "password": "StrongPass1!"},
            headers=get_csrf_headers(adm_c),
        ).status_code
        == 200
    )

    # Unauthenticated -> 401
    anon = app.test_client()
    assert anon.get(f"/api/audit/documents/{doc_id}").status_code == 401
    assert anon.get(f"/api/audit/documents/{ObjectId()}").status_code == 401

    # Malformed & nonexistent valid ObjectId -> consistent 404 (never 500)
    nonexistent_oid = str(ObjectId())
    assert alice_c.get("/api/audit/documents/not-an-objectid").status_code == 404
    missing_alice = alice_c.get(f"/api/audit/documents/{nonexistent_oid}")
    assert missing_alice.status_code == 404
    missing_bob = bob_c.get(f"/api/audit/documents/{nonexistent_oid}")
    assert missing_bob.status_code == 404
    missing_adm = adm_c.get(f"/api/audit/documents/{nonexistent_oid}")
    assert missing_adm.status_code == 404

    # Existing doc: owner (200), ADMIN (200), outsider (404), shared recipient (404)
    owner_ok = alice_c.get(f"/api/audit/documents/{doc_id}")
    assert owner_ok.status_code == 200 and len(owner_ok.get_json()["events"]) >= 2
    assert adm_c.get(f"/api/audit/documents/{doc_id}").status_code == 200
    assert bob_c.get(f"/api/audit/documents/{doc_id}").status_code == 404
    assert charlie_c.get(f"/api/audit/documents/{doc_id}").status_code == 404

    # Soft-delete + permanently delete doc -> subsequent /api/audit/documents/<doc_id> MUST return 404 (not 500)
    assert alice_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert alice_c.get(f"/api/audit/documents/{doc_id}").status_code == 200  # Still in documents collection while soft-deleted
    assert alice_c.delete(f"/api/documents/{doc_id}/permanent", headers={"X-CSRFToken": alice_csrf}).status_code == 200

    for client in (alice_c, bob_c, charlie_c, adm_c):
        resp = client.get(f"/api/audit/documents/{doc_id}")
        assert resp.status_code == 404

    # Provision & sign in super_admin to confirm nonexistent doc lookup stays 404 too
    with app.app_context():
        provision_super_admin(
            app.extensions["mongo_db"],
            full_name="SA Audit",
            email="sa_doc_audit@trustvault.sec",
            password="SuperAdminPass!2026",
        )
    sa_c = app.test_client()
    r_e = sa_c.post("/api/admin/auth/email", json={"email": "sa_doc_audit@trustvault.sec"}, headers=get_csrf_headers(sa_c)).get_json()
    r_p = sa_c.post("/api/admin/auth/password", json={"challenge_id": r_e["challenge_id"], "password": "SuperAdminPass!2026"}, headers=get_csrf_headers(sa_c)).get_json()
    sa_c.post(
        "/api/admin/auth/security-questions/setup",
        json={"challenge_id": r_p["challenge_id"], "question1_id": "saq1", "answer1": "Atlas", "question2_id": "saq2", "answer2": "TrustVault"},
        headers=get_csrf_headers(sa_c),
    )
    assert sa_c.get(f"/api/audit/documents/{doc_id}").status_code == 404
    assert sa_c.get(f"/api/audit/documents/{nonexistent_oid}").status_code == 404
