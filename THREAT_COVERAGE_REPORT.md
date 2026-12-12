# TrustVault — Threat Coverage Report (`THREAT_COVERAGE_REPORT.md`)

Cross-reference mapping [docs/THREATS.md](file:///D:/TEJA/project/TRUSTVAULT/docs/THREATS.md) controls against actual implemented source modules and verified tests (**`54 passed`** on `mongomock` with **`84%` coverage**, **`29 passed`** on live MongoDB Atlas `trustvault_test`, and **`8/8`** frontend checks).

---

## 1. Threat-to-Control & Automated Proof Matrix

| Threat Category | Attack Vector | Primary Implemented Control(s) | Automated Proof Test(s) | Coverage |
|---|---|---|---|---|
| **BOLA / IDOR (G1)** | Accessing unshared doc/audit/notification/deleted-doc IDs or GridFS `file_id` | Centralized `authorization_service.py` (`404` non-enumeration), `notification_service.py` scoped by `recipient_id`, recipient `file_id` suppression in `document_model.py` | `test_g1_unauthenticated_and_document_id_manipulation_blocked`, `test_notifications_mark_read_and_idor_isolation`, `test_deleted_documents_require_auth_and_enforce_owner_isolation` | **Covered & Verified** |
| **Revocation Bypass (G2)** | Reusing old doc IDs, authenticated sessions, or racing revocation threads | Atomic `find_one_and_update` + `run_in_transaction` in `sharing_service.py`; live MongoDB queries; 64 KiB inter-chunk auth re-check in `stream_document_response` | `test_immediate_revocation_via_delete_and_notification_created`, `test_concurrent_access_and_revocation_ordering` | **Covered & Verified** |
| **Permission Bypass (G3)** | `VIEW` user downloading, recipient upgrading permission, invalid payloads | `can_download_document` (`403` + `ACCESS_DENIED`), `can_manage_document`, safe plain-text preview for `.doc`/`.docx` | `test_canonical_sharing_endpoints_and_view_vs_download`, `test_g3_g4_permission_downgrade_invalid_payloads_and_owner_only_guards` | **Covered & Verified** |
| **Unauthorized Mgmt (G4)** | Recipient/outsider sharing, revoking, deleting, restoring, or admin content snooping | Strict `owner_id == user._id` in `can_manage_document`; owner/admin deleted-lifecycle in `can_manage_deleted_document`; admin isolated from document bytes | `test_unauthorized_sharing_self_share_and_duplicate_prevention`, `test_admin_content_isolation_and_user_deactivation`, `test_deleted_documents.py` | **Covered & Verified** |
| **Audit Tampering & Omission (G5)** | Editing/deleting audit rows, dropping entries, bypassing logs before streaming, keypair mismatch | Append-only `AUDIT_ACTIONS`, SHA-256 chain + Ed25519 checkpoints + startup keypair check (`__init__.py`), honest missing-key reporting, `run_in_transaction`, stream abort on audit error | `test_audit.py`, `test_mandatory_audit_blocks_stream_if_audit_fails`, `test_h01_*` (`test_remediation_h01_h03_m02.py`) | **Code Verified (Prod Render Config Pending)** |
| **Auth, Lockout & Account Delete** | Brute force, verification guessing across browsers/IPs, role escalation, NoSQL `$ne`, CSRF, session fixation, password-only delete bypass on SQ accounts | `bcrypt`, `Flask-Limiter`, atomic 3-strike / 15-min account verification lockout (`M-02`), DB-driven SQ vs password account deletion + single-use challenge (`H-03`), `Flask-WTF` CSRF, normalized `Origin` guard, `session_version` invalidation | `test_auth.py`, `test_security_questions_and_passwords.py`, `test_remediation_h01_h03_m02.py` (`test_h03_*`, `test_m02_*`), `test_self_service_account_deletion...` | **Covered & Verified** |
| **Malicious Uploads** | Oversized files, extension/MIME spoofing, polyglot magic bytes, `../` traversal, orphan files | `validate_uploaded_file` (allowlist + MIME + magic bytes/ZIP XML + size cap), compensating GridFS rollback, `reconcile_incomplete_uploads` | `test_rejects_unsupported_spoofed_traversal_and_oversized_uploads`, `test_gridfs_rollback_and_reconciliation_on_partial_failure` | **Covered & Verified** |
| **Cloud Production Surface** | Vercel/Render HTTPS cookies, cold-start behavior, Atlas custom role permissions | `render.yaml`, `wsgi.py`, `frontend/vercel.json`, `Talisman` (`SameSite=None`, `Secure`, HSTS) | Local `ProdLikeConfig` verified; live remote URLs unprobed | **Local Verified / Remote `NOT TESTED`** |

---

## 2. Residual Risks Explicitly Accepted & Documented

1. **Offline/Local Copies:** Software access revocation cannot recall bytes already downloaded or screenshots captured prior to revocation.
2. **Database Admin Threat:** Internal SHA-256 hash chaining must be paired with restricted MongoDB Atlas user roles (no `update`/`delete` on `audit_logs`) and external Ed25519 checkpoint signing keys (`AUDIT_SIGNING_PRIVATE_KEY` outside Atlas).
3. **Production Deployment Probe Pending:** Remote Vercel and Render URLs should be smoke-tested after pushing recent enhancements so live TLS, cookies, and CORS match `ProdLikeConfig` test behavior.
