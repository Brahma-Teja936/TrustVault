import hashlib
import json
import threading
import uuid
from flask import current_app, has_request_context, request
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.services.checkpoint_service import (
    load_private_key,
    load_public_key,
    sign_checkpoint,
    verify_checkpoint_signature,
)
from app.utils.validators import iso_utc, utc_now

GENESIS_HASH = "0" * 64

AUDIT_ACTIONS = frozenset(
    {
        "USER_REGISTERED",
        "USER_LOGIN",
        "USER_LOGOUT",
        "LOGIN_FAILURE",
        "DOCUMENT_UPLOADED",
        "DOCUMENT_VIEWED",
        "DOCUMENT_DOWNLOADED",
        "DOCUMENT_DELETED",
        "DOCUMENT_PERMANENTLY_DELETED",
        "DOCUMENT_RESTORE",
        "DOCUMENT_FAVOURITED",
        "DOCUMENT_UNFAVOURITED",
        "DOCUMENT_SHARED",
        "BULK_DOCUMENT_SHARED",
        "PERMISSION_CHANGED",
        "ACCESS_REVOKED",
        "BULK_ACCESS_REVOKED",
        "ACCESS_DENIED",
        "DOCUMENT_MARKED_SPAM",
        "DOCUMENT_RESTORED_FROM_SPAM",
        "SPAM_ITEM_REMOVED",
        "USER_REPORTED",
        "USER_REPORT_REVIEWED",
        "USER_REPORT_DISMISSED",
        "REPORTED_ACCOUNT_SUSPENDED",
        "USER_BLOCKED",
        "USER_UNBLOCKED",
        "PROFILE_UPDATED",
        "ACCOUNT_DELETED",
        "ACCOUNT_RECOVERY_ATTEMPT",
        "ACCOUNT_RESTORED",
        "ACCOUNT_PERMANENTLY_DELETED",
        "SECURITY_QUESTIONS_CONFIGURED",
        "SECURITY_QUESTIONS_UPDATED",
        "PASSWORD_CHANGE_ATTEMPTED",
        "PASSWORD_CHANGED",
        "PASSWORD_CHANGE_FAILED",
        "PASSWORD_RESET_FAILED",
        "PASSWORD_RESET_COMPLETED",
        "PASSWORD_RECOVERY_LOCKED",
        "AUDIT_LOG_VIEW",
        "AUDIT_INTEGRITY_CHECK",
        "ADMIN_ACTION",
        "ADMIN_PROVISIONED",
        "ADMIN_AUTH_EMAIL_VERIFIED",
        "ADMIN_AUTH_FAILURE",
        "ADMIN_SQ_CONFIGURED",
        "ADMIN_SQ_VERIFIED",
        "ADMIN_SQ_FAILURE",
        "ADMIN_SQ_UPDATED",
        "ADMIN_LOGIN",
        "ADMIN_LOGOUT",
        "ADMIN_INCIDENT_CREATED",
        "ADMIN_INCIDENT_UPDATED",
        "ADMIN_SETTINGS_UPDATED",
        "ADMIN_REPORT_ESCALATED",
        "DOCUMENT_LOCKED",
        "DOCUMENT_UNLOCKED",
        "DOCUMENT_PASSWORD_CREATED",
        "DOCUMENT_PASSWORD_CHANGED",
        "DOCUMENT_PASSWORD_REMOVED",
        "DOCUMENT_PASSWORD_RESET",
        "DOCUMENT_PASSWORD_VERIFIED",
        "DOCUMENT_PASSWORD_VERIFY_FAILED",
        "ARCHIVE_PASSWORD_CONFIGURED",
        "ARCHIVE_UNLOCK_SUCCESS",
        "ARCHIVE_UNLOCK_FAILED",
        "ARCHIVE_AUTO_LOCKED",
        "ARCHIVE_ACCESS_DENIED",
        "ARCHIVE_PASSWORD_RESET",
        "DOCUMENT_ARCHIVED",
        "DOCUMENT_RESTORED_FROM_ARCHIVE",
    }
)

FORBIDDEN_DETAIL_KEYS = frozenset(
    {
        "password",
        "password_hash",
        "current_password",
        "new_password",
        "confirm_password",
        "account_password",
        "document_password",
        "archive_password",
        "archive_password_hash",
        "archive_grant",
        "grant_token",
        "grant_token_hash",
        "answer",
        "predefined_answer",
        "custom_answer",
        "predefined_answer_hash",
        "custom_answer_hash",
        "a1_hash",
        "a2_hash",
        "auth_token",
        "answer_1",
        "answer_2",
        "confirm_answer_2",
        "recovery_token",
        "step_token",
        "reset_token",
        "recovery_reset_token_hash",
        "secret",
        "secret_key",
        "csrf_token",
        "session_id",
        "cookie",
        "authorization",
        "private_key",
    }
)

_audit_write_lock = threading.Lock()


def sanitize_details(details: dict | None) -> dict:
    """Strip sensitive keys recursively so secrets never enter audit logs."""
    if not isinstance(details, dict):
        return {}
    clean = {}
    for k, v in details.items():
        key_str = str(k)
        if key_str.lower() in FORBIDDEN_DETAIL_KEYS:
            continue
        if isinstance(v, dict):
            clean[key_str] = sanitize_details(v)
        elif isinstance(v, (str, int, float, bool)) or v is None:
            clean[key_str] = v
        elif isinstance(v, list):
            clean[key_str] = [str(item) if not isinstance(item, (str, int, float, bool)) else item for item in v]
        else:
            clean[key_str] = str(v)
    return clean


def canonical_event_data(event_doc: dict) -> str:
    """Build deterministic canonical JSON representation over all tamper-evident fields."""
    payload = {
        "sequence_number": event_doc["sequence_number"],
        "actor_id": event_doc["actor_id"],
        "action": event_doc["action"],
        "document_id": event_doc["document_id"],
        "target_user_id": event_doc["target_user_id"],
        "timestamp": event_doc["timestamp"],
        "outcome": event_doc["outcome"],
        "details": event_doc.get("details", {}),
        "previous_hash": event_doc["previous_hash"],
    }
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def compute_event_hash(event_doc: dict) -> str:
    """Compute SHA256(canonical_event_data + previous_hash)."""
    canonical = canonical_event_data(event_doc)
    material = canonical + str(event_doc["previous_hash"])
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def _get_signing_config():
    try:
        priv_raw = current_app.config.get("AUDIT_SIGNING_PRIVATE_KEY", "")
        pub_raw = current_app.config.get("AUDIT_SIGNING_PUBLIC_KEY", "")
        key_id = current_app.config.get("AUDIT_SIGNING_KEY_REFERENCE", "local-env-ed25519-v1")
        interval = int(current_app.config.get("AUDIT_CHECKPOINT_INTERVAL", 10))
    except RuntimeError:
        return None, None, "local-env-ed25519-v1", 0

    try:
        priv_key = load_private_key(priv_raw)
    except Exception:
        priv_key = None
    try:
        pub_key = load_public_key(pub_raw, private_key=priv_key)
    except Exception:
        pub_key = None
    return priv_key, pub_key, key_id, interval


def create_checkpoint(db, *, session=None) -> dict | None:
    priv_key, _, key_id, _ = _get_signing_config()
    if priv_key is None:
        return None

    latest = db.audit_logs.find_one({}, sort=[("sequence_number", -1)], session=session)
    if latest is None:
        return None

    seq = int(latest["sequence_number"])
    existing = db.audit_checkpoints.find_one({"sequence_number": seq}, session=session)
    if existing is not None:
        return existing

    signed_at = iso_utc(utc_now())
    head_hash = latest.get("event_hash") or latest.get("entry_hash")
    signature = sign_checkpoint(
        priv_key,
        sequence_number=seq,
        chain_head_hash=head_hash,
        signed_at=signed_at,
        signing_key_id=key_id,
    )
    cp_doc = {
        "sequence_number": seq,
        "chain_head_hash": head_hash,
        "signature": signature,
        "signed_at": signed_at,
        "signing_key_id": key_id,
    }
    res = db.audit_checkpoints.insert_one(cp_doc, session=session)
    cp_doc["_id"] = res.inserted_id
    return cp_doc


def record_event(
    db,
    *,
    action: str,
    outcome: str = "SUCCESS",
    actor_id=None,
    actor_role: str | None = None,
    document_id=None,
    target_user_id=None,
    request_id: str | None = None,
    details: dict | None = None,
    metadata: dict | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    event_id: str | None = None,
    session=None,
) -> dict:
    """Append a tamper-evident, hash-chained audit record to `audit_logs`."""
    if db is None:
        raise RuntimeError("Database is not initialized for audit logging.")
    if action not in AUDIT_ACTIONS:
        raise ValueError(f"Unsupported audit action: {action}")

    resolved_event_id = str(event_id) if event_id else str(uuid.uuid4())
    existing = db.audit_logs.find_one({"event_id": resolved_event_id}, session=session)
    if existing is not None:
        return existing

    raw_details = details if details is not None else metadata
    clean_details = sanitize_details(raw_details)
    actor_id_str = str(actor_id) if actor_id is not None else None
    doc_id_str = str(document_id) if document_id is not None else None
    target_id_str = str(target_user_id) if target_user_id is not None else None

    if ip_address is None and has_request_context():
        ip_address = request.headers.get("X-Forwarded-For", request.remote_addr or "")
        if "," in ip_address:
            ip_address = ip_address.split(",")[0].strip()
    if user_agent is None and has_request_context():
        user_agent = (request.headers.get("User-Agent") or "")[:256]

    priv_key, _, key_id, checkpoint_interval = _get_signing_config()

    with _audit_write_lock:
        max_attempts = 1 if session is not None else 5
        for attempt in range(max_attempts):
            existing = db.audit_logs.find_one({"event_id": resolved_event_id}, session=session)
            if existing is not None:
                return existing

            latest = db.audit_logs.find_one(
                {},
                sort=[("sequence_number", -1)],
                projection={"sequence_number": 1, "event_hash": 1, "entry_hash": 1},
                session=session,
            )
            if latest is None:
                next_seq = 1
                previous_hash = GENESIS_HASH
            else:
                next_seq = int(latest["sequence_number"]) + 1
                previous_hash = latest.get("event_hash") or latest.get("entry_hash")

            db.audit_counters.find_one_and_update(
                {"_id": "audit_seq"},
                {"$set": {"seq": next_seq}},
                upsert=True,
                return_document=ReturnDocument.AFTER,
                session=session,
            )

            event_doc = {
                "sequence_number": next_seq,
                "event_id": resolved_event_id,
                "actor_id": actor_id_str,
                "actor_role": actor_role,
                "action": action,
                "document_id": doc_id_str,
                "target_user_id": target_id_str,
                "timestamp": iso_utc(utc_now()),
                "request_id": request_id,
                "outcome": outcome,
                "ip_address": ip_address,
                "user_agent": user_agent,
                "details": clean_details,
                "previous_hash": previous_hash,
            }
            event_hash = compute_event_hash(event_doc)
            event_doc["event_hash"] = event_hash
            event_doc["entry_hash"] = event_hash

            try:
                result = db.audit_logs.insert_one(event_doc, session=session)
            except DuplicateKeyError:
                existing = db.audit_logs.find_one({"event_id": resolved_event_id}, session=session)
                if existing is not None:
                    return existing
                if attempt < max_attempts - 1:
                    continue
                raise

            event_doc["_id"] = result.inserted_id

            if priv_key is not None and checkpoint_interval > 0 and next_seq % checkpoint_interval == 0:
                signed_at = iso_utc(utc_now())
                sig = sign_checkpoint(
                    priv_key,
                    sequence_number=next_seq,
                    chain_head_hash=event_hash,
                    signed_at=signed_at,
                    signing_key_id=key_id,
                )
                db.audit_checkpoints.insert_one(
                    {
                        "sequence_number": next_seq,
                        "chain_head_hash": event_hash,
                        "signature": sig,
                        "signed_at": signed_at,
                        "signing_key_id": key_id,
                    },
                    session=session,
                )

            return event_doc


def verify_audit_chain(db) -> dict:
    """Verify sequence continuity, previous_hash linkage, event_hash digests, and checkpoints."""
    events = list(db.audit_logs.find().sort("sequence_number", 1))
    checkpoints = list(db.audit_checkpoints.find().sort("sequence_number", 1))
    _, pub_key, _, _ = _get_signing_config()

    errors = []
    events_by_seq = {}
    expected_prev = GENESIS_HASH
    expected_seq = 1

    for ev in events:
        seq = ev.get("sequence_number")
        if seq != expected_seq:
            errors.append(f"Sequence discontinuity: expected {expected_seq}, found {seq}.")
            expected_seq = seq + 1 if isinstance(seq, int) else expected_seq + 1
        else:
            expected_seq += 1

        if ev.get("previous_hash") != expected_prev:
            errors.append(f"Previous hash mismatch at sequence {seq}.")

        stored_hash = ev.get("event_hash") or ev.get("entry_hash")
        recomputed = compute_event_hash(ev)
        if stored_hash != recomputed:
            errors.append(f"Event hash mismatch (tampered record) at sequence {seq}.")

        expected_prev = stored_hash
        events_by_seq[seq] = ev

    checkpoints_verified = 0
    for cp in checkpoints:
        cp_seq = cp.get("sequence_number")
        cp_ok = True
        matching_ev = events_by_seq.get(cp_seq)
        if matching_ev is None:
            errors.append(f"Checkpoint at sequence {cp_seq} references a missing event.")
            cp_ok = False
        else:
            ev_hash = matching_ev.get("event_hash") or matching_ev.get("entry_hash")
            if ev_hash != cp.get("chain_head_hash"):
                errors.append(f"Checkpoint hash mismatch at sequence {cp_seq}.")
                cp_ok = False
        if pub_key is not None:
            if not verify_checkpoint_signature(pub_key, cp):
                errors.append(f"Invalid checkpoint signature at sequence {cp_seq}.")
                cp_ok = False
        if pub_key is not None and cp_ok:
            checkpoints_verified += 1

    head_hash = (
        (events[-1].get("event_hash") or events[-1].get("entry_hash"))
        if events
        else GENESIS_HASH
    )

    return {
        "valid": len(errors) == 0,
        "event_count": len(events),
        "latest_sequence": events[-1]["sequence_number"] if events else 0,
        "chain_head_hash": head_hash,
        "checkpoint_count": len(checkpoints),
        "checkpoints_verified": checkpoints_verified,
        "signature_verification_enabled": pub_key is not None,
        "errors": errors,
    }
