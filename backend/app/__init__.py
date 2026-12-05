import os
import secrets
from flask import Flask, jsonify
from flask_wtf.csrf import CSRFError
from werkzeug.middleware.proxy_fix import ProxyFix

from .admin.routes import admin_bp
from .audit.routes import audit_bp
from .auth.routes import auth_bp
from .config import Config
from .database import init_db
from .documents.routes import documents_bp
from .extensions import cors, csrf, limiter, session_ext, talisman
from .middleware.auth import register_request_middleware
from .sharing.routes import sharing_bp
from .users.routes import users_bp


def create_app(config_class=Config, mongo_client_override=None, s3_client_override=None):
    """Application factory for the TrustVault modular monolith."""
    app = Flask(__name__)
    app.config.from_object(config_class)
    if s3_client_override is not None:
        app.extensions["s3_client_override"] = s3_client_override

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
        session_cookie_http_only=app.config.get("SESSION_COOKIE_HTTPONLY", True),
        session_cookie_samesite=app.config.get("SESSION_COOKIE_SAMESITE", "Lax"),
        content_security_policy={
            "default-src": "'self'",
            "object-src": "'none'",
            "frame-ancestors": "'none'",
        },
        frame_options="DENY",
    )

    # Register request middleware and blueprints
    register_request_middleware(app)
    app.register_blueprint(auth_bp)
    app.register_blueprint(documents_bp)
    app.register_blueprint(sharing_bp)
    app.register_blueprint(users_bp)
    app.register_blueprint(audit_bp)
    app.register_blueprint(admin_bp)

    # Register safe JSON error handlers (never leak internal stack traces)
    @app.errorhandler(CSRFError)
    def handle_csrf_error(_err):
        return jsonify({"error": "CSRF token missing or invalid."}), 400

    @app.errorhandler(404)
    def handle_not_found(_err):
        return jsonify({"error": "Resource not found."}), 404

    @app.errorhandler(405)
    def handle_method_not_allowed(_err):
        return jsonify({"error": "Method not allowed."}), 405

    @app.errorhandler(413)
    def handle_payload_too_large(_err):
        return jsonify({"error": "File exceeds maximum allowed size."}), 413

    @app.errorhandler(429)
    def handle_rate_limit(_err):
        return jsonify({"error": "Too many requests. Please try again later."}), 429

    @app.errorhandler(500)
    def handle_internal_error(err):
        app.logger.exception("Unhandled internal error: %s", err)
        return jsonify({"error": "An unexpected internal error occurred."}), 500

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

    @app.cli.command("bootstrap-admin")
    def bootstrap_admin_cli():
        """Interactive CLI to create an initial ADMIN user using ADMIN_BOOTSTRAP_SECRET."""
        import click
        from .database import get_db
        from .users.service import bootstrap_admin
        from .audit.service import record_event

        db = get_db(app)
        if db is None:
            raise click.ClickException("Database is not configured (MONGO_URI missing).")

        name = click.prompt("Admin name")
        email = click.prompt("Admin email")
        password = click.prompt("Admin password", hide_input=True, confirmation_prompt=True)
        secret = click.prompt("Bootstrap secret", hide_input=True)

        user_doc, err, _code = bootstrap_admin(
            db,
            name=name,
            email=email,
            password=password,
            provided_secret=secret,
            configured_secret=app.config.get("ADMIN_BOOTSTRAP_SECRET", ""),
        )
        if err:
            raise click.ClickException(err)

        record_event(
            db,
            action="ADMIN_ACTION",
            outcome="SUCCESS",
            actor_id=user_doc["_id"],
            actor_role="ADMIN",
            target_user_id=user_doc["_id"],
            metadata={"operation": "bootstrap_admin_cli", "email": user_doc["email"]},
        )
        click.echo(f"Created ADMIN user: {user_doc['email']}")

    @app.cli.command("reconcile-uploads")
    def reconcile_uploads_cli():
        """Clean up stale incomplete or failed document uploads in S3 and MongoDB."""
        import click
        from .database import get_db
        from .documents.s3_client import build_s3_client
        from .documents.service import reconcile_incomplete_uploads

        db = get_db(app)
        if db is None:
            raise click.ClickException("Database is not configured (MONGO_URI missing).")

        s3_client = build_s3_client(app)
        bucket = app.config.get("S3_BUCKET_NAME", "")
        cleaned = reconcile_incomplete_uploads(db, s3_client, bucket)
        click.echo(f"Reconciled {cleaned} incomplete upload(s).")

    @app.cli.command("generate-audit-keypair")
    def generate_audit_keypair_cli():
        """Generate an independent Ed25519 keypair for audit checkpoint signing."""
        import click
        from .audit.checkpoints import generate_ed25519_keypair_b64

        priv_b64, pub_b64 = generate_ed25519_keypair_b64()
        click.echo(f"AUDIT_SIGNING_PRIVATE_KEY={priv_b64}")
        click.echo(f"AUDIT_SIGNING_PUBLIC_KEY={pub_b64}")

    return app
