import os
from datetime import timedelta
from pathlib import Path
from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
_BACKEND_ROOT = Path(__file__).resolve().parents[1]
load_dotenv(_PROJECT_ROOT / ".env")
load_dotenv(_BACKEND_ROOT / ".env", override=False)


class Config:
    """Base application configuration loaded from environment variables."""

    ENV = os.getenv("FLASK_ENV", "development").lower()
    DEBUG = ENV == "development"
    TESTING = False

    SECRET_KEY = os.getenv("SECRET_KEY", "")
    FRONTEND_URL = os.getenv("FRONTEND_URL") or os.getenv("FRONTEND_ORIGIN", "http://localhost:5173")
    FRONTEND_ORIGIN = FRONTEND_URL

    # MongoDB Atlas (supports both DATABASE_NAME and MONGO_DATABASE)
    MONGO_URI = os.getenv("MONGO_URI", "")
    DATABASE_NAME = os.getenv("DATABASE_NAME") or os.getenv("MONGO_DATABASE", "trustvault")
    MONGO_DATABASE = DATABASE_NAME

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
    WTF_CSRF_SSL_STRICT = False

    # Rate limiting
    RATELIMIT_STORAGE_URI = os.getenv("RATELIMIT_STORAGE_URI", "memory://")
    RATELIMIT_HEADERS_ENABLED = True

    # GridFS Upload Limits (default 10 MB = 10,485,760 bytes)
    MAX_UPLOAD_SIZE = int(
        os.getenv("MAX_UPLOAD_SIZE") or os.getenv("MAX_CONTENT_LENGTH") or str(10 * 1024 * 1024)
    )
    MAX_CONTENT_LENGTH = MAX_UPLOAD_SIZE + (1024 * 1024)
    GRIDFS_BUCKET_NAME = "fs"

    # Admin bootstrap, single Super Admin provisioning & audit checkpoint signing
    ADMIN_BOOTSTRAP_SECRET = os.getenv("ADMIN_BOOTSTRAP_SECRET", "")
    SUPER_ADMIN_NAME = os.getenv("SUPER_ADMIN_NAME", "TrustVault Super Admin")
    SUPER_ADMIN_EMAIL = os.getenv("SUPER_ADMIN_EMAIL", "")
    SUPER_ADMIN_PASSWORD = os.getenv("SUPER_ADMIN_PASSWORD", "")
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
    SESSION_CACHELIB = None  # Populated lazily or per-test with SimpleCache()
    SESSION_COOKIE_SECURE = False
    WTF_CSRF_ENABLED = True
    RATELIMIT_ENABLED = False
    ADMIN_BOOTSTRAP_SECRET = "test-bootstrap-secret-at-least-32-chars"
    SUPER_ADMIN_EMAIL = ""
    SUPER_ADMIN_PASSWORD = ""
    AUDIT_SIGNING_KEY_REFERENCE = "test-ed25519-v1"
    AUDIT_SIGNING_PRIVATE_KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
    AUDIT_CHECKPOINT_INTERVAL = 5
    MAX_UPLOAD_SIZE = 2 * 1024 * 1024
    MAX_CONTENT_LENGTH = 3 * 1024 * 1024
    DATABASE_NAME = os.getenv("TEST_MONGO_DATABASE", "trustvault_test")
    MONGO_DATABASE = DATABASE_NAME
