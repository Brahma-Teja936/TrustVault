# TrustVault API Documentation

Base URL: `/api` (JSON responses follow `{ "success": true|false, "message": "...", "data": ... }` with top-level keys for frontend compatibility).
State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) require session cookies (`withCredentials: true`) and header `X-CSRFToken` obtained from `GET /api/auth/csrf-token` (also returned on `/login` and `/me`).

## Health
- `GET /api/health` — Returns service, MongoDB ping status (`connected`), and `storage: "gridfs"`.

## Authentication
- `GET /api/auth/csrf-token` — Issues a session-bound CSRF token.
- `POST /api/auth/register` — Body: `{ full_name, email, password }`. Always creates `USER` role (`201`).
- `POST /api/auth/login` — Body: `{ email, password }`. Regenerates session ID, sets `HttpOnly` cookie, returns `{ user, csrf_token }`.
- `POST /api/auth/logout` — Invalidates server-side session (`200`).
- `GET /api/auth/me` — Returns current authenticated active user + fresh `csrf_token`.
- `GET /api/auth/security-questions/predefined` — Returns the fixed list of 10 predefined security questions.
- `GET /api/auth/security-questions/status` — Returns sanitized configuration & legacy-migration status (`never` answer hashes).
- `POST /api/auth/security-questions/setup` — Configures 1 predefined question (`q1`–`q10`) + 1 custom question with bcrypt-hashed answers.
- `POST /api/auth/security-questions/verify-manage` — Verifies current password + both existing answers before unlocking updates (subject to 3-strike / 15-minute account-level verification lockout).
- `PUT /api/auth/security-questions` (alias `POST /api/auth/security-questions/update`) — Updates predefined/custom security questions and hashes.
- `POST /api/auth/change-password/verify-password` — Step 1 verification of current password (subject to 3-strike / 15-minute account-level verification lockout).
- `POST /api/auth/change-password/verify-answers` (alias `POST /api/auth/verify-answers`) — Step 2 verification of both configured security answers (subject to 3-strike / 15-minute account-level verification lockout).
- `POST /api/auth/change-password` — Verifies current password + both security answers, updates password, and invalidates all active sessions (`session_version`).
- `POST /api/auth/forgot-password` — Identifies eligible accounts without leaking unknown emails and returns configured question prompts (enforcing active 15-min lockout).
- `POST /api/auth/forgot-password/verify` — Verifies both answers (max 3 consecutive failures -> 15-min lockout) and issues a single-use reset token.
- `POST /api/auth/reset-password` — Resets password, consumes recovery token, invalidates all active sessions, audits, and notifies.
- `POST /api/auth/bootstrap-admin` — Body: `{ full_name, email, password, bootstrap_secret }`.

## Documents (GridFS)
- `POST /api/documents/upload` — `multipart/form-data` with `file` (and optional `description`). Allowed: `.pdf`, `.doc`, `.docx`, `.txt`, `.png`, `.jpg`, `.jpeg`.
- `GET /api/documents` — List documents owned by the authenticated user.
- `GET /api/documents/shared-with-me` — List active documents shared with the user.
- `GET /api/documents/deleted` — Owner-scoped (or `ADMIN`) list of soft-deleted documents.
- `GET /api/documents/<document_id>` — Authorized metadata (`404` if unauthorized/missing).
- `GET /api/documents/<document_id>/view` — Streams file inline (or safe plain-text preview for `.doc`/`.docx`).
- `GET /api/documents/<document_id>/download` — Streams attachment (`OWNER` or `DOWNLOAD` only; `403` for `VIEW` recipients).
- `DELETE /api/documents/<document_id>` — Owner-only soft deletion (keeps GridFS file intact, moves to Deleted Documents, immediately revokes all active shares, logs `DOCUMENT_DELETED` & `ACCESS_REVOKED`).
- `POST /api/documents/<document_id>/restore` — Owner or `ADMIN` restoration; returns document strictly as `PRIVATE` (`share_count: 0`, all prior shares invalidated) and logs `DOCUMENT_RESTORE` + `PERMISSION_CHANGED`.
- `DELETE /api/documents/<document_id>/permanent` — Owner or `ADMIN` permanent deletion (removes GridFS file + chunks and document metadata while preserving tamper-evident `audit_logs`).

## Sharing & Immediate Revocation
- `POST /api/shares` — Body: `{ document_id, recipient_email, permission: "VIEW"|"DOWNLOAD" }`.
- `POST /api/shares/bulk` (alias `POST /api/documents/<document_id>/share/bulk`) — Body: `{ document_id?, recipients: [{ email, permission }], default_permission? }`. Shares with multiple registered colleagues simultaneously (`201`, `207` on partial failure).
- `POST /api/documents/<document_id>/share` — Alias accepting `{ email | recipient_email, permission }`.
- `GET /api/shares/sent` — Shares created by the authenticated owner.
- `GET /api/shares/received` — Active shares received by the authenticated user.
- `GET /api/documents/<document_id>/shares?include_revoked=true|false` — Owner-only share list for a document.
- `PATCH /api/shares/<share_id>/permission` (alias `PATCH /api/shares/<share_id>`) — Body: `{ permission }`. Owner-only.
- `DELETE /api/shares/<share_id>` (alias `POST /api/shares/<share_id>/revoke`) — Immediately marks share `REVOKED`, logs `ACCESS_REVOKED`, and creates a recipient notification.
- `POST /api/shares/bulk-revoke` (alias `POST /api/documents/<document_id>/shares/bulk-revoke`) — Body: `{ share_ids: [...] }`. Immediately revokes multiple shares together.

## Favourites
- `GET /api/favourites` — Returns the authenticated user's accessible favourites (live authorization re-checked; revoked/deleted entries hidden).
- `POST /api/favourites` (alias `POST /api/documents/<document_id>/favourite`) — Marks an accessible document as favourite (`409` on duplicate).
- `DELETE /api/favourites/<target_id>` (alias `DELETE /api/documents/<document_id>/favourite`) — Removes own favourite (`404` on IDOR/missing).

## Audit Logs
- `GET /api/audit-logs` (alias `GET /api/audit`) — Scoped to user's own actions and owned documents (`ADMIN` sees all).
- `GET /api/audit/documents/<document_id>` — Owner or `ADMIN` audit trail for a specific document.
- `GET /api/audit-logs/verify` (alias `GET /api/audit/verify`) — Read-only SHA-256 chain & checkpoint signature verification.
- `POST /api/audit/checkpoints` — `ADMIN`-only manual signed checkpoint creation.

## Profile & Notifications
- `GET /api/users/profile` — Current user's profile.
- `PATCH /api/users/profile` — Updates `{ full_name, phone, country, state }`. Protected fields (`role`, `is_active`) return `403`.
- `GET /api/users/search?email=...` — Active colleague lookup (`>= 3` chars).
- `GET|POST /api/users/account/delete/challenge` — Issues a single-use short-lived `ACCOUNT_DELETION` challenge and server-determined `verification_method` (`"security_questions"` + question prompts when configured, `"password"` when unconfigured, or `409` block if legacy/incomplete SQ needs recovery).
- `POST /api/users/account/delete/cancel` — Clears/invalidates any pending `ACCOUNT_DELETION` challenge for the authenticated user.
- `POST /api/users/account/delete` (alias `DELETE /api/users/account`) — Body: `{ challenge_id?, confirm_deletion: true, predefined_answer?, custom_answer?, password? }`. Enforces DB-determined verification policy, atomically consumes single-use challenge, deactivates user + bumps `session_version`, revokes active shares, purges owned GridFS binaries, clears current session, and preserves immutable `audit_logs` with `ACCOUNT_DELETED`.
- `GET /api/notifications` — Current user's persisted notifications + `unread_count`.
- `PATCH /api/notifications/<notification_id>/read` — Marks own notification as read (`404` on IDOR).
- `PATCH /api/notifications/<notification_id>/unread` — Marks own notification as unread (`404` on IDOR).
- `PATCH /api/notifications/read-all` — Marks all of the authenticated user's notifications as read.
- `DELETE /api/notifications/<notification_id>` — Deletes a single notification owned by the user (strictly isolated from `audit_logs`).
- `POST /api/notifications/bulk-delete` — Body: `{ notification_ids: [...] }`. Deletes selected user-owned notifications (max 100, never alters `audit_logs`).
- `DELETE /api/notifications/read` — Clears all read notifications owned by the user.
- `DELETE /api/notifications` — Deletes all notifications owned by the user (permanent `audit_logs` remain untouched).

## Administration (`ADMIN` only)
- `GET /api/admin/users` — Lists all accounts (no `password_hash`).
- `PATCH /api/admin/users/<user_id>/status` — Body: `{ is_active: true|false }`.
- `GET /api/admin/audit` — Global audit log + integrity verification report.
