import hashlib
import json
import threading
import uuid
from pymongo import ReturnDocument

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

    Uses a process-level lock plus an atomic chain-head state document so sequence
    numbers and previous_hash links remain consistent under concurrent writes.
    """
    if db is None:
        raise RuntimeError("Database is not initialized for audit logging.")
    if action not in AUDIT_ACTIONS:
        raise ValueError(f"Unsupported audit action: {action}")

    resolved_event_id = str(event_id) if event_id else str(uuid.uuid4())

    # Idempotency check before allocating a new sequence number
    existing = db.audit_logs.find_one({"event_id": resolved_event_id}, session=session)
    if existing is not None:
        return existing

    clean_meta = sanitize_metadata(metadata)
    actor_id_str = str(actor_id) if actor_id is not None else None
    doc_id_str = str(document_id) if document_id is not None else None
    target_id_str = str(target_user_id) if target_user_id is not None else None

    with _audit_write_lock:
        # Re-check idempotency inside lock
        existing = db.audit_logs.find_one({"event_id": resolved_event_id}, session=session)
        if existing is not None:
            return existing

        # Determine previous sequence and hash from latest log entry (or chain head)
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

        # Also sync atomic counter document so sequence tracking stays consistent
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
        return event_doc
