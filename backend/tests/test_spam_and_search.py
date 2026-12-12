import io
from datetime import datetime, timedelta, timezone
from bson import ObjectId

from app.database.connection import get_db
from app.services.audit_service import verify_audit_chain
from app.services.auth_service import bootstrap_admin
from tests.conftest import get_csrf_headers, register_and_login


def _upload_sample(client, csrf_token, filename="report.pdf", content=b"%PDF-1.4\n%Body\n%%EOF\n", mime="application/pdf", description=""):
    resp = client.post(
        "/api/documents/upload",
        data={
            "file": (io.BytesIO(content), filename, mime),
            "description": description,
        },
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf_token},
    )
    assert resp.status_code == 201, resp.get_json()
    return resp.get_json()["document"]


def test_recipient_specific_spam_isolation_restore_revocation_guard_and_remove(app):
    owner_c, owner, owner_csrf = register_and_login(app, "Owner Alice", "owner_spam@example.com")
    bob_c, bob, _ = register_and_login(app, "Bob Recipient", "bob_spam@example.com")
    carol_c, _, _ = register_and_login(app, "Carol Recipient", "carol_spam@example.com")
    outsider_c, _, _ = register_and_login(app, "Eve Outsider", "eve_spam@example.com")

    doc = _upload_sample(owner_c, owner_csrf, filename="q4-budget.pdf")
    doc_id = doc["id"]

    # Owner shares with Bob (DOWNLOAD) and Carol (VIEW)
    s_bob = owner_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob_spam@example.com", "permission": "DOWNLOAD"},
        headers=get_csrf_headers(owner_c),
    ).get_json()["share"]
    assert (
        owner_c.post(
            "/api/shares",
            json={"document_id": doc_id, "recipient_email": "carol_spam@example.com", "permission": "VIEW"},
            headers=get_csrf_headers(owner_c),
        ).status_code
        == 201
    )

    # Non-recipient outsider CANNOT mark document as spam; owner cannot mark own doc as spam
    assert (
        outsider_c.post(
            "/api/spam/documents",
            json={"document_id": doc_id, "reason": "Suspicious document"},
            headers=get_csrf_headers(outsider_c),
        ).status_code
        == 404
    )
    assert (
        owner_c.post(
            "/api/spam/documents",
            json={"document_id": doc_id, "reason": "Suspicious document"},
            headers=get_csrf_headers(owner_c),
        ).status_code
        == 400
    )

    # Bob marks received doc as spam
    mark_resp = bob_c.post(
        "/api/spam/documents",
        json={"document_id": doc_id, "reason": "Potentially malicious content"},
        headers=get_csrf_headers(bob_c),
    )
    assert mark_resp.status_code == 201, mark_resp.get_json()
    spam_id = mark_resp.get_json()["item"]["id"]

    # Duplicate spam mark rejected cleanly (409)
    assert (
        bob_c.post(
            "/api/spam/documents",
            json={"document_id": doc_id, "reason": "Suspicious document"},
            headers=get_csrf_headers(bob_c),
        ).status_code
        == 409
    )

    # Bob's Received list hides it & Spam list contains it
    assert bob_c.get("/api/documents/shared-with-me").get_json()["documents"] == []
    bob_spam = bob_c.get("/api/spam").get_json()["items"]
    assert len(bob_spam) == 1 and bob_spam[0]["document_id"] == doc_id

    # Owner's My Documents, ownership, GridFS file, share permission, and Carol's received list are UNAFFECTED
    owner_docs = owner_c.get("/api/documents").get_json()["documents"]
    assert [d["id"] for d in owner_docs] == [doc_id]
    carol_received = carol_c.get("/api/documents/shared-with-me").get_json()["documents"]
    assert [d["id"] for d in carol_received] == [doc_id]
    assert carol_c.get(f"/api/documents/{doc_id}/view").status_code == 200
    with app.app_context():
        db = get_db()
        assert db["fs.files"].count_documents({}) == 1
        assert db.shares.find_one({"_id": ObjectId(s_bob["id"])})["status"] == "ACTIVE"

    # IDOR: Carol cannot restore or delete Bob's spam item
    assert carol_c.post(f"/api/spam/{spam_id}/restore", headers=get_csrf_headers(carol_c)).status_code == 404
    assert carol_c.delete(f"/api/spam/{spam_id}", headers=get_csrf_headers(carol_c)).status_code == 404

    # Bob restores from spam while share is ACTIVE -> returns to Received Documents
    rest_resp = bob_c.post(f"/api/spam/{spam_id}/restore", headers=get_csrf_headers(bob_c))
    assert rest_resp.status_code == 200 and rest_resp.get_json()["restored_to_received"] is True
    assert [d["id"] for d in bob_c.get("/api/documents/shared-with-me").get_json()["documents"]] == [doc_id]

    # Mark as spam again, then Owner revokes Bob's share -> Restoring spam must NOT restore revoked access!
    spam2_id = bob_c.post(
        "/api/spam/documents",
        json={"document_id": doc_id, "reason": "Unwanted document"},
        headers=get_csrf_headers(bob_c),
    ).get_json()["item"]["id"]
    assert owner_c.delete(f"/api/shares/{s_bob['id']}", headers=get_csrf_headers(owner_c)).status_code == 200

    rest_revoked = bob_c.post(f"/api/spam/{spam2_id}/restore", headers=get_csrf_headers(bob_c))
    assert rest_revoked.status_code == 200 and rest_revoked.get_json()["restored_to_received"] is False
    assert bob_c.get("/api/documents/shared-with-me").get_json()["documents"] == []
    assert bob_c.get(f"/api/documents/{doc_id}/view").status_code == 404

    # Re-share & test "Remove from Spam": removes from Bob's spam listing AND stays out of Received without deleting original doc
    owner_c.post(
        "/api/shares",
        json={"document_id": doc_id, "recipient_email": "bob_spam@example.com", "permission": "VIEW"},
        headers=get_csrf_headers(owner_c),
    )
    spam3_id = bob_c.post(
        "/api/spam/documents",
        json={"document_id": doc_id, "reason": "Repeated unwanted sharing"},
        headers=get_csrf_headers(bob_c),
    ).get_json()["item"]["id"]
    assert bob_c.delete(f"/api/spam/{spam3_id}", headers=get_csrf_headers(bob_c)).status_code == 200
    assert bob_c.get("/api/spam").get_json()["items"] == []
    assert bob_c.get("/api/documents/shared-with-me").get_json()["documents"] == []
    assert [d["id"] for d in owner_c.get("/api/documents").get_json()["documents"]] == [doc_id]


def test_user_reporting_blocking_and_super_admin_review_workflow(app):
    sender_c, sender, _ = register_and_login(app, "Spammer Sam", "sam_sender@example.com")
    reporter_c, reporter, _ = register_and_login(app, "Reporter Rita", "rita_rec@example.com")

    doc = _upload_sample(sender_c, get_csrf_headers(sender_c)["X-CSRFToken"], filename="promo.pdf")
    sender_c.post(
        "/api/shares",
        json={"document_id": doc["id"], "recipient_email": "rita_rec@example.com", "permission": "VIEW"},
        headers=get_csrf_headers(sender_c),
    )

    # Cannot report self
    assert (
        reporter_c.post(
            "/api/reports/users",
            json={"reported_user_id": reporter["id"], "reason": "Sending suspicious documents"},
            headers=get_csrf_headers(reporter_c),
        ).status_code
        == 400
    )

    # Valid user report -> does NOT auto-suspend sender
    rep_resp = reporter_c.post(
        "/api/reports/users",
        json={
            "reported_user_id": sender["id"],
            "document_id": doc["id"],
            "reason": "Sending suspicious documents",
            "description": "Repeated unsolicited promo files.",
        },
        headers=get_csrf_headers(reporter_c),
    )
    assert rep_resp.status_code == 201, rep_resp.get_json()
    report_id = rep_resp.get_json()["report"]["id"]
    assert sender_c.get("/api/auth/me").status_code == 200

    # Duplicate pending report blocked (409)
    assert (
        reporter_c.post(
            "/api/reports/users",
            json={
                "reported_user_id": sender["id"],
                "document_id": doc["id"],
                "reason": "Sending suspicious documents",
            },
            headers=get_csrf_headers(reporter_c),
        ).status_code
        == 409
    )

    # Non-admin blocked from Admin endpoints (403)
    assert reporter_c.get("/api/admin/spam-reports").status_code == 403
    assert (
        reporter_c.patch(
            f"/api/admin/user-reports/{report_id}",
            json={"action": "suspend_user"},
            headers=get_csrf_headers(reporter_c),
        ).status_code
        == 403
    )

    # Clean future-share blocking + unblocking
    assert (
        reporter_c.post(
            "/api/spam/blocked-users",
            json={"user_id": sender["id"]},
            headers=get_csrf_headers(reporter_c),
        ).status_code
        == 201
    )
    doc2 = _upload_sample(sender_c, get_csrf_headers(sender_c)["X-CSRFToken"], filename="promo2.pdf")
    blocked_share = sender_c.post(
        "/api/shares",
        json={"document_id": doc2["id"], "recipient_email": "rita_rec@example.com", "permission": "VIEW"},
        headers=get_csrf_headers(sender_c),
    )
    assert blocked_share.status_code == 403
    # Original existing share on `doc` still unaffected
    assert reporter_c.get(f"/api/documents/{doc['id']}/view").status_code == 200
    assert (
        reporter_c.delete(
            f"/api/spam/blocked-users/{sender['id']}",
            headers=get_csrf_headers(reporter_c),
        ).status_code
        == 200
    )

    # Super Admin / ADMIN reviews report & suspends offending account
    with app.app_context():
        db = get_db()
        admin_doc, err, code = bootstrap_admin(
            db,
            full_name="Super Admin",
            email="superadmin_spam@example.com",
            password="AdminPassword1!",
            provided_secret=app.config["ADMIN_BOOTSTRAP_SECRET"],
            configured_secret=app.config["ADMIN_BOOTSTRAP_SECRET"],
        )
        assert err is None and code == 201

    admin_c = app.test_client()
    assert (
        admin_c.post(
            "/api/auth/login",
            json={"email": "superadmin_spam@example.com", "password": "AdminPassword1!"},
            headers=get_csrf_headers(admin_c),
        ).status_code
        == 200
    )

    overview = admin_c.get("/api/admin/spam-reports").get_json()
    assert overview["summary"]["total_user_reports"] == 1
    assert overview["summary"]["pending_reports"] == 1
    assert overview["reports"][0]["id"] == report_id
    # Admin CANNOT access private document binary just because it was reported (404)
    assert admin_c.get(f"/api/documents/{doc['id']}/view").status_code == 404

    suspend_resp = admin_c.patch(
        f"/api/admin/user-reports/{report_id}",
        json={"action": "suspend_user", "note": "Confirmed unsolicited abuse"},
        headers=get_csrf_headers(admin_c),
    )
    assert suspend_resp.status_code == 200
    assert suspend_resp.get_json()["report"]["status"] == "reviewed"

    # Suspended sender loses access immediately & audit chain remains valid
    assert sender_c.get("/api/auth/me").status_code in (401, 403)
    with app.app_context():
        db = get_db()
        assert db.audit_logs.count_documents({"action": "USER_REPORTED", "outcome": "SUCCESS"}) == 1
        assert db.audit_logs.count_documents({"action": "REPORTED_ACCOUNT_SUSPENDED", "outcome": "SUCCESS"}) == 1
        assert verify_audit_chain(db)["valid"] is True


def test_my_documents_server_search_file_type_date_range_sort_pagination_and_idor(app):
    alice_c, alice, alice_csrf = register_and_login(app, "Alice Search", "alice_search@example.com")
    bob_c, _, bob_csrf = register_and_login(app, "Bob Separate", "bob_search@example.com")

    pdf_doc = _upload_sample(
        alice_c,
        alice_csrf,
        filename="Annual_Financial_2026.pdf",
        content=b"%PDF-1.4\n%" + b"A" * 300 + b"\n%%EOF\n",
        mime="application/pdf",
        description="board audit packet",
    )
    png_doc = _upload_sample(
        alice_c,
        alice_csrf,
        filename="Architecture_Diagram.png",
        content=b"\x89PNG\r\n\x1a\n" + b"\x00" * 60,
        mime="image/png",
        description="system topology",
    )
    txt_doc = _upload_sample(
        alice_c,
        alice_csrf,
        filename="Notes_Meeting.txt",
        content=b"Short plain text notes",
        mime="text/plain",
        description="financial summary memo",
    )
    # Bob uploads a matching keyword doc that Alice MUST NEVER see
    _upload_sample(
        bob_c,
        bob_csrf,
        filename="Annual_Financial_Secret_Bob.pdf",
        description="board audit packet",
    )

    with app.app_context():
        db = get_db()
        # Age txt_doc by 12 days for date filter tests
        db.documents.update_one(
            {"_id": ObjectId(txt_doc["id"])},
            {"$set": {"created_at": datetime.now(timezone.utc) - timedelta(days=12)}},
        )

    # Case-insensitive keyword search hits filename + metadata description strictly for Alice
    res_q = alice_c.get("/api/documents?q=FINANCIAL").get_json()
    assert sorted(d["id"] for d in res_q["documents"]) == sorted([pdf_doc["id"], txt_doc["id"]])
    assert res_q["stats"]["total"] == 3

    # File type filter: image & pdf
    assert [d["id"] for d in alice_c.get("/api/documents?file_type=image").get_json()["documents"]] == [png_doc["id"]]
    assert [d["id"] for d in alice_c.get("/api/documents?file_type=pdf").get_json()["documents"]] == [pdf_doc["id"]]

    # Date filter: 7d excludes 12-day-old txt_doc; 30d includes all 3
    res_7d = alice_c.get("/api/documents?date_range=7d").get_json()["documents"]
    assert sorted(d["id"] for d in res_7d) == sorted([pdf_doc["id"], png_doc["id"]])
    assert len(alice_c.get("/api/documents?date_range=30d").get_json()["documents"]) == 3

    # Sorting: size_desc puts largest pdf first, smallest txt last
    sorted_size = alice_c.get("/api/documents?sort=size_desc").get_json()["documents"]
    assert sorted_size[0]["id"] == pdf_doc["id"] and sorted_size[-1]["id"] == txt_doc["id"]

    # Sorting: name_desc puts Notes -> Architecture -> Annual
    sorted_name_desc = alice_c.get("/api/documents?sort=name_desc").get_json()["documents"]
    assert [d["id"] for d in sorted_name_desc] == [txt_doc["id"], png_doc["id"], pdf_doc["id"]]

    # Pagination
    p1 = alice_c.get("/api/documents?sort=name_asc&page=1&limit=2").get_json()
    p2 = alice_c.get("/api/documents?sort=name_asc&page=2&limit=2").get_json()
    assert len(p1["documents"]) == 2 and len(p2["documents"]) == 1
    assert p1["total"] == 3 and p1["total_pages"] == 2
