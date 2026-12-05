import os
import mongomock
import pytest
from pymongo import MongoClient

from app import create_app
from app.config import TestConfig


@pytest.fixture()
def mongo_client():
    """
    Provide a real MongoDB client when TEST_MONGO_URI is configured,
    otherwise fall back to an isolated mongomock client.
    """
    test_uri = os.getenv("TEST_MONGO_URI", "").strip()
    if test_uri:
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

    flask_app = create_app(config_class=FreshTestConfig, mongo_client_override=mongo_client)
    return flask_app


@pytest.fixture()
def client(app):
    return app.test_client()


def get_csrf_headers(client) -> dict:
    resp = client.get("/api/auth/csrf-token")
    assert resp.status_code == 200
    token = resp.get_json()["csrf_token"]
    return {"X-CSRFToken": token}
