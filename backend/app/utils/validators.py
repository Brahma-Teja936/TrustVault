import re
from datetime import datetime, timezone
from bson import ObjectId
from bson.errors import InvalidId

EMAIL_REGEX = re.compile(r"^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$")


def utc_now() -> datetime:
    """Return current timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


def iso_utc(dt: datetime | None) -> str | None:
    """Serialize a datetime to canonical UTC ISO-8601 string with Z suffix."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def parse_object_id(raw_id) -> ObjectId | None:
    """Safely parse a string into a BSON ObjectId; returns None if invalid."""
    if not isinstance(raw_id, str):
        return None
    raw_id = raw_id.strip()
    if len(raw_id) != 24:
        return None
    try:
        return ObjectId(raw_id)
    except (InvalidId, TypeError, ValueError):
        return None


def validate_email(email) -> tuple[str | None, str | None]:
    """Validate and normalize an email address. Returns (normalized_email, error)."""
    if not isinstance(email, str):
        return None, "Email must be a string."
    normalized = email.strip().lower()
    if not normalized or len(normalized) > 254:
        return None, "Please enter a valid email address."
    if not EMAIL_REGEX.match(normalized):
        return None, "Please enter a valid email address."
    return normalized, None


def validate_name(name) -> tuple[str | None, str | None]:
    """Validate a display name. Returns (clean_name, error)."""
    if not isinstance(name, str):
        return None, "Name must be a string."
    cleaned = " ".join(name.strip().split())
    if len(cleaned) < 2 or len(cleaned) > 100:
        return None, "Name must be between 2 and 100 characters."
    return cleaned, None


def validate_password(password) -> str | None:
    """Validate password complexity. Returns error string or None if valid."""
    if not isinstance(password, str):
        return "Password must be a string."
    if len(password) < 8 or len(password) > 128:
        return "Password must be between 8 and 128 characters."
    if not any(c.isupper() for c in password):
        return "Password must contain at least one uppercase letter."
    if not any(c.islower() for c in password):
        return "Password must contain at least one lowercase letter."
    if not any(c.isdigit() for c in password):
        return "Password must contain at least one digit."
    return None


def require_json_dict(req) -> tuple[dict | None, str | None]:
    """Parse JSON request body strictly as a dictionary (prevents type confusion / NoSQL injection)."""
    data = req.get_json(silent=True)
    if not isinstance(data, dict):
        return None, "Request body must be a valid JSON object."
    return data, None
