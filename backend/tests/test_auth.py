import bcrypt
from cachelib.simple import SimpleCache

from app import create_app
from app.config import TestConfig
from tests.conftest import get_csrf_headers


def _register_user(client, name, email, password, **extra):
    headers = get_csrf_headers(client)
    payload = {"full_name": name, "email": email, "password": password, **extra}
    return client.post("/api/auth/register", json=payload, headers=headers)


def _login_user(client, email, password):
    headers = get_csrf_headers(client)
    return client.post("/api/auth/login", json={"email": email, "password": password}, headers=headers)


def test_register_hashes_password_and_rejects_duplicate(app, client):
    resp = _register_user(client, "Alice Owner", "Alice@Example.com", "StrongPass1!")
    assert resp.status_code == 201
    data = resp.get_json()
    assert data["success"] is True
    assert data["user"]["email"] == "alice@example.com"
    assert data["user"]["full_name"] == "Alice Owner"
    assert data["user"]["role"] == "USER"
    assert "password_hash" not in data["user"]

    db = app.extensions["mongo_db"]
    stored = db.users.find_one({"email": "alice@example.com"})
    assert stored is not None
    assert stored["password_hash"] != "StrongPass1!"
    assert bcrypt.checkpw(b"StrongPass1!", stored["password_hash"].encode("utf-8"))

    dup = _register_user(client, "Alice Two", "alice@example.com", "StrongPass1!")
    assert dup.status_code == 409


def test_register_blocks_privilege_escalation_and_nosql_injection(app, client):
    esc = _register_user(client, "Evil User", "evil@example.com", "StrongPass1!", role="ADMIN")
    assert esc.status_code == 403
    db = app.extensions["mongo_db"]
    assert db.users.find_one({"email": "evil@example.com"}) is None

    _register_user(client, "Alice", "alice@example.com", "StrongPass1!")
    inj = client.post(
        "/api/auth/login",
        json={"email": {"$ne": ""}, "password": {"$ne": ""}},
        headers=get_csrf_headers(client),
    )
    assert inj.status_code == 400


def test_csrf_required_for_state_changing_auth_routes(client):
    resp = client.post(
        "/api/auth/register",
        json={"full_name": "NoCsrf", "email": "nocsrf@example.com", "password": "StrongPass1!"},
    )
    assert resp.status_code == 400
    assert "CSRF" in resp.get_json()["error"]


def test_login_logout_session_regeneration_and_replay_blocked(client):
    _register_user(client, "Alice", "alice@example.com", "StrongPass1!")

    csrf_resp = client.get("/api/auth/csrf-token")
    pre_sid = client.get_cookie("tv_session").value

    login_resp = client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "StrongPass1!"},
        headers={"X-CSRFToken": csrf_resp.get_json()["csrf_token"]},
    )
    assert login_resp.status_code == 200
    login_data = login_resp.get_json()
    post_cookie = client.get_cookie("tv_session")
    assert post_cookie.value != pre_sid
    assert post_cookie.http_only is True

    assert client.get("/api/auth/me").status_code == 200

    logout_resp = client.post(
        "/api/auth/logout",
        headers={"X-CSRFToken": login_data["csrf_token"]},
    )
    assert logout_resp.status_code == 200
    assert client.get("/api/auth/me").status_code == 401

    client.set_cookie("tv_session", post_cookie.value)
    assert client.get("/api/auth/me").status_code == 401


def test_invalid_password_disabled_account_and_rate_limit(app, mongo_client):
    client = app.test_client()
    _register_user(client, "Bob", "bob@example.com", "StrongPass1!")
    assert _login_user(client, "bob@example.com", "WrongPass9!").status_code == 401

    assert _login_user(client, "bob@example.com", "StrongPass1!").status_code == 200
    app.extensions["mongo_db"].users.update_one({"email": "bob@example.com"}, {"$set": {"is_active": False}})
    assert client.get("/api/auth/me").status_code == 403
    assert _login_user(client, "bob@example.com", "StrongPass1!").status_code == 403

    class RateLimitedTestConfig(TestConfig):
        SESSION_CACHELIB = SimpleCache()
        RATELIMIT_ENABLED = True
        RATELIMIT_STORAGE_URI = "memory://"

    rl_app = create_app(config_class=RateLimitedTestConfig, mongo_client_override=mongo_client)
    rl_client = rl_app.test_client()
    for _ in range(5):
        _login_user(rl_client, "bob@example.com", "WrongPass9!")
    assert _login_user(rl_client, "bob@example.com", "WrongPass9!").status_code == 429
