import hashlib
import json
import threading
import uuid
from flask import current_app
from pymongo import ReturnDocument

from app.audit.checkpoints import (
    load_private_key,
    load_public_key,
    sign_checkpoint,
    verify_checkpoint_signature,
)
from app.utils.validators import iso_utc, utc_now

GENESIS_HASH = "0" * 64

AUDIT_ACTIONS = frozenset(
    {
        "REGISTER",
        "LOGIN_SUCCESS",
        "LOGIN_FAILURE",
        "LOGOUT",
        "DOCUMENT_UPLOAD",
        "DOCUMENT_VIEW",
        "DOCUMENT_DOWNLOAD",
        "DOCUMENT_SHARE",
        "DOCUMENT_REVOKE",
        "DOCUMENT_DELETE",
        "AUDIT_LOG_VIEW",
        "AUDIT_INTEGRITY_CHECK",
        "ADMIN_ACTION",
    }
)

FORBIDDEN_METADATA_KEYS = frozenset(
    {
        "password",
        "password_hash",
        "secret",
        "secret_key",
        "csrf_token",
        "session_id",
        "cookie",
        "authorization",
        "aws_secret_access_key",
        "private_key",
    }
)

_audit_write_lock = threading.Lock()


def sanitize_metadata(metadata: dict | None) -> dict:
    """Remove sensitive keys recursively so credentials/secrets never enter audit logs."""
    if not isinstance(metadata, dict):
        return {}
    clean = {}
    for k, v in metadata.items():
        key_str = str(k)
        if key_str.lower() in FORBIDDEN_METADATA_KEYS:
            continue
        if isinstance(v, dict):
            clean[key_str] = sanitize_metadata(v)
        elif isinstance(v, (str, int, float, bool)) or v is None:
            clean[key_str] = v
        elif isinstance(v, list):
            clean[key_str] = [str(item) if not isinstance(item, (str, int, float, bool)) else item for item in v]
        else:
            clean[key_str] = str(v)
    return clean


def canonical_event_payload(event_doc: dict) -> str:
    """Build deterministic canonical JSON representation for SHA-256 hash chaining."""
    payload = {
        "sequence_number": event_doc["sequence_number"],
        "event_id": event_doc["event_id"],
        "actor_id": event_doc["actor_id"],
        "actor_role": event_doc["actor_role"],
        "action": event_doc["action"],
        "document_id": event_doc["document_id"],
        "target_user_id": event_doc["target_user_id"],
        "timestamp": event_doc["timestamp"],
        "request_id": event_doc["request_id"],
        "outcome": event_doc["outcome"],
        "metadata": event_doc["metadata"],
        "previous_hash": event_doc["previous_hash"],
    }
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def compute_entry_hash(event_doc: dict) -> str:
    """Compute SHA-256 over the canonical event payload (which includes previous_hash)."""
    canonical = canonical_event_payload(event_doc)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _get_signing_config():
    """Read independent signing key material from Flask config/env (never stored in MongoDB)."""
    try:
        priv_raw = current_app.config.get("AUDIT_SIGNING_PRIVATE_KEY", "")
        pub_raw = current_app.config.get("AUDIT_SIGNING_PUBLIC_KEY", "")
        key_id = current_app.config.get("AUDIT_SIGNING_KEY_REFERENCE", "local-env-ed25519-v1")
        interval = int(current_app.config.get("AUDIT_CHECKPOINT_INTERVAL", 10))
    except RuntimeError:
        return None, None, "local-env-ed25519-v1", 0

    priv_key = load_private_key(priv_raw)
    pub_key = load_public_key(pub_raw, private_key=priv_key)
    return priv_key, pub_key, key_id, interval


def create_checkpoint(db, *, session=None) -> dict | None:
    """Create a signed audit checkpoint for the current chain head using external signing key."""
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
    head_hash = latest["entry_hash"]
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
    metadata: dict | None = None,
    event_id: str | None = None,
    session=None,
) -> dict:
    """
    Append a tamper-evident audit event to `audit_logs`.

    Uses a process-level lock plus an atomic counter update so sequence numbers
    and previous_hash links remain contiguous and valid under concurrent writes.
    """
    if db is None:
        raise RuntimeError("Database is not initialized for audit logging.")
    if action not in AUDIT_ACTIONS:
        raise ValueError(f"Unsupported audit action: {action}")

    resolved_event_id = str(event_id) if event_id else str(uuid.uuid4())

    existing = db.audit_logs.find_one({"event_id": resolved_event_id}, session=session)
    if existing is not None:
        return existing

    clean_meta = sanitize_metadata(metadata)
    actor_id_str = str(actor_id) if actor_id is not None else None
    doc_id_str = str(document_id) if document_id is not None else None
    target_id_str = str(target_user_id) if target_user_id is not None else None

    priv_key, _, key_id, checkpoint_interval = _get_signing_config()

    with _audit_write_lock:
        existing = db.audit_logs.find_one({"event_id": resolved_event_id}, session=session)
        if existing is not None:
            return existing

        latest = db.audit_logs.find_one(
            {},
            sort=[("sequence_number", -1)],
            projection={"sequence_number": 1, "entry_hash": 1},
            session=session,
        )
        if latest is None:
            next_seq = 1
            previous_hash = GENESIS_HASH
        else:
            next_seq = int(latest["sequence_number"]) + 1
            previous_hash = latest["entry_hash"]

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
            "metadata": clean_meta,
            "previous_hash": previous_hash,
        }
        event_doc["entry_hash"] = compute_entry_hash(event_doc)

        result = db.audit_logs.insert_one(event_doc, session=session)
        event_doc["_id"] = result.inserted_id

        # Automatically create a signed checkpoint every N events when key is configured
        if priv_key is not None and checkpoint_interval > 0 and next_seq % checkpoint_interval == 0:
            signed_at = iso_utc(utc_now())
            sig = sign_checkpoint(
                priv_key,
                sequence_number=next_seq,
                chain_head_hash=event_doc["entry_hash"],
                signed_at=signed_at,
                signing_key_id=key_id,
            )
            db.audit_checkpoints.insert_one(
                {
                    "sequence_number": next_seq,
                    "chain_head_hash": event_doc["entry_hash"],
                    "signature": sig,
                    "signed_at": signed_at,
                    "signing_key_id": key_id,
                },
                session=session,
            )

        return event_doc


def verify_audit_chain(db) -> dict:
    """
    Verify sequence continuity, previous_hash linkage, entry_hash digests,
    and signed checkpoint integrity across the entire audit_logs collection.
    """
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

        recomputed = compute_entry_hash(ev)
        if ev.get("entry_hash") != recomputed:
            errors.append(f"Entry hash mismatch (tampered record) at sequence {seq}.")

        expected_prev = ev.get("entry_hash")
        events_by_seq[seq] = ev

    checkpoints_verified = 0
    for cp in checkpoints:
        cp_seq = cp.get("sequence_number")
        cp_ok = True
        matching_ev = events_by_seq.get(cp_seq)
        if matching_ev is None:
            errors.append(f"Checkpoint at sequence {cp_seq} references a missing event.")
            cp_ok = False
        elif matching_ev.get("entry_hash") != cp.get("chain_head_hash"):
            errors.append(f"Checkpoint hash mismatch at sequence {cp_seq}.")
            cp_ok = False
        if pub_key is not None:
            if not verify_checkpoint_signature(pub_key, cp):
                errors.append(f"Invalid checkpoint signature at sequence {cp_seq}.")
                cp_ok = False
        if cp_ok:
            checkpoints_verified += 1

    return {
        "valid": len(errors) == 0,
        "event_count": len(events),
        "latest_sequence": events[-1]["sequence_number"] if events else 0,
        "chain_head_hash": events[-1]["entry_hash"] if events else GENESIS_HASH,
        "checkpoint_count": len(checkpoints),
        "checkpoints_verified": checkpoints_verified,
        "signature_verification_enabled": pub_key is not None,
        "errors": errors,
    }


def serialize_audit_events(db, events: list[dict]) -> list[dict]:
    """Enrich audit log records with human-readable actor email/name and document filename."""
    from app.utils.validators import parse_object_id

    user_oids = set()
    doc_oids = set()
    for ev in events:
        for field in ("actor_id", "target_user_id"):
            oid = parse_object_id(ev.get(field))
            if oid is not None:
                user_oids.add(oid)
        d_oid = parse_object_id(ev.get("document_id"))
        if d_oid is not None:
            doc_oids.add(d_oid)

    users_map = {}
    if user_oids:
        for u in db.users.find({"_id": {"$in": list(user_oids)}}, {"name": 1, "email": 1}):
            users_map[str(u["_id"])] = {"name": u["name"], "email": u["email"]}

    docs_map = {}
    if doc_oids:
        for d in db.documents.find({"_id": {"$in": list(doc_oids)}}, {"original_filename": 1}):
            docs_map[str(d["_id"])] = d["original_filename"]

    serialized = []
    for ev in events:
        actor_info = users_map.get(ev.get("actor_id")) if ev.get("actor_id") else None
        target_info = users_map.get(ev.get("target_user_id")) if ev.get("target_user_id") else None
        serialized.append(
            {
                "id": str(ev["_id"]),
                "sequence_number": ev["sequence_number"],
                "event_id": ev["event_id"],
                "actor_id": ev.get("actor_id"),
                "actor_role": ev.get("actor_role"),
                "actor_name": actor_info["name"] if actor_info else None,
                "actor_email": actor_info["email"] if actor_info else None,
                "action": ev["action"],
                "document_id": ev.get("document_id"),
                "document_filename": docs_map.get(ev.get("document_id")) if ev.get("document_id") else None,
                "target_user_id": ev.get("target_user_id"),
                "target_user_email": target_info["email"] if target_info else None,
                "timestamp": ev["timestamp"],
                "request_id": ev.get("request_id"),
                "outcome": ev["outcome"],
                "metadata": ev.get("metadata", {}),
                "previous_hash": ev["previous_hash"],
                "entry_hash": ev["entry_hash"],
            }
        )
    return serialized
