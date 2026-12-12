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
