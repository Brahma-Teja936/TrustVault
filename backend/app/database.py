from pymongo import MongoClient, ASCENDING, DESCENDING
from pymongo.errors import OperationFailure, PyMongoError


_mongo_client = None
_mongo_db = None


def init_db(app, client_override=None):
    """Initialize MongoDB client and attach database handle to app."""
    global _mongo_client, _mongo_db

    if client_override is not None:
        _mongo_client = client_override
    else:
        mongo_uri = app.config.get("MONGO_URI")
        if not mongo_uri:
            app.logger.warning(
                "MONGO_URI is not set. Database operations will fail until configured."
            )
            app.extensions["mongo_client"] = None
            app.extensions["mongo_db"] = None
            return None
        _mongo_client = MongoClient(mongo_uri, serverSelectionTimeoutMS=5000)

    db_name = app.config.get("MONGO_DATABASE", "trustvault")
    _mongo_db = _mongo_client[db_name]
    app.extensions["mongo_client"] = _mongo_client
    app.extensions["mongo_db"] = _mongo_db

    # Configure Flask-Session MongoDB backend if active
    if app.config.get("SESSION_TYPE") == "mongodb":
        app.config["SESSION_MONGODB"] = _mongo_client
        app.config["SESSION_MONGODB_DB"] = db_name
        app.config["SESSION_MONGODB_COLLECT"] = "sessions"

    try:
        ensure_indexes(_mongo_db)
    except PyMongoError as exc:
        app.logger.warning("Could not ensure MongoDB indexes on startup: %s", exc)

    return _mongo_db


def get_db(app=None):
    """Return the active PyMongo database instance."""
    if app is not None:
        return app.extensions.get("mongo_db")
    from flask import current_app

    return current_app.extensions.get("mongo_db")


def get_client(app=None):
    """Return the active PyMongo client instance."""
    if app is not None:
        return app.extensions.get("mongo_client")
    from flask import current_app

    return current_app.extensions.get("mongo_client")


def run_in_transaction(client, callback):
    """
    Execute `callback(session)` inside a MongoDB multi-document transaction when
    the connected deployment supports transactions (e.g. Atlas replica set).
    Falls back to sequential execution (`session=None`) on standalone/mongomock.
    """
    if client is None or client.__class__.__module__.startswith("mongomock"):
        return callback(None)

    try:
        with client.start_session() as session:
            try:
                with session.start_transaction():
                    return callback(session)
            except (OperationFailure, NotImplementedError) as exc:
                # Standalone MongoDB servers do not support multi-document transactions
                if getattr(exc, "code", None) in (20, 263) or "Transaction" in str(exc) or isinstance(exc, NotImplementedError):
                    return callback(None)
                raise
    except NotImplementedError:
        return callback(None)


def ensure_indexes(db):
    """Create required indexes for users, documents, shares, audit_logs, and checkpoints."""
    if db is None:
        return

    # users: unique email
    db.users.create_index([("email", ASCENDING)], unique=True, name="uq_users_email")

    # documents: owner queries, non-deleted listing
    db.documents.create_index([("owner_id", ASCENDING), ("deleted_at", ASCENDING)], name="idx_docs_owner_deleted")
    db.documents.create_index([("s3_key", ASCENDING)], unique=True, name="uq_docs_s3_key")

    # shares: prevent duplicate active share for same (document_id, shared_with_user_id)
    try:
        db.shares.create_index(
            [("document_id", ASCENDING), ("shared_with_user_id", ASCENDING)],
            unique=True,
            partialFilterExpression={"status": "ACTIVE"},
            name="uq_active_share_doc_user",
        )
    except NotImplementedError:
        # mongomock fallback when partialFilterExpression is unsupported
        db.shares.create_index([("document_id", ASCENDING), ("shared_with_user_id", ASCENDING)], name="idx_share_doc_user")
    db.shares.create_index([("shared_with_user_id", ASCENDING), ("status", ASCENDING)], name="idx_shares_recipient_status")

    # audit_logs: sequence uniqueness, idempotency event_id uniqueness, document lookup
    db.audit_logs.create_index([("sequence_number", ASCENDING)], unique=True, name="uq_audit_seq")
    db.audit_logs.create_index([("event_id", ASCENDING)], unique=True, name="uq_audit_event_id")
    db.audit_logs.create_index([("document_id", ASCENDING), ("sequence_number", DESCENDING)], name="idx_audit_doc_seq")

    # audit_checkpoints: sequence uniqueness
    db.audit_checkpoints.create_index([("sequence_number", ASCENDING)], unique=True, name="uq_checkpoint_seq")
