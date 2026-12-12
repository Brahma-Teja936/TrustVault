from pymongo import ASCENDING, DESCENDING


def ensure_indexes(db):
    """Create indexes for users, documents, shares, audit_logs, checkpoints, and notifications."""
    if db is None:
        return

    # users: unique email
    db.users.create_index([("email", ASCENDING)], unique=True, name="uq_users_email")

    # documents: owner listing + GridFS file_id uniqueness
    db.documents.create_index(
        [("owner_id", ASCENDING), ("deleted_at", ASCENDING), ("created_at", DESCENDING)],
        name="idx_docs_owner_deleted",
    )
    db.documents.create_index(
        [("file_id", ASCENDING)],
        unique=True,
        partialFilterExpression={"file_id": {"$type": "objectId"}},
        name="uq_docs_file_id",
    ) if _supports_partial_filter(db) else db.documents.create_index([("file_id", ASCENDING)], name="idx_docs_file_id")

    # shares: prevent duplicate active share for (document_id, recipient_id)
    if _supports_partial_filter(db):
        db.shares.create_index(
            [("document_id", ASCENDING), ("recipient_id", ASCENDING)],
            unique=True,
            partialFilterExpression={"status": "ACTIVE"},
            name="uq_active_share_doc_recipient",
        )
    else:
        db.shares.create_index([("document_id", ASCENDING), ("recipient_id", ASCENDING)], name="idx_share_doc_recipient")

    db.shares.create_index([("recipient_id", ASCENDING), ("status", ASCENDING)], name="idx_shares_recipient_status")
    db.shares.create_index([("owner_id", ASCENDING), ("created_at", DESCENDING)], name="idx_shares_owner_created")

    # audit_logs: sequence uniqueness, event_id idempotency uniqueness, document lookup
    db.audit_logs.create_index([("sequence_number", ASCENDING)], unique=True, name="uq_audit_seq")
    db.audit_logs.create_index([("event_id", ASCENDING)], unique=True, name="uq_audit_event_id")
    db.audit_logs.create_index([("document_id", ASCENDING), ("sequence_number", DESCENDING)], name="idx_audit_doc_seq")

    # audit_checkpoints: sequence uniqueness
    db.audit_checkpoints.create_index([("sequence_number", ASCENDING)], unique=True, name="uq_checkpoint_seq")

    # notifications: recipient listing & unread lookup
    db.notifications.create_index(
        [("recipient_id", ASCENDING), ("created_at", DESCENDING)],
        name="idx_notifications_recipient_created",
    )

    # favourites: prevent duplicate favourites per (user_id, document_id)
    db.favourites.create_index(
        [("user_id", ASCENDING), ("document_id", ASCENDING)],
        unique=True,
        name="uq_favourites_user_doc",
    )
    db.favourites.create_index(
        [("user_id", ASCENDING), ("created_at", DESCENDING)],
        name="idx_favourites_user_created",
    )

    # account_recovery_sessions: single-use token_hash lookup & per-user cleanup
    db.account_recovery_sessions.create_index(
        [("token_hash", ASCENDING)],
        unique=True,
        name="uq_recovery_sessions_token_hash",
    )
    db.account_recovery_sessions.create_index(
        [("user_id", ASCENDING)],
        name="idx_recovery_sessions_user_id",
    )
    db.account_recovery_sessions.create_index(
        [("expires_at", ASCENDING)],
        name="idx_recovery_sessions_expires_at",
    )


def _supports_partial_filter(db) -> bool:
    return not db.__class__.__module__.startswith("mongomock")
