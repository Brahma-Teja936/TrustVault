import os
import secrets
import time
from flask import Flask, g, request
from werkzeug.middleware.proxy_fix import ProxyFix

from .config import Config
from .database.connection import get_db, init_db
from .extensions import cors, csrf, limiter, session_ext
from .extensions import talisman
from .middleware.authentication import register_request_middleware
from .middleware.error_handler import register_error_handlers
from .middleware.security_headers import configure_security_headers
from .services.checkpoint_service import validate_signing_keypair
from .routes.admin_routes import admin_bp
from .routes.archive_routes import archive_bp
from .routes.audit_routes import audit_bp
from .routes.auth_routes import auth_bp
from .routes.dashboard_routes import dashboard_bp
from .routes.document_routes import documents_bp
from .routes.favourite_routes import favourites_bp
from .routes.health_routes import health_bp
from .routes.notification_routes import notifications_bp
from .routes.profile_routes import profile_bp
from .routes.sharing_routes import sharing_bp
from .routes.spam_routes import spam_bp
from .routes.super_admin_routes import super_admin_bp
from .services.super_admin_auth_service import maybe_provision_super_admin_from_env
from .services.super_admin_service import record_api_telemetry


def create_app(config_class=Config, mongo_client_override=None):
    """Application factory for the TrustVault modular monolith (MongoDB Atlas + GridFS)."""
    app = Flask(__name__)
    app.config.from_object(config_class)

    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

    if not app.config.get("SECRET_KEY"):
        if app.config.get("ENV") == "production":
            raise RuntimeError("SECRET_KEY environment variable must be set in production.")
        app.config["SECRET_KEY"] = secrets.token_hex(32)
        app.logger.warning("SECRET_KEY not set; generated ephemeral key for development.")

    keys_ok, key_err = validate_signing_keypair(
        app.config.get("AUDIT_SIGNING_PRIVATE_KEY"),
        app.config.get("AUDIT_SIGNING_PUBLIC_KEY"),
    )
    if not keys_ok:
        raise RuntimeError(key_err)

    if app.config.get("SESSION_TYPE") == "cachelib" and not app.config.get("SESSION_CACHELIB"):
        if app.config.get("TESTING"):
            from cachelib.simple import SimpleCache

            app.config["SESSION_CACHELIB"] = SimpleCache()
        else:
            from cachelib.file import FileSystemCache

            sess_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "flask_session")
            os.makedirs(sess_dir, exist_ok=True)
            app.config["SESSION_CACHELIB"] = FileSystemCache(sess_dir)

    init_db(app, client_override=mongo_client_override)

    if app.config.get("SESSION_TYPE") != "null":
        session_ext.init_app(app)
    csrf.init_app(app)
    limiter.init_app(app)

    frontend_origin = (app.config.get("FRONTEND_URL") or app.config.get("FRONTEND_ORIGIN", "http://localhost:5173")).rstrip("/")
    if frontend_origin == "*":
        raise RuntimeError("FRONTEND_URL cannot be '*' when credentials are enabled.")

    cors_origins = [frontend_origin]
    if app.config.get("ENV") != "production":
        for dev_origin in ("http://localhost:5173", "http://127.0.0.1:5173"):
            if dev_origin not in cors_origins:
                cors_origins.append(dev_origin)

    cors.init_app(
        app,
        resources={r"/api/*": {"origins": cors_origins}},
        supports_credentials=True,
        allow_headers=[
            "Content-Type",
            "X-CSRFToken",
            "X-CSRF-Token",
            "X-Document-Password",
            "X-Archive-Grant",
        ],
        expose_headers=["Content-Disposition"],
        methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    )

    configure_security_headers(app, talisman)
    register_request_middleware(app)
    register_error_handlers(app)
    maybe_provision_super_admin_from_env(app)

    @app.before_request
    def _sa_perf_start():
        g._req_start = time.perf_counter()

    @app.after_request
    def _sa_perf_end(response):
        start_t = getattr(g, "_req_start", None)
        if start_t is not None and request.path.startswith("/api/"):
            record_api_telemetry(
                request.path,
                request.method,
                response.status_code,
                (time.perf_counter() - start_t) * 1000.0,
            )
        return response

    # Register modular blueprints
    app.register_blueprint(health_bp)
    app.register_blueprint(auth_bp)
    app.register_blueprint(documents_bp)
    app.register_blueprint(favourites_bp)
    app.register_blueprint(sharing_bp)
    app.register_blueprint(audit_bp)
    app.register_blueprint(notifications_bp)
    app.register_blueprint(profile_bp)
    app.register_blueprint(admin_bp)
    app.register_blueprint(spam_bp)
    app.register_blueprint(dashboard_bp)
    app.register_blueprint(super_admin_bp)
    app.register_blueprint(archive_bp)

    @app.cli.command("bootstrap-admin")
    def bootstrap_admin_cli():
        """Interactive CLI to create an initial ADMIN user using ADMIN_BOOTSTRAP_SECRET."""
        import click
        from .services.audit_service import record_event
        from .services.auth_service import bootstrap_admin

        db = get_db(app)
        if db is None:
            raise click.ClickException("Database is not configured (MONGO_URI missing).")

        name = click.prompt("Admin full name")
        email = click.prompt("Admin email")
        password = click.prompt("Admin password", hide_input=True, confirmation_prompt=True)
        secret = click.prompt("Bootstrap secret", hide_input=True)

        user_doc, err, _code = bootstrap_admin(
            db,
            full_name=name,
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
            details={"operation": "bootstrap_admin_cli", "email": user_doc["email"]},
        )
        click.echo(f"Created ADMIN user: {user_doc['email']}")

    @app.cli.command("provision-super-admin")
    def provision_super_admin_cli():
        """One-time CLI to securely provision the single Super Admin account."""
        import click
        from .services.super_admin_auth_service import provision_super_admin

        db = get_db(app)
        if db is None:
            raise click.ClickException("Database is not configured (MONGO_URI missing).")

        name = click.prompt("Super Admin name", default="TrustVault Super Admin")
        email = click.prompt("Super Admin email")
        password = click.prompt("Super Admin password", hide_input=True, confirmation_prompt=True)
        sa_doc, _code, err = provision_super_admin(db, full_name=name, email=email, password=password)
        if err:
            raise click.ClickException(err)
        click.echo(f"Provisioned single super_admin account: {sa_doc['email']}")

    @app.cli.command("reconcile-uploads")
    def reconcile_uploads_cli():
        """Clean up stale incomplete or failed document uploads in GridFS and MongoDB."""
        import click
        from .services.document_service import reconcile_incomplete_uploads

        db = get_db(app)
        if db is None:
            raise click.ClickException("Database is not configured (MONGO_URI missing).")

        bucket = app.config.get("GRIDFS_BUCKET_NAME", "fs")
        cleaned = reconcile_incomplete_uploads(db, bucket_name=bucket)
        click.echo(f"Reconciled {cleaned} incomplete upload(s).")

    @app.cli.command("generate-audit-keypair")
    def generate_audit_keypair_cli():
        """Generate an independent Ed25519 keypair for audit checkpoint signing."""
        import click
        from .services.checkpoint_service import generate_ed25519_keypair_b64

        priv_b64, pub_b64 = generate_ed25519_keypair_b64()
        click.echo(f"AUDIT_SIGNING_PRIVATE_KEY={priv_b64}")
        click.echo(f"AUDIT_SIGNING_PUBLIC_KEY={pub_b64}")

    return app
