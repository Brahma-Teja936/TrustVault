# TrustVault Threat Model (`THREATS.md`)

## 1. System Overview

TrustVault is a confidential document-sharing web application built as a Flask 3 modular monolith with a React + Vite + Tailwind CSS frontend, MongoDB Atlas for metadata/sessions/audit trails, and a private Amazon S3 bucket for encrypted document binaries. All authorization, revocation, document streaming, and audit integrity enforcement occur strictly on the Flask backend.

---

## 2. Assets Being Protected

| Asset | Sensitivity | Storage Location |
|---|---|---|
| Confidential document binaries | Critical | Private Amazon S3 bucket (SSE-AES256) |
| Document metadata & S3 keys (`s3_key`) | High | MongoDB Atlas (`documents`) |
| Sharing permissions (`ACTIVE` / `REVOKED`) | High | MongoDB Atlas (`shares`) |
| User credentials (`bcrypt` hashes) | Critical | MongoDB Atlas (`users`) |
| Server-side session records & `SECRET_KEY` | Critical | MongoDB Atlas (`sessions`) & host env |
| Tamper-evident audit logs & checkpoints | High | MongoDB Atlas (`audit_logs`, `audit_checkpoints`) |
| Ed25519 audit checkpoint signing key | Critical | Independent host env (`AUDIT_SIGNING_PRIVATE_KEY`), outside MongoDB |
| AWS IAM credentials | Critical | Host environment secrets |

---

## 3. Trust Boundaries

1. **Browser / React SPA <-> Flask API (Untrusted -> Trusted)**: Everything arriving from the browser (JSON payloads, query parameters, `document_id`, `share_id`, cookies, filenames, MIME headers) is untrusted.
2. **Flask API <-> MongoDB Atlas**: Authenticated TLS connection over `MONGO_URI`. Application DB user should have `insert`/`find` only on `audit_logs` (no `update`/`delete`).
3. **Flask API <-> Amazon S3**: Authenticated TLS connection using least-privilege IAM credentials scoped to one private bucket. End users never cross this boundary directly.
4. **Application DB <-> Audit Signing Key**: The Ed25519 signing key is stored exclusively in runtime environment variables, never in MongoDB.

---

## 4. User Roles

- **Unauthenticated Visitor**: Can request `/api/health`, `/api/auth/csrf-token`, `/api/auth/register`, `/api/auth/login`, and guarded `/api/auth/bootstrap-admin`.
- **USER (Standard)**: Can upload private documents, view/download/share/revoke/delete documents they own, view/download documents actively shared with them per permission (`VIEW` vs `DOWNLOAD`), and inspect audit logs scoped to themselves and their owned documents.
- **ADMIN (Administrator)**: Bootstrapped via `ADMIN_BOOTSTRAP_SECRET`. Can list users, activate/disable user accounts, view global audit logs, trigger signed audit checkpoints, and revoke/delete under administrative policy. **Admins are NOT automatically granted read/download access to other users' confidential document contents.**

---

## 5. Security Assumptions

- Production traffic runs exclusively over HTTPS (`SESSION_COOKIE_SECURE=true`, HSTS via `Flask-Talisman`, `ProxyFix`).
- Hosting environment secrets (`SECRET_KEY`, `MONGO_URI`, AWS IAM keys, `AUDIT_SIGNING_PRIVATE_KEY`, `ADMIN_BOOTSTRAP_SECRET`) are kept confidential.
- MongoDB Atlas runs as a replica set supporting multi-document transactions for atomic revocation + audit writes.
- The Amazon S3 bucket has Block Public Access enabled on all 4 settings and no bucket policies granting public or cross-account access.

---

## 6. Threat Actors

- **Unauthenticated External Attacker**: Attempts brute-force login, credential stuffing, CSRF, XSS, malicious uploads, or IDOR probing.
- **Malicious Registered User (`David`)**: Authenticated colleague with no share on target documents attempting IDOR, role escalation, or metadata enumeration.
- **Privileged-Abuse Recipient (`Bob` / `Charlie`)**: Holds `VIEW` or `DOWNLOAD` permission and attempts to bypass `VIEW` download restrictions, upgrade their own permission, or retain access after revocation.
- **Compromised / Rogue Administrator**: Attempts silent content exfiltration or audit log manipulation.
- **Infrastructure / Database Attacker**: Gains direct read/write access to MongoDB or AWS credentials.

---

## 7. Attack Surfaces

- Auth endpoints (`/api/auth/*`): brute force, NoSQL injection, session fixation, CSRF, role self-assignment.
- Upload endpoint (`/api/documents/upload`): oversized payloads, polyglots/executables, MIME spoofing, path traversal, partial S3/DB failures.
- Document & sharing endpoints (`/api/documents/*`, `/api/shares/*`): IDOR, permission tampering, stale URL/ID reuse after revocation, race conditions during revocation.
- Audit endpoints (`/api/audit/*`, `/api/admin/*`): log tampering, sequence gaps, chain truncation, IDOR across other users' logs.
- S3 bucket & MongoDB cluster: direct object URL access, presigned URL leakage, DB compromise.

---

## 8. STRIDE Threat Scenarios, Impact, Mitigations, and Residual Risks

| Category | Threat Scenario | Attack Impact | Implemented Mitigations | Residual Risk |
|---|---|---|---|---|
| **Broken Access Control / IDOR** | Attacker (`David`) or `Bob` guesses/reuses `document_id` or `share_id` to view, download, share, or read audit logs. | Unauthorized disclosure of confidential documents or audit trails. | Centralized `app/authorization/service.py` enforces live MongoDB checks on every request; unauthorized non-recipients receive consistent `404` (non-enumeration); `VIEW` attempting `/download` receives `403`. | Bugs in future routes if a developer forgets to call the centralized authorization service (mitigated by code review and G1/G3/G4 tests). |
| **Privilege Escalation** | User passes `role: "ADMIN"` on `/register` or tries to `PATCH` `/api/auth/me` or `/api/shares/<id>` to upgrade `VIEW` to `DOWNLOAD`. | Full admin takeover or unauthorized file download. | Public `/register` rejects non-`USER` role (`403`) and hardcodes `USER`; `/auth/me` is `GET`-only; `can_update_share` restricts share changes to the document owner. | Compromise of `ADMIN_BOOTSTRAP_SECRET` would allow creating an admin account. |
| **Unauthorized Sharing** | Recipient attempts to re-share a document or spoof `owner_id` in `/share` JSON payload. | Unintended proliferation of confidential documents. | `owner_id` from request payload is ignored; `can_share_document` verifies live `doc.owner_id == g.current_user._id`. | An authorized `DOWNLOAD` recipient could redistribute a file out-of-band after downloading it. |
| **Revocation Bypass & Concurrency** | Recipient retains open viewer URL/ID or fires concurrent requests while owner revokes access. | Continued access after owner believes access was cut off. | Every `/view`, `/download`, metadata, and `/shared-with-me` request re-queries `shares` (`status == "ACTIVE"`). `revoke_share` uses atomic `find_one_and_update` + MongoDB transaction where supported. | Requests already authorized and actively streaming bytes from S3 before revocation commits may finish their in-flight stream; subsequent requests are immediately denied (`404`). |
| **Previously Downloaded Documents** | Recipient with `DOWNLOAD` (or `VIEW` taking screenshots/photos) keeps a local copy after revocation. | Data remains on recipient's local device. | TrustVault enforces server-side denial for all subsequent requests after revocation. | **Fundamental physical/DRM limitation**: Software cannot erase files already downloaded or screenshots captured before revocation. |
| **Direct S3 Access / Presigned URL Leakage** | Attacker tries to access S3 object directly or reuse a leaked presigned URL. | Bypass of backend authorization and revocation. | S3 bucket blocks all public access; object keys are random UUID/hex tokens; presigned URLs are **never** generated or exposed; Flask streams every read. | Compromise of AWS IAM credentials would allow out-of-band S3 reads. |
| **Session Theft & Fixation** | Attacker steals cookie via XSS, reuses pre-login `sid`, or continues using a disabled user's session. | Account impersonation. | `HttpOnly`, `Secure` (prod), `SameSite`, server-side session storage, `session_interface.regenerate(session)` on login, `logout` deletes server-side session, per-request `is_active` check clears disabled sessions. | Host/browser compromise or network-level compromise if TLS were misconfigured. |
| **CSRF** | Malicious third-party site triggers state-changing POST/PATCH/DELETE using user's cookie. | Unauthorized sharing, revocation, or deletion. | `Flask-WTF` `CSRFProtect` validates session-bound `X-CSRFToken`; middleware rejects mismatched `Origin` headers on mutating requests; `SameSite` cookie policy. | Misconfigured `FRONTEND_ORIGIN` wildcard (blocked at startup by `create_app`). |
| **XSS** | Malicious HTML/SVG upload or script in filename/profile executed in browser. | Session/CSRF token misuse inside browser context. | `.html`, `.svg`, `.js`, and executables are excluded from upload allowlist; `sanitize_filename` strips `<`, `>`, quotes; `X-Content-Type-Options: nosniff`; `X-Frame-Options: DENY`; React auto-escapes rendered strings. | Future unsafe `dangerouslySetInnerHTML` usage in React would reintroduce DOM XSS. |
| **Brute-Force Attacks** | Automated credential guessing against `/api/auth/login` or `/register`. | Account compromise. | `Flask-Limiter` restricts `/login` (`5/min`) and `/register` (`10/min`); strong password policy; `bcrypt` slow hashing; constant-time dummy check for unknown emails. | Distributed botnets across many IPs can bypass per-IP limits (mitigable via WAF/CAPTCHA or account lockout if needed). |
| **File Upload Attacks** | Uploading oversized files, malware disguised as `.pdf`, spoofed `Content-Type`, or `../../` path traversal. | Denial of service, storage exhaustion, or parser exploitation. | Bounded chunked read (`MAX_UPLOAD_SIZE`), extension allowlist, MIME match, magic-byte/ZIP XML signature verification, path traversal rejection, and rollback/reconciliation for partial failures. | Sophisticated polyglot PDFs/Office macros targeting client viewers remain a client-side risk. |
| **NoSQL Injection** | Passing `{"$ne": ""}` or regex operators in JSON/query inputs. | Authentication bypass or data extraction. | `require_json_dict` + strict `isinstance(..., str)` validation on all inputs; `parse_object_id` validates 24-char ObjectIds; `/users/search` escapes queries via `re.escape`. | Any future raw query forwarding unvalidated dicts into `find()`. |
| **Audit Tampering & Event Omission** | Attacker modifies/deletes audit rows, truncates log history, or views a document without generating an audit log. | Repudiation or hidden unauthorized access. | No edit/delete endpoints; SHA-256 hash chain (`previous_hash`, `sequence_number`); atomic counter + lock; Ed25519 signed checkpoints with external key; document streaming aborts (`500`) if audit write fails; `DOCUMENT_DOWNLOAD` records `stream_dispatched`. | **Honest limitation**: A hash chain stored only in MongoDB cannot by itself stop an attacker who gains full MongoDB admin access and rewrites the chain; signed checkpoints mitigate undetected rewrites *only* as long as `AUDIT_SIGNING_PRIVATE_KEY` remains outside MongoDB. Additionally, `DOCUMENT_DOWNLOAD` proves the server started streaming, not that the client saved 100% of bytes. |
| **Database / AWS Credential Compromise** | Attacker obtains `MONGO_URI` or AWS IAM keys. | Bulk metadata/audit access or direct S3 object reads. | Least-privilege MongoDB user (restrict `audit_logs` to insert/read in Atlas custom role), least-privilege S3 IAM policy scoped to one bucket, secrets kept in host env vars (never committed). | Full compromise of both Atlas admin credentials and AWS IAM credentials bypasses application controls; S3 SSE-KMS + bucket access logging provide secondary defense/detection. |
| **Insider Threats (Admin Abuse)** | Malicious admin tries to read confidential documents or disable users silently. | Confidential data leak or sabotage. | `ADMIN` role does **not** grant `/view` or `/download` access to other users' documents; all admin actions (`ADMIN_ACTION`, `AUDIT_LOG_VIEW`, admin `DOCUMENT_REVOKE`/`DELETE`) are attributed to the admin and hash-chained. | A rogue host-level operator with access to AWS keys and MongoDB could access underlying storage out-of-band. |

---

## 9. Security Testing Evidence

All 5 mandatory security gates (G1–G5) and additional hardening checks were implemented and verified via automated Pytest integration tests (`backend/tests/`):

- **Latest Test Run**: `pytest --cov=app --cov-report=term-missing -v` -> **31 passed in 26.12s** (0 warnings, **80% total backend statement coverage**).
- **Test Suites**:
  - [test_auth.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_auth.py): Password hashing, role escalation block (`403`), NoSQL injection block (`400`), CSRF enforcement, session ID regeneration on login, logout cookie replay rejection, active session invalidation on disabled accounts, `429` rate limiting, admin bootstrap, CORS & security headers.
  - [test_documents.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_documents.py): Private S3 bucket check, unpredictable keys + SSE-AES256, malicious extension/MIME/magic-byte/path-traversal/oversize rejection, partial-failure S3 rollback & reconciliation, mandatory audit failure blocking streaming (`500`), malformed IDs, unauthorized `404`, soft delete.
  - [test_sharing.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_sharing.py): G1/G3/G4 (`VIEW` vs `DOWNLOAD`, query tamper resistance, Bob cannot upgrade permission, David `404` non-enumeration, spoofed `owner_id` ignored, duplicate active share prevention, regex-safe colleague search).
  - [test_revocation.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_revocation.py): G2 immediate denial across old URLs/IDs for `VIEW` and `DOWNLOAD`, admin revocation attribution, multi-threaded concurrent access vs revocation ordering + unbroken audit chain.
  - [test_audit_and_admin.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_audit_and_admin.py): G5 tamper detection (modified event, deleted event, forged Ed25519 checkpoint signature), concurrent audit writes, idempotency, append-only enforcement (`404`/`405`), IDOR scoping, admin document-content isolation.
  - [test_security_review.py](file:///D:/TEJA/project/TRUSTVAULT/backend/tests/test_security_review.py): Disabled user blocked from previously shared doc, XSS filename sanitization + `nosniff`, role modification blocked on `/auth/me`, production `Secure` + `HttpOnly` + `SameSite=None` + HSTS + cross-origin `Origin` check + safe `500` handler.
- **Test Environment Note**: Automated suite ran against `mongomock` and isolated `moto` S3 because live `TEST_MONGO_URI` and AWS credentials were not configured locally.
