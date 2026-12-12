# TrustVault Core Workflows

## 1. Authentication Workflow
1. Client requests `GET /api/auth/csrf-token` (or receives token on login/me).
2. `POST /api/auth/register` validates input, rejects non-`USER` role attempts (`403`), hashes password with `bcrypt`, stores user, and appends `USER_REGISTERED`.
3. `POST /api/auth/login` (rate-limited `5/min`) verifies password, rejects disabled accounts (`403`), clears old session data, regenerates session ID, sets `HttpOnly` cookie, updates `last_login`, and appends `USER_LOGIN`.
4. `POST /api/auth/logout` logs `USER_LOGOUT` and deletes the server-side session.

## 2. GridFS Document Upload Workflow
1. Authenticate user (`@login_required`).
2. Validate filename, extension allowlist, MIME match, magic-byte/ZIP signature, and bounded size (`MAX_UPLOAD_SIZE`).
3. Compute SHA-256 checksum and insert `PENDING` metadata in `documents`.
4. Stream bytes into `GridFSBucket` (`fs.files` + `fs.chunks`) with a random generated filename.
5. Update `file_id` and `UPLOADED`, append `DOCUMENT_UPLOADED` audit event, then mark `AVAILABLE`. Any failure after GridFS write triggers compensating `GridFSBucket.delete(file_id)`.

## 3. Sharing Workflow
1. Authenticate owner; verify `can_manage_document` (`403` for recipients, `404` for outsiders).
2. Validate registered active recipient (cannot share with self) and `VIEW`/`DOWNLOAD` permission.
3. Update active share in place (recording `PERMISSION_CHANGED`) or insert new `ACTIVE` share (recording `DOCUMENT_SHARED`), and insert recipient notification in `notifications`.

## 4. Immediate Revocation Workflow
1. Owner calls `DELETE /api/shares/:id` (or `POST /api/shares/:id/revoke`).
2. `can_revoke_share` verifies authority; `find_one_and_update` atomically flips `ACTIVE` -> `REVOKED` with `revoked_at` and `revoked_by`, logs `ACCESS_REVOKED`, and creates a recipient notification (wrapped in a MongoDB transaction on replica sets).
3. Every subsequent `/view`, `/download`, metadata, and `/shares/received` check queries live MongoDB and returns `404` immediately; active chunked streams re-check permission between chunks.

## 5. Soft Deletion, Restoration & Account Deletion Workflows
1. Soft delete (`DELETE /api/documents/<id>`) sets `deleted_at`, preserves GridFS files, moves the document into **Deleted Documents**, and immediately revokes all active shares.
2. Restoration (`POST /api/documents/<id>/restore`) by owner or `ADMIN` returns the document strictly with **PRIVATE** access (`share_count: 0`; prior recipients never regain access automatically). Permanent deletion (`DELETE /api/documents/<id>/permanent`) purges GridFS `fs.files`/`fs.chunks` and metadata while preserving `audit_logs`.
3. Self-service account deletion initiates `POST /api/users/account/delete/challenge` to determine server-side verification (`security_questions` when v2 configured, `password` when unconfigured, `409` block on legacy/partial records), atomically consumes the single-use `ACCOUNT_DELETION` challenge, deactivates `users` + bumps `session_version`, revokes active shares, purges owned GridFS binaries, and logs `ACCOUNT_DELETED`.

## 6. Audit Chain Verification Workflow
1. `GET /api/audit-logs/verify` reads all `audit_logs` sorted by `sequence_number`.
2. Verifies contiguous `1..N` numbering, `previous_hash` chain linkage, recomputed `SHA256(canonical_event_data + previous_hash)`, and Ed25519 signatures on any `audit_checkpoints` (accurately reporting `signature_verification_enabled: false` and `checkpoints_verified: 0` when public signing key config is absent; startup `create_app` rejects mismatched configured keypairs).
3. Logs `AUDIT_INTEGRITY_CHECK` and returns `{ valid, event_count, checkpoints_verified, signature_verification_enabled, errors }`.
