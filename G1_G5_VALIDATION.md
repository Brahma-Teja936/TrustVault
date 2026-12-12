# TrustVault — G1–G5 Security Hard-Gate Validation (`G1_G5_VALIDATION.md`)

**Validation Basis:** Direct backend Flask code inspection + **`54/54`** isolated backend tests on `mongomock` (`5.49s`, **`84%` statement coverage**) + **`29/29`** critical security tests on **live MongoDB Atlas (`trustvault_test`, `165.19s / 0:02:45`)** + **`8/8`** frontend checks (`613.68 ms`) & clean Vite production bundle (`13.56s`).  
**Note:** Public Vercel/Render deployment URLs were not provided in the workspace (`NOT VERIFIED` remotely), and live production Atlas `trustvault` currently has `audit_checkpoints: 0` pending Render Ed25519 key provisioning (`H-01`).

---

## G1 — No Unauthorized Document Access (**PASS**)

- **Architecture:** [authorization_service.py](file:///D:/TEJA/project/TRUSTVAULT/backend/app/services/authorization_service.py) evaluates live `db.documents` (`deleted_at == None`, `upload_status == "AVAILABLE"`) and `db.shares` (`status == "ACTIVE"`) on every request without caching. Binaries reside privately inside MongoDB GridFS (`fs.files`, `fs.chunks`) with zero public URLs.
- **Verified Behaviors:**
  - Unauthenticated requests to all document, share, audit, profile, notification, and admin endpoints return `401`.
  - Unrelated authenticated users receive non-enumerating `404` across `/api/documents/<id>`, `/view`, `/download`, `/shares`, `/deleted`, and `/audit/documents/<id>`.
  - Sequential/fabricated/malformed ObjectIds return `404`.
  - Recipient metadata responses omit internal GridFS `file_id` and randomized storage `filename` ([document_model.py](file:///D:/TEJA/project/TRUSTVAULT/backend/app/models/document_model.py#L31-L33)).
  - Post-deletion & post-account-deletion accesses return `404`.

---

## G2 — Immediate Access Revocation (**PASS**)

- **Architecture:** `revoke_share` ([sharing_service.py](file:///D:/TEJA/project/TRUSTVAULT/backend/app/services/sharing_service.py#L283-L370)) atomically transitions `ACTIVE` -> `REVOKED` using `find_one_and_update` inside `run_in_transaction`, writes `ACCESS_REVOKED`, and creates a recipient notification. During streaming (`stream_document_response`), Flask re-queries `can_view_document`/`can_download_document` before yielding each 64 KiB chunk.
- **Verified Behaviors:**
  - Subsequent `/view`, `/download`, metadata, and `/shares/received` requests using old document IDs or authenticated sessions return `404` immediately (`test_immediate_revocation_via_delete_and_notification_created`).
  - Concurrent access vs revocation threads leave zero successful reads after revocation commits and preserve an intact audit chain (`test_concurrent_access_and_revocation_ordering`).
- **Honest Limitation:** Already downloaded local copies or bytes flushed to OS socket buffers mid-stream before revocation commits cannot be remotely erased.

---

## G3 — VIEW & DOWNLOAD Permission Enforcement (**PASS**)

- **Architecture:** `can_view_document` permits `OWNER`, `VIEW`, and `DOWNLOAD`. `can_download_document` strictly requires `OWNER` or `DOWNLOAD`, returning `403` for `VIEW` recipients and logging `ACCESS_DENIED`. Non-inline Word files (`.doc`, `.docx`) serve safe extracted plain text in `/view` mode rather than forcing binary download.
- **Verified Behaviors:**
  - `VIEW` user can view (`200`), blocked on `/download` (`403`), and blocked on self-upgrade `PATCH /api/shares/<id>/permission` (`403`).
  - Owner downgrade `DOWNLOAD` -> `VIEW` immediately blocks subsequent downloads (`403`).
  - Invalid/null/numeric/array permission payloads rejected (`400`).

---

## G4 — Owner-Only Operations (**PASS**)

- **Architecture:** `can_manage_document` strictly matches `document.owner_id == user._id`, and `can_manage_deleted_document` permits only the document owner or an authorized `ADMIN` (without granting `ADMIN` content `/view` or `/download` access). Recipients attempting share, permission update, soft delete, restore, or permanent delete receive `403`; outsiders receive `404`.
- **Verified Behaviors:**
  - Recipients and outsiders blocked from `/api/shares`, `/api/documents/<id>` delete, `/restore`, `/permanent`.
  - Spoofed `owner_id` in share payloads ignored.
  - Self-service account deletion enforces DB-determined verification policy (both security answers when v2 configured, current password when unconfigured, fail-safe `409` on legacy/partial configs) + single-use operation-bound challenge (`test_remediation_h01_h03_m02.py`).
  - `ADMIN` accounts cannot access confidential document contents (`test_admin_content_isolation_and_user_deactivation`) and ordinary users cannot call `/api/admin/*` (`403`).

---

## G5 — Complete & Tamper-Evident Audit Trail (**PASS**)

- **Architecture:** [audit_service.py](file:///D:/TEJA/project/TRUSTVAULT/backend/app/services/audit_service.py) writes append-only records linked via contiguous `sequence_number` (with thread lock + multi-worker `DuplicateKeyError` retry) and `event_hash = SHA256(canonical_event_data + previous_hash)`. Checkpoints are signed using external Ed25519 keys (`AUDIT_SIGNING_PRIVATE_KEY` & `AUDIT_SIGNING_PUBLIC_KEY` validated as a keypair on startup in [__init__.py](file:///D:/TEJA/project/TRUSTVAULT/backend/app/__init__.py) and kept outside MongoDB). `verify_audit_chain` accurately reports `signature_verification_enabled: false` and `checkpoints_verified: 0` when public key config is absent. Share/revoke/delete/account-delete mutations use `run_in_transaction`, and streaming aborts (`500`) if pre-stream audit write fails.
- **Verified Behaviors:**
  - Lifecycle events (`USER_REGISTERED`, `USER_LOGIN`, `USER_LOGOUT`, `DOCUMENT_UPLOADED`, `DOCUMENT_SHARED`, `PERMISSION_CHANGED`, `DOCUMENT_VIEWED`, `DOCUMENT_DOWNLOADED`, `ACCESS_DENIED`, `ACCESS_REVOKED`, `DOCUMENT_DELETED`, `DOCUMENT_RESTORE`, `DOCUMENT_PERMANENTLY_DELETED`, `ACCOUNT_DELETED`, `AUDIT_INTEGRITY_CHECK`, `ADMIN_ACTION`) recorded accurately.
  - Field tampering, sequence gap, mismatched startup keypairs (`RuntimeError`), missing public key checks, and forged Ed25519 checkpoint signatures all fail/report accurately (`test_audit.py` + `test_h01_*`).
  - HTTP `PATCH`/`DELETE` on `/api/audit-logs` rejected (`404`/`405`); per-document audit logs enforce owner/admin IDOR isolation (`404`).
- **Honest Limitation:** A hash chain in MongoDB requires keeping `AUDIT_SIGNING_PRIVATE_KEY` outside MongoDB, provisioning signing keys on Render (`audit_checkpoints` in production `trustvault` is currently `0` pending Render setup), and restricting Atlas DB roles against `audit_logs` `update`/`delete` to detect full DB-admin chain rewrites.
