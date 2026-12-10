from flask import Blueprint, current_app

from app.utils.responses import ok_response

health_bp = Blueprint("health", __name__, url_prefix="/api")


@health_bp.get("/health")
def health_check():
    db = current_app.extensions.get("mongo_db")
    db_status = "unconfigured"
    if db is not None:
        try:
            current_app.extensions["mongo_client"].admin.command("ping")
            db_status = "connected"
        except Exception:
            db_status = "unreachable"
    return ok_response(
        data={"status": "ok", "service": "trustvault-api", "database": db_status, "storage": "gridfs"},
        message="TrustVault API healthy.",
        status="ok",
        service="trustvault-api",
        database=db_status,
        storage="gridfs",
    )
