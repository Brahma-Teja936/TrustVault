# TrustVault Security Controls & Limitations

## 1. Authentication & Session Security
- **Password Hashing**: `bcrypt` (`BCRYPT_LOG_ROUNDS=12` in production) with constant-time dummy verification when emails are missing.
- **Server-Side Sessions**: `Flask-Session` (`mongodb` backend in production) with `HttpOnly`, `Secure` (production), `SameSite=None` (cross-origin Vercel + Render HTTPS) or `Lax` (local).
- **Session Fixation Mitigation**: `session.clear()` + `session_interface.regenerate(session)` on every successful login.
- **Immediate Disabled-User & `session_version` Invalidation**: `@app.before_request` re-queries `db.users` on every request; if `is_active` is `False` or `session_version` does not match, the session is cleared immediately (`403`/`401`).
- **CSRF & Origin Guard**: `Flask-WTF` validates session-bound `X-CSRFToken`; middleware rejects any mutating request whose `Origin` header does not match normalized `FRONTEND_URL`.
- **Brute-Force & Account-Level Verification Lockout**: `Flask-Limiter` rate-limits auth/account routes, while MongoDB atomic `$inc` counters enforce 3-strike / 15-minute account-level lockouts on Change Password & Manage Security Questions verification endpoints as well as Forgot Password recovery.
- **Account Deletion Policy Enforcement**: Self-service deletion requires both security answers (via a single-use `ACCOUNT_DELETION` challenge) whenever v2 security questions are configured, current password only when unconfigured, and fails safely (`409`) if legacy/incomplete configs exist.

## 2. GridFS Document Storage Security
- **Private by Default**: Every uploaded document belongs solely to `owner_id` and is stored in MongoDB GridFS (`fs.files`, `fs.chunks`)—never exposed via public URLs or local Render disk.
- **Upload Validation**: Enforces extension allowlist (`.pdf`, `.doc`, `.docx`, `.txt`, `.png`, `.jpg`, `.jpeg`), declared MIME verification, magic-byte/ZIP XML signature inspection, path-traversal filename sanitization, SHA-256 checksum, and `MAX_UPLOAD_SIZE`.
- **Recoverable Upload State Machine**: `PENDING` -> `UPLOADED` -> `AVAILABLE` (with automatic GridFS cleanup if metadata or audit logging fails, plus `flask reconcile-uploads`).

## 3. Centralized Authorization & Immediate Revocation
- All document/share endpoints delegate to `services/authorization_service.py` with **zero cross-request caching**.
- `DELETE /api/shares/:id` (and `POST /api/shares/:id/revoke`) atomically transitions `status` from `ACTIVE` to `REVOKED` (using a MongoDB replica-set transaction where supported), emits `ACCESS_REVOKED`, and creates a recipient notification.
- During streaming, Flask re-checks live permission between 64 KiB GridFS chunks so mid-stream revocation halts remaining chunks where feasible.

## 4. Tamper-Evident Audit Chain & Honest Limitations
- Every event links via `sequence_number` and `event_hash = SHA256(canonical_event_data + previous_hash)`.
- No `PUT`/`PATCH`/`DELETE` routes exist on audit logs; application DB users in Atlas should be restricted from updating or deleting `audit_logs`.
- **Honest Limitations**:
  1. **Previously Downloaded Copies**: Revocation immediately denies all subsequent server-mediated requests, but cannot erase local files or screenshots already saved by an authorized recipient prior to revocation.
  2. **In-Flight TCP Buffers**: Bytes already written to the socket buffer before mid-stream revocation cannot be recalled.
  3. **Database Compromise**: A SHA-256 hash chain inside MongoDB detects tampering, **but cannot prevent an attacker with full MongoDB admin credentials from rewriting the entire chain**. Independent Ed25519 signed checkpoints (`AUDIT_SIGNING_PRIVATE_KEY` kept outside MongoDB) catch chain rewrites unless the external signing key is also compromised.
  4. **Download Completion**: `DOCUMENT_DOWNLOADED` attests that the server authorized and dispatched the stream, not that the client saved 100% of bytes if the network drops mid-transfer.
