import io
from cachelib.simple import SimpleCache

from app import create_app
from app.config import TestConfig
from tests.conftest import get_csrf_headers, register_and_login


def test_profile_update_and_protected_fields_blocked(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")

    prof = alice_client.get("/api/users/profile")
    assert prof.status_code == 200
    assert prof.get_json()["user"]["email"] == "alice@example.com"

    # Valid update
    upd = alice_client.patch(
        "/api/users/profile",
        json={"full_name": "Alice Updated", "phone": "+1 555 0100", "country": "United States", "state": "California"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert upd.status_code == 200
    assert upd.get_json()["user"]["full_name"] == "Alice Updated"
    assert upd.get_json()["user"]["country"] == "United States"

    # Attempting to modify role or is_active is rejected with 403
    assert (
        alice_client.patch(
            "/api/users/profile",
            json={"role": "ADMIN"},
            headers={"X-CSRFToken": alice_csrf},
        ).status_code
        == 403
    )
    assert (
        alice_client.patch(
            "/api/users/profile",
            json={"is_active": False},
            headers={"X-CSRFToken": alice_csrf},
        ).status_code
        == 403
    )

    # Theme preference persists and validates strictly (Light / Dark / System)
    assert prof.get_json()["user"]["theme"] == "Light"
    dark_upd = alice_client.patch(
        "/api/users/profile",
        json={"theme": "dark"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert dark_upd.status_code == 200
    assert dark_upd.get_json()["user"]["theme"] == "Dark"
    assert alice_client.get("/api/auth/me").get_json()["user"]["theme"] == "Dark"

    sys_upd = alice_client.patch(
        "/api/users/profile",
        json={"theme": "System"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert sys_upd.status_code == 200
    assert sys_upd.get_json()["user"]["theme"] == "System"

    bad_theme = alice_client.patch(
        "/api/users/profile",
        json={"theme": "neon-purple"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert bad_theme.status_code == 400


def test_notifications_mark_read_and_idor_isolation(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, _, bob_csrf = register_and_login(app, "Bob", "bob@example.com")
    david_client, _, david_csrf = register_and_login(app, "David", "david@example.com")

    doc = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"%PDF-1.4\n%N\n%%EOF\n"), "notif.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["document"]

    alice_client.post(
        "/api/shares",
        json={"document_id": doc["id"], "recipient_email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )

    bob_notifs = bob_client.get("/api/notifications").get_json()["notifications"]
    assert len(bob_notifs) == 1
    nid = bob_notifs[0]["id"]
    assert bob_notifs[0]["is_read"] is False

    # David cannot mark Bob's notification as read (IDOR protection)
    assert david_client.patch(f"/api/notifications/{nid}/read", headers={"X-CSRFToken": david_csrf}).status_code == 404

    # Bob marks his own notification as read
    read_resp = bob_client.patch(f"/api/notifications/{nid}/read", headers={"X-CSRFToken": bob_csrf})
    assert read_resp.status_code == 200
    assert read_resp.get_json()["notification"]["is_read"] is True


def test_production_cross_origin_cookies_talisman_and_safe_500(mongo_client):
    class ProdLikeConfig(TestConfig):
        ENV = "production"
        TESTING = False
        SESSION_CACHELIB = SimpleCache()
        SESSION_COOKIE_SECURE = True
        SESSION_COOKIE_SAMESITE = "None"
        FRONTEND_URL = "https://trustvault-web.vercel.app"
        FRONTEND_ORIGIN = FRONTEND_URL

    prod_app = create_app(config_class=ProdLikeConfig, mongo_client_override=mongo_client)

    @prod_app.get("/api/test-boom")
    def boom():
        raise RuntimeError("Sensitive internal URI mongodb+srv://user:pass")

    c = prod_app.test_client()
    https_base = "https://trustvault-api.onrender.com"
    spa_headers = {"X-Forwarded-Proto": "https", "Origin": "https://trustvault-web.vercel.app"}

    token = c.get("/api/auth/csrf-token", base_url=https_base, headers=spa_headers).get_json()["csrf_token"]
    assert (
        c.post(
            "/api/auth/register",
            base_url=https_base,
            json={"full_name": "Alice", "email": "alice@example.com", "password": "StrongPass1!"},
            headers={**spa_headers, "X-CSRFToken": token},
        ).status_code
        == 201
    )

    # Untrusted Origin rejected
    assert (
        c.post(
            "/api/auth/login",
            base_url=https_base,
            json={"email": "alice@example.com", "password": "StrongPass1!"},
            headers={"X-Forwarded-Proto": "https", "Origin": "https://evil.com", "X-CSRFToken": token},
        ).status_code
        == 403
    )

    login = c.post(
        "/api/auth/login",
        base_url=https_base,
        json={"email": "alice@example.com", "password": "StrongPass1!"},
        headers={**spa_headers, "X-CSRFToken": token},
    )
    assert login.status_code == 200
    cookie = login.headers.get("Set-Cookie", "")
    assert "HttpOnly" in cookie
    assert "Secure" in cookie
    assert "SameSite=None" in cookie
    assert "Strict-Transport-Security" in login.headers

    err = c.get("/api/test-boom", base_url=https_base, headers=spa_headers)
    assert err.status_code == 500
    assert "mongodb+srv" not in str(err.get_json())


def test_admin_content_isolation_and_user_deactivation(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, bob, _ = register_and_login(app, "Bob", "bob@example.com")

    admin_c = app.test_client()
    admin_c.post(
        "/api/auth/bootstrap-admin",
        json={
            "full_name": "Admin",
            "email": "admin@example.com",
            "password": "AdminStrong1!",
            "bootstrap_secret": TestConfig.ADMIN_BOOTSTRAP_SECRET,
        },
        headers=get_csrf_headers(admin_c),
    )
    admin_login = admin_c.post(
        "/api/auth/login",
        json={"email": "admin@example.com", "password": "AdminStrong1!"},
        headers=get_csrf_headers(admin_c),
    )
    admin_csrf = admin_login.get_json()["csrf_token"]

    doc = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"%PDF-1.4\n%AdminIso\n%%EOF\n"), "private.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["document"]

    # Admin cannot view/download Alice's confidential document
    assert admin_c.get(f"/api/documents/{doc['id']}/view").status_code == 404
    assert admin_c.get(f"/api/documents/{doc['id']}/download").status_code == 404

    # Admin disables Bob -> Bob's active session immediately invalidated
    assert bob_client.get("/api/auth/me").status_code == 200
    assert (
        admin_c.patch(
            f"/api/admin/users/{bob['id']}/status",
            json={"is_active": False},
            headers={"X-CSRFToken": admin_csrf},
        ).status_code
        == 200
    )
    assert bob_client.get("/api/auth/me").status_code == 403
