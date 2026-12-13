from datetime import datetime, timedelta, timezone
from bson import ObjectId

from app.database.connection import get_db
from app.services.audit_service import verify_audit_chain
from app.services.super_admin_auth_service import (
    SUPER_ADMIN_SECURITY_QUESTIONS,
    provision_super_admin,
)
from tests.conftest import get_csrf_headers, register_and_login


def _provision_once(app, email="root.superadmin@trustvault.sec", password="SuperAdminPass!2026"):
    with app.app_context():
        db = get_db()
        sa, code, err = provision_super_admin(
            db,
            full_name="TrustVault Root Admin",
            email=email,
            password=password,
        )
        assert err is None and code == 201
        return sa


def test_single_super_admin_provisioning_and_public_escalation_blocked(app):
    sa = _provision_once(app)
    assert sa["role"] == "super_admin"

    # Repeated bootstrap MUST fail permanently
    with app.app_context():
        db = get_db()
        sa2, code2, err2 = provision_super_admin(
            db,
            full_name="Second Admin",
            email="second@trustvault.sec",
            password="AnotherPass!2026",
        )
        assert sa2 is None and code2 == 403 and err2

    # Public signup cannot create super_admin
    anon = app.test_client()
    esc = anon.post(
        "/api/auth/register",
        json={
            "full_name": "Attacker",
            "email": "attacker@example.com",
            "password": "StrongPass1!",
            "role": "super_admin",
        },
        headers=get_csrf_headers(anon),
    )
    assert esc.status_code == 403

    # Super Admin CANNOT sign in via ordinary user login (must complete 3-stage portal)
    normal_login = anon.post(
        "/api/auth/login",
        json={"email": "root.superadmin@trustvault.sec", "password": "SuperAdminPass!2026"},
        headers=get_csrf_headers(anon),
    )
    assert normal_login.status_code == 403


def test_super_admin_3_stage_auth_first_login_setup_subsequent_verify_lockout_and_sq_update(app):
    sa = _provision_once(app)
    anon = app.test_client()

    # Step 1: Non-admin email rejected generically
    bad_email = anon.post(
        "/api/admin/auth/email-verify",
        json={"email": "someone_else@example.com"},
        headers=get_csrf_headers(anon),
    )
    assert bad_email.status_code == 403

    # Step 1 succeeds for provisioned super_admin, WITHOUT granting authenticated session
    ok_email = anon.post(
        "/api/admin/auth/email-verify",
        json={"email": "root.superadmin@trustvault.sec"},
        headers=get_csrf_headers(anon),
    )
    assert ok_email.status_code == 200
    auth_tok = ok_email.get_json()["auth_token"]
    assert anon.get("/api/admin/auth/session").status_code == 401
    assert anon.get("/api/admin/dashboard/summary").status_code == 401

    # Step 2: Password verify -> needs_security_questions_setup == True, STILL no session!
    pw_ok = anon.post(
        "/api/admin/auth/login",
        json={"auth_token": auth_tok, "password": "SuperAdminPass!2026"},
        headers=get_csrf_headers(anon),
    )
    assert pw_ok.status_code == 200
    pw_data = pw_ok.get_json()
    assert pw_data["needs_security_questions_setup"] is True
    setup_tok = pw_data["step_token"]
    assert len(pw_data["predefined_questions"]) == 10
    assert anon.get("/api/admin/auth/session").status_code == 401

    # Old Step-1 token cannot be replayed
    assert (
        anon.post(
            "/api/admin/auth/login",
            json={"auth_token": auth_tok, "password": "SuperAdminPass!2026"},
            headers=get_csrf_headers(anon),
        ).status_code
        == 403
    )

    # Duplicate questions rejected during setup
    dup_sq = anon.post(
        "/api/admin/auth/security-questions/setup",
        json={"step_token": setup_tok, "q1_id": "saq1", "a1": "Acme Corp", "q2_id": "saq1", "a2": "Acme Corp"},
        headers=get_csrf_headers(anon),
    )
    assert dup_sq.status_code == 400

    # Valid setup establishes session & never stores plaintext answers
    setup_ok = anon.post(
        "/api/admin/auth/security-questions/setup",
        json={
            "step_token": setup_tok,
            "q1_id": "saq1",
            "a1": "CyberCore Labs",
            "q2_id": "saq4",
            "a2": "Python",
        },
        headers=get_csrf_headers(anon),
    )
    assert setup_ok.status_code == 200
    assert setup_ok.get_json()["user"]["role"] == "super_admin"
    assert anon.get("/api/admin/auth/session").status_code == 200

    # Replay of setup token fails
    assert (
        anon.post(
            "/api/admin/auth/security-questions/setup",
            json={"step_token": setup_tok, "q1_id": "saq1", "a1": "X", "q2_id": "saq2", "a2": "Y"},
            headers=get_csrf_headers(anon),
        ).status_code
        == 403
    )

    with app.app_context():
        db = get_db()
        sa_doc = db.users.find_one({"_id": sa["_id"]})
        assert sa_doc["super_admin_sq"]["a1_hash"] != "CyberCore Labs"
        assert sa_doc["super_admin_sq"]["a2_hash"] != "Python"

    # Update security questions in Settings requires current password + distinct questions
    assert (
        anon.post(
            "/api/admin/auth/security-questions/update",
            json={"current_password": "Wrong", "q1_id": "saq2", "a1": "ZeroTrust", "q2_id": "saq3", "a2": "CISSP"},
            headers=get_csrf_headers(anon),
        ).status_code
        == 403
    )
    assert (
        anon.post(
            "/api/admin/auth/security-questions/update",
            json={
                "current_password": "SuperAdminPass!2026",
                "q1_id": "saq2",
                "a1": "ZeroTrust Mesh",
                "q2_id": "saq3",
                "a2": "OSCP",
            },
            headers=get_csrf_headers(anon),
        ).status_code
        == 200
    )

    # Logout invalidates session cleanly
    assert anon.post("/api/admin/auth/logout", headers=get_csrf_headers(anon)).status_code == 200
    assert anon.get("/api/admin/auth/session").status_code == 401

    # Subsequent login requires Email -> Password -> BOTH updated Security Questions
    t1 = anon.post(
        "/api/admin/auth/email-verify",
        json={"email": "root.superadmin@trustvault.sec"},
        headers=get_csrf_headers(anon),
    ).get_json()["auth_token"]
    p2 = anon.post(
        "/api/admin/auth/login",
        json={"auth_token": t1, "password": "SuperAdminPass!2026"},
        headers=get_csrf_headers(anon),
    ).get_json()
    assert p2["needs_security_questions_setup"] is False
    step_tok = p2["step_token"]

    # Wrong answer rejected generically without revealing which failed, then 3rd fail locks out (429)
    for _ in range(2):
        bad_sq = anon.post(
            "/api/admin/auth/security-questions/verify",
            json={"step_token": step_tok, "a1": "ZeroTrust Mesh", "a2": "Wrong"},
            headers=get_csrf_headers(anon),
        )
        assert bad_sq.status_code == 403
    locked_resp = anon.post(
        "/api/admin/auth/security-questions/verify",
        json={"step_token": step_tok, "a1": "Wrong", "a2": "OSCP"},
        headers=get_csrf_headers(anon),
    )
    assert locked_resp.status_code == 429 and locked_resp.get_json()["locked"] is True


def test_all_20_super_admin_sections_rbac_privacy_restrictions_and_audit(app):
    sa = _provision_once(app)
    # Configure SA SQ cleanly & sign in through full 3-step portal
    sa_c = app.test_client()
    t1 = sa_c.post(
        "/api/admin/auth/email-verify",
        json={"email": "root.superadmin@trustvault.sec"},
        headers=get_csrf_headers(sa_c),
    ).get_json()["auth_token"]
    s_tok = sa_c.post(
        "/api/admin/auth/login",
        json={"auth_token": t1, "password": "SuperAdminPass!2026"},
        headers=get_csrf_headers(sa_c),
    ).get_json()["step_token"]
    assert (
        sa_c.post(
            "/api/admin/auth/security-questions/setup",
            json={"step_token": s_tok, "q1_id": "saq1", "a1": "SecLab", "q2_id": "saq4", "a2": "Rust"},
            headers=get_csrf_headers(sa_c),
        ).status_code
        == 200
    )

    # Create ordinary user + upload private document
    user_c, u_alice, u_csrf = register_and_login(app, "Alice Normal", "alice_sa@example.com")
    import io
    up = user_c.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"%PDF-1.4\n%PrivateFile\n%%EOF\n"), "private_sa.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": u_csrf},
    )
    assert up.status_code == 201
    doc_id = up.get_json()["document"]["id"]

    # Ordinary user CANNOT access any Super Admin endpoints (403)
    for get_ep in (
        "/api/admin/auth/session",
        "/api/admin/dashboard/summary",
        "/api/admin/analytics",
        f"/api/admin/users/{u_alice['id']}",
        "/api/admin/recovery",
        "/api/admin/documents/statistics",
        "/api/admin/sharing",
        "/api/admin/reports",
        "/api/admin/security/events",
        "/api/admin/security/policy",
        "/api/admin/incidents",
        "/api/admin/audit-logs",
        "/api/admin/activity",
        "/api/admin/system/health",
        "/api/admin/system/performance",
        "/api/admin/system/backups",
        "/api/admin/notifications",
        "/api/admin/settings",
        "/api/admin/profile",
    ):
        assert user_c.get(get_ep).status_code == 403, f"User should be blocked from {get_ep}"

    # Super Admin CANNOT read or download ordinary user's private document content (404)
    assert sa_c.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert sa_c.get(f"/api/documents/{doc_id}/download").status_code == 404

    # Super Admin CANNOT assign another role or modify role in /profile
    assert (
        sa_c.patch(
            "/api/admin/profile",
            json={"role": "USER"},
            headers=get_csrf_headers(sa_c),
        ).status_code
        == 403
    )

    # All 20 GET endpoints return 200 with real structured backend data
    assert sa_c.get("/api/admin/dashboard/summary").get_json()["summary"]["total_documents"] == 1
    assert sa_c.get("/api/admin/analytics").status_code == 200
    assert sa_c.get("/api/admin/users").status_code == 200
    assert sa_c.get(f"/api/admin/users/{u_alice['id']}").get_json()["metrics"]["documents_count"] == 1
    assert sa_c.get("/api/admin/recovery").status_code == 200
    assert sa_c.get("/api/admin/documents/statistics").get_json()["total_uploaded_documents"] == 1
    assert sa_c.get("/api/admin/sharing").status_code == 200
    assert sa_c.get("/api/admin/reports").status_code == 200
    assert sa_c.get("/api/admin/security/events").status_code == 200
    assert len(sa_c.get("/api/admin/security/policy").get_json()["controls"]) >= 8
    assert sa_c.get("/api/admin/audit-logs").get_json()["verification"]["valid"] is True
    assert sa_c.get("/api/admin/activity").status_code == 200
    assert sa_c.get("/api/admin/system/health").get_json()["backend_status"] == "healthy"
    assert sa_c.get("/api/admin/system/performance").get_json()["total_requests"] >= 1
    assert sa_c.get("/api/admin/system/backups").get_json()["configured"] is False
    assert sa_c.get("/api/admin/notifications").status_code == 200
    assert sa_c.get("/api/admin/settings").status_code == 200
    assert sa_c.get("/api/admin/profile").get_json()["user"]["role"] == "super_admin"

    # Suspend requires mandatory reason & immediately invalidates user session
    no_reason = sa_c.patch(
        f"/api/admin/users/{u_alice['id']}/status",
        json={"is_active": False, "reason": ""},
        headers=get_csrf_headers(sa_c),
    )
    assert no_reason.status_code == 400
    ok_susp = sa_c.patch(
        f"/api/admin/users/{u_alice['id']}/status",
        json={"is_active": False, "reason": "Policy review hold"},
        headers=get_csrf_headers(sa_c),
    )
    assert ok_susp.status_code == 200
    assert user_c.get("/api/auth/me").status_code in (401, 403)

    # Security Incident Center workflow: Create -> Update to Resolved
    inc_c = sa_c.post(
        "/api/admin/incidents",
        json={"title": "Suspicious probe", "severity": "medium", "description": "Repeated 404 lookups"},
        headers=get_csrf_headers(sa_c),
    )
    assert inc_c.status_code == 201
    inc_id = inc_c.get_json()["incident"]["id"]
    inc_u = sa_c.patch(
        f"/api/admin/incidents/{inc_id}",
        json={"status": "Resolved", "reason": "Verified false positive"},
        headers=get_csrf_headers(sa_c),
    )
    assert inc_u.status_code == 200 and inc_u.get_json()["incident"]["status"] == "Resolved"

    # Audit logs cannot be deleted or edited (404 / 405), and chain remains valid
    assert sa_c.delete("/api/admin/audit-logs").status_code in (404, 405)
    with app.app_context():
        assert verify_audit_chain(get_db())["valid"] is True


def test_super_admin_frontend_api_contract_compatibility(app):
    """Verify frontend-shaped auth payloads, backup snapshot creation, notifications read-all, report escalation, settings, password rotation, and profile bio."""
    _provision_once(app, email="sa.front@trustvault.sec", password="StrongFrontPass!2026")
    client = app.test_client()

    # Frontend routes & field names: /auth/email -> /auth/password -> /auth/security-questions/setup
    r_email = client.post(
        "/api/admin/auth/email",
        json={"email": "sa.front@trustvault.sec"},
        headers=get_csrf_headers(client),
    )
    assert r_email.status_code == 200
    cid = r_email.get_json()["challenge_id"]

    r_pw = client.post(
        "/api/admin/auth/password",
        json={"challenge_id": cid, "password": "StrongFrontPass!2026"},
        headers=get_csrf_headers(client),
    )
    assert r_pw.status_code == 200
    pw_body = r_pw.get_json()
    assert pw_body["mode"] == "setup"
    assert len(pw_body["question_bank"]) == 10 and "prompt" in pw_body["question_bank"][0]

    r_setup = client.post(
        "/api/admin/auth/security-questions/setup",
        json={
            "challenge_id": pw_body["challenge_id"],
            "question1_id": "saq1",
            "answer1": "Atlas Org",
            "question2_id": "saq2",
            "answer2": "TrustVault Project",
        },
        headers=get_csrf_headers(client),
    )
    assert r_setup.status_code == 200
    assert r_setup.get_json()["user"]["role"] == "super_admin"

    # Backup checkpoint creation & read-all POST
    b_post = client.post(
        "/api/admin/system/backups",
        json={"note": "Pre-deploy checkpoint"},
        headers=get_csrf_headers(client),
    )
    assert b_post.status_code == 201 and b_post.get_json()["snapshot"]["note"] == "Pre-deploy checkpoint"
    assert client.get("/api/admin/system/backups").get_json()["snapshots"][0]["note"] == "Pre-deploy checkpoint"
    assert client.post("/api/admin/notifications/read-all", headers=get_csrf_headers(client)).status_code == 200

    # Settings thresholds + security-question-verified password change + bio update
    s_patch = client.patch(
        "/api/admin/settings",
        json={"failed_login_alert_threshold": 7, "lockout_alerts_enabled": False},
        headers=get_csrf_headers(client),
    )
    assert s_patch.status_code == 200
    assert client.get("/api/admin/settings").get_json()["failed_login_alert_threshold"] == 7

    pw_rot = client.post(
        "/api/admin/settings/password",
        json={
            "current_password": "StrongFrontPass!2026",
            "new_password": "NewStrongFrontPass!2026",
            "answer1": "Atlas Org",
            "answer2": "TrustVault Project",
        },
        headers=get_csrf_headers(client),
    )
    assert pw_rot.status_code == 200

    prof = client.patch(
        "/api/admin/profile",
        json={"name": "Root Governance", "bio": "Principal Security Officer"},
        headers=get_csrf_headers(client),
    )
    assert prof.status_code == 200 and prof.get_json()["user"]["bio"] == "Principal Security Officer"


def test_super_admin_forgot_password_workflow_isolation_replay_lockout_and_session_invalidation(app):
    sa = _provision_once(app, email="sa.recover@trustvault.sec", password="InitialSAPass!2026")
    # Complete first-login SQ setup and establish an existing active SA session (to verify session invalidation on reset)
    existing_sa_client = app.test_client()
    t1 = existing_sa_client.post(
        "/api/admin/auth/email",
        json={"email": "sa.recover@trustvault.sec"},
        headers=get_csrf_headers(existing_sa_client),
    ).get_json()["challenge_id"]
    s_tok = existing_sa_client.post(
        "/api/admin/auth/password",
        json={"challenge_id": t1, "password": "InitialSAPass!2026"},
        headers=get_csrf_headers(existing_sa_client),
    ).get_json()["challenge_id"]
    assert (
        existing_sa_client.post(
            "/api/admin/auth/security-questions/setup",
            json={
                "challenge_id": s_tok,
                "question1_id": "saq1",
                "answer1": "Acme Lab",
                "question2_id": "saq4",
                "answer2": "Python",
            },
            headers=get_csrf_headers(existing_sa_client),
        ).status_code
        == 200
    )
    assert existing_sa_client.get("/api/admin/auth/session").status_code == 200

    # Register an ordinary user with v2 security questions to test strict cross-role isolation
    user_c, u_bob, u_csrf = register_and_login(app, "Bob User", "bob.rec@example.com")
    assert (
        user_c.post(
            "/api/auth/security-questions/setup",
            json={
                "predefined_id": "q1",
                "predefined_answer": "Alpha",
                "custom_question": "What city were you born in?",
                "custom_answer": "Hyderabad",
            },
            headers={"X-CSRFToken": u_csrf},
        ).status_code
        == 200
    )

    anon = app.test_client()
    csrf = get_csrf_headers(anon)

    # 1. Invalid email format -> 400
    assert (
        anon.post(
            "/api/admin/auth/forgot-password",
            json={"email": "not-an-email"},
            headers=csrf,
        ).status_code
        == 400
    )

    # 2. Nonexistent & Regular User email on SA route -> generic non-enumerating 200 eligible=False
    for probe_email in ("nobody@trustvault.sec", "bob.rec@example.com"):
        resp = anon.post(
            "/api/admin/auth/forgot-password",
            json={"email": probe_email},
            headers=csrf,
        )
        assert resp.status_code == 200
        assert resp.get_json()["eligible"] is False and resp.get_json()["questions"] is None

    # 3. Super Admin email on ordinary user route -> blocked (eligible=False / 403 verify)
    u_probe = anon.post(
        "/api/auth/forgot-password",
        json={"email": "sa.recover@trustvault.sec"},
        headers=csrf,
    )
    assert u_probe.status_code == 200 and u_probe.get_json()["eligible"] is False

    # 4. Valid SA forgot password -> challenge + 2 SA questions (no secret hash leak)
    sa_start = anon.post(
        "/api/admin/auth/forgot-password",
        json={"email": "sa.recover@trustvault.sec"},
        headers=csrf,
    )
    assert sa_start.status_code == 200
    s_data = sa_start.get_json()
    assert s_data["eligible"] is True
    assert s_data["questions"]["q1_text"] and s_data["questions"]["q2_text"]
    cid = s_data["challenge_id"]

    # 5. Wrong answers -> 403; 3rd consecutive wrong -> 429 lockout
    for _ in range(2):
        bad = anon.post(
            "/api/admin/auth/forgot-password/verify",
            json={"email": "sa.recover@trustvault.sec", "answer1": "Acme Lab", "answer2": "Wrong", "challenge_id": cid},
            headers=csrf,
        )
        assert bad.status_code == 403
    locked = anon.post(
        "/api/admin/auth/forgot-password/verify",
        json={"email": "sa.recover@trustvault.sec", "answer1": "Wrong", "answer2": "Python", "challenge_id": cid},
        headers=csrf,
    )
    assert locked.status_code == 429 and locked.get_json()["locked"] is True

    # Reset lockout timestamp cleanly in DB to verify remaining workflow steps
    with app.app_context():
        db = get_db()
        db.users.update_one(
            {"_id": sa["_id"]},
            {"$set": {"sa_recovery_locked_until": datetime.now(timezone.utc) - timedelta(seconds=1), "sa_recovery_failed_attempts": 0}},
        )

    # Cancel invalidates active challenge cleanly
    sa_start2 = anon.post("/api/admin/auth/forgot-password", json={"email": "sa.recover@trustvault.sec"}, headers=csrf).get_json()
    cid2 = sa_start2["challenge_id"]
    assert anon.post("/api/admin/auth/forgot-password/cancel", json={"email": "sa.recover@trustvault.sec", "challenge_id": cid2}, headers=csrf).status_code == 200
    assert (
        anon.post(
            "/api/admin/auth/forgot-password/verify",
            json={"email": "sa.recover@trustvault.sec", "answer1": "Acme Lab", "answer2": "Python", "challenge_id": cid2},
            headers=csrf,
        ).status_code
        == 403
    )

    # 6. Start fresh & verify correct answers -> reset_token issued
    sa_start3 = anon.post("/api/admin/auth/forgot-password", json={"email": "sa.recover@trustvault.sec"}, headers=csrf).get_json()
    ver_ok = anon.post(
        "/api/admin/auth/forgot-password/verify",
        json={"email": "sa.recover@trustvault.sec", "answer1": "Acme Lab", "answer2": "Python", "challenge_id": sa_start3["challenge_id"]},
        headers=csrf,
    )
    assert ver_ok.status_code == 200
    reset_tok = ver_ok.get_json()["reset_token"]
    assert anon.post("/api/admin/auth/reset-password/validate", json={"email": "sa.recover@trustvault.sec", "reset_token": reset_tok}, headers=csrf).status_code == 200

    # 7. Cross-role token isolation: SA token rejected by user reset-password, and user token rejected by SA reset-password
    assert (
        anon.post(
            "/api/auth/reset-password",
            json={"email": "sa.recover@trustvault.sec", "reset_token": reset_tok, "new_password": "CrossPass!2026", "confirm_password": "CrossPass!2026"},
            headers=csrf,
        ).status_code
        == 403
    )
    u_start = anon.post("/api/auth/forgot-password", json={"email": "bob.rec@example.com"}, headers=csrf).get_json()
    u_ver = anon.post(
        "/api/auth/forgot-password/verify",
        json={"email": "bob.rec@example.com", "predefined_answer": "Alpha", "custom_answer": "Hyderabad", "challenge_id": u_start["challenge_id"]},
        headers=csrf,
    ).get_json()
    assert (
        anon.post(
            "/api/admin/auth/reset-password",
            json={"email": "bob.rec@example.com", "reset_token": u_ver["reset_token"], "new_password": "CrossPass!2026", "confirm_password": "CrossPass!2026"},
            headers=csrf,
        ).status_code
        == 403
    )

    # 8. Weak password / mismatch rejected (400)
    assert (
        anon.post(
            "/api/admin/auth/reset-password",
            json={"email": "sa.recover@trustvault.sec", "reset_token": reset_tok, "new_password": "weak", "confirm_password": "weak"},
            headers=csrf,
        ).status_code
        == 400
    )
    assert (
        anon.post(
            "/api/admin/auth/reset-password",
            json={"email": "sa.recover@trustvault.sec", "reset_token": reset_tok, "new_password": "ResetSAPass!2026", "confirm_password": "Mismatch!2026"},
            headers=csrf,
        ).status_code
        == 400
    )

    # 9. Valid password reset succeeds, does NOT auto-login, invalidates existing session, blocks token reuse
    res_ok = anon.post(
        "/api/admin/auth/reset-password",
        json={"email": "sa.recover@trustvault.sec", "reset_token": reset_tok, "new_password": "ResetSAPass!2026", "confirm_password": "ResetSAPass!2026"},
        headers=csrf,
    )
    assert res_ok.status_code == 200
    assert anon.get("/api/admin/auth/session").status_code == 401
    assert existing_sa_client.get("/api/admin/auth/session").status_code == 401
    assert (
        anon.post(
            "/api/admin/auth/reset-password",
            json={"email": "sa.recover@trustvault.sec", "reset_token": reset_tok, "new_password": "ReuseSAPass!2026", "confirm_password": "ReuseSAPass!2026"},
            headers=csrf,
        ).status_code
        == 403
    )

    # 10. Expired token check
    with app.app_context():
        db = get_db()
        db.users.update_one(
            {"_id": sa["_id"]},
            {
                "$set": {
                    "sa_recovery_verified": True,
                    "sa_recovery_reset_token_hash": "0" * 64,
                    "sa_recovery_reset_expires_at": datetime.now(timezone.utc) - timedelta(minutes=1),
                }
            },
        )
    assert (
        anon.post(
            "/api/admin/auth/reset-password/validate",
            json={"email": "sa.recover@trustvault.sec", "reset_token": "expired-token"},
            headers=csrf,
        ).status_code
        == 403
    )

    # 11. Old password rejected, new password works cleanly, audit chain stays valid
    e2 = anon.post("/api/admin/auth/email", json={"email": "sa.recover@trustvault.sec"}, headers=get_csrf_headers(anon)).get_json()["challenge_id"]
    assert anon.post("/api/admin/auth/password", json={"challenge_id": e2, "password": "InitialSAPass!2026"}, headers=get_csrf_headers(anon)).status_code == 403

    e3 = anon.post("/api/admin/auth/email", json={"email": "sa.recover@trustvault.sec"}, headers=get_csrf_headers(anon)).get_json()["challenge_id"]
    p3 = anon.post("/api/admin/auth/password", json={"challenge_id": e3, "password": "ResetSAPass!2026"}, headers=get_csrf_headers(anon))
    assert p3.status_code == 200 and p3.get_json()["mode"] == "verify"

    with app.app_context():
        assert verify_audit_chain(get_db())["valid"] is True
