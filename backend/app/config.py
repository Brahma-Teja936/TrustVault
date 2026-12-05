import os
from datetime import timedelta
from cachelib.simple import SimpleCache
from dotenv import load_dotenv

load_dotenv()


class Config:
    """Base application configuration loaded from environment variables."""

    ENV = os.getenv("FLASK_ENV", "development").lower()
    DEBUG = ENV == "development"
    TESTING = False

    SECRET_KEY = os.getenv("SECRET_KEY", "")
    FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:5173")

    # MongoDB Atlas
    MONGO_URI = os.getenv("MONGO_URI", "")
    MONGO_DATABASE = os.getenv("MONGO_DATABASE", "trustvault")

    # Server-side session configuration
    SESSION_TYPE = os.getenv("SESSION_TYPE", "mongodb")
    SESSION_PERMANENT = True
    PERMANENT_SESSION_LIFETIME = timedelta(
        seconds=int(os.getenv("PERMANENT_SESSION_LIFETIME", "3600"))
    )
    SESSION_KEY_PREFIX = "trustvault:sess:"
    SESSION_COOKIE_NAME = "tv_session"
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SECURE = os.getenv("SESSION_COOKIE_SECURE", "false").lower() == "true"
    SESSION_COOKIE_SAMESITE = os.getenv("SESSION_COOKIE_SAMESITE", "Lax")

    # CSRF protection (Flask-WTF)
    WTF_CSRF_ENABLED = True
    WTF_CSRF_TIME_LIMIT = 3600
    WTF_CSRF_HEADERS = ["X-CSRFToken", "X-CSRF-Token"]
    # Cross-origin static frontend + Render API uses signed X-CSRFToken + Origin verification
    WTF_CSRF_SSL_STRICT = False

    # Rate limiting
    RATELIMIT_STORAGE_URI = os.getenv("RATELIMIT_STORAGE_URI", "memory://")
    RATELIMIT_HEADERS_ENABLED = True

    # Amazon S3 private bucket
    AWS_ACCESS_KEY_ID = os.getenv("AWS_ACCESS_KEY_ID", "")
    AWS_SECRET_ACCESS_KEY = os.getenv("AWS_SECRET_ACCESS_KEY", "")
    AWS_REGION = os.getenv("AWS_REGION", "us-east-1")
    S3_BUCKET_NAME = os.getenv("S3_BUCKET_NAME", "")
    MAX_UPLOAD_SIZE = int(os.getenv("MAX_UPLOAD_SIZE", str(10 * 1024 * 1024)))
    MAX_CONTENT_LENGTH = MAX_UPLOAD_SIZE + (1024 * 1024)  # Allow multipart overhead

    # Admin bootstrap & audit checkpoint signing
    ADMIN_BOOTSTRAP_SECRET = os.getenv("ADMIN_BOOTSTRAP_SECRET", "")
    BCRYPT_LOG_ROUNDS = int(os.getenv("BCRYPT_LOG_ROUNDS", "12"))
    AUDIT_SIGNING_KEY_REFERENCE = os.getenv("AUDIT_SIGNING_KEY_REFERENCE", "local-env-ed25519-v1")
    AUDIT_SIGNING_PRIVATE_KEY = os.getenv("AUDIT_SIGNING_PRIVATE_KEY", "")
    AUDIT_SIGNING_PUBLIC_KEY = os.getenv("AUDIT_SIGNING_PUBLIC_KEY", "")
    AUDIT_CHECKPOINT_INTERVAL = int(os.getenv("AUDIT_CHECKPOINT_INTERVAL", "10"))


class TestConfig(Config):
    """Configuration overrides for automated testing."""

    TESTING = True
    DEBUG = False
    SECRET_KEY = "test-only-secret-key-not-for-production-use-0123456789abcdef"
    BCRYPT_LOG_ROUNDS = 4
    SESSION_TYPE = "cachelib"
    SESSION_CACHELIB = SimpleCache()
    SESSION_COOKIE_SECURE = False
    WTF_CSRF_ENABLED = True
    RATELIMIT_ENABLED = False
    ADMIN_BOOTSTRAP_SECRET = "test-bootstrap-secret-at-least-32-chars"
    # Deterministic test-only Ed25519 seed/keypair (never used in production)
    AUDIT_SIGNING_KEY_REFERENCE = "test-ed25519-v1"
    AUDIT_SIGNING_PRIVATE_KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
    AUDIT_CHECKPOINT_INTERVAL = 5
    S3_BUCKET_NAME = os.getenv("TEST_S3_BUCKET", "trustvault-test-bucket")
    MAX_UPLOAD_SIZE = 2 * 1024 * 1024
    MAX_CONTENT_LENGTH = 3 * 1024 * 1024
    MONGO_DATABASE = os.getenv("TEST_MONGO_DATABASE", "trustvault_test")
