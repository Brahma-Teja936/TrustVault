import hmac
import re
import bcrypt
from flask import current_app
from pymongo.errors import DuplicateKeyError

from app.utils.validators import parse_object_id, utc_now, validate_email, validate_name, validate_password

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


def get_user_by_id(db, user_id) -> dict | None:
    oid = parse_object_id(str(user_id)) if user_id is not None else None
    if oid is None:
        return None
    return db.users.find_one({"_id": oid})


def create_user(
    db,
    *,
    full_name: str,
    email: str,
    password: str,
    role: str = "USER",
    phone: str = "",
    country: str = "",
    state: str = "",
) -> tuple[dict | None, str | None, int]:
    """Create a user account with bcrypt password hash and strict field validation."""
    if role not in ("USER", "ADMIN", "super_admin"):
        return None, "Invalid role.", 400

    clean_name, name_err = validate_name(full_name)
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
        "full_name": clean_name,
        "name": clean_name,
        "email": clean_email,
        "password_hash": hash_password(password),
        "phone": phone.strip() if isinstance(phone, str) else "",
        "country": country.strip() if isinstance(country, str) else "",
        "state": state.strip() if isinstance(state, str) else "",
        "profile_image_id": None,
        "role": role,
        "is_active": True,
        "account_status": "ACTIVE",
        "deleted_at": None,
        "recovery_eligible_until": None,
        "permanently_deleted": False,
        "permanently_deleted_at": None,
        "session_version": 1,
        "created_at": now,
        "updated_at": now,
        "last_login": None,
    }

    try:
        res = db.users.insert_one(user_doc)
        user_doc["_id"] = res.inserted_id
        return user_doc, None, 201
    except DuplicateKeyError:
        return None, "An account with this email already exists.", 409


def authenticate_user(db, *, email: str, password: str) -> tuple[dict | None, str | None]:
    """Verify credentials against bcrypt hash and confirm account is active."""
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

    if user.get("role") == "super_admin":
        return user, "super_admin_portal_required"

    if not user.get("is_active", False):
        return user, "account_disabled"

    return user, None


def bootstrap_admin(
    db, *, full_name: str, email: str, password: str, provided_secret: str, configured_secret: str
) -> tuple[dict | None, str | None, int]:
    if not configured_secret or len(configured_secret) < 16:
        return None, "Admin bootstrap is not configured securely.", 403
    if not isinstance(provided_secret, str) or not hmac.compare_digest(provided_secret, configured_secret):
        return None, "Invalid bootstrap credentials.", 403
    return create_user(db, full_name=full_name, email=email, password=password, role="ADMIN")


def search_active_users(db, *, current_user_id, query_str: str) -> list[dict]:
    if not isinstance(query_str, str):
        return []
    cleaned = query_str.strip().lower()
    if len(cleaned) < 3 or len(cleaned) > 100:
        return []

    escaped = re.escape(cleaned)
    cursor = db.users.find(
        {
            "email": {"$regex": escaped},
            "is_active": True,
            "_id": {"$ne": current_user_id},
        },
        {"full_name": 1, "name": 1, "email": 1},
    ).limit(10)

    return [
        {
            "id": str(u["_id"]),
            "full_name": u.get("full_name") or u.get("name", ""),
            "name": u.get("full_name") or u.get("name", ""),
            "email": u["email"],
        }
        for u in cursor
    ]
