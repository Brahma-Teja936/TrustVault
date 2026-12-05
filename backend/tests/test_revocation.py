import io
import threading
from concurrent.futures import ThreadPoolExecutor

from app.config import TestConfig
from tests.conftest import get_csrf_headers, register_and_login


def _upload_pdf(client, csrf_token, name="secret.pdf"):
    resp = client.post(
        "/api/documents/upload",
        data={"file": (io.BytesIO(b"%PDF-1.4\n%RevocationTest\n%%EOF\n"), name, "application/pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201
    return resp.get_json()["document"]


def test_g2_immediate_revocation_view_and_download(app):
    alice_client, alice, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, bob, _ = register_and_login(app, "Bob", "bob@example.com")
    charlie_client, charlie, _ = register_and_login(app, "Charlie", "charlie@example.com")

    doc = _upload_pdf(alice_client, alice_csrf)
    doc_id = doc["id"]

    # Share VIEW with Bob and DOWNLOAD with Charlie
    bob_share = alice_client.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]

    charlie_share = alice_client.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "charlie@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]

    # Both have access before revocation
    assert bob_client.get(f"/api/documents/{doc_id}/view").status_code == 200
    assert charlie_client.get(f"/api/documents/{doc_id}/view").status_code == 200
    assert charlie_client.get(f"/api/documents/{doc_id}/download").status_code == 200

    # Alice revokes Bob's VIEW share
    rev_bob = alice_client.post(
        f"/api/shares/{bob_share['id']}/revoke",
        headers={"X-CSRFToken": alice_csrf},
    )
    assert rev_bob.status_code == 200
    assert rev_bob.get_json()["share"]["status"] == "REVOKED"

    # Bob immediately loses all access (old URLs, old ID, shared-with-me)
    assert bob_client.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert bob_client.get(f"/api/documents/{doc_id}/download").status_code == 404
    assert bob_client.get(f"/api/documents/{doc_id}").status_code == 404
    assert bob_client.get("/api/documents/shared-with-me").get_json()["documents"] == []

    # Alice revokes Charlie's DOWNLOAD share
    rev_charlie = alice_client.post(
        f"/api/shares/{charlie_share['id']}/revoke",
        headers={"X-CSRFToken": alice_csrf},
    )
    assert rev_charlie.status_code == 200

    # Charlie immediately loses all access
    assert charlie_client.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert charlie_client.get(f"/api/documents/{doc_id}/download").status_code == 404
    assert charlie_client.get(f"/api/documents/{doc_id}").status_code == 404
    assert charlie_client.get("/api/documents/shared-with-me").get_json()["documents"] == []

    # Re-revoking returns 409 (no duplicate revocation event)
    dup_rev = alice_client.post(
        f"/api/shares/{charlie_share['id']}/revoke",
        headers={"X-CSRFToken": alice_csrf},
    )
    assert dup_rev.status_code == 409

    # Historical revoked shares remain visible for audit while active list is empty
    assert alice_client.get(f"/api/documents/{doc_id}/shares").get_json()["shares"] == []
    all_shares = alice_client.get(f"/api/documents/{doc_id}/shares?include_revoked=true").get_json()["shares"]
    assert len(all_shares) == 2
    assert all(s["status"] == "REVOKED" for s in all_shares)

    # Re-sharing with Bob creates a new ACTIVE share while preserving historical REVOKED record
    reshare = alice_client.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "bob@example.com", "permission": "VIEW"},
        headers={"X-CSRFToken": alice_csrf},
    )
    assert reshare.status_code == 201
    assert bob_client.get(f"/api/documents/{doc_id}/view").status_code == 200
    all_shares_after = alice_client.get(f"/api/documents/{doc_id}/shares?include_revoked=true").get_json()["shares"]
    assert len(all_shares_after) == 3

    # Verify DOCUMENT_REVOKE events in audit_logs
    db = app.extensions["mongo_db"]
    rev_logs = list(db.audit_logs.find({"document_id": doc_id, "action": "DOCUMENT_REVOKE", "outcome": "SUCCESS"}))
    assert len(rev_logs) == 2


def test_g4_only_owner_or_admin_can_revoke_and_admin_action_is_audited(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    bob_client, _, bob_csrf = register_and_login(app, "Bob", "bob@example.com")
    david_client, _, david_csrf = register_and_login(app, "David", "david@example.com")

    # Bootstrap Admin
    admin_client = app.test_client()
    boot = admin_client.post(
        "/api/auth/bootstrap-admin",
        json={
            "name": "Admin User",
            "email": "admin@example.com",
            "password": "AdminStrong1!",
            "bootstrap_secret": TestConfig.ADMIN_BOOTSTRAP_SECRET,
        },
        headers=get_csrf_headers(admin_client),
    )
    assert boot.status_code == 201
    admin_login = admin_client.post(
        "/api/auth/login",
        json={"email": "admin@example.com", "password": "AdminStrong1!"},
        headers=get_csrf_headers(admin_client),
    )
    assert admin_login.status_code == 200
    admin_user = admin_login.get_json()["user"]
    admin_csrf = admin_login.get_json()["csrf_token"]

    doc = _upload_pdf(alice_client, alice_csrf)
    share = alice_client.post(
        f"/api/documents/{doc['id']}/share",
        json={"email": "bob@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]

    # Recipient (Bob) cannot revoke (403); unrelated user (David) gets 404
    assert bob_client.post(f"/api/shares/{share['id']}/revoke", headers={"X-CSRFToken": bob_csrf}).status_code == 403
    assert david_client.post(f"/api/shares/{share['id']}/revoke", headers={"X-CSRFToken": david_csrf}).status_code == 404

    # Admin can revoke under policy, and revocation is attributed to Admin in audit_logs
    admin_rev = admin_client.post(
        f"/api/shares/{share['id']}/revoke",
        headers={"X-CSRFToken": admin_csrf},
    )
    assert admin_rev.status_code == 200
    assert bob_client.get(f"/api/documents/{doc['id']}/view").status_code == 404

    db = app.extensions["mongo_db"]
    rev_log = db.audit_logs.find_one({"document_id": doc["id"], "action": "DOCUMENT_REVOKE", "outcome": "SUCCESS"})
    assert rev_log is not None
    assert rev_log["actor_id"] == admin_user["id"]
    assert rev_log["actor_role"] == "ADMIN"
    assert rev_log["metadata"]["access_basis"] == "admin"


def test_concurrent_access_and_revocation_ordering_and_audit_integrity(app):
    alice_client, _, alice_csrf = register_and_login(app, "Alice", "alice@example.com")
    charlie_client, _, _ = register_and_login(app, "Charlie", "charlie@example.com")

    doc = _upload_pdf(alice_client, alice_csrf, name="concurrent.pdf")
    doc_id = doc["id"]

    share = alice_client.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "charlie@example.com", "permission": "DOWNLOAD"},
        headers={"X-CSRFToken": alice_csrf},
    ).get_json()["share"]

    charlie_sid = charlie_client.get_cookie("tv_session").value
    alice_sid = alice_client.get_cookie("tv_session").value

    revoked_committed = threading.Event()
    post_revoke_statuses = []
    pre_or_during_statuses = []
    lock = threading.Lock()

    def charlie_worker(worker_idx: int):
        # Use a dedicated test client per thread sharing Charlie's session cookie
        c = app.test_client()
        c.set_cookie("tv_session", charlie_sid)
        for i in range(6):
            was_revoked_before = revoked_committed.is_set()
            endpoint = "download" if (worker_idx + i) % 2 == 0 else "view"
            resp = c.get(f"/api/documents/{doc_id}/{endpoint}")
            _ = resp.data
            resp.close()
            with lock:
                if was_revoked_before:
                    post_revoke_statuses.append(resp.status_code)
                else:
                    pre_or_during_statuses.append(resp.status_code)

    def alice_revoker():
        c = app.test_client()
        c.set_cookie("tv_session", alice_sid)
        resp = c.post(f"/api/shares/{share['id']}/revoke", headers={"X-CSRFToken": alice_csrf})
        assert resp.status_code == 200
        revoked_committed.set()

    with ThreadPoolExecutor(max_workers=5) as pool:
        futures = [pool.submit(charlie_worker, idx) for idx in range(4)]
        rev_future = pool.submit(alice_revoker)
        rev_future.result()
        for f in futures:
            f.result()

    # Additional sequential requests guaranteed after revocation commit
    for _ in range(5):
        post_revoke_statuses.append(charlie_client.get(f"/api/documents/{doc_id}/view").status_code)
        post_revoke_statuses.append(charlie_client.get(f"/api/documents/{doc_id}/download").status_code)

    # Every single request initiated after revocation committed MUST be denied (404)
    assert len(post_revoke_statuses) >= 10
    assert all(code == 404 for code in post_revoke_statuses)
    # Requests before/during only return 200 or 404 (never 500)
    assert all(code in (200, 404) for code in pre_or_during_statuses)

    # Verify audit chain sequence continuity and hash linkage under concurrent writes
    db = app.extensions["mongo_db"]
    logs = list(db.audit_logs.find().sort("sequence_number", 1))
    assert [e["sequence_number"] for e in logs] == list(range(1, len(logs) + 1))
    for i in range(1, len(logs)):
        assert logs[i]["previous_hash"] == logs[i - 1]["entry_hash"]
