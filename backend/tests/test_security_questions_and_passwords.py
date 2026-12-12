from datetime import timedelta
import json

from bson import ObjectId

from app.services.audit_service import verify_audit_chain
from app.utils.validators import utc_now
from tests.conftest import get_csrf_headers, register_and_login


def test_security_questions_setup_validation_and_no_hash_leak(app):
    c, user, csrf = register_and_login(app, "Alice SQ", "alice_sq@example.com")

    # Fetch 10 predefined questions
    pre_resp = c.get("/api/auth/security-questions/predefined")
    assert pre_resp.status_code == 200
    pre_list = pre_resp.get_json()["questions"]
    assert len(pre_list) == 10

    # Initially unconfigured
    st0 = c.get("/api/auth/security-questions/status").get_json()["security_questions"]
    assert st0["configured"] is False

    # 2. Reject missing/invalid predefined question
    assert (
        c.post(
            "/api/auth/security-questions/setup",
            json={
                "predefined_id": "",
                "predefined_answer": "Smith",
                "custom_question": "What street did I live on in 2010?",
                "custom_answer": "Oak Street",
            },
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 400
    )

    # 3. Reject empty / whitespace / short custom question
    for bad_q in ("", "   ", "Short?"):
        assert (
            c.post(
                "/api/auth/security-questions/setup",
                json={
                    "predefined_id": "q1",
                    "predefined_answer": "Smith",
                    "custom_question": bad_q,
                    "custom_answer": "Oak Street",
                },
                headers={"X-CSRFToken": csrf},
            ).status_code
            == 400
        )

    # 4. Reject duplicate custom question matching predefined question
    assert (
        c.post(
            "/api/auth/security-questions/setup",
            json={
                "predefined_id": "q1",
                "predefined_answer": "Smith",
                "custom_question": "what is your mother's maiden name?",
                "custom_answer": "Jones",
            },
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 400
    )

    # 5. Reject missing answers
    assert (
        c.post(
            "/api/auth/security-questions/setup",
            json={
                "predefined_id": "q1",
                "predefined_answer": "   ",
                "custom_question": "What street did I live on in 2010?",
                "custom_answer": "Oak Street",
            },
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 400
    )

    # 1. Successful first-time setup
    ok = c.post(
        "/api/auth/security-questions/setup",
        json={
            "predefined_id": "q1",
            "predefined_answer": "  Johnson  ",
            "custom_question": "  What street did I live on in 2010? ",
            "custom_answer": "  Maple   Avenue ",
        },
        headers={"X-CSRFToken": csrf},
    )
    assert ok.status_code == 200
    sq = ok.get_json()["security_questions"]
    assert sq["configured"] is True
    assert sq["predefined_id"] == "q1"
    assert sq["custom_question"] == "What street did I live on in 2010?"

    # 18 & 19. Never expose answer hashes or OTP in API responses or DB
    for ep in ("/api/auth/me", "/api/users/profile", "/api/auth/security-questions/status"):
        body_txt = json.dumps(c.get(ep).get_json())
        assert "johnson" not in body_txt.lower()
        assert "maple" not in body_txt.lower()
        assert "answer_hash" not in body_txt
        assert "otp" not in body_txt.lower()

    db = app.extensions["mongo_db"]
    db_user = db.users.find_one({"email": "alice_sq@example.com"})
    stored_sq = db_user["security_questions"]
    assert stored_sq["predefined_answer_hash"].startswith("$2b$")
    assert stored_sq["custom_answer_hash"].startswith("$2b$")
    assert "otp" not in db_user
    assert db.audit_logs.count_documents({"actor_id": user["id"], "action": "SECURITY_QUESTIONS_CONFIGURED"}) == 1


def test_manage_security_questions_verification_and_partial_or_full_updates(app):
    c, user, csrf = register_and_login(app, "Bob Manage", "bob_sq@example.com")
    assert (
        c.post(
            "/api/auth/security-questions/setup",
            json={
                "predefined_id": "q2",
                "predefined_answer": "Sam",
                "custom_question": "What was my first bicycle color?",
                "custom_answer": "Crimson Red",
            },
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 200
    )

    # Cannot update without verifying existing credentials first
    assert (
        c.put(
            "/api/auth/security-questions",
            json={
                "predefined_id": "q3",
                "predefined_answer": "Buddy",
                "custom_question": "What was my first car model?",
                "custom_answer": "Civic",
            },
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 403
    )

    # 9. Reject wrong password during verify-manage
    assert (
        c.post(
            "/api/auth/security-questions/verify-manage",
            json={"current_password": "WrongPassword1!", "predefined_answer": "Sam", "custom_answer": "Crimson Red"},
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 403
    )

    # 10. Reject wrong existing answer
    assert (
        c.post(
            "/api/auth/security-questions/verify-manage",
            json={"current_password": "StrongPass1!", "predefined_answer": "Wrong", "custom_answer": "Crimson Red"},
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 403
    )

    # Correct verification unlocks update
    assert (
        c.post(
            "/api/auth/security-questions/verify-manage",
            json={"current_password": "StrongPass1!", "predefined_answer": "sam", "custom_answer": "crimson   red"},
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 200
    )

    # Subsequent failed verify-manage revokes the prior verification window
    assert (
        c.post(
            "/api/auth/security-questions/verify-manage",
            json={"current_password": "WrongPassword1!", "predefined_answer": "sam", "custom_answer": "crimson red"},
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 403
    )
    assert (
        c.put(
            "/api/auth/security-questions",
            json={
                "predefined_id": "q7",
                "predefined_answer": "Rex",
                "custom_question": "What was my first bicycle color?",
                "custom_answer": "Cobalt Blue",
            },
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 403
    )

    # Re-verify properly before updating
    assert (
        c.post(
            "/api/auth/security-questions/verify-manage",
            json={"current_password": "StrongPass1!", "predefined_answer": "sam", "custom_answer": "crimson   red"},
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 200
    )

    # 6. Update ONLY predefined question (requires both new answers)
    upd1 = c.put(
        "/api/auth/security-questions",
        json={
            "predefined_id": "q7",
            "predefined_answer": "Rex",
            "custom_question": "What was my first bicycle color?",
            "custom_answer": "Cobalt Blue",
        },
        headers={"X-CSRFToken": csrf},
    )
    assert upd1.status_code == 200
    assert upd1.get_json()["security_questions"]["predefined_id"] == "q7"
    assert upd1.get_json()["security_questions"]["custom_question"] == "What was my first bicycle color?"

    # 7 & 8. Verify again and update custom question only, then both
    assert (
        c.post(
            "/api/auth/security-questions/verify-manage",
            json={"current_password": "StrongPass1!", "predefined_answer": "rex", "custom_answer": "cobalt blue"},
            headers={"X-CSRFToken": csrf},
        ).status_code
        == 200
    )
    upd2 = c.put(
        "/api/auth/security-questions",
        json={
            "predefined_id": "q7",
            "predefined_answer": "Max",
            "custom_question": "Where did my parents meet?",
            "custom_answer": "Chicago",
        },
        headers={"X-CSRFToken": csrf},
    )
    assert upd2.status_code == 200
    assert upd2.get_json()["security_questions"]["custom_question"] == "Where did my parents meet?"

    db = app.extensions["mongo_db"]
    assert db.audit_logs.count_documents({"actor_id": user["id"], "action": "SECURITY_QUESTIONS_UPDATED"}) == 2


def test_change_password_requires_both_answers_preserves_current_session_revokes_others_and_audits(app):
    c1, user, csrf1 = register_and_login(app, "Charlie CP", "charlie_cp@example.com")
    assert (
        c1.post(
            "/api/auth/security-questions/setup",
            json={
                "predefined_id": "q5",
                "predefined_answer": "Mrs. Higgins",
                "custom_question": "What city was my grandmother born in?",
                "custom_answer": "Boston",
            },
            headers={"X-CSRFToken": csrf1},
        ).status_code
        == 200
    )

    # Step 1 verification: rejects wrong password, accepts right password
    assert (
        c1.post(
            "/api/auth/change-password/verify-password",
            json={"current_password": "WrongPassword1!"},
            headers={"X-CSRFToken": csrf1},
        ).status_code
        == 403
    )
    assert (
        c1.post(
            "/api/auth/change-password/verify-password",
            json={"current_password": "StrongPass1!"},
            headers={"X-CSRFToken": csrf1},
        ).status_code
        == 200
    )

    # Step 2 verification: rejects wrong/missing answers, accepts both normalized answers
    assert (
        c1.post(
            "/api/auth/change-password/verify-answers",
            json={"predefined_answer": "Wrong", "custom_answer": "Boston"},
            headers={"X-CSRFToken": csrf1},
        ).status_code
        == 403
    )
    assert (
        c1.post(
            "/api/auth/change-password/verify-answers",
            json={"predefined_answer": "Mrs. Higgins", "custom_answer": ""},
            headers={"X-CSRFToken": csrf1},
        ).status_code
        == 400
    )
    assert (
        c1.post(
            "/api/auth/change-password/verify-answers",
            json={"predefined_answer": "  mrs.  higgins ", "custom_answer": "BOSTON"},
            headers={"X-CSRFToken": csrf1},
        ).status_code
        == 200
    )

    # Open a second concurrent session (Browser 2)
    c2 = app.test_client()
    login2 = c2.post(
        "/api/auth/login",
        json={"email": "charlie_cp@example.com", "password": "StrongPass1!"},
        headers=get_csrf_headers(c2),
    )
    assert login2.status_code == 200
    assert c2.get("/api/auth/me").status_code == 200

    # Capture old c1 session cookie to verify session ID rotation
    old_c1_cookie = c1.get_cookie("tv_session").value

    # Reject when either security answer is wrong
    bad_cp = c1.post(
        "/api/auth/change-password",
        json={
            "current_password": "StrongPass1!",
            "predefined_answer": "Mrs. Higgins",
            "custom_answer": "WrongCity",
            "new_password": "NewStrongPass2!",
            "confirm_password": "NewStrongPass2!",
        },
        headers={"X-CSRFToken": csrf1},
    )
    assert bad_cp.status_code == 403

    # Succeed when current password + both normalized answers are correct
    good_cp = c1.post(
        "/api/auth/change-password",
        json={
            "current_password": "StrongPass1!",
            "predefined_answer": "  mrs.  HIGGINS ",
            "custom_answer": "boston",
            "new_password": "NewStrongPass2!",
            "confirm_password": "NewStrongPass2!",
        },
        headers={"X-CSRFToken": csrf1},
    )
    assert good_cp.status_code == 200
    new_csrf1 = good_cp.get_json()["csrf_token"]
    assert new_csrf1

    # Session ID rotated on current client, current session c1 stays active, other session c2 revoked!
    new_c1_cookie = c1.get_cookie("tv_session").value
    assert new_c1_cookie != old_c1_cookie
    assert c1.get("/api/auth/me").status_code == 200
    assert c2.get("/api/auth/me").status_code == 401

    # Replaying old session cookie is rejected (401)
    replay_client = app.test_client()
    replay_client.set_cookie("tv_session", old_c1_cookie)
    assert replay_client.get("/api/auth/me").status_code == 401

    # Logout current session cleanly with new CSRF token and verify old vs new password login
    assert c1.post("/api/auth/logout", headers={"X-CSRFToken": new_csrf1}).status_code == 200

    # Old password fails, new password succeeds
    assert (
        c1.post(
            "/api/auth/login",
            json={"email": "charlie_cp@example.com", "password": "StrongPass1!"},
            headers=get_csrf_headers(c1),
        ).status_code
        == 401
    )
    assert (
        c1.post(
            "/api/auth/login",
            json={"email": "charlie_cp@example.com", "password": "NewStrongPass2!"},
            headers=get_csrf_headers(c1),
        ).status_code
        == 200
    )

    db = app.extensions["mongo_db"]
    assert db.audit_logs.count_documents({"actor_id": user["id"], "action": "PASSWORD_CHANGE_ATTEMPTED"}) == 2
    assert db.audit_logs.count_documents({"actor_id": user["id"], "action": "PASSWORD_CHANGE_FAILED"}) == 1
    assert db.audit_logs.count_documents({"actor_id": user["id"], "action": "PASSWORD_CHANGED"}) == 1
    assert db.notifications.count_documents({"recipient_id": ObjectId(user["id"]), "type": "PASSWORD_CHANGED"}) == 1


def test_forgot_password_recovery_lockout_bypass_block_expiry_and_reset(app):
    c1, user, csrf1 = register_and_login(app, "Dana Recover", "dana_rec@example.com")
    assert (
        c1.post(
            "/api/auth/security-questions/setup",
            json={
                "predefined_id": "q9",
                "predefined_answer": "Lincoln Elementary",
                "custom_question": "What was the name of my childhood dog?",
                "custom_answer": "Snoopy",
            },
            headers={"X-CSRFToken": csrf1},
        ).status_code
        == 200
    )

    # Unknown email does not leak 404
    unk = c1.post(
        "/api/auth/forgot-password",
        json={"email": "nonexistent_user@example.com"},
        headers=get_csrf_headers(c1),
    )
    assert unk.status_code == 200 and unk.get_json()["questions"] is None

    # Browser B initiates recovery
    b2 = app.test_client()
    b2_csrf = get_csrf_headers(b2)["X-CSRFToken"]
    start_resp = b2.post("/api/auth/forgot-password", json={"email": "dana_rec@example.com"}, headers={"X-CSRFToken": b2_csrf})
    assert start_resp.status_code == 200
    assert start_resp.get_json()["questions"]["predefined_question"] == "What was the name of your first school?"
    assert start_resp.get_json()["questions"]["custom_question"] == "What was the name of my childhood dog?"

    # 14 & 15. Three consecutive wrong answers lock recovery for 15 minutes
    for idx in range(2):
        r = b2.post(
            "/api/auth/forgot-password/verify",
            json={
                "email": "dana_rec@example.com",
                "predefined_answer": "Wrong School",
                "custom_answer": "Snoopy",
            },
            headers={"X-CSRFToken": b2_csrf},
        )
        assert r.status_code == 403, f"Attempt {idx + 1} should return 403"

    r3 = b2.post(
        "/api/auth/forgot-password/verify",
        json={
            "email": "dana_rec@example.com",
            "predefined_answer": "Lincoln Elementary",
            "custom_answer": "Wrong Dog",
        },
        headers={"X-CSRFToken": b2_csrf},
    )
    assert r3.status_code == 429 and r3.get_json()["locked"] is True

    # 16. Lockout cannot be bypassed from another browser or by restarting /forgot-password even with correct answers!
    b3 = app.test_client()
    b3_csrf = get_csrf_headers(b3)["X-CSRFToken"]
    assert (
        b3.post(
            "/api/auth/forgot-password",
            json={"email": "dana_rec@example.com"},
            headers={"X-CSRFToken": b3_csrf},
        ).status_code
        == 429
    )
    assert (
        b3.post(
            "/api/auth/forgot-password/verify",
            json={
                "email": "dana_rec@example.com",
                "predefined_answer": "Lincoln Elementary",
                "custom_answer": "Snoopy",
            },
            headers={"X-CSRFToken": b3_csrf},
        ).status_code
        == 429
    )

    # Notification sent on 3rd failed attempt
    db = app.extensions["mongo_db"]
    assert db.audit_logs.count_documents({"actor_id": user["id"], "action": "PASSWORD_RESET_FAILED"}) == 3
    assert db.audit_logs.count_documents({"actor_id": user["id"], "action": "PASSWORD_RECOVERY_LOCKED"}) == 1
    assert db.notifications.count_documents({"recipient_id": ObjectId(user["id"]), "type": "PASSWORD_RECOVERY_LOCKED"}) == 1

    # 17. Advance past 15-minute lockout expiry -> recovery works again!
    db.users.update_one(
        {"_id": db.users.find_one({"email": "dana_rec@example.com"})["_id"]},
        {"$set": {"recovery_locked_until": utc_now() - timedelta(seconds=5)}},
    )

    verify_ok = b3.post(
        "/api/auth/forgot-password/verify",
        json={
            "email": "dana_rec@example.com",
            "predefined_answer": "  lincoln   elementary ",
            "custom_answer": "snoopy",
        },
        headers={"X-CSRFToken": b3_csrf},
    )
    assert verify_ok.status_code == 200
    reset_token = verify_ok.get_json()["reset_token"]

    # 13 & 20. Complete password reset -> invalidates existing c1 session and prevents token reuse
    reset_ok = b3.post(
        "/api/auth/reset-password",
        json={
            "email": "dana_rec@example.com",
            "reset_token": reset_token,
            "new_password": "RecoveredPass9!",
            "confirm_password": "RecoveredPass9!",
        },
        headers={"X-CSRFToken": b3_csrf},
    )
    assert reset_ok.status_code == 200

    # Active session c1 is now invalidated
    assert c1.get("/api/auth/me").status_code == 401

    # Reusing reset_token rejected
    assert (
        b3.post(
            "/api/auth/reset-password",
            json={
                "email": "dana_rec@example.com",
                "reset_token": reset_token,
                "new_password": "AnotherPass9!",
                "confirm_password": "AnotherPass9!",
            },
            headers={"X-CSRFToken": b3_csrf},
        ).status_code
        == 403
    )

    # New password works
    assert (
        b3.post(
            "/api/auth/login",
            json={"email": "dana_rec@example.com", "password": "RecoveredPass9!"},
            headers=get_csrf_headers(b3),
        ).status_code
        == 200
    )

    # 21. Audit records created cleanly, zero answers/passwords leaked, chain intact
    assert db.audit_logs.count_documents({"actor_id": user["id"], "action": "PASSWORD_RESET_COMPLETED"}) == 1
    assert db.notifications.count_documents({"recipient_id": ObjectId(user["id"]), "type": "PASSWORD_RESET_COMPLETED"}) == 1
    all_audit_txt = json.dumps(list(db.audit_logs.find({"actor_id": user["id"]}, {"_id": 0})))
    for secret_str in ("lincoln", "snoopy", "RecoveredPass9!", "StrongPass1!"):
        assert secret_str.lower() not in all_audit_txt.lower()

    with app.app_context():
        assert verify_audit_chain(db)["valid"] is True


def test_forgot_password_cancellation_invalidates_backend_challenge_and_reset_token(app):
    c1, _, csrf1 = register_and_login(app, "Evan Cancel", "evan_cancel@example.com")
    assert (
        c1.post(
            "/api/auth/security-questions/setup",
            json={
                "predefined_id": "q2",
                "predefined_answer": "Marcus",
                "custom_question": "What was the street number of my first home?",
                "custom_answer": "42B",
            },
            headers={"X-CSRFToken": csrf1},
        ).status_code
        == 200
    )

    anon = app.test_client()
    csrf_a = get_csrf_headers(anon)["X-CSRFToken"]

    # Step 1 issues challenge_id
    s1 = anon.post(
        "/api/auth/forgot-password",
        json={"email": "evan_cancel@example.com"},
        headers={"X-CSRFToken": csrf_a},
    )
    assert s1.status_code == 200
    challenge_id = s1.get_json()["challenge_id"]
    assert challenge_id

    # Discard on Step 2 invalidates challenge_id on backend
    cancel1 = anon.post(
        "/api/auth/forgot-password/cancel",
        json={"email": "evan_cancel@example.com", "challenge_id": challenge_id},
        headers={"X-CSRFToken": csrf_a},
    )
    assert cancel1.status_code == 200 and cancel1.get_json()["cancelled"] is True

    replay_verify = anon.post(
        "/api/auth/forgot-password/verify",
        json={
            "email": "evan_cancel@example.com",
            "predefined_answer": "Marcus",
            "custom_answer": "42B",
            "challenge_id": challenge_id,
        },
        headers={"X-CSRFToken": csrf_a},
    )
    assert replay_verify.status_code == 403

    # Start fresh, pass Step 2, then cancel on Step 3 -> invalidates reset_token
    s2 = anon.post(
        "/api/auth/forgot-password",
        json={"email": "evan_cancel@example.com"},
        headers={"X-CSRFToken": csrf_a},
    )
    cid2 = s2.get_json()["challenge_id"]
    v2 = anon.post(
        "/api/auth/forgot-password/verify",
        json={
            "email": "evan_cancel@example.com",
            "predefined_answer": "Marcus",
            "custom_answer": "42B",
            "challenge_id": cid2,
        },
        headers={"X-CSRFToken": csrf_a},
    )
    assert v2.status_code == 200
    reset_token = v2.get_json()["reset_token"]

    assert (
        anon.post(
            "/api/auth/forgot-password/cancel",
            json={"email": "evan_cancel@example.com", "reset_token": reset_token},
            headers={"X-CSRFToken": csrf_a},
        ).status_code
        == 200
    )

    # Previously issued reset_token can no longer be used
    replay_reset = anon.post(
        "/api/auth/reset-password",
        json={
            "email": "evan_cancel@example.com",
            "reset_token": reset_token,
            "new_password": "ShouldNotWork1!",
            "confirm_password": "ShouldNotWork1!",
        },
        headers={"X-CSRFToken": csrf_a},
    )
    assert replay_reset.status_code == 403

    # Unknown email cancel remains generic 200 without enumeration
    unk_cancel = anon.post(
        "/api/auth/forgot-password/cancel",
        json={"email": "nobody_unknown@example.com"},
        headers={"X-CSRFToken": csrf_a},
    )
    assert unk_cancel.status_code == 200 and unk_cancel.get_json()["cancelled"] is True


def test_legacy_two_predefined_questions_migration_detected_and_safely_upgraded(app):
    c, user, csrf = register_and_login(app, "Legacy User", "legacy_sq@example.com")
    db = app.extensions["mongo_db"]

    # Simulate pre-existing account with legacy 2-predefined schema
    db.users.update_one(
        {"email": "legacy_sq@example.com"},
        {
            "$set": {
                "security_questions": [
                    {"question_id": "q1", "answer_hash": "legacy-hash-1"},
                    {"question_id": "q2", "answer_hash": "legacy-hash-2"},
                ]
            }
        },
    )

    status = c.get("/api/auth/security-questions/status").get_json()["security_questions"]
    assert status["configured"] is False
    assert status["migration_required"] is True

    # Controlled migration via setup upgrades cleanly to v2
    up = c.post(
        "/api/auth/security-questions/setup",
        json={
            "predefined_id": "q4",
            "predefined_answer": "Red bicycle",
            "custom_question": "What was my childhood summer camp?",
            "custom_answer": "Pine Lake",
        },
        headers={"X-CSRFToken": csrf},
    )
    assert up.status_code == 200
    new_sq = up.get_json()["security_questions"]
    assert new_sq["configured"] is True and new_sq["migration_required"] is False
    assert new_sq["predefined_id"] == "q4"
