import io
from bson import ObjectId

from app.services.audit_service import AUDIT_ACTIONS, verify_audit_chain
from tests.conftest import register_and_login


def _upload_pdf(client, csrf_token, name="notif_doc.pdf"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"%PDF-1.4\n%Notif\n%%EOF\n"), name, "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_notification_lifecycle_read_unread_bulk_delete_idor_and_persistence(app):
    alice_c, alice_u, alice_csrf = register_and_login(app, "Alice Owner", "alice_n@example.com")
    bob_c, bob_u, bob_csrf = register_and_login(app, "Bob Recipient", "bob_n@example.com")
    eve_c, _, eve_csrf = register_and_login(app, "Eve Outsider", "eve_n@example.com")

    # Upload creates owner DOCUMENT_UPLOADED notification
    doc = _upload_pdf(alice_c, alice_csrf, "quarterly_plan.pdf")
    alice_list = alice_c.get("/api/notifications").get_json()
    assert alice_list["unread_count"] == 1
    assert alice_list["notifications"][0]["type"] == "DOCUMENT_UPLOADED"

    # Share creates recipient DOCUMENT_SHARED + owner DOCUMENT_SHARED_BY_OWNER
    share_res = alice_c.post(
        "/api/shares",
        json={"document_id": doc["id"], "recipient_email": "bob_n@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert share_res.status_code == 201
    share_id = share_res.get_json()["share"]["id"]

    # Bob receives exactly 1 notification
    bob_inbox = bob_c.get("/api/notifications").get_json()
    assert bob_inbox["unread_count"] == 1
    assert len(bob_inbox["notifications"]) == 1
    bob_nid = bob_inbox["notifications"][0]["id"]
    assert bob_inbox["notifications"][0]["type"] == "DOCUMENT_SHARED"

    # Denied download by VIEW recipient must NOT emit a success download notification to owner
    assert bob_c.get(f"/api/documents/{doc['id']}/download").status_code == 403
    alice_types_after_denied = [n["type"] for n in alice_c.get("/api/notifications").get_json()["notifications"]]
    assert "DOCUMENT_DOWNLOADED" not in alice_types_after_denied

    # View by recipient emits DOCUMENT_VIEWED notification to owner (once)
    assert bob_c.get(f"/api/documents/{doc['id']}/view").status_code == 200
    alice_notifs = alice_c.get("/api/notifications").get_json()["notifications"]
    assert [n["type"] for n in alice_notifs].count("DOCUMENT_VIEWED") == 1

    # Permission update + DOWNLOAD emits PERMISSION_CHANGED (recipient) and DOCUMENT_DOWNLOADED (owner)
    assert (
        alice_c.patch(
            f"/api/shares/{share_id}/permission",
            json={"permission": "DOWNLOAD"},
            headers={"X-CSRFToken": alice_csrf},
        ).status_code
        == 200
    )
    assert bob_c.get(f"/api/documents/{doc['id']}/download").status_code == 200
    alice_types = [n["type"] for n in alice_c.get("/api/notifications").get_json()["notifications"]]
    assert alice_types.count("DOCUMENT_DOWNLOADED") == 1

    # Revoke emits ACCESS_REVOKED to recipient
    assert alice_c.delete(f"/api/shares/{share_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200

    # Bob now has 3 unread notifications: DOCUMENT_SHARED, PERMISSION_CHANGED, ACCESS_REVOKED
    bob_inbox = bob_c.get("/api/notifications").get_json()
    assert bob_inbox["unread_count"] == 3
    assert [n["type"] for n in bob_inbox["notifications"]] == [
        "ACCESS_REVOKED",
        "PERMISSION_CHANGED",
        "DOCUMENT_SHARED",
    ]

    # IDOR checks: Eve cannot mark read, unread, delete, or bulk-delete Bob's notifications
    assert eve_c.patch(f"/api/notifications/{bob_nid}/read", headers={"X-CSRFToken": eve_csrf}).status_code == 404
    assert eve_c.patch(f"/api/notifications/{bob_nid}/unread", headers={"X-CSRFToken": eve_csrf}).status_code == 404
    assert eve_c.delete(f"/api/notifications/{bob_nid}", headers={"X-CSRFToken": eve_csrf}).status_code == 404
    assert (
        eve_c.post(
            "/api/notifications/bulk-delete",
            json={"notification_ids": [bob_nid]},
            headers={"X-CSRFToken": eve_csrf},
        ).status_code
        == 404
    )

    # Mark single notification read -> unread -> read, check persistence across logout/login
    r_read = bob_c.patch(f"/api/notifications/{bob_nid}/read", headers={"X-CSRFToken": bob_csrf}).get_json()
    assert r_read["notification"]["is_read"] is True
    assert r_read["unread_count"] == 2

    assert bob_c.post("/api/auth/logout", headers={"X-CSRFToken": bob_csrf}).status_code == 200
    bob_csrf_resp = bob_c.get("/api/auth/csrf-token").get_json()["csrf_token"]
    bob_login = bob_c.post(
        "/api/auth/login",
        json={"email": "bob_n@example.com", "password": "StrongPass1!"},
        headers={"X-CSRFToken": bob_csrf_resp, "User-Agent": "TestBrowser/2.0"},
    )
    assert bob_login.status_code == 200
    bob_csrf2 = bob_login.get_json()["csrf_token"]

    # New UA on subsequent login triggers NEW_LOGIN_DETECTED for Bob (now 3 unread: login + 2 remaining unread)
    bob_after_relogin = bob_c.get("/api/notifications").get_json()
    assert any(n["type"] == "NEW_LOGIN_DETECTED" for n in bob_after_relogin["notifications"])
    persisted_target = next(n for n in bob_after_relogin["notifications"] if n["id"] == bob_nid)
    assert persisted_target["is_read"] is True

    # Mark unread
    r_unread = bob_c.patch(f"/api/notifications/{bob_nid}/unread", headers={"X-CSRFToken": bob_csrf2}).get_json()
    assert r_unread["notification"]["is_read"] is False

    # Mark all read
    r_all = bob_c.patch("/api/notifications/read-all", headers={"X-CSRFToken": bob_csrf2}).get_json()
    assert r_all["unread_count"] == 0

    # Clear read deletes all read items for Bob
    r_clear_read = bob_c.delete("/api/notifications/read", headers={"X-CSRFToken": bob_csrf2}).get_json()
    assert r_clear_read["deleted_count"] == 4
    assert bob_c.get("/api/notifications").get_json()["notifications"] == []

    # Alice soft-deletes, restores, permanently deletes -> notifications emitted cleanly
    assert alice_c.delete(f"/api/documents/{doc['id']}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert alice_c.post(f"/api/documents/{doc['id']}/restore", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert alice_c.delete(f"/api/documents/{doc['id']}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert alice_c.delete(f"/api/documents/{doc['id']}/permanent", headers={"X-CSRFToken": alice_csrf}).status_code == 200

    # Profile update notification
    assert (
        alice_c.patch(
            "/api/users/profile",
            json={"full_name": "Alice Owner Updated"},
            headers={"X-CSRFToken": alice_csrf},
        ).status_code
        == 200
    )
    alice_types_final = {n["type"] for n in alice_c.get("/api/notifications").get_json()["notifications"]}
    assert {
        "DOCUMENT_UPLOADED",
        "DOCUMENT_SHARED_BY_OWNER",
        "DOCUMENT_VIEWED",
        "DOCUMENT_DOWNLOADED",
        "DOCUMENT_DELETED",
        "DOCUMENT_RESTORE",
        "DOCUMENT_PERMANENTLY_DELETED",
        "PROFILE_UPDATED",
    }.issubset(alice_types_final)


def test_critical_notification_deletion_never_modifies_audit_logs_or_shares(app):
    alice_c, alice_u, alice_csrf = register_and_login(app, "Alice AuditKeep", "alice_ak@example.com")
    bob_c, bob_u, bob_csrf = register_and_login(app, "Bob AuditKeep", "bob_ak@example.com")

    doc = _upload_pdf(alice_c, alice_csrf, "evidence.pdf")
    share = alice_c.post(
        "/api/shares",
        json={"document_id": doc["id"], "recipient_email": "bob_ak@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]
    assert bob_c.get(f"/api/documents/{doc['id']}/download").status_code == 200

    db = app.extensions["mongo_db"]
    # Snapshot full audit_logs, documents, and shares before deleting notifications
    audit_snapshot_before = list(db.audit_logs.find().sort("sequence_number", 1))
    shares_snapshot_before = list(db.shares.find().sort("_id", 1))
    docs_snapshot_before = list(db.documents.find().sort("_id", 1))

    with app.app_context():
        chain_before = verify_audit_chain(db)
        assert chain_before["valid"] is True

    alice_notifs = alice_c.get("/api/notifications").get_json()["notifications"]
    assert len(alice_notifs) >= 3
    first_nid = alice_notifs[0]["id"]
    remaining_ids = [n["id"] for n in alice_notifs[1:]]

    # Delete single notification for Alice
    del_one = alice_c.delete(f"/api/notifications/{first_nid}", headers={"X-CSRFToken": alice_csrf})
    assert del_one.status_code == 200
    assert all(n["id"] != first_nid for n in alice_c.get("/api/notifications").get_json()["notifications"])

    # Bulk delete remaining notifications for Alice
    del_bulk = alice_c.post(
        "/api/notifications/bulk-delete",
        json={"notification_ids": remaining_ids},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert del_bulk.status_code == 200
    assert alice_c.get("/api/notifications").get_json()["notifications"] == []

    # Delete all notifications for Bob
    del_all_bob = bob_c.delete("/api/notifications", headers={"X-CSRFToken": bob_csrf})
    assert del_all_bob.status_code == 200
    assert bob_c.get("/api/notifications").get_json()["notifications"] == []

    # CRITICAL VERIFICATION: audit_logs, hashes, shares, and documents are 100% untouched
    audit_snapshot_after = list(db.audit_logs.find().sort("sequence_number", 1))
    assert audit_snapshot_after == audit_snapshot_before
    assert list(db.shares.find().sort("_id", 1)) == shares_snapshot_before
    assert list(db.documents.find().sort("_id", 1)) == docs_snapshot_before

    with app.app_context():
        chain_after = verify_audit_chain(db)
        assert chain_after["valid"] is True
        assert chain_after["chain_head_hash"] == chain_before["chain_head_hash"]
        assert chain_after["event_count"] == chain_before["event_count"]

    # Bob still retains share access because deleting notifications never alters permissions
    assert bob_c.get(f"/api/documents/{doc['id']}/view").status_code == 200
    assert db.shares.find_one({"_id": ObjectId(share["id"])})["status"] == "ACTIVE"


def test_audit_log_action_and_outcome_filters_match_backend_constants(app):
    alice_c, _, alice_csrf = register_and_login(app, "Alice Filter", "alice_flt@example.com")
    bob_c, _, _ = register_and_login(app, "Bob Filter", "bob_flt@example.com")

    doc = _upload_pdf(alice_c, alice_csrf, "filter_doc.pdf")
    alice_c.post(
        "/api/shares",
        json={"document_id": doc["id"], "recipient_email": "bob_flt@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert bob_c.get(f"/api/documents/{doc['id']}/download").status_code == 403

    # Combined filters on backend endpoint
    denied_res = alice_c.get("/api/audit-logs?action=ACCESS_DENIED&outcome=DENIED")
    assert denied_res.status_code == 200
    denied_events = denied_res.get_json()["events"]
    assert len(denied_events) == 1
    assert denied_events[0]["action"] == "ACCESS_DENIED"
    assert denied_events[0]["outcome"] == "DENIED"

    shared_res = alice_c.get("/api/audit-logs?action=DOCUMENT_SHARED&outcome=SUCCESS")
    assert shared_res.status_code == 200
    assert len(shared_res.get_json()["events"]) == 1
    assert "DOCUMENT_SHARED" in AUDIT_ACTIONS

    # Unauthenticated access rejected
    anon = app.test_client()
    assert anon.get("/api/audit-logs").status_code == 401
