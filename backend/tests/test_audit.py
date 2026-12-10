import io
from concurrent.futures import ThreadPoolExecutor

from app.services.audit_service import record_event, verify_audit_chain
from tests.conftest import register_and_login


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
