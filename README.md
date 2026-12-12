# TrustVault — Confidential Document Sharing Platform

TrustVault is a security-first document-sharing platform built with a **Flask 3 modular monolith** backend, **React 19 + Vite 6 + Tailwind CSS v4** frontend, and **MongoDB Atlas + MongoDB GridFS** for zero-cost (`₹0`) persistent storage—with zero external object-storage bills or local ephemeral file storage on Render.

---

## Core Features

- **Server-Side Session Authentication & Recovery**: `bcrypt` password hashing, `HttpOnly` / `SameSite` / `Secure` (prod) server-side sessions in MongoDB, session ID regeneration on login, `session_version` invalidation across all browsers on password change/reset or account deletion, CSRF protection (`X-CSRFToken` + `Origin` validation), brute-force rate limiting, 2-factor security-question customization (1 predefined from 10 + 1 custom user-defined question with bcrypt-hashed answers), a 3-attempt / 15-minute backend-enforced account-level verification lockout across Change Password / Manage Security Questions / Forgot Password, and security-question-enforced self-service account deletion with single-use operation-bound challenges.
- **Private MongoDB GridFS Storage**: Uploaded files are validated by extension allowlist (`.pdf`, `.doc`, `.docx`, `.txt`, `.png`, `.jpg`, `.jpeg`), MIME type, magic-byte/ZIP signature, and bounded size (`MAX_CONTENT_LENGTH`, default 10 MB), checksummed with SHA-256, stored privately in GridFS (`fs.files` + `fs.chunks`), and streamed exclusively through Flask.
- **Centralized Authorization Engine**: `can_view_document`, `can_download_document`, `can_manage_document`, `can_manage_deleted_document`, `can_revoke_share`, and `can_view_audit_logs` evaluate live MongoDB permissions on every request (zero cross-request caching).
- **Multi-User Sharing & Immediate Revocation**: Supports single and simultaneous multi-user sharing (`POST /api/documents/:id/share/bulk`), per-recipient `VIEW` / `DOWNLOAD` permissions, and single or bulk revocation (`DELETE /api/shares/:id`, `POST /api/shares/:id/revoke`, `POST /api/documents/:id/shares/bulk-revoke`). Revoked users receive `404` immediately on all endpoints and mid-stream chunk checks halt further delivery.
- **Soft Deletion, Always-Private Restoration & Permanent Purge**: Deleting a document moves it to **Deleted Documents**, preserves its GridFS binary for owner/admin recovery, and revokes all active shares. Restoring returns the document strictly with **PRIVATE** access (former recipients never regain access automatically). Permanent deletion removes GridFS `fs.files`/`fs.chunks` and metadata while preserving audit history.
- **Favourites / Starred Documents**: Owner and shared-document bookmarking backed by MongoDB `favourites` with live permission filtering.
- **User-Managed Notifications (Isolated from Audit Logs)**: Persisted MongoDB `notifications` (`GET /api/notifications`, mark read/unread, mark all read, delete individual/selected/read/all) with live unread counts and permission-verified navigation. Deleting notifications operates exclusively on `db.notifications` and **never deletes or alters permanent audit events**.
- **Tamper-Evident Audit Chain**: Append-only `audit_logs` linked via contiguous `sequence_number` and `SHA256(canonical_event_data + previous_hash)`, reinforced by Ed25519 signed checkpoints (`audit_checkpoints`).
- **Hilos-Styled Responsive React UI**: 16-page workspace covering auth/recovery, dashboard, My Documents, Favourites, Shared With Me, Shared By Me, Upload Document, Deleted Documents, Manage Sharing (desktop table + mobile cards), Audit Logs (synchronized with backend `AUDIT_ACTIONS`), Notifications, Profile & Security Questions, Settings, and Admin Console, plus centralized global `401` expired-session handling.

---

## Architecture & Folder Structure

```text
trustvault/
├── frontend/                  # React 19 + Vite 6 + Tailwind CSS v4 (Vercel)
├── backend/
│   ├── app/
│   │   ├── __init__.py        # Flask app factory + CLI commands
│   │   ├── config.py          # Environment & test configuration
│   │   ├── extensions.py      # Session, CSRF, CORS, Limiter, Talisman
│   │   ├── database/          # connection.py, collections.py, indexes.py
│   │   ├── models/            # user, document, share, audit, notification serializers
│   │   ├── routes/            # auth, document, favourite, sharing, audit, notification, profile, admin, health
│   │   ├── services/          # auth, security_question, document, gridfs, favourite, sharing, authorization, audit, checkpoint, notification, profile, admin
│   │   ├── middleware/        # authentication.py, error_handler.py, security_headers.py
│   │   └── utils/             # validators.py, responses.py, file_validation.py
│   ├── tests/                 # Pytest security & integration suite (54 tests)
│   ├── Procfile
│   ├── pytest.ini
│   ├── requirements.txt
│   ├── run.py
│   └── wsgi.py
├── docs/
│   ├── api-documentation.md
│   ├── architecture.md
│   ├── database-schema.md
│   ├── security.md
│   ├── workflows.md
│   └── THREATS.md
├── render.yaml
├── PROMPTS.md
├── THREATS.md
├── README.md
├── .env.example
└── .gitignore
```

Documentation details:
- [Architecture](file:///D:/TEJA/project/TRUSTVAULT/docs/architecture.md)
- [Database Schema](file:///D:/TEJA/project/TRUSTVAULT/docs/database-schema.md)
- [API Documentation](file:///D:/TEJA/project/TRUSTVAULT/docs/api-documentation.md)
- [Security Controls](file:///D:/TEJA/project/TRUSTVAULT/docs/security.md)
- [Core Workflows](file:///D:/TEJA/project/TRUSTVAULT/docs/workflows.md)
- [Threat Model](file:///D:/TEJA/project/TRUSTVAULT/THREATS.md)

---

## Local Setup & Execution

### 1. Environment Variables
Copy [.env.example](file:///D:/TEJA/project/TRUSTVAULT/.env.example) to `.env` (never commit `.env`):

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
AUDIT_SIGNING_PRIVATE_KEY=<from flask --app run generate-audit-keypair>
AUDIT_SIGNING_PUBLIC_KEY=<from flask --app run generate-audit-keypair>
```

### 2. Backend Startup
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe run.py
```
Backend serves on `http://127.0.0.1:5000` (`GET /api/health`).

### 3. Frontend Startup
```powershell
cd frontend
npm install
npm run dev
```
Frontend serves on `http://localhost:5173`.

---

## Running Tests

### Backend Security & Integration Suite
```powershell
cd backend
python -m pytest --cov=app --cov-report=term-missing -v
```
- Verified locally with `mongomock` + `fs.files`/`fs.chunks` adapter: **54 passed in 5.49s** (**84% total statement coverage**, `3121` statements, `485` missed).
- Verified against live MongoDB Atlas test database (`USE_REAL_MONGO=true`, `trustvault_test` with real `GridFSBucket` + replica-set transactions) across 29 critical security, revocation, deletion, lockout, checkpoint, and audit-isolation tests: **29 passed in 165.19s (0:02:45)**.

### Frontend Tests & Production Build
```powershell
cd frontend
npm test
npm run build
```
- Frontend checks (`node --test tests/frontend.test.mjs`): **8/8 passed** (`613.68 ms`).
- Production bundle (`vite build`): **✓ built in 13.56s** (`2249` modules transformed), **0** secret matches in `frontend/dist/assets/*.js`.

---

## ₹0 Free-Tier Deployment (Vercel + Render + MongoDB Atlas)

### 1. MongoDB Atlas (Free M0 Tier)
- Create a free M0 cluster, database `trustvault`, and an application DB user (with restricted `audit_logs` permissions where supported).
- Allow Render outbound access in **Network Access**.

### 2. Backend on Render (Free Web Service)
- Connect your GitHub repo using [render.yaml](file:///D:/TEJA/project/TRUSTVAULT/render.yaml) (Root Directory: `backend`, Build: `pip install -r requirements.txt`, Start: `gunicorn wsgi:app --workers 1 --threads 4 --timeout 120 --bind 0.0.0.0:$PORT`).
- Configure Render Environment Variables:
  - `FLASK_ENV=production`
  - `SESSION_TYPE=mongodb`
  - `SESSION_COOKIE_SECURE=true`
  - `SESSION_COOKIE_SAMESITE=None` *(required for cross-site Vercel <-> Render HTTPS cookies)*
  - `FRONTEND_URL=https://<your-app>.vercel.app`
  - `RATELIMIT_STORAGE_URI=memory://` *(shared across all 4 threads when `--workers 1`; if scaling to `--workers 2+`, configure a shared Redis `rediss://...` URI and install `redis`)*
  - `SECRET_KEY`, `MONGO_URI`, `DATABASE_NAME=trustvault`, `MAX_CONTENT_LENGTH=10485760`, `ADMIN_BOOTSTRAP_SECRET`, `AUDIT_SIGNING_PRIVATE_KEY`, `AUDIT_SIGNING_PUBLIC_KEY`.
- **Render Free-Tier Cold-Start Limitation**: Render's free web service spins down after ~15 minutes of inactivity, causing the first request after idle to take 30–60 seconds to wake up. Health checks at `/api/health` confirm readiness once warm.

### 3. Frontend on Vercel (Free Hobby Tier)
- Import `frontend/` root directory on Vercel, set `VITE_API_BASE_URL=https://<your-render-api>.onrender.com`, and deploy (`vercel.json` handles SPA rewrites).

---

## Known Limitations

- **Previously Downloaded Copies**: Immediate revocation blocks all subsequent server-mediated requests, but cannot erase local files or screenshots already captured by an authorized user before revocation.
- **In-Flight Stream Buffers**: Mid-stream revocation stops further 64 KiB GridFS chunks from being read, though bytes already flushed to the OS/client socket cannot be unsent.
- **Rate-Limit Storage Scaling**: `memory://` rate-limit counters are shared across threads only within a single Gunicorn worker (`--workers 1 --threads 4` in [render.yaml](file:///D:/TEJA/project/TRUSTVAULT/render.yaml)). Scaling out to multiple workers/instances requires setting `RATELIMIT_STORAGE_URI` to an external shared Redis store.
- **Atlas Least-Privilege & Signing Activation Note**: In MongoDB Atlas M0 production, create or configure a restricted DB role/user that permits `insert`/`find` (without `update`/`delete`) on `audit_logs`, configure both `AUDIT_SIGNING_PRIVATE_KEY` and `AUDIT_SIGNING_PUBLIC_KEY` (generated via `flask --app run generate-audit-keypair`) in Render environment variables (validated at app startup), and trigger an initial signed checkpoint via `POST /api/audit/checkpoints` as `ADMIN`. Until configured in Render, `audit_checkpoints` remains empty and `signature_verification_enabled` reports `false`.
- **MongoDB M0 Free-Tier Storage**: Atlas M0 free tier provides 512 MB total storage shared across metadata, sessions, notifications, audit logs, and GridFS `fs.chunks`.
