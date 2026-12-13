# TrustVault — Confidential Document Sharing Platform

TrustVault is a security-first confidential document-sharing platform built with a **Flask 3 modular monolith** backend, **React 19 + Vite 6 + Tailwind CSS v4** frontend, and **MongoDB Atlas + MongoDB GridFS** for zero-cost (`₹0`) persistent storage—avoiding local ephemeral Render disk storage and external paid object stores.

---

## Core Features & Subsystems

1. **Authentication, Sessions & Account Recovery**: `bcrypt` password hashing, `HttpOnly` / `SameSite` / `Secure` (production) server-side sessions in MongoDB, session ID regeneration on login, `session_version` invalidation across all browsers on password change/reset, suspension, or account deletion, CSRF protection (`X-CSRFToken` + `Origin` validation), brute-force rate limiting, 2-factor security questions (1 predefined from 10 + 1 custom user-defined question with 3-attempt / 15-minute lockout), and 30-day soft-deleted account recovery (`POST /api/auth/account-recovery/*`).
2. **Private MongoDB GridFS Storage**: Uploaded files are validated by extension allowlist (`.pdf`, `.doc`, `.docx`, `.txt`, `.png`, `.jpg`, `.jpeg`), MIME type, magic-byte/ZIP XML signature, path-traversal filename sanitization, bounded upload size (`MAX_UPLOAD_SIZE`, default 10 MB), and 1 GB per-user quota locking (`get_user_upload_lock`), checksummed with SHA-256, stored privately in GridFS (`fs.files` + `fs.chunks`), and streamed exclusively through Flask.
3. **Centralized Authorization Engine (`G1`–`G4`)**: `can_view_document`, `can_download_document`, `can_manage_document`, `can_manage_deleted_document`, `can_revoke_share`, `can_view_audit_logs`, and `is_admin_role` in [authorization_service.py](file:///D:/TEJA/project/TRUSTVAULT/backend/app/services/authorization_service.py) evaluate live MongoDB permissions on every request with zero cross-request caching. Unauthorized users receive consistent `404` responses (non-enumeration); `VIEW` recipients attempting download receive `403`.
4. **Multi-User Sharing & Immediate Revocation (`G2`, `G3`)**: Single and simultaneous multi-user sharing (`POST /api/shares`, `POST /api/documents/:id/share/bulk`), `VIEW` vs `DOWNLOAD` enforcement (safe text preview in `/view` for `.doc`/`.docx`), and atomic single/bulk revocation (`DELETE /api/shares/:id`, `POST /api/shares/:id/revoke`, `POST /api/documents/:id/shares/bulk-revoke`). Revoked users receive `404` immediately, and mid-stream GridFS chunk loops re-verify authorization every 64 KiB chunk.
5. **Deleted Documents & Always-Private Restoration**: Soft-deleting moves documents to **Deleted Documents**, retains GridFS binaries for recovery, and revokes all active shares immediately. Restoring returns the document strictly with **PRIVATE** access (`share_count=0`, former recipients never regain access automatically). Permanent deletion purges GridFS `fs.files`/`fs.chunks` and metadata while preserving immutable audit history.
6. **Favourites & My Documents Search**: MongoDB-backed starred documents (`GET/POST /api/favourites`) filtered by live permissions, plus server-side search, file-type grouping, date filtering, sorting, and pagination on owned documents (`GET /api/documents`).
7. **Spam Moderation & User Reporting**: Recipient-scoped Spam quarantine (`POST /api/spam/documents`, restore, remove) that never alters owner documents or shares, sender blocking, and suspicious-user reporting (`POST /api/reports/users`) reviewed by admins.
8. **User-Managed Notifications (Isolated from Audit Logs)**: Persisted MongoDB `notifications` (`GET /api/notifications`, read/unread, bulk/read/all deletion) strictly isolated from `audit_logs`—deleting notifications never alters permanent audit records.
9. **Tamper-Evident Audit Integrity (`G5`)**: Append-only `audit_logs` linked via contiguous `sequence_number` and `SHA256(canonical_event_data + previous_hash)`, reinforced by independent `Ed25519` signed checkpoints (`audit_checkpoints`). No HTTP endpoints exist to edit or delete audit entries.
10. **Single Super Admin Governance System**: Database-enforced single `super_admin` (`uq_single_super_admin`), multi-stage login + security-question forgot-password recovery (`SuperAdminForgotPasswordPage.jsx`), and a 20-section `@super_admin_required` console (`SuperAdminLayout.jsx`) covering analytics, user governance, recovery monitoring, sharing stats, spam reports, incidents, global audit logs, health, performance, backups, and security policies—without granting confidential document content `/view` or `/download` access.
11. **Individual Document Password Protection**: Document owners can lock/unlock files (`POST /api/documents/:id/lock`, `/unlock`, `PATCH /api/documents/:id/password`, `POST /api/documents/:id/password/reset`) with `bcrypt`-hashed independent passwords verified on every single `/view` and `/download` request (after `G1`/`G3`/`G4` authorization, HTTP `423` prompt, 5-attempt / 15-minute lockout, and audit logging without plaintext secret retention).
12. **Password-Protected Archive Vault (`Archive`) & Owner `Bin`**: Sidebar includes isolated **Archive** directly above **Bin** (`DeletedDocuments` / `/bin`). Archiving (`POST /api/documents/:id/archive`) moves documents out of `My Documents`, revokes active shares immediately, preserves GridFS content and individual document locks, and requires an independent Archive password on every entry with instant server-side grant revocation (`POST /api/archive/lock`) and React heap/preview clearing whenever navigating away or logging out. Restoring moves documents back as strictly `PRIVATE` (`share_count=0`).

---

## Architecture & Repository Layout

```text
TRUSTVAULT/
├── frontend/                  # React 19 + Vite 6 + Tailwind CSS v4 (Vercel)
│   ├── src/
│   │   ├── components/        # common, dashboard, documents, layout, profile, security, sharing, spam
│   │   ├── context/           # AuthContext, ThemeContext (Light/Dark/System), ToastContext
│   │   ├── pages/             # Auth + User workspace + Admin + 20 Super Admin sections
│   │   ├── routes/            # ProtectedRoute (user / ADMIN / super_admin guards)
│   │   ├── schemas/           # Zod validation schemas
│   │   └── services/          # apiClient (in-memory CSRF + global 401 handler) + API services
│   ├── tests/frontend.test.mjs
│   ├── vercel.json
│   └── vite.config.js
├── backend/
│   ├── app/
│   │   ├── __init__.py        # Flask app factory, ProxyFix, CORS, CLI commands
│   │   ├── config.py          # Environment & TestConfig
│   │   ├── extensions.py      # Session, CSRF, CORS, Limiter, Talisman
│   │   ├── database/          # connection.py (TLS + transactions), collections.py, indexes.py
│   │   ├── models/            # user, document, share, audit, notification serializers
│   │   ├── routes/            # admin, audit, auth, dashboard, document, favourite, health, notification, profile, sharing, spam, super_admin
│   │   ├── services/          # account_recovery, admin, audit, auth, authorization, checkpoint, dashboard, document, favourite, gridfs, notification, profile, security_question, sharing, spam, super_admin_auth, super_admin
│   │   ├── middleware/        # authentication.py, error_handler.py, security_headers.py
│   │   └── utils/             # validators.py, responses.py, file_validation.py
│   ├── tests/                 # Pytest security, GridFS, recovery, spam, Super Admin, & secret-protection suites (71 tests)
│   ├── Procfile
│   ├── pytest.ini
│   ├── requirements.txt
│   ├── run.py
│   └── wsgi.py
├── scripts/                   # security_scan.py, install_hooks.py, Git pre-commit & pre-push hooks
├── docs/                      # architecture.md, api-documentation.md, database-schema.md, security.md, THREATS.md, workflows.md
├── .github/workflows/         # secret-security.yml (TrustVault scanner, Gitleaks, pytest, Vite build, npm audit)
├── render.yaml
├── PROMPTS.md
├── THREATS.md
├── TRUSTVAULT_FINAL_AUDIT_REPORT.md
├── README.md
├── .gitleaks.toml
├── .env.example
└── .gitignore
```

Documentation references:
- [Architecture](file:///D:/TEJA/project/TRUSTVAULT/docs/architecture.md)
- [Database Schema](file:///D:/TEJA/project/TRUSTVAULT/docs/database-schema.md)
- [API Documentation](file:///D:/TEJA/project/TRUSTVAULT/docs/api-documentation.md)
- [Security Controls](file:///D:/TEJA/project/TRUSTVAULT/docs/security.md)
- [Core Workflows](file:///D:/TEJA/project/TRUSTVAULT/docs/workflows.md)
- [Threat Model](file:///D:/TEJA/project/TRUSTVAULT/THREATS.md)
- [Prompt History](file:///D:/TEJA/project/TRUSTVAULT/PROMPTS.md)

---

## Local Setup & Execution

### 1. Environment Variables
Copy [.env.example](file:///D:/TEJA/project/TRUSTVAULT/.env.example) to `.env` in the repository root and [frontend/.env.example](file:///D:/TEJA/project/TRUSTVAULT/frontend/.env.example) to `frontend/.env` as needed (never commit `.env` files):

```env
FLASK_ENV=development
SECRET_KEY=<64-char-random-hex>
MONGO_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
DATABASE_NAME=trustvault
FRONTEND_URL=http://localhost:5173
SESSION_COOKIE_SECURE=false
SESSION_COOKIE_SAMESITE=Lax
PERMANENT_SESSION_LIFETIME=3600
MAX_CONTENT_LENGTH=10485760   # 10 MB upload limit
RATELIMIT_STORAGE_URI=memory://
ADMIN_BOOTSTRAP_SECRET=<strong-random-secret>
SUPER_ADMIN_EMAIL=<single-super-admin-email>
SUPER_ADMIN_PASSWORD=<strong-super-admin-password>
AUDIT_SIGNING_PRIVATE_KEY=<from flask --app run generate-audit-keypair>
AUDIT_SIGNING_PUBLIC_KEY=<from flask --app run generate-audit-keypair>
```

### 2. Backend Setup & Startup
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe run.py
```
Backend serves on `http://127.0.0.1:5000` (`GET /api/health`).

### 3. Frontend Setup & Startup
```powershell
cd frontend
npm install
npm run dev
```
Frontend serves on `http://localhost:5173` (Vite proxies `/api/*` to `http://127.0.0.1:5000`).

---

## API Overview

| Domain | Endpoints | Access Control |
|---|---|---|
| Health & Auth | `GET /api/health`, `GET /api/auth/csrf-token`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/bootstrap-admin` | Public / `@login_required` |
| Security Questions & Passwords | `GET/POST /api/auth/security-questions/*`, `POST /api/auth/change-password/*`, `POST /api/auth/forgot-password/*`, `POST /api/auth/reset-password` | `@login_required` / Rate-limited recovery |
| Deleted Account Recovery | `POST /api/auth/account-recovery/start`, `/verify-password`, `/setup-security-questions`, `/verify-security-questions`, `/cancel` | 30-day window + 3-strike lockout |
| Profile & Account | `GET/PATCH /api/users/profile`, `GET/POST /api/users/account/delete/challenge`, `DELETE /api/users/account`, `GET /api/users/search` | `@login_required` |
| Documents & GridFS | `POST /api/documents/upload`, `GET /api/documents`, `GET /api/documents/shared-with-me`, `GET /api/documents/deleted`, `GET /api/documents/:id`, `GET/POST /api/documents/:id/view`, `GET/POST /api/documents/:id/download`, `POST /api/documents/:id/lock`, `/unlock`, `PATCH /api/documents/:id/password`, `POST /api/documents/:id/password/reset`, `POST /api/documents/:id/archive`, `DELETE /api/documents/:id`, `POST /api/documents/:id/restore`, `DELETE /api/documents/:id/permanent` | Owner / Authorized Recipient (`423` when locked) / Admin lifecycle (`G1`–`G4`, never admin binary content) |
| Protected Archive Vault | `GET /api/archive/status`, `POST /api/archive/setup-password`, `POST /api/archive/unlock`, `POST /api/archive/lock`, `POST /api/archive/password/reset`, `GET /api/archive/documents`, `POST /api/archive/documents/:id/restore`, `GET/POST /api/archive/documents/:id/view`, `/download` | Strictly owner-only (`X-Archive-Grant` in React memory only, auto-locked on leave, zero admin bypass) |
| Sharing & Favourites | `POST /api/shares`, `POST /api/shares/bulk`, `GET /api/shares/sent`, `GET /api/shares/received`, `PATCH /api/shares/:id/permission`, `DELETE /api/shares/:id`, `POST /api/documents/:id/shares/bulk-revoke`, `GET/POST/DELETE /api/favourites` | Owner-only management (`G2`–`G4`) |
| Spam & Reports | `GET /api/spam`, `POST /api/spam/documents`, `POST /api/spam/:id/restore`, `DELETE /api/spam/:id`, `POST /api/reports/users`, `GET/POST/DELETE /api/spam/blocked-users/*` | Recipient-scoped |
| Notifications & Dashboard | `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `/unread`, `/read-all`, `DELETE /api/notifications/*`, `GET /api/user/dashboard/*` | `@login_required` self-scoped |
| Audit Trail | `GET /api/audit-logs`, `GET /api/audit/documents/:id`, `GET /api/audit-logs/verify`, `POST /api/audit/checkpoints` | Self/Owner-scoped, `@admin_required` |
| Super Admin Governance | `POST /api/admin/auth/*` (multi-stage login + forgot password), 20 governance endpoints under `/api/admin/*` (`dashboard`, `analytics`, `users`, `recovery`, `documents/statistics`, `sharing`, `reports`, `security`, `incidents`, `audit-logs`, `system/*`, `settings`, `profile`) | `@super_admin_required` (`role == "super_admin"`) |

---

## Automated Testing & Security Scans

### Backend Security & Integration Suite
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest --cov=app --cov-report=term-missing -v
```
- **Latest verified local result (isolated `mongomock` + `_MockGridFSBucket`):** **75 passed in 44.25s** (**82% total backend statement coverage**, `6,454` statements, `1,136` missed).
- **Historical live MongoDB Atlas test run (`USE_REAL_MONGO=true`, `trustvault_test` recorded in `PROMPTS.md` Entry 15 prior to recent Super Admin additions):** `29 passed in 165.19s` against real `GridFSBucket` and replica-set transactions.

### Frontend Tests & Production Build
```powershell
cd frontend
npm test
npm run build
```
- **Frontend contract tests (`node --test tests/frontend.test.mjs`):** **18/18 passed** (`1,471.17 ms`).
- **Production bundle (`vite build`):** **✓ built in 33.12s** (`2,890` modules transformed), `0` source maps, `0` secrets matched in `frontend/dist/`.

### Secret & Pre-Deployment Security Gates
```powershell
python scripts/security_scan.py --mode pre-commit
python scripts/security_scan.py --mode ci --skip-dist
python scripts/security_scan.py --mode deploy
```
- Verified **0 blocking findings** across `pre-commit`, `ci`, and `deploy`.
- Local `gitleaks v8.30.1` (`--config .gitleaks.toml`) scans report **0 leaks** in `backend/tests`, `frontend/src`, `frontend/dist`, `frontend/tests`, `scripts`, `.github`, `render.yaml`, `.env.example`, `README.md`, `backend/run.py`, and `backend/wsgi.py` (with one pre-existing benign Python type-annotation false positive on the `Ed25519PrivateKey` type hint in `backend/app/services/checkpoint_service.py:35`).

---

## ₹0 Free-Tier Deployment (Vercel + Render + MongoDB Atlas)

### 1. MongoDB Atlas (Free M0 Tier)
- Create a free M0 cluster, database `trustvault`, and an application DB user configured with least-privilege permissions (`insert`/`find` without `update`/`delete` on `audit_logs` where custom roles are supported).
- Allow Render outbound network access in Atlas **Network Access**.

### 2. Backend on Render (Free Web Service)
- Connect your private GitHub repository using [render.yaml](file:///D:/TEJA/project/TRUSTVAULT/render.yaml) (Root Directory: `backend`, Build: `pip install -r requirements.txt`, Start: `gunicorn wsgi:app --workers 1 --threads 4 --timeout 120 --bind 0.0.0.0:$PORT`).
- Configure Render Environment Variables privately in the Render Dashboard (`sync: false` keys in `render.yaml`):
  - `SECRET_KEY` (64-char random hex)
  - `MONGO_URI`
  - `FRONTEND_URL` (`https://<your-vercel-app>.vercel.app`, no `*`)
  - `ADMIN_BOOTSTRAP_SECRET`
  - `SUPER_ADMIN_EMAIL` & `SUPER_ADMIN_PASSWORD` (for single Super Admin provisioning)
  - `AUDIT_SIGNING_PRIVATE_KEY` & `AUDIT_SIGNING_PUBLIC_KEY` (generated via `flask --app run generate-audit-keypair`)
- `FLASK_ENV=production`, `SESSION_TYPE=mongodb`, `SESSION_COOKIE_SECURE=true`, `SESSION_COOKIE_SAMESITE=None`, `DATABASE_NAME=trustvault`, `MAX_CONTENT_LENGTH=10485760`, and `RATELIMIT_STORAGE_URI=memory://` are pre-declared in `render.yaml`.

### 3. Frontend on Vercel (Free Hobby Tier)
- Import `frontend/` root directory on Vercel, set `VITE_API_BASE_URL=https://<your-render-api>.onrender.com`, and deploy ([frontend/vercel.json](file:///D:/TEJA/project/TRUSTVAULT/frontend/vercel.json) provides SPA rewrites).

---

## Known Limitations

- **Previously Downloaded Copies**: Immediate revocation immediately blocks all subsequent server-mediated requests, but software cannot remotely delete local files or screenshots captured by an authorized recipient before revocation.
- **In-Flight Stream Buffers**: Mid-stream revocation stops subsequent 64 KiB GridFS chunks from being read, though bytes already flushed to OS/network buffers cannot be recalled.
- **Rate-Limit Storage Scaling**: `memory://` rate-limit counters work across threads only within a single Gunicorn worker (`--workers 1 --threads 4` in `render.yaml`). Multi-worker/multi-instance scaling requires setting `RATELIMIT_STORAGE_URI` to a shared Redis store.
- **Privileged DB Operator & Signing Key Dependency**: A hash chain stored inside MongoDB detects application-level edits, deletions, and gaps, while detecting full-history rewrites by a privileged database operator requires configuring external Ed25519 keys (`AUDIT_SIGNING_PRIVATE_KEY` / `AUDIT_SIGNING_PUBLIC_KEY`) outside MongoDB and triggering checkpoints (`POST /api/audit/checkpoints`).
- **Download Completion Telemetry**: `DOCUMENT_DOWNLOADED` records server stream dispatch (`delivery_stage: "stream_dispatched"`), not guaranteed client-side disk completion.
- **Render Cold Starts & Atlas M0 Storage**: Render Free Web Services sleep after ~15 minutes of inactivity (30–60s cold start), and MongoDB Atlas M0 provides 512 MB shared across documents, chunks, sessions, and logs.
