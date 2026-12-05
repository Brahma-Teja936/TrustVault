import os
import boto3
import mongomock
import pytest
from moto import mock_aws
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
def s3_client():
    """Provide an isolated moto S3 bucket configured with full Block Public Access."""
    with mock_aws():
        client = boto3.client("s3", region_name="us-east-1")
        bucket = TestConfig.S3_BUCKET_NAME
        client.create_bucket(Bucket=bucket)
        client.put_public_access_block(
            Bucket=bucket,
            PublicAccessBlockConfiguration={
                "BlockPublicAcls": True,
                "IgnorePublicAcls": True,
                "BlockPublicPolicy": True,
                "RestrictPublicBuckets": True,
            },
        )
        yield client


@pytest.fixture()
def app(mongo_client, s3_client):
    class FreshTestConfig(TestConfig):
        from cachelib.simple import SimpleCache

        SESSION_CACHELIB = SimpleCache()

    flask_app = create_app(
        config_class=FreshTestConfig,
        mongo_client_override=mongo_client,
        s3_client_override=s3_client,
    )
    return flask_app


@pytest.fixture()
def client(app):
    return app.test_client()


def get_csrf_headers(client) -> dict:
    resp = client.get("/api/auth/csrf-token")
    assert resp.status_code == 200
    token = resp.get_json()["csrf_token"]
    return {"X-CSRFToken": token}


def register_and_login(app_or_client_factory, name: str, email: str, password: str = "StrongPass1!"):
    """Helper for multi-user tests: register and return an authenticated test_client + user dict."""
    if hasattr(app_or_client_factory, "test_client"):
        c = app_or_client_factory.test_client()
    else:
        c = app_or_client_factory
    csrf_h = get_csrf_headers(c)
    reg = c.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": password},
        headers=csrf_h,
    )
    assert reg.status_code == 201
    csrf_h = get_csrf_headers(c)
    login = c.post(
        "/api/auth/login",
        json={"email": email, "password": password},
        headers=csrf_h,
    )
    assert login.status_code == 200
    data = login.get_json()
    return c, data["user"], data["csrf_token"]
