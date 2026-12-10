import io
import threading
from concurrent.futures import ThreadPoolExecutor

from tests.conftest import register_and_login


def _upload_pdf(client, csrf_token, name="revoke.pdf"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"%PDF-1.4\n%Revoke\n%%EOF\n"), name, "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_immediate_revocation_via_delete_and_notification_created(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, _, _ = register_and_login(app, "Bob", "bob@example.com")
    charlie_client, _, _ = register_and_login(app, "Charlie", "charlie@example.com")

    doc = _upload_pdf(alice_client, alice_csrf)
    doc_id = doc["id"]

    bob_share = alice_client.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]

    charlie_share = alice_client.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "charlie@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]

    assert bob_client.get(f"/api/documents/{doc_id}/view").status_code == 200
    assert charlie_client.get(f"/api/documents/{doc_id}/download").status_code == 200

    # Revoke Bob via DELETE /api/shares/:id
    del_bob = alice_client.delete(f"/api/shares/{bob_share['id']}", headers={"X-CSRFToken": alice_csrf})
    assert del_bob.status_code == 200
    assert del_bob.get_json()["share"]["status"] == "REVOKED"

    # Bob immediately loses access across all endpoints & old IDs
    assert bob_client.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert bob_client.get(f"/api/documents/{doc_id}/download").status_code == 404
    assert bob_client.get(f"/api/documents/{doc_id}").status_code == 404
    assert bob_client.get("/api/shares/received").get_json()["shares"] == []

    # Bob received persisted revocation notification
    notifs = bob_client.get("/api/notifications").get_json()["notifications"]
    assert any(n["type"] == "ACCESS_REVOKED" for n in notifs)

    # Revoke Charlie via POST /api/shares/:id/revoke alias
    rev_charlie = alice_client.post(
        f"/api/shares/{charlie_share['id']}/revoke",
        headers={"X-CSRFToken": alice_csrf},
    )
    assert rev_charlie.status_code == 200
    assert charlie_client.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert charlie_client.get(f"/api/documents/{doc_id}/download").status_code == 404

    # Historical revoked shares preserved & ACCESS_REVOKED logged
    all_shares = alice_client.get(f"/api/documents/{doc_id}/shares?include_revoked=true").get_json()["shares"]
    assert len(all_shares) == 2
    assert all(s["status"] == "REVOKED" for s in all_shares)
    db = app.extensions["mongo_db"]
    assert db.audit_logs.count_documents({"document_id": doc_id, "action": "ACCESS_REVOKED", "outcome": "SUCCESS"}) == 2


def test_concurrent_access_and_revocation_ordering(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    charlie_client, _, _ = register_and_login(app, "Charlie", "charlie@example.com")

    doc = _upload_pdf(alice_client, alice_csrf, name="concurrent.pdf")
    doc_id = doc["id"]

    share = alice_client.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "charlie@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]

    charlie_sid = charlie_client.get_cookie("tv_session").value
    alice_sid = alice_client.get_cookie("tv_session").value

    revoked_committed = threading.Event()
    post_revoke_statuses = []
    lock = threading.Lock()

    def charlie_worker(idx: int):
        c = app.test_client()
        c.set_cookie("tv_session", charlie_sid)
        for i in range(5):
            was_revoked = revoked_committed.is_set()
            ep = "download" if (idx + i) % 2 == 0 else "view"
            resp = c.get(f"/api/documents/{doc_id}/{ep}")
            _ = resp.data
            resp.close()
            if was_revoked:
                with lock:
                    post_revoke_statuses.append(resp.status_code)

    def alice_revoker():
        c = app.test_client()
        c.set_cookie("tv_session", alice_sid)
        resp = c.delete(f"/api/shares/{share['id']}", headers={"X-CSRFToken": alice_csrf})
        assert resp.status_code == 200
        revoked_committed.set()

    with ThreadPoolExecutor(max_workers=5) as pool:
        workers = [pool.submit(charlie_worker, i) for i in range(4)]
        rev_f = pool.submit(alice_revoker)
        rev_f.result()
        for w in workers:
            w.result()

    for _ in range(4):
        post_revoke_statuses.append(charlie_client.get(f"/api/documents/{doc_id}/view").status_code)
        post_revoke_statuses.append(charlie_client.get(f"/api/documents/{doc_id}/download").status_code)

    assert len(post_revoke_statuses) >= 8
    assert all(code == 404 for code in post_revoke_statuses)
