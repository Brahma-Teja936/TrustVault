from flask import jsonify


def ok_response(data=None, message: str | None = None, status_code: int = 200, **top_level_aliases):
    """
    Build a consistent JSON success response containing {success, message, data}
    alongside optional top-level keys for seamless frontend contract compatibility.
    """
    payload = {"success": True}
    if message is not None:
        payload["message"] = message
    if data is not None:
        payload["data"] = data
    payload.update(top_level_aliases)
    return jsonify(payload), status_code


def error_response(message: str, status_code: int = 400, **extra):
    """Build a consistent JSON error response without leaking internal stack details."""
    payload = {"success": False, "error": message, "message": message}
    payload.update(extra)
    return jsonify(payload), status_code
