# TrustVault — Confidential Document Sharing Platform

TrustVault is a security-focused enterprise document-sharing platform built as a **Flask 3 modular monolith** with a **React + Vite + Tailwind CSS** frontend, **MongoDB Atlas** for metadata/sessions/audit trails, and a **private Amazon S3 bucket** for encrypted document storage.

---

## Key Features

- **Server-Side Session Authentication**: `bcrypt` password hashing, `HttpOnly` / `SameSite` / `Secure` (prod) session cookies stored server-side, session ID regeneration on login (anti-session-fixation), CSRF protection (`X-CSRFToken` + `Origin` verification), brute-force rate limiting, and immediate invalidation of disabled user sessions.
- **Private Amazon S3 Storage**: All uploaded documents are validated by extension allowlist, MIME type, magic-byte/ZIP structure, and bounded size, hashed with SHA-256, stored under unpredictable random keys with `AES256` SSE, and streamed exclusively through Flask (no S3 or presigned URLs are ever exposed).
- **Recoverable Upload State Machine**: Uploads transition `PENDING` -> `UPLOADED` -> `AVAILABLE` (only after S3 write, metadata save, and audit log succeed), with automatic rollback on partial failures and `flask reconcile-uploads` cleanup.
- **Centralized Authorization Engine**: Single source of truth (`can_view_document`, `can_download_document`, `can_share_document`, `can_update_share`, `can_revoke_share`, `can_delete_document`, `can_view_audit_logs`) consulted on every request against live MongoDB records (zero cross-request caching).
- **Immediate Revocation**: Atomic `ACTIVE` -> `REVOKED` updates ensure all subsequent requests—including old document IDs, old URLs, and `/shared-with-me`—are denied immediately.
- **Tamper-Evident Audit Chain**: Append-only `audit_logs` linked via sequential numbering and canonical SHA-256 `previous_hash` -> `entry_hash`, reinforced by Ed25519 signed checkpoints (`audit_checkpoints`) using keys stored outside MongoDB.
- **Enterprise React Dashboard**: 12 responsive pages covering authentication, uploads, sharing, revocation confirmation dialogs, safe document viewing, audit verification, and administrator controls.

---

## Architecture

```text
React SPA (Vite + Tailwind CSS)
        │  HTTPS + HttpOnly Cookie + X-CSRFToken
        ▼
Flask 3 Backend (Gunicorn)
        ├── Request Middleware (request_id, Origin check, live user active check)
        ├── Centralized Authorization Engine (authorization/service.py)
        └── Services: auth/ · users/ · documents/ · sharing/ · audit/ · admin/
        │
        ├──► MongoDB Atlas (users, documents, shares, sessions, audit_logs, audit_checkpoints)
        └──► Amazon S3 Private Bucket (SSE-AES256, Block Public Access ON)
```

See [architecture.md](file:///D:/TEJA/project/TRUSTVAULT/docs/architecture.md) and [THREATS.md](file:///D:/TEJA/project/TRUSTVAULT/docs/THREATS.md) for detailed trust boundaries and threat modeling.

---

## Technology Stack

- **Frontend**: React 19, Vite 6, Tailwind CSS v4, React Router, Axios, Lucide React
- **Backend**: Python 3.14, Flask 3, PyMongo, `bcrypt`, `Flask-Session`, `Flask-WTF`, `Flask-Limiter`, `Flask-Talisman`, `Flask-Cors`, `boto3`, `cryptography`, Gunicorn
- **Database & Storage**: MongoDB Atlas, Amazon S3 (private bucket)
- **Testing**: Pytest, `pytest-cov`, `mongomock`, `moto[s3]`

---

## Folder Structure

```text
trustvault/
├── frontend/
│   ├── src/
│   │   ├── components/    # ConfirmDialog, Badges, LoadingSpinner, EmptyState
│   │   ├── context/       # AuthContext, ToastContext
│   │   ├── layouts/       # Responsive AppLayout sidebar & mobile drawer
│   │   ├── pages/         # 12 application pages
│   │   ├── routes/        # ProtectedRoute (auth & admin guards)
│   │   ├── services/      # Axios client with in-memory CSRF management
│   │   └── utils/         # Formatting and safe error extraction
│   ├── .env.example
│   ├── package.json
│   └── vite.config.js
├── backend/
│   ├── app/
│   │   ├── admin/         # User status management & admin audit view
│   │   ├── audit/         # SHA-256 hash chain, Ed25519 checkpoints, verification
│   │   ├── auth/          # Register, login, logout, me, CSRF, admin bootstrap
│   │   ├── authorization/ # Centralized permission engine
│   │   ├── documents/     # Validation, S3 client, upload state machine, streaming
│   │   ├── middleware/    # Per-request ID, Origin check, live active-user check
│   │   ├── sharing/       # VIEW/DOWNLOAD shares & immediate revocation
│   │   ├── users/         # User persistence, bcrypt, safe colleague search
│   │   └── utils/         # Strict validators & ObjectId parsing
│   ├── tests/             # G1-G5 & security review test suite (31 tests)
│   ├── Procfile
│   ├── pytest.ini
│   ├── requirements.txt
│   └── run.py
├── docs/
│   ├── THREATS.md
│   └── architecture.md
├── render.yaml
├── PROMPTS.md
├── README.md
├── .env.example
└── .gitignore
```

---

## Prerequisites

- Python `3.12+` (developed on `3.14.6`)
- Node.js `20+` and `npm`
- MongoDB Atlas cluster (replica set for multi-document transactions)
- AWS account with a private S3 bucket and least-privilege IAM user

---

## External Service Setup

### 1. MongoDB Atlas Configuration
1. Create a MongoDB Atlas cluster and database `trustvault`.
2. Create an application database user with `readWrite` privileges on `trustvault` collections—and for stronger audit integrity, configure a custom Atlas role that grants `insert` and `find` (without `update`/`remove`) on `audit_logs` and `audit_checkpoints`.
3. Add your local IP (or Render egress IPs) to Atlas Network Access and copy the `mongodb+srv://...` connection string into `MONGO_URI`.

### 2. Amazon S3 Private Bucket Configuration
1. Create a private S3 bucket (e.g., `trustvault-documents-private`).
2. Enable **Block all public access** (all 4 settings ON).
3. Enable **Default encryption** (`SSE-S3` / `AES256` or `SSE-KMS`) and optionally **Bucket Versioning**.
4. Add a bucket policy denying non-TLS (`aws:SecureTransport: false`) requests.
5. Create a dedicated IAM user/role with permissions limited to:
   - `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject`, `s3:HeadObject` on `arn:aws:s3:::<bucket>/vault/*`
   - `s3:GetBucketPublicAccessBlock` on `arn:aws:s3:::<bucket>`

---

## Local Setup & Startup

### 1. Environment Variables
Copy [.env.example](file:///D:/TEJA/project/TRUSTVAULT/.env.example) to `.env` in the repository root and fill in your secrets:

- `SECRET_KEY`: 64-char random hex string
- `MONGO_URI`, `MONGO_DATABASE`
- `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `S3_BUCKET_NAME`
- `ADMIN_BOOTSTRAP_SECRET`: strong random secret (>= 16 chars)
- `AUDIT_SIGNING_PRIVATE_KEY`, `AUDIT_SIGNING_PUBLIC_KEY`: generate via:
  ```powershell
  cd backend
  .\.venv\Scripts\flask --app run generate-audit-keypair
  ```

### 2. Backend Startup
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe run.py
```
Backend runs at `http://127.0.0.1:5000` (health check: `GET /api/health`).

To bootstrap your first administrator account via CLI:
```powershell
cd backend
.\.venv\Scripts\flask --app run bootstrap-admin
```

### 3. Frontend Startup
```powershell
cd frontend
npm install
npm run dev
```
Frontend runs at `http://localhost:5173` and proxies `/api/*` to `http://127.0.0.1:5000`.

---

## Running Tests & Coverage

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest --cov=app --cov-report=term-missing -v
```
- Verified locally with `mongomock` + isolated `moto` S3: **31 passed in 26.12s** (80% statement coverage).
- To run against a real MongoDB Atlas test database, set `TEST_MONGO_URI` in your environment before running `pytest` (use a dedicated `trustvault_test` database, as the fixture drops it before/after tests).

Frontend production build check:
```powershell
npm --prefix frontend run build
```

---

## Production Deployment (Render + Static Hosting)

A Render Blueprint is provided in [render.yaml](file:///D:/TEJA/project/TRUSTVAULT/render.yaml) and [Procfile](file:///D:/TEJA/project/TRUSTVAULT/backend/Procfile).

1. **Backend (Render Web Service)**:
   - Root Directory: `backend`
   - Build Command: `pip install -r requirements.txt`
   - Start Command: `gunicorn run:app --workers 2 --threads 4 --timeout 120 --bind 0.0.0.0:$PORT`
   - Set environment variables: `FLASK_ENV=production`, `SESSION_TYPE=mongodb`, `SESSION_COOKIE_SECURE=true`, `SESSION_COOKIE_SAMESITE=None` (required for cross-origin static frontend + API over HTTPS), `FRONTEND_ORIGIN=https://<your-frontend-domain>`, `SECRET_KEY`, `MONGO_URI`, AWS credentials/bucket, `ADMIN_BOOTSTRAP_SECRET`, and `AUDIT_SIGNING_PRIVATE_KEY`/`PUBLIC_KEY`.
2. **Frontend (Render Static Site / Vercel / Netlify)**:
   - Root Directory: `frontend`
   - Build Command: `npm ci && npm run build`
   - Publish Directory: `dist`
   - Set `VITE_API_BASE_URL=https://<your-render-backend-domain>` and configure SPA rewrite `/* -> /index.html`.
3. **Post-Deploy Verification Checklist**:
   - Confirm `GET https://<backend>/api/health` returns `database: connected`.
   - Register, log in, upload a PDF, share as `VIEW` and `DOWNLOAD`, test revocation, and verify `GET /api/audit/verify`.

---

## API Endpoint Summary

| Group | Method & Path | Purpose |
|---|---|---|
| Health | `GET /api/health` | Service & MongoDB connectivity status |
| Auth | `GET /api/auth/csrf-token` | Issue session-bound CSRF token |
| Auth | `POST /api/auth/register` | Register standard `USER` account |
| Auth | `POST /api/auth/login` | Authenticate, regenerate session ID |
| Auth | `POST /api/auth/logout` | Clear server-side session & cookie |
| Auth | `GET /api/auth/me` | Return active authenticated user |
| Auth | `POST /api/auth/bootstrap-admin` | Create `ADMIN` using bootstrap secret |
| Documents | `POST /api/documents/upload` | Validate, hash, upload to private S3 |
| Documents | `GET /api/documents` | List owner's available documents |
| Documents | `GET /api/documents/shared-with-me` | List active shared documents |
| Documents | `GET /api/documents/<id>` | Authorized document metadata |
| Documents | `GET /api/documents/<id>/view` | Inline stream / Office safe text preview |
| Documents | `GET /api/documents/<id>/download` | Attachment download stream (`OWNER`/`DOWNLOAD`) |
| Documents | `DELETE /api/documents/<id>` | Soft-delete, revoke shares, remove S3 object |
| Sharing | `GET /api/users/search?email=...` | Search active colleagues by email |
| Sharing | `POST /api/documents/<id>/share` | Grant or update `VIEW`/`DOWNLOAD` share |
| Sharing | `GET /api/documents/<id>/shares` | List shares for owned document |
| Sharing | `PATCH /api/shares/<share_id>` | Update active share permission (owner) |
| Sharing | `POST /api/shares/<share_id>/revoke` | Immediately revoke share |
| Audit | `GET /api/audit` | Scoped audit trail (user or global admin) |
| Audit | `GET /api/audit/documents/<id>` | Document audit trail (owner or admin) |
| Audit | `GET /api/audit/verify` | Verify hash chain & Ed25519 checkpoints |
| Audit | `POST /api/audit/checkpoints` | Create signed checkpoint (`ADMIN`) |
| Admin | `GET /api/admin/users` | List all accounts (`ADMIN`) |
| Admin | `PATCH /api/admin/users/<id>/status` | Activate/disable user (`ADMIN`) |
| Admin | `GET /api/admin/audit` | Global audit + verification (`ADMIN`) |

---

## Known Limitations

- **Previously Downloaded Copies**: Revocation blocks all subsequent server-mediated requests immediately, but cannot erase local copies or screenshots already captured by an authorized user before revocation.
- **In-Flight Streams**: A download stream already authorized and transmitting before revocation commits may finish; all requests checked after revocation commits are denied (`404`).
- **Audit Immutability**: Hash-chaining + Ed25519 signed checkpoints detect tampering when signing keys are isolated from MongoDB, but cannot physically block a full database admin from modifying DB records if DB permissions are overly permissive.
- **Download Audit Semantics**: `DOCUMENT_DOWNLOAD` records authorized server stream dispatch rather than guaranteed 100% client-side disk write.
