from __future__ import annotations

import base64
import concurrent.futures
import hashlib
import io
from datetime import datetime, timedelta, timezone

import mongomock
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app import create_app
from app.config import TestConfig
from app.database.connection import get_db
from app.services.audit_service import record_event, verify_audit_chain
from app.services.checkpoint_service import (
    generate_ed25519_keypair_b64,
    load_private_key,
    load_public_key,
    sign_checkpoint,
    validate_signing_keypair,
    verify_checkpoint_signature,
)
from tests.conftest import get_csrf_headers, register_and_login


def _setup_security_questions(client, predefined_id="q1", predefined_answer="AlphaMaiden", custom_question="What was the model of your first bicycle?", custom_answer="RedComet"):
    resp = client.post(
        "/api/auth/security-questions/setup",
        json={
            "predefined_id": predefined_id,
            "predefined_answer": predefined_answer,
            "custom_question": custom_question,
            "custom_answer": custom_answer,
        },
        headers=get_csrf_headers(client),
    )
    assert resp.status_code == 200, resp.get_json()
    return resp.get_json()


def _upload_sample_doc(client, filename="secret.txt", content=b"Confidential TrustVault payload"):
    resp = client.post(
        "/api/documents/upload",
        data={
            "file": (io.BytesIO(content), filename),
            "description": "Test confidential doc",
        },
        content_type="multipart/form-data",
        headers=get_csrf_headers(client),
    )
    assert resp.status_code == 201, resp.get_json()
    return resp.get_json()["document"]


def _login_user(app, email: str, password: str = "StrongPass1!"):
    c = app.test_client()
    resp = c.post(
        "/api/auth/login",
        json={"email": email, "password": password},
        headers=get_csrf_headers(c),
    )
    assert resp.status_code == 200, resp.get_json()
    return c


# ===========================================================================
# H-03 — Account Deletion Security Verification & Challenge Binding Tests
# ===========================================================================


def test_h03_configured_sq_requires_both_answers_and_succeeds(app):
    c, user, _ = register_and_login(app, "Owner SQ", "owner_sq_ok@example.com")
    _setup_security_questions(c)
    c2 = _login_user(app, "owner_sq_ok@example.com")
    doc = _upload_sample_doc(c)

    ch_resp = c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c))
    assert ch_resp.status_code == 200
    ch = ch_resp.get_json()
    assert ch["verification_method"] == "security_questions"
    assert ch["challenge_id"]
    assert ch["questions"]["predefined_question"]
    assert ch["questions"]["custom_question"]

    del_resp = c.post(
        "/api/users/account/delete",
        json={
            "challenge_id": ch["challenge_id"],
            "predefined_answer": "AlphaMaiden",
            "custom_answer": "RedComet",
            "confirm_deletion": True,
        },
        headers=get_csrf_headers(c),
    )
    assert del_resp.status_code == 200, del_resp.get_json()

    # Session invalidation across all browsers (active disabled session gets 403 then cleared -> 401)
    assert c.get("/api/auth/me").status_code == 401
    assert c2.get("/api/auth/me").status_code in (401, 403)
    assert c2.get("/api/auth/me").status_code == 401

    with app.app_context():
        db = get_db()
        from datetime import datetime, timedelta, timezone
        from bson import ObjectId
        from app.services.profile_service import permanently_delete_account

        # Soft-delete blocks sessions immediately and retains GridFS for the 30-day recovery period
        deleted_user = db.users.find_one({"_id": ObjectId(user["id"])})
        assert deleted_user["account_status"] == "SOFT_DELETED"
        assert db["fs.files"].count_documents({}) == 1

        # After 30 days, permanent purge deletes GridFS binaries and preserves audit chain
        db.users.update_one(
            {"_id": ObjectId(user["id"])},
            {"$set": {"deleted_at": datetime.now(timezone.utc) - timedelta(days=31)}},
        )
        ok_purge, purge_code, _ = permanently_delete_account(
            db, user_id=ObjectId(user["id"]), enforce_30_day_grace=True
        )
        assert ok_purge is True and purge_code == 200
        assert db["fs.files"].count_documents({}) == 0
        assert db["fs.chunks"].count_documents({}) == 0
        # Audit records preserved & single ACCOUNT_DELETED logged
        deleted_events = list(
            db.audit_logs.find(
                {"action": "ACCOUNT_DELETED", "actor_id": user["id"], "outcome": "SUCCESS"}
            )
        )
        assert len(deleted_events) == 1
        assert db.audit_logs.count_documents({"document_id": doc["id"]}) >= 1
        report = verify_audit_chain(db)
        assert report["valid"] is True


def test_h03_configured_sq_wrong_predefined_or_custom_answer_rejected(app):
    c, _, _ = register_and_login(app, "Owner BadAns", "owner_bad_ans@example.com")
    _setup_security_questions(c)

    ch1 = c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c)).get_json()
    r1 = c.post(
        "/api/users/account/delete",
        json={
            "challenge_id": ch1["challenge_id"],
            "predefined_answer": "WrongPredefined",
            "custom_answer": "RedComet",
            "confirm_deletion": True,
        },
        headers=get_csrf_headers(c),
    )
    assert r1.status_code == 403

    ch2 = c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c)).get_json()
    r2 = c.post(
        "/api/users/account/delete",
        json={
            "challenge_id": ch2["challenge_id"],
            "predefined_answer": "AlphaMaiden",
            "custom_answer": "WrongCustom",
            "confirm_deletion": True,
        },
        headers=get_csrf_headers(c),
    )
    assert r2.status_code == 403


def test_h03_configured_sq_rejects_password_only_override(app):
    c, _, _ = register_and_login(app, "Owner PwBypass", "owner_pwbypass@example.com")
    _setup_security_questions(c)
    ch = c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c)).get_json()

    # Password-only attempt & client method override attempt must fail
    r = c.post(
        "/api/users/account/delete",
        json={
            "challenge_id": ch["challenge_id"],
            "password": "StrongPass1!",
            "verification_method": "password",
            "confirm_deletion": True,
        },
        headers=get_csrf_headers(c),
    )
    assert r.status_code == 403
    assert c.get("/api/auth/me").status_code == 200


def test_h03_unconfigured_user_requires_password_and_succeeds(app):
    c, _, _ = register_and_login(app, "Owner NoSQ", "owner_nosq@example.com")
    ch = c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c)).get_json()
    assert ch["verification_method"] == "password"

    bad = c.post(
        "/api/users/account/delete",
        json={"challenge_id": ch["challenge_id"], "password": "WrongPassword1!", "confirm_deletion": True},
        headers=get_csrf_headers(c),
    )
    assert bad.status_code == 403

    ch2 = c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c)).get_json()
    ok = c.post(
        "/api/users/account/delete",
        json={"challenge_id": ch2["challenge_id"], "password": "StrongPass1!", "confirm_deletion": True},
        headers=get_csrf_headers(c),
    )
    assert ok.status_code == 200


def test_h03_partially_corrupted_and_legacy_sq_fail_safely_409(app):
    c_partial, u_partial, _ = register_and_login(app, "Partial SQ", "partial_sq@example.com")
    c_legacy, u_legacy, _ = register_and_login(app, "Legacy SQ", "legacy_sq@example.com")

    with app.app_context():
        db = get_db()
        from bson import ObjectId

        db.users.update_one(
            {"_id": ObjectId(u_partial["id"])},
            {
                "$set": {
                    "security_questions": {
                        "version": 2,
                        "predefined_id": "q1",
                        "predefined_question": "What is your mother's maiden name?",
                        # Missing predefined_answer_hash & custom_question
                    }
                }
            },
        )
        db.users.update_one(
            {"_id": ObjectId(u_legacy["id"])},
            {
                "$set": {
                    "security_questions": {
                        "legacy_question_1": "Legacy?",
                        "legacy_answer_1_hash": "$2b$12$dummy",
                    }
                }
            },
        )

    assert c_partial.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c_partial)).status_code == 409
    assert (
        c_partial.post(
            "/api/users/account/delete",
            json={"password": "StrongPass1!", "confirm_deletion": True},
            headers=get_csrf_headers(c_partial),
        ).status_code
        == 409
    )

    assert c_legacy.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c_legacy)).status_code == 409
    assert (
        c_legacy.post(
            "/api/users/account/delete",
            json={"password": "StrongPass1!", "confirm_deletion": True},
            headers=get_csrf_headers(c_legacy),
        ).status_code
        == 409
    )


def test_h03_challenge_replay_expiry_cross_op_cancellation_and_concurrency(app):
    c, user, _ = register_and_login(app, "Challenge Owner", "challenge_owner@example.com")
    _setup_security_questions(c)

    # 1. Cross-operation challenge from forgot-password cannot authorize account deletion
    fp_start = c.post(
        "/api/auth/forgot-password",
        json={"email": "challenge_owner@example.com"},
        headers=get_csrf_headers(c),
    )
    assert fp_start.status_code == 200
    fp_ch = fp_start.get_json().get("challenge_id")
    assert fp_ch
    cross_op = c.post(
        "/api/users/account/delete",
        json={
            "challenge_id": fp_ch,
            "predefined_answer": "AlphaMaiden",
            "custom_answer": "RedComet",
            "confirm_deletion": True,
        },
        headers=get_csrf_headers(c),
    )
    assert cross_op.status_code == 403

    # 2. Cancelled challenge cannot be replayed
    ch_cancel = c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c)).get_json()
    assert c.post("/api/users/account/delete/cancel", headers=get_csrf_headers(c)).status_code == 200
    assert (
        c.post(
            "/api/users/account/delete",
            json={
                "challenge_id": ch_cancel["challenge_id"],
                "predefined_answer": "AlphaMaiden",
                "custom_answer": "RedComet",
                "confirm_deletion": True,
            },
            headers=get_csrf_headers(c),
        ).status_code
        == 403
    )

    # 3. Expired challenge fails cleanly
    ch_exp = c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c)).get_json()
    with app.app_context():
        db = get_db()
        from bson import ObjectId

        db.users.update_one(
            {"_id": ObjectId(user["id"])},
            {
                "$set": {
                    "account_deletion_challenge_expires_at": datetime.now(timezone.utc)
                    - timedelta(minutes=5)
                }
            },
        )
    assert (
        c.post(
            "/api/users/account/delete",
            json={
                "challenge_id": ch_exp["challenge_id"],
                "predefined_answer": "AlphaMaiden",
                "custom_answer": "RedComet",
                "confirm_deletion": True,
            },
            headers=get_csrf_headers(c),
        ).status_code
        == 403
    )

    # 4. Concurrent consumption of the same single-use challenge allows only one winner
    ch_race = c.post("/api/users/account/delete/challenge", headers=get_csrf_headers(c)).get_json()
    csrf_headers = get_csrf_headers(c)
    from app.services.profile_service import delete_account

    def _attempt():
        with app.app_context():
            db = get_db()
            from bson import ObjectId

            u = db.users.find_one({"_id": ObjectId(user["id"])})
            if not u:
                return 404
            return delete_account(
                db,
                user=u,
                predefined_answer_raw="AlphaMaiden",
                custom_answer_raw="RedComet",
                challenge_id=ch_race["challenge_id"],
                confirm_deletion=True,
            )[1]

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        statuses = list(pool.map(lambda _: _attempt(), range(4)))
    assert statuses.count(200) == 1
    assert all(code in (403, 404, 409) for code in statuses if code != 200)
    # Replaying the already-consumed challenge cannot succeed even via route
    assert (
        c.post(
            "/api/users/account/delete",
            json={
                "challenge_id": ch_race["challenge_id"],
                "predefined_answer": "AlphaMaiden",
                "custom_answer": "RedComet",
                "confirm_deletion": True,
            },
            headers=csrf_headers,
        ).status_code
        in (401, 403)
    )


# ===========================================================================
# H-01 — Production Ed25519 Signed Audit Checkpoints Tests
# ===========================================================================


def test_h01_signing_verification_rejection_and_keypair_validation():
    priv_b64, pub_b64 = generate_ed25519_keypair_b64()
    ok, err = validate_signing_keypair(priv_b64, pub_b64)
    assert ok is True and err is None

    # Mismatched public key
    _, wrong_pub_b64 = generate_ed25519_keypair_b64()
    bad_ok, bad_err = validate_signing_keypair(priv_b64, wrong_pub_b64)
    assert bad_ok is False and bad_err

    # Sign and verify valid checkpoint
    priv = load_private_key(priv_b64)
    pub = load_public_key(pub_b64)
    signed_at = datetime.now(timezone.utc).isoformat()
    key_id = "test-ed25519-v1"
    sig = sign_checkpoint(
        priv,
        sequence_number=5,
        chain_head_hash="abc123head",
        signed_at=signed_at,
        signing_key_id=key_id,
    )
    cp = {
        "sequence_number": 5,
        "chain_head_hash": "abc123head",
        "signed_at": signed_at,
        "signing_key_id": key_id,
        "signature": sig,
    }
    assert verify_checkpoint_signature(pub, cp) is True

    # Invalid signature rejected
    cp_invalid = {**cp, "signature": base64.b64encode(b"\x00" * 64).decode("ascii")}
    assert verify_checkpoint_signature(pub, cp_invalid) is False

    # Modified checkpoint rejected
    cp_modified = {**cp, "chain_head_hash": "tampered_head"}
    assert verify_checkpoint_signature(pub, cp_modified) is False

    # Wrong public key rejected
    wrong_pub = load_public_key(wrong_pub_b64)
    assert verify_checkpoint_signature(wrong_pub, cp) is False


def test_h01_startup_fails_on_mismatched_or_invalid_keys():
    priv_b64, _ = generate_ed25519_keypair_b64()
    _, wrong_pub_b64 = generate_ed25519_keypair_b64()

    class BadKeyTestConfig(TestConfig):
        from cachelib.simple import SimpleCache

        SESSION_CACHELIB = SimpleCache()
        AUDIT_SIGNING_PRIVATE_KEY = priv_b64
        AUDIT_SIGNING_PUBLIC_KEY = wrong_pub_b64

    client = mongomock.MongoClient()
    with pytest.raises(RuntimeError, match="AUDIT_SIGNING"):
        create_app(config_class=BadKeyTestConfig, mongo_client_override=client)
    client.close()


def test_h01_missing_signing_config_never_reports_checkpoints_verified():
    class UnsignedTestConfig(TestConfig):
        from cachelib.simple import SimpleCache

        SESSION_CACHELIB = SimpleCache()
        AUDIT_SIGNING_PRIVATE_KEY = ""
        AUDIT_SIGNING_PUBLIC_KEY = ""

    priv_b64, _ = generate_ed25519_keypair_b64()
    mc = mongomock.MongoClient()
    unsigned_app = create_app(config_class=UnsignedTestConfig, mongo_client_override=mc)
    try:
        with unsigned_app.app_context():
            db = get_db()
            ev = record_event(db, action="USER_LOGIN", outcome="SUCCESS")
            priv = load_private_key(priv_b64)
            signed_at = datetime.now(timezone.utc).isoformat()
            sig = sign_checkpoint(
                priv,
                sequence_number=ev["sequence_number"],
                chain_head_hash=ev["event_hash"],
                signed_at=signed_at,
                signing_key_id="ephemeral-test",
            )
            db.audit_checkpoints.insert_one(
                {
                    "sequence_number": ev["sequence_number"],
                    "chain_head_hash": ev["event_hash"],
                    "signature": sig,
                    "signed_at": signed_at,
                    "signing_key_id": "ephemeral-test",
                }
            )

            report = verify_audit_chain(db)
            assert report["signature_verification_enabled"] is False
            assert report["checkpoints_verified"] == 0
    finally:
        mc.close()


def test_h01_checkpoint_endpoint_rbac_and_signed_chain_verification():
    priv_b64, pub_b64 = generate_ed25519_keypair_b64()

    class SignedAuditTestConfig(TestConfig):
        from cachelib.simple import SimpleCache

        SESSION_CACHELIB = SimpleCache()
        AUDIT_SIGNING_PRIVATE_KEY = priv_b64
        AUDIT_SIGNING_PUBLIC_KEY = pub_b64
        AUDIT_SIGNING_KEY_REFERENCE = "test-ed25519-v1"

    mc = mongomock.MongoClient()
    signed_app = create_app(config_class=SignedAuditTestConfig, mongo_client_override=mc)
    try:
        # Ordinary user cannot trigger checkpoints
        u_client, _, _ = register_and_login(signed_app, "Regular User", "reg_cp@example.com")
        assert u_client.post("/api/audit/checkpoints", headers=get_csrf_headers(u_client)).status_code == 403

        # Bootstrap admin and trigger checkpoint
        adm = signed_app.test_client()
        boot = adm.post(
            "/api/auth/bootstrap-admin",
            json={
                "full_name": "Admin User",
                "email": "admin_cp@example.com",
                "password": "AdminStrongPass1!",
                "bootstrap_secret": signed_app.config["ADMIN_BOOTSTRAP_SECRET"],
            },
            headers=get_csrf_headers(adm),
        )
        assert boot.status_code == 201
        login = adm.post(
            "/api/auth/login",
            json={"email": "admin_cp@example.com", "password": "AdminStrongPass1!"},
            headers=get_csrf_headers(adm),
        )
        assert login.status_code == 200

        with signed_app.app_context():
            db = get_db()
            pre_count = db.audit_logs.count_documents({})
            last_event = db.audit_logs.find_one(sort=[("sequence_number", -1)])

        cp_resp = adm.post("/api/audit/checkpoints", headers=get_csrf_headers(adm))
        assert cp_resp.status_code == 201
        cp_data = cp_resp.get_json()["checkpoint"]

        with signed_app.app_context():
            db = get_db()
            # Checkpoint creation leaves audit_logs untouched & matches chain head
            assert db.audit_logs.count_documents({}) == pre_count
            assert cp_data["sequence_number"] == last_event["sequence_number"]
            assert cp_data["chain_head_hash"] == last_event["event_hash"]
            assert cp_data["signing_key_id"] == "test-ed25519-v1"

            report = verify_audit_chain(db)
            assert report["valid"] is True
            assert report["signature_verification_enabled"] is True
            assert report["checkpoints_verified"] == 1

            # Tamper with event -> chain fails immediately
            db.audit_logs.update_one(
                {"sequence_number": last_event["sequence_number"]},
                {"$set": {"outcome": "FAILURE"}},
            )
            tampered = verify_audit_chain(db)
            assert tampered["valid"] is False
    finally:
        mc.close()


# ===========================================================================
# M-02 — Account-Level Verification Lockout Tests
# ===========================================================================


def test_m02_three_failures_lock_account_across_browsers_and_ips(app):
    c1, _, _ = register_and_login(app, "Lockout User", "lockout_user@example.com")
    _setup_security_questions(c1)
    c2 = _login_user(app, "lockout_user@example.com")
    other, _, _ = register_and_login(app, "Unrelated User", "unrelated_lock@example.com")
    _setup_security_questions(other)

    # Failure 1 on /verify-password (Browser 1, IP A)
    r1 = c1.post(
        "/api/auth/change-password/verify-password",
        json={"current_password": "WrongPassword1!"},
        headers={**get_csrf_headers(c1), "X-Forwarded-For": "10.0.0.1"},
    )
    assert r1.status_code == 403

    # Failure 2 on /verify-answers (Browser 2, IP B)
    r2 = c2.post(
        "/api/auth/verify-answers",
        json={"predefined_answer": "WrongPre", "custom_answer": "WrongCustom"},
        headers={**get_csrf_headers(c2), "X-Forwarded-For": "10.0.0.2"},
    )
    assert r2.status_code == 403

    # Failure 3 on /security-questions/verify-manage triggers 429 lockout
    r3 = c1.post(
        "/api/auth/security-questions/verify-manage",
        json={
            "current_password": "WrongPassword1!",
            "predefined_answer": "AlphaMaiden",
            "custom_answer": "RedComet",
        },
        headers={**get_csrf_headers(c1), "X-Forwarded-For": "10.0.0.3"},
    )
    assert r3.status_code == 429

    # Subsequent valid attempt on ANY verification endpoint from another browser/IP is locked (429)
    r4 = c2.post(
        "/api/auth/change-password/verify-password",
        json={"current_password": "StrongPass1!"},
        headers={**get_csrf_headers(c2), "X-Forwarded-For": "10.0.0.99"},
    )
    assert r4.status_code == 429

    # Unrelated account remains completely unlocked
    r_other = other.post(
        "/api/auth/change-password/verify-password",
        json={"current_password": "StrongPass1!"},
        headers=get_csrf_headers(other),
    )
    assert r_other.status_code == 200


def test_m02_successful_verification_resets_counter_and_expired_lockout_recovers(app):
    c, user, _ = register_and_login(app, "Reset Lockout", "reset_lockout@example.com")
    _setup_security_questions(c)

    # 2 failures -> then 1 success resets counter so another 2 failures do NOT lock
    for _ in range(2):
        assert (
            c.post(
                "/api/auth/change-password/verify-password",
                json={"current_password": "Wrong1!"},
                headers=get_csrf_headers(c),
            ).status_code
            == 403
        )
    assert (
        c.post(
            "/api/auth/change-password/verify-password",
            json={"current_password": "StrongPass1!"},
            headers=get_csrf_headers(c),
        ).status_code
        == 200
    )
    # Two more failures should only reach count 2 -> still 403, not 429
    assert (
        c.post(
            "/api/auth/change-password/verify-answers",
            json={"predefined_answer": "Bad", "custom_answer": "Bad"},
            headers=get_csrf_headers(c),
        ).status_code
        == 403
    )
    assert (
        c.post(
            "/api/auth/change-password/verify-answers",
            json={"predefined_answer": "Bad", "custom_answer": "Bad"},
            headers=get_csrf_headers(c),
        ).status_code
        == 403
    )
    # 3rd failure locks (429)
    assert (
        c.post(
            "/api/auth/change-password/verify-answers",
            json={"predefined_answer": "Bad", "custom_answer": "Bad"},
            headers=get_csrf_headers(c),
        ).status_code
        == 429
    )

    # Simulate lockout expiration -> next valid request succeeds
    with app.app_context():
        db = get_db()
        from bson import ObjectId

        db.users.update_one(
            {"_id": ObjectId(user["id"])},
            {
                "$set": {
                    "verification_locked_until": datetime.now(timezone.utc)
                    - timedelta(minutes=1)
                }
            },
        )
    ok = c.post(
        "/api/auth/change-password/verify-answers",
        json={"predefined_answer": "AlphaMaiden", "custom_answer": "RedComet"},
        headers=get_csrf_headers(c),
    )
    assert ok.status_code == 200


def test_m02_concurrent_failures_cannot_bypass_3_strike_lockout(app):
    c, user, _ = register_and_login(app, "Concurrent Lock", "conc_lock@example.com")
    _setup_security_questions(c)
    from app.services.security_question_service import verify_current_password_for_change

    def _fail_once():
        with app.app_context():
            db = get_db()
            from bson import ObjectId

            u = db.users.find_one({"_id": ObjectId(user["id"])})
            return verify_current_password_for_change(
                u, current_password="Wrong!", db=db
            )[1]

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        codes = list(pool.map(lambda _: _fail_once(), range(6)))

    assert 429 in codes
    assert codes.count(403) <= 2
