import hmac
import bcrypt
from flask import current_app
from pymongo.errors import DuplicateKeyError

from app.utils.validators import iso_utc, parse_object_id, utc_now, validate_email, validate_name, validate_password

# Precomputed bcrypt hash used for constant-time mitigation when account does not exist
_DUMMY_HASH = bcrypt.hashpw(b"TrustVaultDummyPassword!2026", bcrypt.gensalt(rounds=4))


def _bcrypt_rounds() -> int:
    try:
        return int(current_app.config.get("BCRYPT_LOG_ROUNDS", 12))
    except RuntimeError:
        return 12


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt(rounds=_bcrypt_rounds())
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    if not password or not password_hash:
        return False
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except (ValueError, TypeError):
        return False


def serialize_user(user_doc: dict | None) -> dict | None:
    """Return public/safe user fields; never include password_hash."""
    if not user_doc:
        return None
    return {
        "id": str(user_doc["_id"]),
        "name": user_doc["name"],
        "email": user_doc["email"],
        "role": user_doc["role"],
        "is_active": bool(user_doc.get("is_active", False)),
        "created_at": iso_utc(user_doc.get("created_at")),
        "updated_at": iso_utc(user_doc.get("updated_at")),
        "last_login_at": iso_utc(user_doc.get("last_login_at")),
    }


def get_user_by_id(db, user_id) -> dict | None:
    oid = parse_object_id(str(user_id)) if user_id is not None else None
    if oid is None:
        return None
    return db.users.find_one({"_id": oid})


def get_user_by_email(db, email: str) -> dict | None:
    normalized, err = validate_email(email)
    if err or not normalized:
        return None
    return db.users.find_one({"email": normalized})


def create_user(db, *, name: str, email: str, password: str, role: str = "USER") -> tuple[dict | None, str | None, int]:
    """Create a user document with validated fields and bcrypt hash."""
    if role not in ("USER", "ADMIN"):
        return None, "Invalid role.", 400

    clean_name, name_err = validate_name(name)
    if name_err:
        return None, name_err, 400

    clean_email, email_err = validate_email(email)
    if email_err:
        return None, email_err, 400

    pw_err = validate_password(password)
    if pw_err:
        return None, pw_err, 400

    if db.users.find_one({"email": clean_email}):
        return None, "An account with this email already exists.", 409

    now = utc_now()
    user_doc = {
        "name": clean_name,
        "email": clean_email,
        "password_hash": hash_password(password),
        "role": role,
        "is_active": True,
        "created_at": now,
        "updated_at": now,
        "last_login_at": None,
    }

    try:
        res = db.users.insert_one(user_doc)
        user_doc["_id"] = res.inserted_id
        return user_doc, None, 201
    except DuplicateKeyError:
        return None, "An account with this email already exists.", 409


def authenticate_user(db, *, email: str, password: str) -> tuple[dict | None, str | None]:
    """Verify email/password and check account active status."""
    clean_email, email_err = validate_email(email)
    if email_err or not isinstance(password, str) or not password:
        bcrypt.checkpw(b"invalid", _DUMMY_HASH)
        return None, "invalid_credentials"

    user = db.users.find_one({"email": clean_email})
    if not user:
        bcrypt.checkpw(password.encode("utf-8"), _DUMMY_HASH)
        return None, "invalid_credentials"

    if not verify_password(password, user.get("password_hash", "")):
        return user, "invalid_credentials"

    if not user.get("is_active", False):
        return user, "account_disabled"

    return user, None


def bootstrap_admin(
    db, *, name: str, email: str, password: str, provided_secret: str, configured_secret: str
) -> tuple[dict | None, str | None, int]:
    """Create an ADMIN account only if ADMIN_BOOTSTRAP_SECRET is properly configured and matches."""
    if not configured_secret or len(configured_secret) < 16:
        return None, "Admin bootstrap is not configured securely.", 403
    if not isinstance(provided_secret, str) or not hmac.compare_digest(provided_secret, configured_secret):
        return None, "Invalid bootstrap credentials.", 403
    return create_user(db, name=name, email=email, password=password, role="ADMIN")
