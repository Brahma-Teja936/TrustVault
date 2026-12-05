import os
import secrets
from flask import Flask, jsonify
from werkzeug.middleware.proxy_fix import ProxyFix

from .config import Config
from .database import init_db
from .extensions import cors, csrf, limiter, session_ext, talisman


def create_app(config_class=Config, mongo_client_override=None):
    """Application factory for the TrustVault modular monolith."""
    app = Flask(__name__)
    app.config.from_object(config_class)

    # Support reverse proxy headers (e.g. Render) when running behind TLS termination
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

    if not app.config.get("SECRET_KEY"):
        if app.config.get("ENV") == "production":
            raise RuntimeError("SECRET_KEY environment variable must be set in production.")
        # Ephemeral dev key only when SECRET_KEY is unset locally
        app.config["SECRET_KEY"] = secrets.token_hex(32)
        app.logger.warning("SECRET_KEY not set; generated ephemeral key for development.")

    # Ensure cachelib session backend has a default cache if configured without one
    if app.config.get("SESSION_TYPE") == "cachelib" and not app.config.get("SESSION_CACHELIB"):
        from cachelib.file import FileSystemCache

        sess_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "flask_session")
        os.makedirs(sess_dir, exist_ok=True)
        app.config["SESSION_CACHELIB"] = FileSystemCache(sess_dir)

    # Initialize database before Flask-Session so SESSION_MONGODB is populated
    init_db(app, client_override=mongo_client_override)

    # Initialize extensions
    if app.config.get("SESSION_TYPE") != "null":
        session_ext.init_app(app)
    csrf.init_app(app)
    limiter.init_app(app)

    frontend_origin = app.config.get("FRONTEND_ORIGIN", "http://localhost:5173")
    if frontend_origin == "*":
        raise RuntimeError("FRONTEND_ORIGIN cannot be '*' when credentials are enabled.")

    cors.init_app(
        app,
        resources={r"/api/*": {"origins": [frontend_origin]}},
        supports_credentials=True,
        allow_headers=["Content-Type", "X-CSRFToken", "X-CSRF-Token"],
        methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    )

    is_prod = app.config.get("ENV") == "production"
    talisman.init_app(
        app,
        force_https=is_prod,
        strict_transport_security=is_prod,
        session_cookie_secure=app.config.get("SESSION_COOKIE_SECURE", False),
        content_security_policy={
            "default-src": "'self'",
            "object-src": "'none'",
            "frame-ancestors": "'none'",
        },
        frame_options="DENY",
    )

    @app.get("/api/health")
    def health_check():
        db = app.extensions.get("mongo_db")
        db_status = "unconfigured"
        if db is not None:
            try:
                app.extensions["mongo_client"].admin.command("ping")
                db_status = "connected"
            except Exception:
                db_status = "unreachable"
        return jsonify({"status": "ok", "service": "trustvault-api", "database": db_status}), 200

    return app
