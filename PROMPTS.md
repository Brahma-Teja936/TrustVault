# PROMPTS.md — Chronological Development Log

This file records the real, chronological development history of TrustVault, including prompts used, AI outputs, human review decisions, issues found, and verification steps.

---

## Entry 1 — 2026-12-05 — Initial Workspace Inspection & Phase 1 Setup

### Prompt Summary
Master development prompt specifying TrustVault requirements, stack (React + Vite + Tailwind CSS, Flask 3, PyMongo, Amazon S3 private bucket, tamper-evident SHA-256 audit log), security gates (G1–G5), and phased implementation rules starting with workspace inspection and Phase 1 setup.

### Inspection Findings
- Workspace `D:\TEJA\project\TRUSTVAULT` started completely empty (no pre-existing backend, frontend, or Git history).
- Local runtime tools verified:
  - Python `3.14.6` (`pip` available)
  - Node.js `v24.18.0`, npm `11.16.0`
  - Git `2.54.0.windows.1`
- Not installed locally: `mongod`, `mongosh`, `docker`, `aws`. Real database and object storage persistence will rely on MongoDB Atlas and Amazon S3, while isolated automated tests can use `mongomock` / `moto` locally and real MongoDB Atlas / S3 when test URIs and credentials are configured.

### Actions Taken
- Initialized Git repository on branch `main`.
- Created `.gitignore`, `.env.example`, `backend/requirements.txt`, `backend/pytest.ini`, `docs/architecture.md`, and initial `README.md`.
- Created Python virtual environment in `backend/.venv` and installed all Flask 3, PyMongo, Boto3, security, and testing dependencies (`Flask 3.1.3`, `pymongo 4.20.2`, `bcrypt 5.1.0`, `boto3 1.44.19`, `cryptography 51.0.1`, `pytest 9.2.0`, `moto 5.2.6`, `mongomock 4.3.0`).
- Created Flask application factory (`backend/app/__init__.py`), environment config (`backend/app/config.py`), extensions (`backend/app/extensions.py`), MongoDB initialization + index definitions (`backend/app/database.py`), and modular package layout.
- Scaffolded React + Vite + Tailwind CSS v4 frontend (`frontend/`) with React Router, Axios, and Lucide React.

### Verification Performed
- Ran `pytest tests/test_health.py -v`: `1 passed in 1.01s` (0 warnings after switching test sessions from deprecated `filesystem` interface to `cachelib.SimpleCache` and removing deprecated `SESSION_USE_SIGNER`).
- Ran `npm --prefix frontend run build`: `vite build` succeeded in 5.22s (`dist/index.html`, CSS, and JS generated).

---

## Entry 2 — 2026-12-05 — Phase 2: Authentication and Session Security

### Prompt Summary
User requested continuing to Phase 2 (registration, login, logout, `/api/auth/me`, secure sessions, CSRF, rate limiting, and authentication tests).

### Design & Security Decisions
- **Input validation (`app/utils/validators.py`)**: Enforced strict `isinstance(..., str)` checks on JSON payloads and `require_json_dict()` to block NoSQL operator injection (`$ne`, `$gt`) and type-confusion payloads.
- **Password & Role Security (`app/users/service.py`)**: Passwords hashed with `bcrypt` (`BCRYPT_LOG_ROUNDS=12` in prod, `4` in `TestConfig`); public registration forces `role="USER"` and returns `403` if a caller attempts to self-assign a non-`USER` role; dummy bcrypt check runs when email is missing to reduce user-enumeration timing side channels; admin creation gated by constant-time `ADMIN_BOOTSTRAP_SECRET` verification (`bootstrap_admin` endpoint + `flask bootstrap-admin` CLI).
- **Session Security & Middleware (`app/middleware/auth.py`, `app/auth/routes.py`)**:
  - `Flask-Session` stores session state server-side (`mongodb` in production, `SimpleCache` in unit tests).
  - On login, `session.clear()` + `session_interface.regenerate(session)` issues a brand-new session ID to prevent session fixation, and returns a fresh `csrf_token` bound to the new session.
  - `@app.before_request` re-queries MongoDB `users` on every request so accounts disabled (`is_active=False`) have active sessions cleared and rejected immediately (`403`).
- **Audit Logging Foundation (`app/audit/service.py`)**: Implemented append-only SHA-256 hash-chained `record_event` with metadata secret redaction so `REGISTER`, `LOGIN_SUCCESS`, `LOGIN_FAILURE`, `LOGOUT`, and `ADMIN_ACTION` are recorded immediately.

### Verification Performed
- Ran `pytest -v`: **10 passed in 0.46s** covering registration, bcrypt storage, privilege escalation rejection, NoSQL injection rejection, CSRF enforcement, session ID regeneration, logout session invalidation & cookie replay block, disabled-account active session invalidation, brute-force login rate limiting (`429`), admin bootstrap, audit hash-chaining, CORS, and security headers.

---

## Entry 3 — 2026-12-05 — Phase 3: Private Document Storage & Streaming

### Prompt Summary
User requested continuing with Phase 3 (private Amazon S3 storage, upload validation, random object keys, SHA-256 checksum, MongoDB metadata, recoverable upload state machine, and private authenticated backend streaming).

### Design & Security Decisions
- **Centralized Authorization Foundation (`app/authorization/service.py`)**: Implemented `can_view_document`, `can_download_document`, `can_share_document`, `can_revoke_share`, `can_delete_document`, and `can_view_audit_logs` consulting live MongoDB records on every call, with a non-enumerating `404` policy for unshared/unauthorized users and `403` for recipients lacking sufficient permission.
- **Upload Validation (`app/documents/validation.py`)**: Enforced strict extension allowlist (`.pdf`, `.png`, `.jpg`, `.jpeg`, `.txt`, `.csv`, `.docx`, `.xlsx`), declared MIME verification, magic-byte / structural signature checks, path-traversal filename sanitization, bounded stream reading (`MAX_UPLOAD_SIZE`), and SHA-256 checksum calculation. Excluded active web formats (`.html`, `.svg`, `.js`, executables).
- **Private S3 & Recoverable Uploads (`app/documents/s3_client.py`, `app/documents/service.py`)**:
  - Unpredictable random keys (`vault/<uuid>/<128-bit-hex>.encbin`) independent of original filename, uploaded with `ServerSideEncryption="AES256"` and no public ACL.
  - Upload state machine: `PENDING` -> `UPLOADED` -> `AVAILABLE` (only after S3 upload, metadata update, and `DOCUMENT_UPLOAD` audit event succeed). Partial failures after S3 `put_object` trigger compensating S3 deletion and `FAILED` status; `reconcile_incomplete_uploads` and `flask reconcile-uploads` clean up stale incomplete objects.
- **Authenticated Streaming (`app/documents/routes.py`)**: Streams through Flask with `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, and operation-appropriate `Content-Disposition` (`inline` vs `attachment`). Non-inline Office files (`.docx`/`.xlsx`) render safe extracted plain text in `/view` mode so `VIEW` never forces binary download. Mandatory `DOCUMENT_VIEW` / `DOCUMENT_DOWNLOAD` audit write occurs before streaming; failures block delivery.

### Verification Performed
- Ran `pytest -v`: **16 passed in 11.73s** using `mongomock` and `moto` S3 with `PublicAccessBlockConfiguration` enabled, verifying S3 privacy checks, random keys, SSE-AES256, spoofed MIME/magic-byte rejection, path traversal rejection, oversize rejection, partial-failure S3 rollback, stale upload reconciliation, mandatory audit blocking, `.docx` safe view vs binary download, unauthorized access `404`, malformed ID `404`, and soft delete.

---

## Entry 4 — 2026-12-05 — Phase 4: Sharing, Permissions & Centralized Authorization

### Prompt Summary
User requested continuing with Phase 4 (sharing workflow, VIEW/DOWNLOAD permissions, permission updates, Shared With Me, centralized authorization, and direct API security tests).

### Design & Security Decisions
- **Sharing Service (`app/sharing/service.py`)**:
  - Enforces single `ACTIVE` share per `(document_id, shared_with_user_id)` by updating existing active shares in place and preserving historical `REVOKED` records.
  - Rejects sharing with self, disabled accounts, non-existent accounts, or invalid permission values; ignores any client-supplied `owner_id`.
  - `PATCH /api/shares/<share_id>` only updates `ACTIVE` shares and checks `can_update_share` in `app/authorization/service.py` so recipients get `403` if they attempt to upgrade themselves.
- **Shared With Me (`GET /api/documents/shared-with-me`)**: Placed before `/<document_id>` route; joins `ACTIVE` shares with `AVAILABLE`, non-deleted documents and owner display metadata.
- **Colleague Email Search (`GET /api/users/search`)**: Rate-limited (`30/min`), requires >= 3 characters, escapes regex metacharacters with `re.escape` to prevent ReDoS/injection, excludes self and disabled accounts, and omits `role`/`password_hash`.

### Verification Performed
- Ran `pytest -v`: **20 passed in 17.28s** including `tests/test_sharing.py` covering G1 (unauthorized access prevention, spoofed `owner_id`, logged-out rejection), G3 (`VIEW` vs `DOWNLOAD` enforcement, query tamper resistance, denied download audit logging), G4 (owner-only share creation/listing/modification), duplicate-active-share prevention, and safe user search.

---

## Entry 5 — 2026-12-05 — Phase 5: Immediate Revocation & Concurrency

### Prompt Summary
User requested continuing with Phase 5 (immediate revocation endpoint, transaction support, stale URL/ID denial, and concurrent access vs revocation testing).

### Design & Security Decisions
- **Atomic Revocation (`app/sharing/service.py`, `app/database.py`)**:
  - Added `run_in_transaction()` to coordinate `shares` status updates (`ACTIVE` -> `REVOKED`) with `DOCUMENT_REVOKE` audit event writes inside a MongoDB replica-set transaction when supported (falling back safely on `mongomock`/standalone).
  - Used `find_one_and_update({"_id": ..., "status": "ACTIVE"}, ...)` so concurrent/duplicate revocations cannot emit duplicate `DOCUMENT_REVOKE` events (`409` if already revoked).
  - Revoked shares stay in `shares` with `revoked_at` and `revoked_by` for historical auditing; re-sharing later creates a fresh `ACTIVE` share while keeping historical revoked entries intact.
- **Bug Fixed During Testing**: Multi-threaded streaming tests surfaced a Flask `ContextVar` warning (`Popped wrong request context`) from `stream_with_context` around a pure generator that did not use Flask request state. Removed the unnecessary `stream_with_context` wrapper in `app/documents/service.py` and re-ran tests cleanly with 0 warnings.

### Verification Performed
- Ran `pytest -v`: **23 passed in 13.10s** (0 warnings) including `tests/test_revocation.py` covering G2 (immediate denial of `VIEW` and `DOWNLOAD` after revocation across old document IDs, URLs, and `shared-with-me`), G4 (owner/admin revocation authorization + admin attribution), and multi-threaded concurrent access vs revocation ordering + unbroken audit sequence/hash chain.

---

## Entry 6 — 2026-12-05 — Phase 6: Tamper-Evident Audit System & Admin Endpoints

### Prompt Summary
User requested continuing with Phase 6 (audit verification, independently signed checkpoints, scoped audit viewing, and admin user/audit management).

### Design & Security Decisions
- **Ed25519 Signed Checkpoints (`app/audit/checkpoints.py`, `app/audit/service.py`)**:
  - Signing keys (`AUDIT_SIGNING_PRIVATE_KEY` / `AUDIT_SIGNING_PUBLIC_KEY`) are loaded from environment/config and never stored in MongoDB. Added `flask generate-audit-keypair` CLI for key generation.
  - Checkpoints are created automatically every `AUDIT_CHECKPOINT_INTERVAL` events and manually via `POST /api/audit/checkpoints` (`@admin_required`).
  - `verify_audit_chain` verifies sequence continuity (`1..N`), `previous_hash` links, recomputed SHA-256 `entry_hash` digests, checkpoint hash matches, and Ed25519 signatures.
- **Scoped Audit APIs (`app/audit/routes.py`)**:
  - `GET /api/audit` scopes regular `USER`s strictly to their own actor events and events on documents they own; `GET /api/audit/documents/<id>` checks `can_view_audit_logs` (IDOR-protected, returns `404` for unauthorized users); `GET /api/audit/verify` runs full chain verification and logs `AUDIT_INTEGRITY_CHECK`. No `PUT`/`PATCH`/`DELETE` routes exist.
- **Admin Endpoints (`app/admin/routes.py`, `app/admin/service.py`)**:
  - `GET /api/admin/users`, `PATCH /api/admin/users/<id>/status` (blocks self-disable, immediately invalidates disabled user's active session on next request, logs `ADMIN_ACTION`), and `GET /api/admin/audit` (logs `AUDIT_LOG_VIEW`).
  - Admins are NOT automatically granted access to view or download confidential document contents.
- **Test Issue Caught & Fixed**: Initial run of `test_g5_audit_chain_checkpoints_and_tamper_detection` called `verify_audit_chain(db)` outside `app.app_context()`, causing `_get_signing_config()` to fall back to `pub_key=None` and skip signature checks. Fixed the test to run within `app.app_context()` and separated hash-mismatch vs signature-verification checks in `verify_audit_chain` so both are independently reported.

### Verification Performed
- Ran `pytest -v`: **27 passed in 17.46s** (0 warnings) covering G5 (tampering detection on events/deletions/checkpoint signatures, concurrent sequence continuity, idempotency, append-only API enforcement, IDOR scoping) and admin isolation/user-status management.


---

## Entry 7 — 2026-12-05 — Phase 7: Complete React Enterprise Frontend

### Prompt Summary
User requested continuing with Phase 7 (completing all 12 React pages, responsive layout, viewer restrictions, sharing UI, audit UI, and admin console).

### Implementation Summary
- **API & Auth State (`src/services/api.js`, `src/context/AuthContext.jsx`, `src/context/ToastContext.jsx`)**:
  - Axios configured with `withCredentials: true` (HTTP-only session cookies, zero `localStorage` credentials) and in-memory CSRF token synchronization (`X-CSRFToken` attached automatically to state-changing methods).
  - `AuthContext` restores active server-side sessions via `/api/auth/me` and enforces route protection (`ProtectedRoute`).
- **12 Pages Implemented**:
  1. `LoginPage`, 2. `RegisterPage`, 3. `DashboardPage`, 4. `MyDocumentsPage`, 5. `SharedWithMePage`, 6. `UploadDocumentPage`, 7. `DocumentViewerPage`, 8. `ShareDocumentPage`, 9. `ManageSharingPage`, 10. `AuditLogsPage`, 11. `ProfilePage`, 12. `AdminDashboardPage`.
- **UI Security & UX Guards**:
  - `SharedWithMePage` and `DocumentViewerPage` hide download controls for `VIEW`-only recipients (with backend `403`/`404` always acting as the authoritative enforcement layer).
  - `DocumentViewerPage` streams via authenticated `axios` blob requests and revokes object URLs on unmount; never displays or requests S3 URLs.
  - Confirmation dialogs (`ConfirmDialog`) protect destructive actions (document deletion, immediate share revocation, user account disabling).

### Verification Performed
- Ran `npm --prefix frontend run build`: `vite build` succeeded in 7.96s (`1672 modules transformed`, `dist/index.html`, `22.34 kB` CSS, `401.88 kB` JS).


---

## Entry 8 — 2026-12-05 — Phase 8–10: Security Review, Deployment Config & Final Documentation

### Prompt Summary
User requested continuing through security review, coverage reporting, deployment configuration, and final documentation.

### Security Issues Found & Fixed During Phase 8
1. **Disabled-User Session Lifecycle (`test_security_review.py`)**: Verified that the first request after an admin disables a user returns `403` and clears the server-side session, while all subsequent requests return `401`.
2. **Cross-Origin Production CSRF & Cookie Fix (`app/config.py`, `app/middleware/auth.py`, `app/__init__.py`)**:
   - Testing `ProdLikeConfig` (`ENV=production`, `SESSION_COOKIE_SECURE=True`, `SESSION_COOKIE_SAMESITE="None"`) exposed two real cross-origin deployment pitfalls:
     - `Flask-WTF` defaults `WTF_CSRF_SSL_STRICT = True`, which rejects HTTPS requests when the frontend `Referer` host differs from the backend API host. Disabled `WTF_CSRF_SSL_STRICT` (relying on session-bound `X-CSRFToken`) and added explicit `Origin == FRONTEND_ORIGIN` validation in `register_request_middleware` for mutating requests.
     - `Flask-Talisman` silently overwrites `SESSION_COOKIE_SAMESITE` back to `"Lax"` unless `session_cookie_samesite` is passed explicitly to `talisman.init_app()`. Passed `session_cookie_samesite` and `session_cookie_http_only` explicitly and verified `Set-Cookie: ... Secure; HttpOnly; SameSite=None` in tests.

### Documentation & Deployment Deliverables
- Added `render.yaml` and `backend/Procfile` for Render Web Service + Static Site deployment.
- Completed `docs/THREATS.md` (STRIDE threat model, trust boundaries, honest limitations, and test evidence).
- Completed `README.md` and `docs/architecture.md`.

### Verification Performed
- Backend tests + coverage: `pytest --cov=app --cov-report=term-missing -v` -> **31 passed in 26.12s** (0 warnings, **80% total statement coverage**).
- Frontend production build: `npm --prefix frontend run build` -> **succeeded in 7.96s** (re-verifying after final edits).
