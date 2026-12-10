# TrustVault MongoDB Database Schema (`trustvault`)

## 1. `users`
- `_id`: ObjectId
- `full_name` (`name` alias): string
- `email`: string (unique index `uq_users_email`)
- `password_hash`: string (bcrypt)
- `phone`, `country`, `state`: strings
- `profile_image_id`: ObjectId | null
- `role`: `"USER"` | `"ADMIN"`
- `is_active`: boolean
- `created_at`, `updated_at`, `last_login`: UTC datetimes

## 2. `documents`
- `_id`: ObjectId
- `owner_id`: ObjectId (`users._id`)
- `filename`: string (random generated GridFS identifier)
- `original_filename`: string (sanitized display name)
- `file_id`: ObjectId (`fs.files._id`, unique partial index `uq_docs_file_id`)
- `file_extension`: string
- `content_type`: string
- `file_size`: integer (bytes)
- `checksum_sha256`: string (64-char hex)
- `description`: string
- `upload_status`: `"PENDING"` | `"UPLOADED"` | `"AVAILABLE"` | `"FAILED"`
- `created_at`, `updated_at`, `deleted_at`: UTC datetimes / null

## 3. `shares`
- `_id`: ObjectId
- `document_id`: ObjectId (`documents._id`)
- `owner_id`: ObjectId (`users._id`)
- `recipient_id`: ObjectId (`users._id`)
- `permission`: `"VIEW"` | `"DOWNLOAD"`
- `status`: `"ACTIVE"` | `"REVOKED"`
- `created_at`, `updated_at`, `revoked_at`, `revoked_by`: UTC datetimes / ObjectId / null
- Indexes: unique partial index `uq_active_share_doc_recipient` on `(document_id, recipient_id)` where `status == "ACTIVE"`; lookup indexes on `(recipient_id, status)` and `(owner_id, created_at)`.

## 4. `audit_logs`
- `_id`: ObjectId
- `sequence_number`: integer (unique index `uq_audit_seq`)
- `event_id`: string UUID (unique index `uq_audit_event_id`)
- `actor_id`, `actor_role`, `action`, `document_id`, `target_user_id`, `timestamp`, `request_id`, `outcome`, `ip_address`, `user_agent`, `details`
- `previous_hash`: 64-char hex (`"0"*64` for genesis)
- `event_hash` (`entry_hash` alias): `SHA256(canonical_event_data + previous_hash)`

## 5. `audit_checkpoints` & `audit_counters`
- `audit_checkpoints`: `_id`, `sequence_number` (unique), `chain_head_hash`, `signature` (Ed25519), `signed_at`, `signing_key_id`.
- `audit_counters`: `_id: "audit_seq"`, `seq`.

## 6. `notifications`
- `_id`, `recipient_id`, `type`, `message`, `related_document_id`, `is_read`, `created_at` (indexed by `(recipient_id, created_at)`).

## 7. GridFS (`fs.files` & `fs.chunks`) & `sessions`
- Managed automatically by PyMongo `GridFSBucket(db, bucket_name="fs")` and `Flask-Session`.
