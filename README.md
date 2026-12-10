# TrustVault — Confidential Document Sharing Platform

TrustVault is a security-first document-sharing platform built with a **Flask 3 modular monolith** backend, **React + Vite + Tailwind CSS** frontend, and **MongoDB Atlas + GridFS** for zero-cost (`₹0`) persistent storage—with zero external object-storage bills or local temporary file storage.

---

## Core Features

- **Server-Side Session Authentication**: `bcrypt` password hashing, `HttpOnly` / `SameSite` / `Secure` (prod) server-side sessions in MongoDB, session ID regeneration on login, CSRF protection (`X-CSRFToken` + `Origin` validation), brute-force rate limiting, and immediate session invalidation for disabled accounts.
- **Private MongoDB GridFS Storage**: Uploaded files are validated by extension allowlist (`.pdf`, `.doc`, `.docx`, `.txt`, `.png`, `.jpg`, `.jpeg`), MIME type, magic-byte/ZIP signature, and bounded size (`MAX_CONTENT_LENGTH`, default 10 MB), checksummed with SHA-256, stored privately in GridFS (`fs.files` + `fs.chunks`), and streamed exclusively through Flask.
- **Centralized Authorization Engine**: `can_view_document`, `can_download_document`, `can_manage_document`, `can_revoke_share`, and `can_view_audit_logs` evaluate live MongoDB permissions on every request (zero cross-request caching).
- **Immediate Access Revocation**: `DELETE /api/shares/:id` (and `POST /api/shares/:id/revoke`) atomically marks the share `REVOKED`, logs `ACCESS_REVOKED`, and notifies the recipient. Subsequent requests and old IDs return `404` immediately, and active chunked streams re-check permissions between 64 KiB chunks.
- **Tamper-Evident Audit Chain**: Append-only `audit_logs` linked via contiguous `sequence_number` and `SHA256(canonical_event_data + previous_hash)`, reinforced by Ed25519 signed checkpoints (`audit_checkpoints`).
- **Notifications & Profile Management**: Persisted MongoDB `notifications` (`GET /api/notifications`, `PATCH /api/notifications/:id/read`) and protected `GET`/`PATCH /api/users/profile` endpoints.
- **16-Page Enterprise React UI**: Hilos-styled workspace covering authentication, dashboard, document management, sharing/revocation, audit verification, notifications, profile, settings, error pages, and admin console.

---

## Architecture & Folder Structure

```text
trustvault/
├── frontend/                  # React 19 + Vite + Tailwind CSS (Vercel)
├── backend/
│   ├── app/
│   │   ├── __init__.py        # Flask app factory + CLI commands
│   │   ├── config.py          # Environment & test configuration
│   │   ├── extensions.py      # Session, CSRF, CORS, Limiter, Talisman
│   │   ├── database/          # connection.py, collections.py, indexes.py
│   │   ├── models/            # user, document, share, audit, notification serializers
│   │   ├── routes/            # auth, document, sharing, audit, notification, profile, admin, health
│   │   ├── services/          # auth, document, gridfs, sharing, authorization, audit, checkpoint, notification, profile, admin
│   │   ├── middleware/        # authentication.py, error_handler.py, security_headers.py
│   │   └── utils/             # validators.py, responses.py, file_validation.py
│   ├── tests/                 # Pytest security suite (22 tests)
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
- [Threat Model](file:///D:/TEJA/project/TRUSTVAULT/docs/THREATS.md)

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

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest --cov=app --cov-report=term-missing -v
```
- Verified locally with `mongomock` + `fs.files`/`fs.chunks` adapter: **22 passed in 4.09s** (**78% total statement coverage**).
- To run against a live MongoDB Atlas test database (real `GridFSBucket` + transactions), set `USE_REAL_MONGO=true` and `TEST_MONGO_URI` in `.env` pointing to a dedicated test database (`trustvault_test`).

Frontend build check:
```powershell
npm --prefix frontend run build
```

---

## ₹0 Free-Tier Deployment (Vercel + Render + MongoDB Atlas)

### 1. MongoDB Atlas (Free M0 Tier)
- Create a free M0 cluster, database `trustvault`, and an application DB user (with restricted `audit_logs` permissions where supported).
- Allow Render outbound access in **Network Access**.

### 2. Backend on Render (Free Web Service)
- Connect your GitHub repo using [render.yaml](file:///D:/TEJA/project/TRUSTVAULT/render.yaml) (or manually set Root Directory: `backend`, Build: `pip install -r requirements.txt`, Start: `gunicorn wsgi:app --workers 2 --threads 4 --bind 0.0.0.0:$PORT`).
- Configure Render Environment Variables:
  - `FLASK_ENV=production`
  - `SESSION_TYPE=mongodb`
  - `SESSION_COOKIE_SECURE=true`
  - `SESSION_COOKIE_SAMESITE=None` *(required for cross-site Vercel <-> Render HTTPS cookies)*
  - `FRONTEND_URL=https://<your-app>.vercel.app`
  - `SECRET_KEY`, `MONGO_URI`, `DATABASE_NAME=trustvault`, `MAX_CONTENT_LENGTH=10485760`, `ADMIN_BOOTSTRAP_SECRET`, `AUDIT_SIGNING_PRIVATE_KEY`, `AUDIT_SIGNING_PUBLIC_KEY`.
- **Render Free-Tier Cold-Start Limitation**: Render's free web service spins down after ~15 minutes of inactivity, causing the first request after idle to take 30–60 seconds to wake up. Health checks at `/api/health` confirm readiness once warm.

### 3. Frontend on Vercel (Free Hobby Tier)
- Import `frontend/` root directory on Vercel, set `VITE_API_BASE_URL=https://<your-render-api>.onrender.com`, and deploy.

---

## Known Limitations

- **Previously Downloaded Copies**: Immediate revocation blocks all subsequent server-mediated requests, but cannot erase local files or screenshots already captured by an authorized user before revocation.
- **In-Flight Stream Buffers**: Mid-stream revocation stops further 64 KiB GridFS chunks from being read, though bytes already flushed to the OS/client socket cannot be unsent.
- **Audit Immutability**: A hash chain inside MongoDB detects tampering, **but cannot prevent an attacker with full MongoDB admin privileges from rewriting the chain** unless external Ed25519 checkpoint keys are kept outside MongoDB and DB roles restrict updates/deletes on `audit_logs`.
- **MongoDB M0 Free-Tier Storage**: Atlas M0 free tier provides 512 MB total storage shared across metadata, sessions, audit logs, and GridFS `fs.chunks`.
