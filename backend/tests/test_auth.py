import bcrypt
from cachelib.simple import SimpleCache

from app import create_app
from app.config import TestConfig
from tests.conftest import get_csrf_headers


def _register_user(client, name, email, password, **extra):
    headers = get_csrf_headers(client)
    payload = {"name": name, "email": email, "password": password, **extra}
    return client.post("/api/auth/register", json=payload, headers=headers)


def _login_user(client, email, password):
    headers = get_csrf_headers(client)
    return client.post("/api/auth/login", json={"email": email, "password": password}, headers=headers)


def test_register_hashes_password_and_creates_user_role(app, client):
    resp = _register_user(client, "Alice Owner", "Alice@Example.com", "StrongPass1!")
    assert resp.status_code == 201
    data = resp.get_json()
    assert data["user"]["email"] == "alice@example.com"
    assert data["user"]["role"] == "USER"
    assert "password_hash" not in data["user"]

    db = app.extensions["mongo_db"]
    stored = db.users.find_one({"email": "alice@example.com"})
    assert stored is not None
    assert stored["password_hash"] != "StrongPass1!"
    assert bcrypt.checkpw(b"StrongPass1!", stored["password_hash"].encode("utf-8"))

    # Duplicate registration rejected
    dup = _register_user(client, "Alice Two", "alice@example.com", "StrongPass1!")
    assert dup.status_code == 409


def test_register_blocks_privilege_escalation(app, client):
    resp = _register_user(client, "Evil User", "evil@example.com", "StrongPass1!", role="ADMIN")
    assert resp.status_code == 403
    db = app.extensions["mongo_db"]
    assert db.users.find_one({"email": "evil@example.com"}) is None


def test_nosql_injection_blocked_on_auth(client):
    _register_user(client, "Alice", "alice@example.com", "StrongPass1!")
    headers = get_csrf_headers(client)

    resp = client.post(
        "/api/auth/login",
        json={"email": {"$ne": ""}, "password": {"$ne": ""}},
        headers=headers,
    )
    assert resp.status_code == 400


def test_csrf_required_for_state_changing_auth_routes(client):
    resp = client.post(
        "/api/auth/register",
        json={"name": "NoCsrf", "email": "nocsrf@example.com", "password": "StrongPass1!"},
    )
    assert resp.status_code == 400
    assert "CSRF" in resp.get_json()["error"]

    resp_login = client.post(
        "/api/auth/login",
        json={"email": "nocsrf@example.com", "password": "StrongPass1!"},
    )
    assert resp_login.status_code == 400


def test_login_logout_session_regeneration_and_replay_blocked(client):
    _register_user(client, "Alice", "alice@example.com", "StrongPass1!")

    # Anonymous session established when fetching CSRF token
    csrf_resp = client.get("/api/auth/csrf-token")
    assert csrf_resp.status_code == 200
    pre_login_cookie = client.get_cookie("tv_session")
    assert pre_login_cookie is not None
    pre_sid = pre_login_cookie.value

    login_resp = client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "StrongPass1!"},
        headers={"X-CSRFToken": csrf_resp.get_json()["csrf_token"]},
    )
    assert login_resp.status_code == 200
    login_data = login_resp.get_json()
    assert login_data["user"]["email"] == "alice@example.com"
    assert "password_hash" not in login_data["user"]

    # Session ID must be regenerated on login (anti-session-fixation)
    post_login_cookie = client.get_cookie("tv_session")
    assert post_login_cookie is not None
    assert post_login_cookie.value != pre_sid
    assert post_login_cookie.http_only is True

    # Authenticated /me succeeds
    me_resp = client.get("/api/auth/me")
    assert me_resp.status_code == 200
    assert me_resp.get_json()["user"]["email"] == "alice@example.com"

    # Logout using new CSRF token
    logout_resp = client.post(
        "/api/auth/logout",
        headers={"X-CSRFToken": login_data["csrf_token"]},
    )
    assert logout_resp.status_code == 200

    # After logout, /me is denied
    assert client.get("/api/auth/me").status_code == 401

    # Replaying old post-login session cookie must also be denied (server-side store deleted)
    client.set_cookie("tv_session", post_login_cookie.value)
    assert client.get("/api/auth/me").status_code == 401


def test_disabled_account_rejected_at_login_and_active_session_invalidated(app, client):
    _register_user(client, "Bob", "bob@example.com", "StrongPass1!")
    login_resp = _login_user(client, "bob@example.com", "StrongPass1!")
    assert login_resp.status_code == 200
    assert client.get("/api/auth/me").status_code == 200

    # Disable Bob in MongoDB while he holds an active session cookie
    db = app.extensions["mongo_db"]
    db.users.update_one({"email": "bob@example.com"}, {"$set": {"is_active": False}})

    # Existing session must immediately be rejected & cleared
    me_after = client.get("/api/auth/me")
    assert me_after.status_code == 403

    # Fresh login attempt must also be rejected
    login_after = _login_user(client, "bob@example.com", "StrongPass1!")
    assert login_after.status_code == 403


def test_login_rate_limiting_blocks_brute_force(mongo_client):
    class RateLimitedTestConfig(TestConfig):
        SESSION_CACHELIB = SimpleCache()
        RATELIMIT_ENABLED = True
        RATELIMIT_STORAGE_URI = "memory://"

    rl_app = create_app(config_class=RateLimitedTestConfig, mongo_client_override=mongo_client)
    rl_client = rl_app.test_client()

    _register_user(rl_client, "Alice", "alice@example.com", "StrongPass1!")

    for _ in range(5):
        resp = _login_user(rl_client, "alice@example.com", "WrongPass9!")
        assert resp.status_code == 401

    blocked = _login_user(rl_client, "alice@example.com", "WrongPass9!")
    assert blocked.status_code == 429


def test_admin_bootstrap_and_audit_events(app, client):
    headers = get_csrf_headers(client)
    bad = client.post(
        "/api/auth/bootstrap-admin",
        json={
            "name": "Fake Admin",
            "email": "admin@example.com",
            "password": "AdminPass1!",
            "bootstrap_secret": "wrong-secret",
        },
        headers=headers,
    )
    assert bad.status_code == 403

    good = client.post(
        "/api/auth/bootstrap-admin",
        json={
            "name": "Real Admin",
            "email": "admin@example.com",
            "password": "AdminPass1!",
            "bootstrap_secret": TestConfig.ADMIN_BOOTSTRAP_SECRET,
        },
        headers=headers,
    )
    assert good.status_code == 201
    assert good.get_json()["user"]["role"] == "ADMIN"

    # Verify audit events recorded and chained
    _login_user(client, "admin@example.com", "WrongPass1!")
    _login_user(client, "admin@example.com", "AdminPass1!")

    db = app.extensions["mongo_db"]
    logs = list(db.audit_logs.find().sort("sequence_number", 1))
    actions = [entry["action"] for entry in logs]
    assert actions == ["ADMIN_ACTION", "LOGIN_FAILURE", "LOGIN_SUCCESS"]
    assert logs[0]["sequence_number"] == 1
    assert logs[1]["previous_hash"] == logs[0]["entry_hash"]
    assert logs[2]["previous_hash"] == logs[1]["entry_hash"]
    # Ensure no passwords appear anywhere in audit logs
    for entry in logs:
        assert "AdminPass1!" not in str(entry)
        assert "WrongPass1!" not in str(entry)


def test_cors_and_security_headers(client):
    resp = client.get("/api/health", headers={"Origin": "http://localhost:5173"})
    assert resp.status_code == 200
    assert resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
    assert resp.headers.get("Access-Control-Allow-Credentials") == "true"
    assert resp.headers.get("X-Frame-Options") == "DENY"
    assert resp.headers.get("X-Content-Type-Options") == "nosniff"

    # Untrusted origin must not receive ACAO
    evil = client.get("/api/health", headers={"Origin": "https://evil.example.com"})
    assert evil.headers.get("Access-Control-Allow-Origin") is None
