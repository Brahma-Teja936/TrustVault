import io
from bson import ObjectId

from app.database.connection import get_db
from app.services.audit_service import verify_audit_chain
from tests.conftest import get_csrf_headers, register_and_login


def _upload_doc(client, csrf, filename="confidential.txt", content=b"Top Secret TrustVault Payload"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(content), filename)},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_individual_document_password_lifecycle_and_enforcement(app):
    owner_pw = "OwnerPass1!"
    doc_pw1 = "DocVault1!"
    doc_pw2 = "DocVault2!"
    doc_pw3 = "DocVault3!"

    alice_c, alice, alice_csrf = register_and_login(app, "Alice Owner", "alice.lock@example.com", owner_pw)
    bob_c, bob, bob_csrf = register_and_login(app, "Bob Recipient", "bob.lock@example.com", "BobPass1!")
    charlie_c, _, _ = register_and_login(app, "Charlie Outsider", "charlie.lock@example.com", "CharliePass1!")

    doc = _upload_doc(alice_c, alice_csrf, "locked_plan.txt", b"Quarterly M&A Strategy")
    doc_id = doc["id"]
    assert doc["is_locked"] is False

    # Non-owner cannot lock
    bad_lock = charlie_c.post(
        f"/api/documents/{doc_id}/lock",
        json={"password": doc_pw1, "confirm_password": doc_pw1},
        headers=get_csrf_headers(charlie_c),
    )
    assert bad_lock.status_code in (403, 404)

    # Owner locks document
    lock_resp = alice_c.post(
        f"/api/documents/{doc_id}/lock",
        json={"password": doc_pw1, "confirm_password": doc_pw1},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert lock_resp.status_code == 200
    locked_doc = lock_resp.get_json()["document"]
    assert locked_doc["is_locked"] is True
    assert "password_hash" not in locked_doc

    # Share with Bob (VIEW permission)
    share_resp = alice_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": bob["email"], "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert share_resp.status_code == 201
    share_id = share_resp.get_json()["share"]["id"]

    # Bob cannot modify or unlock owner's lock
    bob_unlock = bob_c.post(
        f"/api/documents/{doc_id}/unlock",
        json={"current_password": doc_pw1},
        headers={"X-CSRFToken": bob_csrf},
    )
    assert bob_unlock.status_code == 403

    # Charlie still denied by G1 BEFORE doc password check (must return 403/404 even if guessing)
    charlie_view = charlie_c.post(
        f"/api/documents/{doc_id}/view",
        json={"password": doc_pw1},
        headers=get_csrf_headers(charlie_c),
    )
    assert charlie_view.status_code in (403, 404)

    # Without password -> HTTP 423 DOCUMENT_PASSWORD_REQUIRED for both Owner & Recipient
    for c_req in (alice_c, bob_c):
        missing = c_req.get(f"/api/documents/{doc_id}/view")
        assert missing.status_code == 423
        assert missing.get_json()["code"] == "DOCUMENT_PASSWORD_REQUIRED"

    # Bob with VIEW + correct password can view, CANNOT download
    bob_view_ok = bob_c.post(
        f"/api/documents/{doc_id}/view",
        json={"password": doc_pw1},
        headers={"X-CSRFToken": bob_csrf},
    )
    assert bob_view_ok.status_code == 200
    assert bob_view_ok.data == b"Quarterly M&A Strategy"

    bob_dl_denied = bob_c.post(
        f"/api/documents/{doc_id}/download",
        json={"password": doc_pw1},
        headers={"X-CSRFToken": bob_csrf},
    )
    assert bob_dl_denied.status_code == 403

    # Must verify password per request — subsequent GET without password still returns 423
    recheck = bob_c.get(f"/api/documents/{doc_id}/view")
    assert recheck.status_code == 423

    # Revoking Bob blocks him immediately even if he submits the correct document password
    revoke_resp = alice_c.delete(f"/api/shares/{share_id}", headers={"X-CSRFToken": alice_csrf})
    assert revoke_resp.status_code == 200
    bob_after_revoke = bob_c.post(
        f"/api/documents/{doc_id}/view",
        json={"password": doc_pw1},
        headers={"X-CSRFToken": bob_csrf},
    )
    assert bob_after_revoke.status_code in (403, 404)

    # Owner changes document password -> old password fails immediately
    chg_resp = alice_c.patch(
        f"/api/documents/{doc_id}/password",
        json={"current_password": doc_pw1, "new_password": doc_pw2, "confirm_password": doc_pw2},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert chg_resp.status_code == 200

    old_pw_fail = alice_c.post(
        f"/api/documents/{doc_id}/view",
        json={"password": doc_pw1},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert old_pw_fail.status_code == 403

    new_pw_ok = alice_c.post(
        f"/api/documents/{doc_id}/download",
        json={"password": doc_pw2},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert new_pw_ok.status_code == 200
    assert new_pw_ok.data == b"Quarterly M&A Strategy"

    # Reset document password requires TrustVault account password
    bad_reset = alice_c.post(
        f"/api/documents/{doc_id}/password/reset",
        json={"account_password": "WrongAccount1!", "new_password": doc_pw3, "confirm_password": doc_pw3},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert bad_reset.status_code == 403

    ok_reset = alice_c.post(
        f"/api/documents/{doc_id}/password/reset",
        json={"account_password": owner_pw, "new_password": doc_pw3, "confirm_password": doc_pw3},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert ok_reset.status_code == 200

    # Wrong current password cannot unlock; correct password unlocks
    bad_unlock = alice_c.post(
        f"/api/documents/{doc_id}/unlock",
        json={"current_password": doc_pw2},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert bad_unlock.status_code == 403

    ok_unlock = alice_c.post(
        f"/api/documents/{doc_id}/unlock",
        json={"current_password": doc_pw3},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert ok_unlock.status_code == 200
    assert ok_unlock.get_json()["document"]["is_locked"] is False

    # Re-lock and verify attempt lockout (429 after repeated failures)
    relock = alice_c.post(
        f"/api/documents/{doc_id}/lock",
        json={"password": doc_pw1, "confirm_password": doc_pw1},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert relock.status_code == 200

    for _ in range(5):
        wrong = alice_c.post(
            f"/api/documents/{doc_id}/view",
            json={"password": "WrongDocPassword9!"},
            headers={"X-CSRFToken": alice_csrf},
        )
        assert wrong.status_code in (403, 429)

    locked_out = alice_c.post(
        f"/api/documents/{doc_id}/view",
        json={"password": doc_pw1},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert locked_out.status_code == 429

    # Audit trail must contain zero plaintext passwords and pass hash-chain verification
    with app.app_context():
        db = get_db()
        chain_report = verify_audit_chain(db)
        assert chain_report["valid"] is True
        raw_events = list(db.audit_logs.find({}))
        for secret_val in (doc_pw1, doc_pw2, doc_pw3, owner_pw):
            assert all(secret_val not in str(ev) for ev in raw_events)


def test_archive_setup_owner_isolation_autolock_and_restore(app):
    owner_pw = "OwnerAcct1!"
    arch_pw1 = "ArchiveVault1!"
    arch_pw2 = "ArchiveVault2!"
    doc_pw = "InnerLock1!"

    alice_c, alice, alice_csrf = register_and_login(app, "Alice Vault", "alice.arch@example.com", owner_pw)
    bob_c, bob, bob_csrf = register_and_login(app, "Bob User", "bob.arch@example.com", "BobPass1!")
    sa_c, sa_user, sa_csrf = register_and_login(app, "Super Admin", "sa.arch@example.com", "SuperPass1!")

    # Elevate third account strictly in test DB to verify even super_admin has ZERO Archive bypass
    with app.app_context():
        db = get_db()
        db.users.update_one({"_id": ObjectId(sa_user["id"])}, {"$set": {"role": "super_admin"}})

    doc = _upload_doc(alice_c, alice_csrf, "vault_secret.pdf", b"%PDF-1.4 Vault Content")
    doc_id = doc["id"]

    # Lock document individually first AND share with Bob
    assert (
        alice_c.post(
            f"/api/documents/{doc_id}/lock",
            json={"password": doc_pw, "confirm_password": doc_pw},
            headers={"X-CSRFToken": alice_csrf},
        ).status_code
        == 200
    )
    assert (
        alice_c.post(
            "/api/shares",
            json={"document_id": doc_id, "recipient_email": bob["email"], "permission": "DOWNLOAD"},
            headers={"X-CSRFToken": alice_csrf},
        ).status_code
        == 201
    )

    # Archive document -> hides from My Documents, revokes shares immediately, retains lock
    arch_resp = alice_c.post(f"/api/documents/{doc_id}/archive", headers={"X-CSRFToken": alice_csrf})
    assert arch_resp.status_code == 200
    with app.app_context():
        revoked_share = get_db().shares.find_one({"document_id": ObjectId(doc_id)})
        assert revoked_share is not None and revoked_share["status"] == "REVOKED"

    # Bob loses all access immediately and cannot read archived document via any route
    assert bob_c.get(f"/api/documents/{doc_id}").status_code in (403, 404)
    assert alice_c.get(f"/api/documents/{doc_id}").status_code == 404
    my_docs = alice_c.get("/api/documents").get_json()["documents"]
    assert all(d["id"] != doc_id for d in my_docs)

    # Accessing Archive without setup returns 403
    assert alice_c.get("/api/archive/documents").status_code == 403

    # Configure independent Archive password
    setup_resp = alice_c.post(
        "/api/archive/setup-password",
        json={"password": arch_pw1, "confirm_password": arch_pw1},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert setup_resp.status_code == 201
    grant1 = setup_resp.get_json()["grant_token"]
    assert grant1

    # Listing archived docs works with valid grant; Bob using Alice's grant is strictly denied
    list_ok = alice_c.get("/api/archive/documents", headers={"X-Archive-Grant": grant1})
    assert list_ok.status_code == 200
    archived_docs = list_ok.get_json()["documents"]
    assert len(archived_docs) == 1
    assert archived_docs[0]["id"] == doc_id
    assert archived_docs[0]["is_locked"] is True

    bob_steal = bob_c.get("/api/archive/documents", headers={"X-Archive-Grant": grant1})
    assert bob_steal.status_code == 403

    # Even super_admin cannot list, view, download, or restore Alice's archived document
    assert sa_c.get("/api/archive/documents", headers={"X-Archive-Grant": grant1}).status_code == 403
    assert sa_c.get(f"/api/archive/documents/{doc_id}/view", headers={"X-Archive-Grant": grant1}).status_code == 403
    assert sa_c.post(f"/api/archive/documents/{doc_id}/restore", headers={"X-Archive-Grant": grant1, "X-CSRFToken": sa_csrf}).status_code == 403

    # Archived doc still enforces individual document password!
    arch_need_doc_pw = alice_c.get(
        f"/api/archive/documents/{doc_id}/view",
        headers={"X-Archive-Grant": grant1},
    )
    assert arch_need_doc_pw.status_code == 423

    arch_view_ok = alice_c.post(
        f"/api/archive/documents/{doc_id}/view",
        json={"password": doc_pw, "archive_grant": grant1},
        headers={"X-Archive-Grant": grant1, "X-CSRFToken": alice_csrf},
    )
    assert arch_view_ok.status_code == 200
    assert arch_view_ok.data == b"%PDF-1.4 Vault Content"

    # Simulated navigation away -> POST /api/archive/lock immediately invalidates grant1!
    lock_arch = alice_c.post(
        "/api/archive/lock",
        json={"reason": "navigation", "archive_grant": grant1},
        headers={"X-Archive-Grant": grant1, "X-CSRFToken": alice_csrf},
    )
    assert lock_arch.status_code == 200

    reused_grant = alice_c.get("/api/archive/documents", headers={"X-Archive-Grant": grant1})
    assert reused_grant.status_code == 403

    # Simulated second browser session/tab for Alice: cannot reuse grant1 or enter without password
    alice_tab2 = app.test_client()
    tab2_login = alice_tab2.post(
        "/api/auth/login",
        json={"email": alice["email"], "password": owner_pw},
        headers=get_csrf_headers(alice_tab2),
    )
    assert tab2_login.status_code == 200
    tab2_csrf = tab2_login.get_json()["csrf_token"]
    assert alice_tab2.get("/api/archive/documents", headers={"X-Archive-Grant": grant1}).status_code == 403

    # Re-enter Archive via unlock
    unlock_tab2 = alice_tab2.post(
        "/api/archive/unlock",
        json={"password": arch_pw1},
        headers={"X-CSRFToken": tab2_csrf},
    )
    assert unlock_tab2.status_code == 200
    grant2 = unlock_tab2.get_json()["grant_token"]

    # Logout invalidates active Archive grants immediately
    assert alice_tab2.post("/api/auth/logout", headers={"X-CSRFToken": tab2_csrf}).status_code == 200

    # Re-login and check grant2 is dead in DB
    alice_tab3 = app.test_client()
    tab3_login = alice_tab3.post(
        "/api/auth/login",
        json={"email": alice["email"], "password": owner_pw},
        headers=get_csrf_headers(alice_tab3),
    )
    assert tab3_login.status_code == 200
    tab3_csrf = tab3_login.get_json()["csrf_token"]
    assert alice_tab3.get("/api/archive/documents", headers={"X-Archive-Grant": grant2}).status_code == 403

    # Reset Archive password requires account password -> new password works
    reset_arch = alice_tab3.post(
        "/api/archive/password/reset",
        json={"account_password": owner_pw, "new_password": arch_pw2, "confirm_password": arch_pw2},
        headers={"X-CSRFToken": tab3_csrf},
    )
    assert reset_arch.status_code == 200

    unlock_tab3 = alice_tab3.post(
        "/api/archive/unlock",
        json={"password": arch_pw2},
        headers={"X-CSRFToken": tab3_csrf},
    )
    assert unlock_tab3.status_code == 200
    grant3 = unlock_tab3.get_json()["grant_token"]

    # Restore document from Archive -> moves back strictly as PRIVATE & keeps individual doc lock!
    restore_resp = alice_tab3.post(
        f"/api/archive/documents/{doc_id}/restore",
        json={"archive_grant": grant3},
        headers={"X-Archive-Grant": grant3, "X-CSRFToken": tab3_csrf},
    )
    assert restore_resp.status_code == 200
    restored_doc = restore_resp.get_json()["document"]
    assert restored_doc["is_locked"] is True
    assert restored_doc["share_count"] == 0

    # Former recipient STILL cannot access restored doc; owner sees it back in My Documents
    assert bob_c.get(f"/api/documents/{doc_id}").status_code in (403, 404)
    owner_meta = alice_tab3.get(f"/api/documents/{doc_id}").get_json()["document"]
    assert owner_meta["is_locked"] is True

    # Audit log chain intact with zero leaked secrets
    with app.app_context():
        db = get_db()
        assert verify_audit_chain(db)["valid"] is True
        raw_events = list(db.audit_logs.find({}))
        for secret_val in (arch_pw1, arch_pw2, doc_pw, owner_pw, grant1, grant2, grant3):
            assert all(secret_val not in str(ev) for ev in raw_events)
        assert db.audit_logs.count_documents({"action": "ARCHIVE_AUTO_LOCKED"}) >= 1
        assert db.audit_logs.count_documents({"action": "DOCUMENT_ARCHIVED"}) == 1
        assert db.audit_logs.count_documents({"action": "DOCUMENT_RESTORED_FROM_ARCHIVE"}) == 1


def test_cross_origin_cors_preflight_allows_lock_and_archive_headers():
    import mongomock
    from cachelib.simple import SimpleCache
    from app import create_app
    from app.config import TestConfig

    class ProdCorsTestConfig(TestConfig):
        ENV = "production"
        TESTING = False
        FRONTEND_URL = "https://trustvault.vercel.app"
        SESSION_CACHELIB = SimpleCache()

    cors_app = create_app(config_class=ProdCorsTestConfig, mongo_client_override=mongomock.MongoClient())
    c = cors_app.test_client()
    origin = "https://trustvault.vercel.app"

    preflights = [
        ("/api/documents/123456789012345678901234/view", "POST", "content-type,x-csrftoken,x-document-password", "x-document-password"),
        ("/api/documents/123456789012345678901234/download", "POST", "content-type,x-csrftoken,x-document-password", "x-document-password"),
        ("/api/archive/documents", "GET", "x-archive-grant", "x-archive-grant"),
        ("/api/archive/lock", "POST", "content-type,x-csrftoken,x-archive-grant", "x-archive-grant"),
        ("/api/archive/documents/123456789012345678901234/restore", "POST", "content-type,x-csrftoken,x-archive-grant", "x-archive-grant"),
        ("/api/archive/documents/123456789012345678901234/view", "POST", "content-type,x-csrftoken,x-archive-grant,x-document-password", "x-archive-grant"),
    ]
    for path, method, req_hdrs, expected_hdr in preflights:
        resp = c.options(
            path,
            base_url="https://api.trustvault.onrender.com",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": method,
                "Access-Control-Request-Headers": req_hdrs,
            },
        )
        assert resp.status_code in (200, 204)
        assert resp.headers.get("Access-Control-Allow-Origin") == origin
        allowed = (resp.headers.get("Access-Control-Allow-Headers") or "").lower()
        assert expected_hdr in allowed, f"{path} missing {expected_hdr} in Allow-Headers: {allowed}"


def test_previously_shared_doc_locked_later_enforces_password_and_permissions(app):
    owner_c, _, owner_csrf = register_and_login(app, "Owner ShareFirst", "owner.sf@example.com", "OwnerPass1!")
    view_c, view_u, view_csrf = register_and_login(app, "View Recipient", "view.sf@example.com", "ViewPass1!")
    dl_c, dl_u, dl_csrf = register_and_login(app, "Download Recipient", "dl.sf@example.com", "DlPass1!")

    doc = _upload_doc(owner_c, owner_csrf, "shared_then_locked.txt", b"Shared Prior To Lock")
    doc_id = doc["id"]

    # Step 1: Share with VIEW and DOWNLOAD recipients BEFORE locking
    s_view = owner_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": view_u["email"], "permission": "VIEW"},
        headers={"X-CSRFToken": owner_csrf},
    )
    assert s_view.status_code == 201
    view_share_id = s_view.get_json()["share"]["id"]

    s_dl = owner_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": dl_u["email"], "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": owner_csrf},
    )
    assert s_dl.status_code == 201

    # Both can access normally before lock
    assert view_c.get(f"/api/documents/{doc_id}/view").status_code == 200
    assert dl_c.get(f"/api/documents/{doc_id}/download").status_code == 200

    # Step 2: Owner locks previously shared document
    doc_pw = "LateLock9!"
    assert (
        owner_c.post(
            f"/api/documents/{doc_id}/lock",
            json={"password": doc_pw, "confirm_password": doc_pw},
            headers={"X-CSRFToken": owner_csrf},
        ).status_code
        == 200
    )

    # Recipients now get 423 DOCUMENT_PASSWORD_REQUIRED when accessing without password
    r_need_pw = view_c.get(f"/api/documents/{doc_id}/view")
    assert r_need_pw.status_code == 423
    assert r_need_pw.get_json()["code"] == "DOCUMENT_PASSWORD_REQUIRED"

    # Wrong password returns 403 INCORRECT_DOCUMENT_PASSWORD (never generic Network Error)
    r_bad_pw = view_c.post(
        f"/api/documents/{doc_id}/view",
        json={"password": "WrongPassword9!"},
        headers={"X-CSRFToken": view_csrf},
    )
    assert r_bad_pw.status_code == 403
    assert r_bad_pw.get_json()["code"] == "INCORRECT_DOCUMENT_PASSWORD"

    # VIEW recipient with correct password CAN view, CANNOT download (non-password 403)
    assert (
        view_c.post(
            f"/api/documents/{doc_id}/view",
            json={"password": doc_pw},
            headers={"X-CSRFToken": view_csrf, "X-Document-Password": doc_pw},
        ).data
        == b"Shared Prior To Lock"
    )
    dl_blocked = view_c.post(
        f"/api/documents/{doc_id}/download",
        json={"password": doc_pw},
        headers={"X-CSRFToken": view_csrf, "X-Document-Password": doc_pw},
    )
    assert dl_blocked.status_code == 403
    assert dl_blocked.get_json().get("code") != "INCORRECT_DOCUMENT_PASSWORD"

    # DOWNLOAD recipient with correct password CAN download
    dl_ok = dl_c.post(
        f"/api/documents/{doc_id}/download",
        json={"password": doc_pw},
        headers={"X-CSRFToken": dl_csrf, "X-Document-Password": doc_pw},
    )
    assert dl_ok.status_code == 200
    assert dl_ok.data == b"Shared Prior To Lock"

    # Revoking VIEW recipient immediately blocks even with correct password
    assert owner_c.delete(f"/api/shares/{view_share_id}", headers={"X-CSRFToken": owner_csrf}).status_code == 200
    assert (
        view_c.post(
            f"/api/documents/{doc_id}/view",
            json={"password": doc_pw},
            headers={"X-CSRFToken": view_csrf},
        ).status_code
        == 404
    )

