import io
from datetime import datetime, timedelta, timezone
from bson import ObjectId

from app.database.connection import get_db
from app.services.audit_service import verify_audit_chain
from app.services.profile_service import purge_expired_deleted_accounts
from tests.conftest import get_csrf_headers, register_and_login


def _upload_doc(client, csrf_token, filename="secret-plan.pdf", content=b"%PDF-1.4\n%Confidential TrustVault payload\n%%EOF\n"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(content), filename, "application/pdf"), "description": "Recovery test file"},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201, resp.get_json()
    return resp.get_json()["document"]


def _setup_sq(client, pre_id="q9", pre_ans="Oakridge Primary", custom_q="What city were you born in?", custom_ans="Hyderabad"):
    resp = client.post(
        "/api/auth/security-questions/setup",
        json={
            "predefined_id": pre_id,
            "predefined_answer": pre_ans,
            "custom_question": custom_q,
            "custom_answer": custom_ans,
        },
        headers=get_csrf_headers(client),
    )
    assert resp.status_code == 200, resp.get_json()
    return resp.get_json()


def test_soft_delete_and_30_day_recovery_preserves_data_shares_favourites_and_audit(app):
    alice_c, alice, alice_csrf = register_and_login(app, "Alice Recover", "alice_rec@example.com")
    bob_c, bob, _ = register_and_login(app, "Bob Viewer", "bob_rec@example.com")
    charlie_c, _, _ = register_and_login(app, "Charlie Revoked", "charlie_rec@example.com")

    # Set preferences & SQs for Alice
    assert (
        alice_c.patch(
            "/api/users/profile",
            json={"country": "India", "state": "Telangana", "theme": "Dark"},
            headers=get_csrf_headers(alice_c),
        ).status_code
        == 200
    )
    _setup_sq(alice_c)

    # Alice uploads active doc + trashed doc, shares with Bob (DOWNLOAD) & Charlie (VIEW -> revoked), favourites active doc
    active_doc = _upload_doc(alice_c, alice_csrf, filename="active-contract.pdf", content=b"%PDF-1.4\n%Original bytes!\n%%EOF\n")
    trashed_doc = _upload_doc(alice_c, alice_csrf, filename="trashed-draft.pdf", content=b"%PDF-1.4\n%Draft in trash\n%%EOF\n")

    # Share active_doc with Bob (ACTIVE) and Charlie (then REVOKE Charlie)
    s_bob = alice_c.post(
        "/api/shares",
        json={"document_id": active_doc["id"], "recipient_email": "bob_rec@example.com", "permission": "DOWNLOAD"},
        headers=get_csrf_headers(alice_c),
    )
    assert s_bob.status_code == 201
    s_charlie = alice_c.post(
        "/api/shares",
        json={"document_id": active_doc["id"], "recipient_email": "charlie_rec@example.com", "permission": "VIEW"},
        headers=get_csrf_headers(alice_c),
    )
    assert s_charlie.status_code == 201
    charlie_share_id = s_charlie.get_json()["share"]["id"]
    assert alice_c.delete(f"/api/shares/{charlie_share_id}", headers=get_csrf_headers(alice_c)).status_code == 200

    # Alice favourites active_doc & soft-deletes trashed_doc
    assert alice_c.post(
        "/api/favourites",
        json={"document_id": active_doc["id"]},
        headers=get_csrf_headers(alice_c),
    ).status_code == 201
    assert alice_c.delete(f"/api/documents/{trashed_doc['id']}", headers=get_csrf_headers(alice_c)).status_code == 200

    # Alice soft-deletes her account using challenge + both SQ answers
    ch = alice_c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(alice_c)).get_json()
    del_resp = alice_c.post(
        "/api/users/account/delete",
        json={
            "challenge_id": ch["challenge_id"],
            "predefined_answer": "Oakridge Primary",
            "custom_answer": "Hyderabad",
            "confirm_deletion": True,
        },
        headers=get_csrf_headers(alice_c),
    )
    assert del_resp.status_code == 200
    assert alice_c.get("/api/auth/me").status_code == 401

    # While soft-deleted: Bob immediately loses access and sees no received shares; login fails (403)
    assert bob_c.get(f"/api/documents/{active_doc['id']}/view").status_code == 404
    assert bob_c.get(f"/api/documents/{active_doc['id']}/download").status_code == 404
    assert bob_c.get("/api/shares/received").get_json()["shares"] == []
    assert charlie_c.get(f"/api/documents/{active_doc['id']}/view").status_code == 404
    assert (
        alice_c.post(
            "/api/auth/login",
            json={"email": "alice_rec@example.com", "password": "StrongPass1!"},
            headers=get_csrf_headers(alice_c),
        ).status_code
        == 403
    )

    # Anon client begins 3-step account recovery
    anon = app.test_client()
    r1 = anon.post(
        "/api/auth/account-recovery/start",
        json={"email": "alice_rec@example.com"},
        headers=get_csrf_headers(anon),
    )
    assert r1.status_code == 200
    tok1 = r1.get_json()["recovery_token"]

    # Wrong password rejected generically
    r2_bad = anon.post(
        "/api/auth/account-recovery/verify-password",
        json={"recovery_token": tok1, "email": "alice_rec@example.com", "password": "WrongPassword!"},
        headers=get_csrf_headers(anon),
    )
    assert r2_bad.status_code == 403

    # Correct password verifies & rotates token
    r2_ok = anon.post(
        "/api/auth/account-recovery/verify-password",
        json={"recovery_token": tok1, "email": "alice_rec@example.com", "password": "StrongPass1!"},
        headers=get_csrf_headers(anon),
    )
    assert r2_ok.status_code == 200
    r2_data = r2_ok.get_json()
    assert r2_data["needs_security_questions"] is False
    tok2 = r2_data["step_token"]
    assert tok2 != tok1
    assert r2_data["questions"]["predefined_question"] == "What was the name of your first school?"
    assert r2_data["questions"]["custom_question"] == "What city were you born in?"

    # Old Step-1 token cannot be replayed
    assert (
        anon.post(
            "/api/auth/account-recovery/verify-security-questions",
            json={"recovery_token": tok1, "predefined_answer": "Oakridge Primary", "custom_answer": "Hyderabad"},
            headers=get_csrf_headers(anon),
        ).status_code
        == 403
    )

    # Wrong answer (without revealing which answer was wrong) is rejected
    r3_bad = anon.post(
        "/api/auth/account-recovery/verify-security-questions",
        json={"recovery_token": tok2, "predefined_answer": "Oakridge Primary", "custom_answer": "WrongCity"},
        headers=get_csrf_headers(anon),
    )
    assert r3_bad.status_code == 403
    assert "predefined" not in r3_bad.get_json()["error"].lower()
    assert "custom" not in r3_bad.get_json()["error"].lower()

    # Correct normalized answers (case/spacing insensitive) restore original account
    r3_ok = anon.post(
        "/api/auth/account-recovery/verify-security-questions",
        json={
            "recovery_token": tok2,
            "predefined_answer": "  oakridge   primary  ",
            "custom_answer": "HYDERABAD",
        },
        headers=get_csrf_headers(anon),
    )
    assert r3_ok.status_code == 200, r3_ok.get_json()
    assert r3_ok.get_json()["restored"] is True

    # Must NOT auto-login after restoration
    assert anon.get("/api/auth/me").status_code == 401

    # Replay of tok2 must fail
    assert (
        anon.post(
            "/api/auth/account-recovery/verify-security-questions",
            json={"recovery_token": tok2, "predefined_answer": "Oakridge Primary", "custom_answer": "Hyderabad"},
            headers=get_csrf_headers(anon),
        ).status_code
        == 403
    )

    # User logs in normally -> exact original ID, profile, preferences, docs, shares, favourites & audit preserved
    login_resp = anon.post(
        "/api/auth/login",
        json={"email": "alice_rec@example.com", "password": "StrongPass1!"},
        headers=get_csrf_headers(anon),
    )
    assert login_resp.status_code == 200
    restored_user = login_resp.get_json()["user"]
    assert restored_user["id"] == alice["id"]
    assert restored_user["country"] == "India"
    assert restored_user["state"] == "Telangana"
    assert restored_user["theme"] == "Dark"
    assert restored_user["created_at"] == alice["created_at"]

    # Active doc in My Documents; trashed doc remains in Deleted Documents
    my_docs = anon.get("/api/documents").get_json()["documents"]
    assert [d["id"] for d in my_docs] == [active_doc["id"]]
    deleted_docs = anon.get("/api/documents/deleted").get_json()["documents"]
    assert [d["id"] for d in deleted_docs] == [trashed_doc["id"]]
    assert anon.get(f"/api/documents/{active_doc['id']}/download").data == b"%PDF-1.4\n%Original bytes!\n%%EOF\n"

    # Favourites preserved
    favs = anon.get("/api/favourites").get_json()["favourites"]
    assert len(favs) == 1 and favs[0]["document_id"] == active_doc["id"]

    # Bob's ACTIVE DOWNLOAD share restored; Charlie's previously REVOKED share stayed REVOKED
    assert bob_c.get(f"/api/documents/{active_doc['id']}/download").status_code == 200
    assert charlie_c.get(f"/api/documents/{active_doc['id']}/view").status_code == 404

    with app.app_context():
        db = get_db()
        assert db["fs.files"].count_documents({}) == 2
        assert db.audit_logs.count_documents({"actor_id": alice["id"], "action": "ACCOUNT_RESTORED", "outcome": "SUCCESS"}) == 1
        assert verify_audit_chain(db)["valid"] is True


def test_account_without_security_questions_requires_setup_before_restarting_recovery(app):
    c, user, _ = register_and_login(app, "NoSQ User", "nosq_user@example.com")
    csrf = get_csrf_headers(c)["X-CSRFToken"]
    doc = _upload_doc(c, csrf, filename="keepme.pdf", content=b"%PDF-1.4\n%Keep safe\n%%EOF\n")

    # Account with no SQs deletes using password
    ch = c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c)).get_json()
    assert ch["verification_method"] == "password"
    assert (
        c.post(
            "/api/users/account/delete",
            json={"challenge_id": ch["challenge_id"], "password": "StrongPass1!", "confirm_deletion": True},
            headers=get_csrf_headers(c),
        ).status_code
        == 200
    )

    anon = app.test_client()
    tok1 = anon.post(
        "/api/auth/account-recovery/start",
        json={"email": "nosq_user@example.com"},
        headers=get_csrf_headers(anon),
    ).get_json()["recovery_token"]

    r2 = anon.post(
        "/api/auth/account-recovery/verify-password",
        json={"recovery_token": tok1, "email": "nosq_user@example.com", "password": "StrongPass1!"},
        headers=get_csrf_headers(anon),
    )
    assert r2.status_code == 200
    r2_json = r2.get_json()
    assert r2_json["needs_security_questions"] is True
    setup_tok = r2_json["step_token"]

    # Validation checks: duplicate question or mismatched Confirm Answer 2 rejected
    assert (
        anon.post(
            "/api/auth/account-recovery/setup-security-questions",
            json={
                "recovery_token": setup_tok,
                "predefined_id": "q1",
                "predefined_answer": "MaidenOne",
                "custom_question": "What is your mother's maiden name?",
                "custom_answer": "Austin",
                "confirm_custom_answer": "Austin",
            },
            headers=get_csrf_headers(anon),
        ).status_code
        == 400
    )
    assert (
        anon.post(
            "/api/auth/account-recovery/setup-security-questions",
            json={
                "recovery_token": setup_tok,
                "predefined_id": "q9",
                "predefined_answer": "Hillside",
                "custom_question": "What city were you born in?",
                "custom_answer": "Austin",
                "confirm_custom_answer": "Dallas",
            },
            headers=get_csrf_headers(anon),
        ).status_code
        == 400
    )

    # Valid setup saves hashed SQs cleanly WITHOUT restoring or logging in
    setup_ok = anon.post(
        "/api/auth/account-recovery/setup-security-questions",
        json={
            "recovery_token": setup_tok,
            "predefined_id": "q9",
            "predefined_answer": "Hillside",
            "custom_question": "What city were you born in?",
            "custom_answer": "Austin",
            "confirm_custom_answer": "Austin",
        },
        headers=get_csrf_headers(anon),
    )
    assert setup_ok.status_code == 200
    assert setup_ok.get_json()["setup_complete"] is True
    assert anon.get("/api/auth/me").status_code == 401

    # Verify DB: account still SOFT_DELETED and SQ answers hashed (never plaintext)
    with app.app_context():
        db = get_db()
        u_doc = db.users.find_one({"_id": ObjectId(user["id"])})
        assert u_doc["is_active"] is False
        assert u_doc["account_status"] == "SOFT_DELETED"
        assert u_doc["security_questions"]["predefined_answer_hash"] != "Hillside"
        assert u_doc["security_questions"]["custom_answer_hash"] != "Austin"

    # Restart full recovery using newly configured SQs -> restores account
    t1 = anon.post(
        "/api/auth/account-recovery/start",
        json={"email": "nosq_user@example.com"},
        headers=get_csrf_headers(anon),
    ).get_json()["recovery_token"]
    t2 = anon.post(
        "/api/auth/account-recovery/verify-password",
        json={"recovery_token": t1, "email": "nosq_user@example.com", "password": "StrongPass1!"},
        headers=get_csrf_headers(anon),
    ).get_json()["step_token"]
    restored = anon.post(
        "/api/auth/account-recovery/verify-security-questions",
        json={"recovery_token": t2, "predefined_answer": "hillside", "custom_answer": "AUSTIN"},
        headers=get_csrf_headers(anon),
    )
    assert restored.status_code == 200 and restored.get_json()["restored"] is True

    # Log in & confirm original doc is accessible
    assert (
        anon.post(
            "/api/auth/login",
            json={"email": "nosq_user@example.com", "password": "StrongPass1!"},
            headers=get_csrf_headers(anon),
        ).status_code
        == 200
    )
    assert [d["id"] for d in anon.get("/api/documents").get_json()["documents"]] == [doc["id"]]


def test_recovery_eligibility_guards_30_day_expiry_permanent_active_non_enumeration_and_lockout(app):
    # 1. Active user, expired deleted user, permanently deleted user, and non-existent user
    active_c, _, _ = register_and_login(app, "Active User", "active_rec@example.com")
    _setup_sq(active_c)

    exp_c, exp_user, _ = register_and_login(app, "Expired Del", "expired_rec@example.com")
    _setup_sq(exp_c)
    ch_exp = exp_c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(exp_c)).get_json()
    assert (
        exp_c.post(
            "/api/users/account/delete",
            json={
                "challenge_id": ch_exp["challenge_id"],
                "predefined_answer": "Oakridge Primary",
                "custom_answer": "Hyderabad",
                "confirm_deletion": True,
            },
            headers=get_csrf_headers(exp_c),
        ).status_code
        == 200
    )

    perm_c, perm_user, _ = register_and_login(app, "Perm Del", "perm_rec@example.com")
    _setup_sq(perm_c)
    ch_perm = perm_c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(perm_c)).get_json()
    assert (
        perm_c.post(
            "/api/users/account/delete",
            json={
                "challenge_id": ch_perm["challenge_id"],
                "predefined_answer": "Oakridge Primary",
                "custom_answer": "Hyderabad",
                "confirm_deletion": True,
            },
            headers=get_csrf_headers(perm_c),
        ).status_code
        == 200
    )

    with app.app_context():
        db = get_db()
        # Age expired account 31 days without purging yet -> test 30-day server guard
        db.users.update_one(
            {"_id": ObjectId(exp_user["id"])},
            {"$set": {"deleted_at": datetime.now(timezone.utc) - timedelta(days=31)}},
        )
        # Age perm user 31 days & run retention purge
        db.users.update_one(
            {"_id": ObjectId(perm_user["id"])},
            {"$set": {"deleted_at": datetime.now(timezone.utc) - timedelta(days=31)}},
        )

    anon = app.test_client()
    # Non-enumeration on /start: active, expired, permanently-deleted, nonexistent all return 200 identically
    msgs = set()
    tokens = {}
    for email in ("active_rec@example.com", "expired_rec@example.com", "unknown_xyz@example.com", "perm_rec@example.com"):
        r = anon.post(
            "/api/auth/account-recovery/start",
            json={"email": email},
            headers=get_csrf_headers(anon),
        )
        assert r.status_code == 200
        msgs.add(r.get_json()["message"])
        tokens[email] = r.get_json()["recovery_token"]
    assert len(msgs) == 1

    # Active account rejected on password step even with right password
    assert (
        anon.post(
            "/api/auth/account-recovery/verify-password",
            json={"recovery_token": tokens["active_rec@example.com"], "email": "active_rec@example.com", "password": "StrongPass1!"},
            headers=get_csrf_headers(anon),
        ).status_code
        == 403
    )

    # Nonexistent account rejected generically
    assert (
        anon.post(
            "/api/auth/account-recovery/verify-password",
            json={"recovery_token": tokens["unknown_xyz@example.com"], "email": "unknown_xyz@example.com", "password": "StrongPass1!"},
            headers=get_csrf_headers(anon),
        ).status_code
        == 403
    )

    # Expired (>30d) soft-deleted account gets expired rejection even with right password
    exp_resp = anon.post(
        "/api/auth/account-recovery/verify-password",
        json={"recovery_token": tokens["expired_rec@example.com"], "email": "expired_rec@example.com", "password": "StrongPass1!"},
        headers=get_csrf_headers(anon),
    )
    assert exp_resp.status_code == 403
    assert exp_resp.get_json().get("expired") is True

    # Purge >30d permanently
    with app.app_context():
        db = get_db()
        purged_count = purge_expired_deleted_accounts(db)
        assert purged_count == 2
        assert db.users.find_one({"_id": ObjectId(perm_user["id"])})["permanently_deleted"] is True

    # Permanently deleted account cannot recover
    tok_perm = anon.post(
        "/api/auth/account-recovery/start",
        json={"email": "perm_rec@example.com"},
        headers=get_csrf_headers(anon),
    ).get_json()["recovery_token"]
    assert (
        anon.post(
            "/api/auth/account-recovery/verify-password",
            json={"recovery_token": tok_perm, "email": "perm_rec@example.com", "password": "StrongPass1!"},
            headers=get_csrf_headers(anon),
        ).status_code
        == 403
    )

    # Test 3-strike account-recovery lockout on valid within-30-day soft-deleted account
    lock_c, _, _ = register_and_login(app, "Lockout User", "lock_rec@example.com")
    _setup_sq(lock_c)
    ch_l = lock_c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(lock_c)).get_json()
    assert (
        lock_c.post(
            "/api/users/account/delete",
            json={
                "challenge_id": ch_l["challenge_id"],
                "predefined_answer": "Oakridge Primary",
                "custom_answer": "Hyderabad",
                "confirm_deletion": True,
            },
            headers=get_csrf_headers(lock_c),
        ).status_code
        == 200
    )

    t_lock = anon.post(
        "/api/auth/account-recovery/start",
        json={"email": "lock_rec@example.com"},
        headers=get_csrf_headers(anon),
    ).get_json()["recovery_token"]
    for attempt in range(2):
        r_fail = anon.post(
            "/api/auth/account-recovery/verify-password",
            json={"recovery_token": t_lock, "email": "lock_rec@example.com", "password": "Wrong!"},
            headers=get_csrf_headers(anon),
        )
        assert r_fail.status_code == 403
    r_3rd = anon.post(
        "/api/auth/account-recovery/verify-password",
        json={"recovery_token": t_lock, "email": "lock_rec@example.com", "password": "Wrong!"},
        headers=get_csrf_headers(anon),
    )
    assert r_3rd.status_code == 429
    assert r_3rd.get_json().get("locked") is True
