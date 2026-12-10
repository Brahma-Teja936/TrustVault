import mongomock
from app import create_app
from app.config import TestConfig


def test_health_endpoint():
    client = mongomock.MongoClient()
    app = create_app(config_class=TestConfig, mongo_client_override=client)
    test_client = app.test_client()

    resp = test_client.get("/api/health")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True
    assert data["status"] == "ok"
    assert data["service"] == "trustvault-api"
    assert data["database"] == "connected"
    assert data["storage"] == "gridfs"
