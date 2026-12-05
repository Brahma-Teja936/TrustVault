# TrustVault Architecture

TrustVault uses a **modular monolithic architecture** designed for clear separation of security boundaries, maintainability, and straightforward deployment.

## High-Level Flow

```text
React Frontend (Vite + Tailwind CSS)
        │  HTTPS (HttpOnly session cookie + CSRF header)
        ▼
Flask 3 Backend (Gunicorn in production)
        │
        ├── Middleware (Request ID, Session/User Loader, Security Headers)
        ├── Centralized Authorization Engine (authorization/)
        │     ├── can_view_document
        │     ├── can_download_document
        │     ├── can_share_document
        │     ├── can_revoke_share
        │     ├── can_delete_document
        │     └── can_view_audit_logs
        └── Application Services
              ├── auth/         (Register, Login, Logout, Me, CSRF)
              ├── users/        (Account lookup, status checks)
              ├── documents/    (Upload validation, S3 private streaming, recovery)
              ├── sharing/      (VIEW / DOWNLOAD grants, immediate revocation)
              ├── audit/        (Append-only SHA-256 hash chain, checkpoints)
              └── admin/        (User status management, policy-scoped audit view)
        │
        ├──► MongoDB Atlas (users, documents metadata, shares, sessions, audit_logs, audit_checkpoints)
        └──► Amazon S3 Private Bucket (encrypted document binaries accessed only via backend)
```

## Non-Negotiable Security Rules

1. **Zero Frontend Trust**: React never decides authorization; it only renders UI hints from backend responses.
2. **Backend Authorization on Every Request**: Every protected route consults the centralized authorization engine against live MongoDB records (no cross-request permission caching).
3. **Private S3 Streaming**: The S3 bucket blocks all public access; presigned URLs are never exposed. All document reads stream through Flask after verifying active permission and recording an audit event.
4. **Immediate Revocation**: Revoking a share updates the MongoDB share document atomically and appends a `DOCUMENT_REVOKE` audit event; all subsequent view/download requests see `REVOKED` and reject immediately.
5. **Tamper-Evident Audit Chain**: Every security-sensitive event links via `previous_hash` and `sequence_number` into a canonical SHA-256 chain reinforced by independently signed checkpoints.
