# TrustVault Threat Model (`THREATS.md`)

## 1. System Overview

TrustVault is a confidential document-sharing web application built as a Flask 3 modular monolith with a React + Vite + Tailwind CSS frontend, MongoDB Atlas for metadata/sessions/notifications/audit trails, and **MongoDB GridFS (`fs.files` + `fs.chunks`)** for private encrypted-at-rest document storage. All authorization, revocation, deletion, document streaming, and audit integrity enforcement occur strictly on the Flask backend.

---

## 2. Assets Being Protected

| Asset | Sensitivity | Storage Location |
|---|---|---|
| Confidential document binaries | Critical | MongoDB GridFS private buckets (`fs.files`, `fs.chunks`) |
| Document metadata & internal GridFS `file_id` | High | MongoDB Atlas (`documents`) |
| Sharing permissions (`ACTIVE` / `REVOKED`) | High | MongoDB Atlas (`shares`) |
| User credentials (`bcrypt` hashes) | Critical | MongoDB Atlas (`users`) |
| Server-side session records & `SECRET_KEY` | Critical | MongoDB Atlas (`sessions`) & host env |
| Tamper-evident audit logs & checkpoints | High | MongoDB Atlas (`audit_logs`, `audit_checkpoints`) |
| Ed25519 audit checkpoint signing key | Critical | Independent host env (`AUDIT_SIGNING_PRIVATE_KEY`), outside MongoDB |
| Database connection string (`MONGO_URI`) | Critical | Host environment secrets |

---

## 3. Trust Boundaries

1. **Browser / React SPA <-> Flask API (Untrusted -> Trusted)**: Everything arriving from the browser (JSON payloads, query parameters, `document_id`, `share_id`, cookies, filenames, MIME headers) is untrusted.
2. **Flask API <-> MongoDB Atlas & GridFS**: Authenticated TLS connection over `MONGO_URI` (`certifi` CA verification). Application DB user should have `insert`/`find` only on `audit_logs` (no `update`/`delete`). End users never query MongoDB or GridFS directly.
3. **Application DB <-> Audit Signing Key**: The Ed25519 checkpoint signing private key is stored exclusively in runtime environment variables, never in MongoDB.

---

## 4. User Roles

- **Unauthenticated Visitor**: Can request `/api/health`, `/api/auth/csrf-token`, `/api/auth/register`, `/api/auth/login`, and secret-guarded `/api/auth/bootstrap-admin`.
- **USER (Standard)**: Can upload private documents to GridFS, view/download/share/revoke/delete/permanently purge documents they own, inspect their owner-scoped Deleted Documents history, view/download documents actively shared with them per permission (`VIEW` vs `DOWNLOAD`), inspect audit logs scoped to themselves and their owned documents, and delete their own account using server-enforced verification (both security-question answers when configured, current password when unconfigured, or safe `409` block on legacy/partial security-question configs) with a single-use `ACCOUNT_DELETION` challenge.
- **ADMIN (Administrator)**: Bootstrapped via `ADMIN_BOOTSTRAP_SECRET`. Can list users, activate/disable user accounts, view global audit logs, trigger signed audit checkpoints, and revoke shares under administrative policy. **Admins are NOT automatically granted read/download/delete access to other users' confidential document contents.**

---

## 5. Security Assumptions

- Production traffic runs exclusively over HTTPS (`SESSION_COOKIE_SECURE=true`, HSTS via `Flask-Talisman`, `ProxyFix`, `SESSION_COOKIE_SAMESITE=None` for cross-origin Vercel <-> Render cookies).
- Hosting environment secrets (`SECRET_KEY`, `MONGO_URI`, `AUDIT_SIGNING_PRIVATE_KEY`, `ADMIN_BOOTSTRAP_SECRET`) are kept confidential.
- MongoDB Atlas runs as a replica set supporting multi-document transactions (`run_in_transaction`) for atomic sharing, permission changes, revocation, deletion, and account deletion alongside `audit_logs` writes.

---

## 6. Threat Actors

- **Unauthenticated External Attacker**: Attempts brute-force login, credential stuffing, CSRF, XSS, malicious uploads, or IDOR probing.
- **Malicious Registered User (`David`)**: Authenticated colleague with no share on target documents attempting IDOR, role escalation, metadata enumeration, or unauthorized deletion/restoration.
- **Privileged-Abuse Recipient (`Bob` / `Charlie`)**: Holds `VIEW` or `DOWNLOAD` permission and attempts to bypass `VIEW` download restrictions, upgrade their own permission, retain access after revocation, or delete/restore the owner's document.
- **Compromised / Rogue Administrator**: Attempts silent content exfiltration or audit log manipulation.
- **Infrastructure / Database Attacker**: Gains direct read/write access to MongoDB or server secrets.

---

## 7. Attack Surfaces

- Auth & account lifecycle (`/api/auth/*`, `/api/users/account`): brute force, NoSQL injection, session fixation, CSRF, role self-assignment, unauthorized account deletion.
- Upload endpoint (`/api/documents/upload`): oversized payloads, polyglots/executables, MIME spoofing, path traversal, partial GridFS/DB failures.
- Document, deletion & sharing endpoints (`/api/documents/*`, `/api/shares/*`): IDOR, permission tampering, stale URL/ID reuse after revocation or permanent deletion, recipient access to `/deleted`, `/restore`, or `/permanent`, race conditions during revocation.
- Audit endpoints (`/api/audit-logs`, `/api/audit/*`, `/api/admin/*`): log tampering, sequence gaps, chain truncation, IDOR across other users' logs.

---

## 8. STRIDE Threat Scenarios, Impact, Mitigations, and Residual Risks

| Category | Threat Scenario | Attack Impact | Implemented Mitigations | Residual Risk |
|---|---|---|---|---|
| **Broken Access Control / IDOR (G1)** | Attacker (`David`) or recipient (`Bob`) guesses/reuses `document_id`, `share_id`, or `file_id` to view, download, share, list deleted docs, or read audit logs. | Unauthorized disclosure of confidential documents or audit trails. | Centralized `app/services/authorization_service.py` enforces live MongoDB checks (`can_view_document`, `can_download_document`, `can_manage_document`, `can_manage_deleted_document`, `can_view_audit_logs`) on every request; non-recipients receive consistent `404` (non-enumeration); `VIEW` attempting `/download` receives `403`; recipient metadata omits internal `file_id` and internal `filename`. | Bugs in future routes if a developer forgets to call the centralized authorization service (mitigated by code review and G1/G3/G4/G5 tests). |
| **Privilege Escalation (G3/G4)** | User passes `role: "ADMIN"` on `/register` or `/users/profile`, tries `PATCH /api/shares/<id>` to upgrade `VIEW` -> `DOWNLOAD`, or tries `/restore` / `/permanent` as recipient. | Admin takeover, unauthorized download, or sabotage. | Public `/register` rejects non-`USER` role (`403`); `PATCH /api/users/profile` rejects `role`/`is_active`/`email` (`403`); `can_manage_document` & `can_manage_deleted_document` restrict modifications to document owners (`403` for recipients). | Compromise of `ADMIN_BOOTSTRAP_SECRET` would allow bootstrapping an admin account. |
| **Unauthorized Sharing (G4)** | Recipient attempts to re-share a document or spoof `owner_id` in `/api/shares` payload. | Unintended proliferation of confidential documents. | `owner_id` from request payload is ignored; `can_manage_document` verifies live `doc.owner_id == g.current_user._id`. | An authorized `DOWNLOAD` recipient could redistribute a file out-of-band after downloading it. |
| **Revocation Bypass & Concurrency (G2)** | Recipient retains open viewer URL/ID or fires concurrent requests while owner revokes access or deletes the document. | Continued access after owner revokes access. | Every `/view`, `/download`, metadata, and `/shares/received` request re-queries live `shares` (`status == "ACTIVE"`). `revoke_share` uses atomic `find_one_and_update` + MongoDB transaction (`run_in_transaction`); chunked GridFS streaming re-checks permission every 64 KiB chunk. | Bytes already flushed to OS/network buffers prior to mid-stream revocation cannot be recalled; all subsequent requests immediately fail with `404`. |
| **Previously Downloaded Copies** | Recipient with `DOWNLOAD` (or `VIEW` taking screenshots/photos) keeps a local copy after revocation. | Data remains on recipient's local device. | TrustVault enforces server-side denial for all subsequent requests after revocation. | **Fundamental physical/DRM limitation**: Software cannot erase local files or screenshots captured before revocation. |
| **Deleted Documents & Restoration** | Unauthorized user attempts to view/restore/purge another user's deleted document, former recipient expects automatic access after restore, or old IDs are replayed after permanent delete. | Unauthorized recovery, unintended re-sharing, or post-delete leak. | `DELETE /api/documents/<id>` performs soft deletion (`deleted_at` set, GridFS kept for owner/admin recovery, all active shares revoked immediately); `/api/documents/deleted` & `/restore`/`/permanent` restrict access to owner or authorized `ADMIN` (`403` recipients, `404` outsiders, audited as `ACCESS_DENIED`); `POST /restore` returns the document strictly **PRIVATE** (`share_count=0`) with all prior shares invalidated; `DELETE /permanent` purges GridFS `fs.files`/`fs.chunks` & metadata while preserving `audit_logs`. | Admin role has restore/permanent-delete lifecycle control (without content `/view` or `/download` access). |
| **Direct Storage Exposure** | Attacker tries to access GridFS `fs.files`/`fs.chunks` directly via public URL or Render local filesystem path. | Bypass of backend authorization and revocation. | Zero files stored on Render disk; GridFS has no public HTTP routes and never issues presigned/public URLs; Flask streams all authorized reads. | Direct compromise of MongoDB Atlas URI credentials allows out-of-band database reads. |
| **Session Theft & Fixation** | Attacker steals cookie via XSS, reuses pre-login session ID, or continues using a disabled/deleted user's session. | Account impersonation. | `HttpOnly`, `Secure` (prod), `SameSite`, server-side MongoDB sessions (`Flask-Session`), `session.clear()` + `session_interface.regenerate(session)` on login, `logout` & self-service `delete_account` clear server sessions, and `@app.before_request` rejects disabled users immediately (`403`/`401`). | Endpoint browser compromise or stolen device session prior to expiry/logout. |
| **CSRF & Cross-Origin Abuse** | Third-party site triggers state-changing `POST`/`PATCH`/`DELETE` using user's cookie. | Unauthorized sharing, revocation, deletion, or account deletion. | `Flask-WTF` validates session-bound `X-CSRFToken`; middleware validates normalized `Origin == FRONTEND_URL`; `FRONTEND_URL="*"` is rejected at startup. | Misconfigured allowed origin or same-origin XSS. |
| **XSS & File Upload Attacks** | Uploading oversized files, malware disguised as `.pdf`/`.docx`, spoofed MIME, HTML/SVG scripts, or `../../` path traversal. | Stored XSS, DoS, or parser exploitation. | Allowlist (`.pdf`, `.doc`, `.docx`, `.txt`, `.png`, `.jpg`, `.jpeg`), MIME match, magic-byte/ZIP XML inspection, path traversal rejection, bounded reads (`MAX_UPLOAD_SIZE`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, safe plain-text preview for `.doc`/`.docx`, and compensating GridFS cleanup on failure. | Complex parser bugs in external client PDF/Office viewers remain a client-side risk. |
| **NoSQL Injection** | Passing `{"$ne": ""}` or regex payloads in JSON/query inputs. | Auth bypass or data extraction. | `require_json_dict` + strict `isinstance(..., str)` type validation; `parse_object_id` checks 24-char ObjectIds; `/users/search` escapes via `re.escape`. | Any future raw query forwarding unvalidated dicts into PyMongo `find()`. |
| **Audit Tampering & Event Omission (G5)** | Attacker modifies/deletes audit rows, truncates history, or reads documents without audit logging. | Repudiation or hidden unauthorized access. | Append-only audit service (`AUDIT_ACTIONS`), no edit/delete audit routes, SHA-256 hash chain (`previous_hash`, contiguous `sequence_number` with duplicate-key retry across workers), Ed25519 checkpoints (`AUDIT_SIGNING_PRIVATE_KEY` outside MongoDB), mandatory pre-stream audit enforcement (`500` abort on failure), and transactional `run_in_transaction` on share/revoke/delete/account-delete. | **Honest limitation**: A hash chain stored only in MongoDB cannot by itself stop an attacker with full MongoDB admin privileges from rewriting the chain; Ed25519 checkpoints detect rewrites *only* while `AUDIT_SIGNING_PRIVATE_KEY` stays outside MongoDB. `DOCUMENT_DOWNLOADED` logs `stream_dispatched`, not guaranteed client completion. |

---

## 9. Security Testing Evidence

- **Isolated Pytest Suite** (`python -m pytest --cov=app --cov-report=term-missing -v`): **54 passed in 5.49s** (**84% total backend statement coverage**, `3121` statements, `485` missed).
- **Live MongoDB Atlas Suite** (`USE_REAL_MONGO=true` targeting `trustvault_test`): **29 passed in 165.19s (0:02:45)**.
- **Frontend Verification** (`npm test` / `npm run build`): **8/8 checks passed** (`613.68 ms`) and production Vite bundle built cleanly (`dist/`, `13.56s`, `0` secrets matched).
- **Test Suites (`backend/tests/`)**:
  - [test_auth.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_auth.py): Password hashing, role escalation block (`403`), NoSQL injection block (`400`), CSRF enforcement, session ID regeneration on login, logout replay rejection, disabled-account invalidation, rate limiting (`429`).
  - [test_documents.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_documents.py): Owner view/download, unauthorized rejection (`404`), spoofed MIME/magic-byte/path-traversal/oversize rejection, mandatory audit blocking (`500`).
  - [test_gridfs.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_gridfs.py): GridFS `fs.files`/`fs.chunks` storage & checksum, partial-failure rollback & stale upload reconciliation, GridFS file/chunk purge on delete, `.docx` safe preview.
  - [test_sharing.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_sharing.py): Canonical `/api/shares` endpoints, `VIEW` vs `DOWNLOAD` enforcement, recipient upgrade block (`403`), duplicate share prevention, self-share & outsider block.
  - [test_revocation.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_revocation.py): G2 immediate revocation via `DELETE /api/shares/:id` and `POST /api/shares/:id/revoke`, persisted `ACCESS_REVOKED` notifications, concurrent multi-threaded access vs revocation ordering.
  - [test_audit.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_audit.py): G5 full lifecycle hash chain, Ed25519 checkpoint tamper detection, event modification detection, concurrent writes, idempotency, append-only HTTP blocks.
  - [test_security.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_security.py): Profile update & protected field rejection (`403`), notifications IDOR (`404`), production `Secure`/`HttpOnly`/`SameSite=None`/Origin/`Talisman` + safe `500`, admin content isolation & account deactivation.
  - [test_deleted_documents.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_deleted_documents.py): Owner-scoped `/api/documents/deleted`, recipient `403` / outsider `404` on `/restore` and `/permanent`, honest `409` restore refusal, permanent metadata removal + preserved audit trail & valid hash chain.
  - [test_hackathon_audit_g1_g5.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_hackathon_audit_g1_g5.py): G1–G5 end-to-end assertions, recipient `file_id`/`filename` omission, permission downgrade (`DOWNLOAD` -> `VIEW`), self-service account deletion with verification & GridFS purge, trailing-slash `FRONTEND_URL` normalization.
  - [test_security_questions_and_passwords.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_security_questions_and_passwords.py): Two-question setup (1 predefined from 10 + 1 custom), credential management, password change session revocation, forgot-password lockout & cancellation, legacy migration guard.
  - [test_notifications_and_audit_isolation.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_notifications_and_audit_isolation.py): Notification read/unread/bulk-delete IDOR isolation proving notification deletion never modifies immutable `audit_logs`, plus exact `AUDIT_ACTIONS` filter alignment.
  - [test_remediation_h01_h03_m02.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_remediation_h01_h03_m02.py): Regression coverage for `H-03` (DB-derived security-question vs password deletion verification, single-use/expiring/cancelled/cross-op/concurrent challenge binding, session invalidation, GridFS purge, audit preservation), `H-01` (Ed25519 startup keypair validation, checkpoint signing/verification/rejection, missing-key honest status, `ADMIN` RBAC), and `M-02` (atomic 3-strike / 15-min account-level verification lockout across browsers/IPs & concurrency).
