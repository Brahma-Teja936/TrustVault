import certifi
from pymongo import MongoClient
from pymongo.errors import OperationFailure, PyMongoError

from .indexes import ensure_indexes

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
            app.logger.warning("MONGO_URI is not set. Database operations will fail until configured.")
            app.extensions["mongo_client"] = None
            app.extensions["mongo_db"] = None
            return None
        client_kwargs = {"serverSelectionTimeoutMS": 5000, "connectTimeoutMS": 10000}
        if mongo_uri.startswith("mongodb+srv://") or "tls=true" in mongo_uri.lower():
            client_kwargs["tlsCAFile"] = certifi.where()
        _mongo_client = MongoClient(mongo_uri, **client_kwargs)

    db_name = app.config.get("DATABASE_NAME") or app.config.get("MONGO_DATABASE", "trustvault")
    _mongo_db = _mongo_client[db_name]
    app.extensions["mongo_client"] = _mongo_client
    app.extensions["mongo_db"] = _mongo_db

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
    if app is not None:
        return app.extensions.get("mongo_db")
    from flask import current_app

    return current_app.extensions.get("mongo_db")


def get_client(app=None):
    if app is not None:
        return app.extensions.get("mongo_client")
    from flask import current_app

    return current_app.extensions.get("mongo_client")


def run_in_transaction(client, callback):
    """
    Execute `callback(session)` inside a MongoDB multi-document transaction when
    the connected deployment supports transactions (Atlas replica set).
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
                if (
                    getattr(exc, "code", None) in (20, 263)
                    or "Transaction" in str(exc)
                    or isinstance(exc, NotImplementedError)
                ):
                    return callback(None)
                raise
    except NotImplementedError:
        return callback(None)
