import io
from bson import ObjectId

from app.services.audit_service import verify_audit_chain
from tests.conftest import get_csrf_headers, register_and_login


def _upload_pdf(client, csrf_token, filename="classified.pdf"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"%PDF-1.4\n%Classified\n%%EOF\n"), filename, "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_deleted_documents_require_auth_and_enforce_owner_isolation(app):
    anon = app.test_client()
    assert anon.get("/api/documents/deleted").status_code == 401
    csrf = get_csrf_headers(anon)["X-CSRFToken"]
    assert anon.post(f"/api/documents/{ObjectId()}/restore", headers={"X-CSRFToken": csrf}).status_code == 401
    assert anon.delete(f"/api/documents/{ObjectId()}/permanent", headers={"X-CSRFToken": csrf}).status_code == 401

    alice_c, alice, alice_csrf = register_and_login(app, "Alice Owner", "alice_trash@example.com")
    bob_c, _, bob_csrf = register_and_login(app, "Bob Recipient", "bob_trash@example.com")
    david_c, _, david_csrf = register_and_login(app, "David Outsider", "david_trash@example.com")

    doc = _upload_pdf(alice_c, alice_csrf, filename="quarterly-plan.pdf")
    doc_id = doc["id"]

    # Share with Bob, then Alice deletes the document
    share = alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob_trash@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert share.status_code == 201

    assert alice_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200

    # Active listing empty; GridFS chunks already removed; Deleted Documents returns metadata
    assert alice_c.get("/api/documents").get_json()["documents"] == []
    db = app.extensions["mongo_db"]
    assert db["fs.files"].count_documents({}) == 0
    assert db["fs.chunks"].count_documents({}) == 0

    deleted_list = alice_c.get("/api/documents/deleted").get_json()["documents"]
    assert len(deleted_list) == 1
    assert deleted_list[0]["id"] == doc_id
    assert deleted_list[0]["original_filename"] == "quarterly-plan.pdf"
    assert deleted_list[0]["owner"]["id"] == alice["id"]
    assert deleted_list[0]["deleted_at"] is not None
    assert deleted_list[0]["recoverable"] is False

    # Neither former recipient nor outsider sees Alice's deleted document
    assert bob_c.get("/api/documents/deleted").get_json()["documents"] == []
    assert david_c.get("/api/documents/deleted").get_json()["documents"] == []

    # Former recipient (Bob) gets 403 on restore/permanent-delete; outsider (David) gets 404
    assert bob_c.post(f"/api/documents/{doc_id}/restore", headers={"X-CSRFToken": bob_csrf}).status_code == 403
    assert bob_c.delete(f"/api/documents/{doc_id}/permanent", headers={"X-CSRFToken": bob_csrf}).status_code == 403
    assert david_c.post(f"/api/documents/{doc_id}/restore", headers={"X-CSRFToken": david_csrf}).status_code == 404
    assert david_c.delete(f"/api/documents/{doc_id}/permanent", headers={"X-CSRFToken": david_csrf}).status_code == 404

    # Unauthorized attempts were recorded as ACCESS_DENIED
    assert db.audit_logs.count_documents({"document_id": doc_id, "action": "ACCESS_DENIED", "outcome": "DENIED"}) == 4


def test_permanent_delete_removes_record_blocks_old_ids_and_preserves_audit_chain(app):
    alice_c, _, alice_csrf = register_and_login(app, "Alice Owner", "alice_perm@example.com")
    doc = _upload_pdf(alice_c, alice_csrf, filename="confidential-tax.pdf")
    doc_id = doc["id"]

    assert alice_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200

    # Truthful restore refusal (409) since GridFS binary was already purged
    restore_resp = alice_c.post(f"/api/documents/{doc_id}/restore", headers={"X-CSRFToken": alice_csrf})
    assert restore_resp.status_code == 409

    # Permanent delete removes metadata record
    perm_resp = alice_c.delete(f"/api/documents/{doc_id}/permanent", headers={"X-CSRFToken": alice_csrf})
    assert perm_resp.status_code == 200
    assert alice_c.get("/api/documents/deleted").get_json()["documents"] == []

    # Old document IDs/URLs return 404 across all endpoints
    assert alice_c.get(f"/api/documents/{doc_id}").status_code == 404
    assert alice_c.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert alice_c.get(f"/api/documents/{doc_id}/download").status_code == 404
    assert alice_c.post(f"/api/documents/{doc_id}/restore", headers={"X-CSRFToken": alice_csrf}).status_code == 404
    assert alice_c.delete(f"/api/documents/{doc_id}/permanent", headers={"X-CSRFToken": alice_csrf}).status_code == 404

    # Tamper-evident audit history still contains events + filename and verifies cleanly
    events = alice_c.get("/api/audit-logs").get_json()["events"]
    doc_events = [ev for ev in events if ev.get("document_id") == doc_id]
    actions = {ev["action"] for ev in doc_events}
    assert {"DOCUMENT_UPLOADED", "DOCUMENT_DELETED", "DOCUMENT_RESTORE", "DOCUMENT_PERMANENTLY_DELETED"}.issubset(actions)
    perm_ev = next(ev for ev in doc_events if ev["action"] == "DOCUMENT_PERMANENTLY_DELETED")
    assert perm_ev["document_filename"] == "confidential-tax.pdf"

    db = app.extensions["mongo_db"]
    with app.app_context():
        report = verify_audit_chain(db)
        assert report["valid"] is True
