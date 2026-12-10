# TrustVault Architecture

TrustVault is a **modular monolithic Flask 3 backend** paired with a **React + Vite SPA** (Vercel) and **MongoDB Atlas + GridFS** (₹0 free-tier friendly, zero external paid object storage).

## High-Level System Architecture

```text
React Frontend (Vercel / localhost:5173)
        │  HTTPS + HttpOnly Session Cookie + X-CSRFToken + Origin check
        ▼
Flask 3 Backend (Render / Gunicorn wsgi:app)
        ├── Middleware (request_id, Origin guard, live MongoDB active-user check, Talisman, error handler)
        ├── Centralized Authorization Engine (services/authorization_service.py)
        │     ├── can_view_document(db, user, document)
        │     ├── can_download_document(db, user, document)
        │     ├── can_manage_document(db, user, document)
        │     ├── can_revoke_share(user, document, share)
        │     └── can_view_audit_logs(user, document)
        └── Application Services
              ├── auth_service.py         (bcrypt, registration, login, admin bootstrap)
              ├── document_service.py     (Upload validation, state machine, chunked streaming, delete)
              ├── gridfs_service.py       (PyMongo GridFSBucket `fs.files` + `fs.chunks`)
              ├── sharing_service.py      (VIEW / DOWNLOAD shares, immediate revocation)
              ├── audit_service.py        (Append-only SHA-256 hash chain + verification)
              ├── checkpoint_service.py   (External-key Ed25519 checkpoint signing)
              ├── notification_service.py (Persisted recipient alerts)
              ├── profile_service.py      (Self-profile read & safe updates)
              └── admin_service.py        (User status management)
        │
        └──► MongoDB Atlas (database: trustvault)
               ├── users, documents, shares, audit_logs, audit_checkpoints, notifications, sessions
               └── GridFS Bucket `fs` (`fs.files`, `fs.chunks`)
```

## 403 vs 404 Non-Enumeration Policy

- **Unrelated users / Revoked recipients / Invalid or missing IDs**: Return `404 Not Found` so attackers cannot probe ObjectIds to discover confidential document existence.
- **Insufficient permission on known shared document**: A `VIEW` recipient attempting `/download`, or a recipient attempting to modify/share/delete a shared document, receives `403 Forbidden` (and the attempt is logged as `ACCESS_DENIED`).
