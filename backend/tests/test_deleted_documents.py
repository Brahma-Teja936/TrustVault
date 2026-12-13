import io
from bson import ObjectId

from app.services.audit_service import verify_audit_chain
from app.services.super_admin_auth_service import provision_super_admin
from tests.conftest import get_csrf_headers, register_and_login


def _upload_pdf(client, csrf_token, filename="classified.pdf", content=b"%PDF-1.4\n%Classified\n%%EOF\n"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(content), filename, "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_soft_delete_isolation_and_owner_or_admin_authorization(app):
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

    # Share DOWNLOAD with Bob, verify Bob can download
    share = alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob_trash@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]
    assert bob_c.get(f"/api/documents/{doc_id}/download").status_code == 200

    # 1. Soft delete moves document to Deleted Documents WITHOUT removing GridFS file
    assert alice_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert alice_c.get("/api/documents").get_json()["documents"] == []
    db = app.extensions["mongo_db"]
    assert db["fs.files"].count_documents({}) == 1
    assert db["fs.chunks"].count_documents({}) == 1

    # 2. Recipients & unauthorized users cannot access soft-deleted doc via old IDs/URLs
    assert bob_c.get(f"/api/documents/{doc_id}").status_code == 404
    assert bob_c.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert bob_c.get(f"/api/documents/{doc_id}/download").status_code == 404
    assert bob_c.get("/api/documents/shared-with-me").get_json()["documents"] == []
    assert david_c.get(f"/api/documents/{doc_id}/view").status_code == 404

    deleted_list = alice_c.get("/api/documents/deleted").get_json()["documents"]
    assert len(deleted_list) == 1
    assert deleted_list[0]["id"] == doc_id
    assert deleted_list[0]["original_filename"] == "quarterly-plan.pdf"
    assert deleted_list[0]["owner"]["id"] == alice["id"]
    assert deleted_list[0]["deleted_at"] is not None
    assert deleted_list[0]["recoverable"] is True

    # Non-owners cannot see Alice's deleted list, restore, or permanently delete
    assert bob_c.get("/api/documents/deleted").get_json()["documents"] == []
    assert david_c.get("/api/documents/deleted").get_json()["documents"] == []
    assert bob_c.post(f"/api/documents/{doc_id}/restore", headers={"X-CSRFToken": bob_csrf}).status_code == 403
    assert bob_c.delete(f"/api/documents/{doc_id}/permanent", headers={"X-CSRFToken": bob_csrf}).status_code == 403
    assert david_c.post(f"/api/documents/{doc_id}/restore", headers={"X-CSRFToken": david_csrf}).status_code == 404
    assert david_c.delete(f"/api/documents/{doc_id}/permanent", headers={"X-CSRFToken": david_csrf}).status_code == 404

    assert db.audit_logs.count_documents({"document_id": doc_id, "action": "ACCESS_DENIED", "outcome": "DENIED"}) >= 4
    assert share is not None


def test_restore_invalidates_prior_shares_returns_private_reshare_and_permanent_delete_preserves_audit(app):
    alice_c, _, alice_csrf = register_and_login(app, "Alice Owner", "alice_restore@example.com")
    bob_c, _, bob_csrf = register_and_login(app, "Bob View", "bob_restore@example.com")
    charlie_c, _, _ = register_and_login(app, "Charlie Download", "charlie_restore@example.com")

    pdf_bytes = b"%PDF-1.4\n%RestorePrivacy\n%%EOF\n"
    doc = _upload_pdf(alice_c, alice_csrf, filename="confidential-tax.pdf", content=pdf_bytes)
    doc_id = doc["id"]

    # Share VIEW with Bob and DOWNLOAD with Charlie
    s_bob = alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob_restore@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]
    s_charlie = alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "charlie_restore@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]

    assert bob_c.get(f"/api/documents/{doc_id}/view").status_code == 200
    assert charlie_c.get(f"/api/documents/{doc_id}/download").status_code == 200

    # Soft delete
    assert alice_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200

    # 3. Restore returns document to owner's My Documents strictly as PRIVATE
    restored = alice_c.post(f"/api/documents/{doc_id}/restore", headers={"X-CSRFToken": alice_csrf})
    assert restored.status_code == 200
    r_json = restored.get_json()
    assert "private" in r_json["message"].lower()
    assert r_json["document"]["share_count"] == 0
    assert alice_c.get("/api/documents/deleted").get_json()["documents"] == []

    mine = alice_c.get("/api/documents").get_json()["documents"]
    assert len(mine) == 1 and mine[0]["id"] == doc_id and mine[0]["share_count"] == 0
    assert alice_c.get(f"/api/documents/{doc_id}/download").data == pdf_bytes

    # 4, 5, 6. Previous VIEW & DOWNLOAD permissions remain invalidated; old URLs/IDs return 404
    assert bob_c.get(f"/api/documents/{doc_id}").status_code == 404
    assert bob_c.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert bob_c.get("/api/documents/shared-with-me").get_json()["documents"] == []
    assert charlie_c.get(f"/api/documents/{doc_id}").status_code == 404
    assert charlie_c.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert charlie_c.get(f"/api/documents/{doc_id}/download").status_code == 404
    assert charlie_c.get("/api/shares/received").get_json()["shares"] == []
    assert (
        bob_c.patch(
            f"/api/shares/{s_bob['id']}/permission",
            json={"permission": "DOWNLOAD"},
            headers={"X-CSRFToken": bob_csrf},
        ).status_code
        == 404
    )
    assert s_charlie is not None

    # 7 & 8. Owner explicitly shares restored document again with new permissions
    new_share = alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob_restore@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert new_share.status_code == 201
    assert bob_c.get(f"/api/documents/{doc_id}/download").status_code == 200
    assert charlie_c.get(f"/api/documents/{doc_id}/view").status_code == 404  # still unauthorized

    # 9. Authorized ADMIN can permanently delete (or owner); GridFS file & metadata removed completely
    assert alice_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    perm_resp = alice_c.delete(f"/api/documents/{doc_id}/permanent", headers={"X-CSRFToken": alice_csrf})
    assert perm_resp.status_code == 200

    db = app.extensions["mongo_db"]
    assert db["fs.files"].count_documents({}) == 0
    assert db["fs.chunks"].count_documents({}) == 0
    assert db.documents.count_documents({"_id": ObjectId(doc_id)}) == 0
    assert alice_c.get("/api/documents/deleted").get_json()["documents"] == []
    assert alice_c.get(f"/api/documents/{doc_id}").status_code == 404
    assert alice_c.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert bob_c.get(f"/api/documents/{doc_id}/download").status_code == 404

    # 10. Separate audit events recorded for every stage & chain stays valid
    events = alice_c.get("/api/audit-logs").get_json()["events"]
    doc_events = [ev for ev in events if ev.get("document_id") == doc_id]
    actions = {ev["action"] for ev in doc_events}
    assert {
        "DOCUMENT_UPLOADED",
        "DOCUMENT_SHARED",
        "DOCUMENT_DELETED",
        "ACCESS_REVOKED",
        "DOCUMENT_RESTORE",
        "PERMISSION_CHANGED",
        "DOCUMENT_PERMANENTLY_DELETED",
    }.issubset(actions)
    perm_ev = next(ev for ev in doc_events if ev["action"] == "DOCUMENT_PERMANENTLY_DELETED")
    assert perm_ev["document_filename"] == "confidential-tax.pdf"

    with app.app_context():
        assert verify_audit_chain(db)["valid"] is True


def test_admin_can_restore_and_permanently_delete_without_content_access(app):
    alice_c, _, alice_csrf = register_and_login(app, "Alice", "alice_adm_del@example.com")
    doc = _upload_pdf(alice_c, alice_csrf, filename="admin-test.pdf")
    doc_id = doc["id"]

    # Bootstrap ADMIN
    adm_c = app.test_client()
    assert (
        adm_c.post(
            "/api/auth/bootstrap-admin",
            json={
                "full_name": "Admin User",
                "email": "admin_del@example.com",
                "password": "StrongPass1!",
                "bootstrap_secret": app.config["ADMIN_BOOTSTRAP_SECRET"],
            },
            headers=get_csrf_headers(adm_c),
        ).status_code
        == 201
    )
    adm_login = adm_c.post(
        "/api/auth/login",
        json={"email": "admin_del@example.com", "password": "StrongPass1!"},
        headers=get_csrf_headers(adm_c),
    )
    adm_csrf = adm_login.get_json()["csrf_token"]

    assert alice_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert adm_c.post(f"/api/documents/{doc_id}/restore", headers={"X-CSRFToken": adm_csrf}).status_code == 200
    # Admin still cannot read/download confidential document contents
    assert adm_c.get(f"/api/documents/{doc_id}/view").status_code == 404

    assert alice_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert adm_c.delete(f"/api/documents/{doc_id}/permanent", headers={"X-CSRFToken": adm_csrf}).status_code == 200


def test_role_hierarchy_consistency_across_user_owner_admin_and_super_admin(app):
    """Ensure super_admin inherits ADMIN lifecycle/revocation/audit oversight without content access or G4 regressions."""
    alice_c, _, alice_csrf = register_and_login(app, "Alice Owner", "alice_hier@example.com")
    bob_c, _, bob_csrf = register_and_login(app, "Bob Recipient", "bob_hier@example.com")
    david_c, _, david_csrf = register_and_login(app, "David Outsider", "david_hier@example.com")

    doc = _upload_pdf(alice_c, alice_csrf, filename="hierarchy-doc.pdf")
    doc_id = doc["id"]
    share = alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob_hier@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]

    # Bootstrap ordinary ADMIN and provision super_admin
    adm_c = app.test_client()
    assert (
        adm_c.post(
            "/api/auth/bootstrap-admin",
            json={
                "full_name": "Ops Admin",
                "email": "ops_admin@example.com",
                "password": "StrongPass1!",
                "bootstrap_secret": app.config["ADMIN_BOOTSTRAP_SECRET"],
            },
            headers=get_csrf_headers(adm_c),
        ).status_code
        == 201
    )
    adm_c.post(
        "/api/auth/login",
        json={"email": "ops_admin@example.com", "password": "StrongPass1!"},
        headers=get_csrf_headers(adm_c),
    )

    with app.app_context():
        provision_super_admin(
            app.extensions["mongo_db"],
            full_name="Root SuperAdmin",
            email="root_hier@trustvault.sec",
            password="SuperAdminPass!2026",
        )
    sa_c = app.test_client()
    r_e = sa_c.post("/api/admin/auth/email", json={"email": "root_hier@trustvault.sec"}, headers=get_csrf_headers(sa_c)).get_json()
    r_p = sa_c.post("/api/admin/auth/password", json={"challenge_id": r_e["challenge_id"], "password": "SuperAdminPass!2026"}, headers=get_csrf_headers(sa_c)).get_json()
    sa_c.post(
        "/api/admin/auth/security-questions/setup",
        json={"challenge_id": r_p["challenge_id"], "question1_id": "saq1", "answer1": "Atlas", "question2_id": "saq2", "answer2": "TrustVault"},
        headers=get_csrf_headers(sa_c),
    )

    # 1. Neither ADMIN nor super_admin can read/download or alter active sharing on Alice's doc (G1 & G4)
    for priv_c in (adm_c, sa_c):
        assert priv_c.get(f"/api/documents/{doc_id}/view").status_code == 404
        assert priv_c.get(f"/api/documents/{doc_id}/download").status_code == 404
        assert priv_c.post(
            "/api/shares",
            json={"document_id": doc_id, "recipient_email": "david_hier@example.com", "permission": "VIEW"},
            headers=get_csrf_headers(priv_c),
        ).status_code == 404
        assert priv_c.delete(f"/api/documents/{doc_id}", headers=get_csrf_headers(priv_c)).status_code == 404

    # 2. ADMIN cannot access @super_admin_required routes (403); ordinary user cannot access /api/admin/* (403)
    assert adm_c.get("/api/admin/security/policy").status_code == 403
    assert david_c.get("/api/admin/users").status_code == 403

    # 3. Both ADMIN and super_admin can view audit logs & revoke active shares by policy
    assert adm_c.get(f"/api/audit/documents/{doc_id}").status_code == 200
    assert sa_c.get(f"/api/audit/documents/{doc_id}").status_code == 200
    assert sa_c.delete(f"/api/shares/{share['id']}", headers=get_csrf_headers(sa_c)).status_code == 200
    assert bob_c.get(f"/api/documents/{doc_id}/download").status_code == 404

    # 4. Deleted document governance: owner, ADMIN, and super_admin can list/restore/permanently delete; outsider=404, recipient=403
    assert alice_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert len(sa_c.get("/api/documents/deleted").get_json()["documents"]) == 1
    assert david_c.post(f"/api/documents/{doc_id}/restore", headers={"X-CSRFToken": david_csrf}).status_code == 404
    assert bob_c.post(f"/api/documents/{doc_id}/restore", headers={"X-CSRFToken": bob_csrf}).status_code == 403
    assert sa_c.post(f"/api/documents/{doc_id}/restore", headers=get_csrf_headers(sa_c)).status_code == 200
    # Content stays inaccessible to super_admin even after restore
    assert sa_c.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert alice_c.delete(f"/api/documents/{doc_id}", headers={"X-CSRFToken": alice_csrf}).status_code == 200
    assert sa_c.delete(f"/api/documents/{doc_id}/permanent", headers=get_csrf_headers(sa_c)).status_code == 200
