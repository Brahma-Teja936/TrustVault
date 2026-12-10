import os
import mongomock
import pytest
from pymongo import MongoClient

from app import create_app
from app.config import TestConfig


@pytest.fixture()
def mongo_client():
    """
    Provide a real MongoDB client when USE_REAL_MONGO=true and TEST_MONGO_URI is set,
    otherwise fall back to an isolated mongomock client.
    """
    use_real = os.getenv("USE_REAL_MONGO", "").strip().lower() == "true"
    test_uri = os.getenv("TEST_MONGO_URI", "").strip()
    if use_real and test_uri:
        client = MongoClient(test_uri, serverSelectionTimeoutMS=5000)
        db_name = os.getenv("TEST_MONGO_DATABASE", "trustvault_test")
        client.drop_database(db_name)
        yield client
        client.drop_database(db_name)
        client.close()
    else:
        client = mongomock.MongoClient()
        yield client
        client.close()


@pytest.fixture()
def app(mongo_client):
    class FreshTestConfig(TestConfig):
        from cachelib.simple import SimpleCache

        SESSION_CACHELIB = SimpleCache()

    return create_app(config_class=FreshTestConfig, mongo_client_override=mongo_client)


@pytest.fixture()
def client(app):
    return app.test_client()


def get_csrf_headers(client) -> dict:
    resp = client.get("/api/auth/csrf-token")
    assert resp.status_code == 200
    token = resp.get_json()["csrf_token"]
    return {"X-CSRFToken": token}


def register_and_login(app_or_client_factory, name: str, email: str, password: str = "StrongPass1!"):
    c = app_or_client_factory.test_client() if hasattr(app_or_client_factory, "test_client") else app_or_client_factory
    reg = c.post(
        "/api/auth/register",
        json={"full_name": name, "email": email, "password": password},
        headers=get_csrf_headers(c),
    )
    assert reg.status_code == 201
    login = c.post(
        "/api/auth/login",
        json={"email": email, "password": password},
        headers=get_csrf_headers(c),
    )
    assert login.status_code == 200
    data = login.get_json()
    return c, data["user"], data["csrf_token"]
