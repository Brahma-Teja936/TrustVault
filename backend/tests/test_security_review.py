import io
from cachelib.simple import SimpleCache

from app import create_app
from app.config import TestConfig
from tests.conftest import get_csrf_headers, register_and_login


def test_disabled_user_cannot_access_previously_shared_document(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, bob, _ = register_and_login(app, "Bob", "bob@example.com")

    up = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"%PDF-1.4\n%Shared\n%%EOF\n"), "shared.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": alice_csrf},
    )
    doc_id = up.get_json()["document"]["id"]
    alice_client.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "bob@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert bob_client.get(f"/api/documents/{doc_id}/view").status_code == 200

    # Disable Bob directly in MongoDB (simulating admin deactivation)
    db = app.extensions["mongo_db"]
    db.users.update_one({"email": "bob@example.com"}, {"$set": {"is_active": False}})

    # Bob loses access to shared doc immediately: first request detects disabled state (403) and clears session;
    # subsequent requests with the cleared/replayed session are rejected with 401.
    assert bob_client.get(f"/api/documents/{doc_id}/view").status_code == 403
    assert bob_client.get(f"/api/documents/{doc_id}/download").status_code == 401
    assert bob_client.get("/api/documents/shared-with-me").status_code == 401


def test_xss_filename_sanitization_and_nosniff_headers(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")

    payload_text = b"<script>alert('xss')</script>"
    up = alice_client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(payload_text), "<img src=x onerror=alert(1)>.txt", "text/plain")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": alice_csrf},
    )
    assert up.status_code == 201
    doc = up.get_json()["document"]
    assert "<" not in doc["original_filename"]
    assert ">" not in doc["original_filename"]

    view_resp = alice_client.get(f"/api/documents/{doc['id']}/view")
    assert view_resp.status_code == 200
    assert view_resp.headers.get("X-Content-Type-Options") == "nosniff"
    assert view_resp.headers.get("Content-Type", "").startswith("text/plain")
    assert view_resp.headers.get("Cache-Control") == "private, no-store"


def test_user_cannot_modify_own_role_via_any_endpoint(app):
    bob_client, _, bob_csrf = register_and_login(app, "Bob", "bob@example.com")
    # /api/auth/me only allows GET
    assert bob_client.patch("/api/auth/me", json={"role": "ADMIN"}, headers={"X-CSRFToken": bob_csrf}).status_code == 405
    assert bob_client.put("/api/auth/me", json={"role": "ADMIN"}, headers={"X-CSRFToken": bob_csrf}).status_code == 405
    assert bob_client.get("/api/auth/me").get_json()["user"]["role"] == "USER"


def test_production_cookie_and_talisman_headers_and_safe_500_handler(mongo_client, s3_client):
    class ProdLikeConfig(TestConfig):
        ENV = "production"
        TESTING = False
        SESSION_CACHELIB = SimpleCache()
        SESSION_COOKIE_SECURE = True
        SESSION_COOKIE_SAMESITE = "None"
        FRONTEND_ORIGIN = "https://trustvault.example.com"

    prod_app = create_app(
        config_class=ProdLikeConfig,
        mongo_client_override=mongo_client,
        s3_client_override=s3_client,
    )

    @prod_app.get("/api/test-boom")
    def boom():
        raise RuntimeError("Sensitive internal DB password or stack detail")

    c = prod_app.test_client()

    # Verify HTTPS-enforced / HSTS / Secure + SameSite=None cookie over TLS proxy headers + cross-origin SPA
    https_base = "https://api.trustvault.example.com"
    spa_headers = {"X-Forwarded-Proto": "https", "Origin": "https://trustvault.example.com"}
    csrf_resp = c.get("/api/auth/csrf-token", base_url=https_base, headers=spa_headers)
    assert csrf_resp.status_code == 200
    token = csrf_resp.get_json()["csrf_token"]

    reg = c.post(
        "/api/auth/register",
        base_url=https_base,
        json={"name": "Alice", "email": "alice@example.com", "password": "StrongPass1!"},
        headers={**spa_headers, "X-CSRFToken": token},
    )
    assert reg.status_code == 201

    # Untrusted Origin on mutating request is rejected with 403
    bad_origin = c.post(
        "/api/auth/login",
        base_url=https_base,
        json={"email": "alice@example.com", "password": "StrongPass1!"},
        headers={"X-Forwarded-Proto": "https", "Origin": "https://attacker.example.com", "X-CSRFToken": token},
    )
    assert bad_origin.status_code == 403

    login = c.post(
        "/api/auth/login",
        base_url=https_base,
        json={"email": "alice@example.com", "password": "StrongPass1!"},
        headers={**spa_headers, "X-CSRFToken": token},
    )
    assert login.status_code == 200
    set_cookie = login.headers.get("Set-Cookie", "")
    assert "HttpOnly" in set_cookie
    assert "Secure" in set_cookie
    assert "SameSite=None" in set_cookie
    assert "Strict-Transport-Security" in login.headers

    # Verify 500 error handler does not leak internal exception message or stack trace
    err_resp = c.get("/api/test-boom", base_url=https_base, headers=spa_headers)
    assert err_resp.status_code == 500
    body = err_resp.get_json()
    assert "Sensitive internal" not in str(body)
    assert "Traceback" not in str(body)
