import re
from flask import Blueprint, g, jsonify, request

from app.database import get_db
from app.extensions import limiter
from app.middleware.auth import login_required

users_bp = Blueprint("users", __name__, url_prefix="/api/users")


@users_bp.get("/search")
@login_required
@limiter.limit("30 per minute")
def search_users_by_email():
    """Search active registered colleagues by email substring (>= 3 chars) for sharing UI."""
    query_str = request.args.get("email", "")
    if not isinstance(query_str, str):
        return jsonify({"users": []}), 200

    cleaned = query_str.strip().lower()
    if len(cleaned) < 3 or len(cleaned) > 100:
        return jsonify({"users": []}), 200

    db = get_db()
    if db is None:
        return jsonify({"error": "Database unavailable."}), 503

    escaped = re.escape(cleaned)
    cursor = (
        db.users.find(
            {
                "email": {"$regex": escaped},
                "is_active": True,
                "_id": {"$ne": g.current_user["_id"]},
            },
            {"name": 1, "email": 1},
        )
        .limit(10)
    )
    users = [{"id": str(u["_id"]), "name": u["name"], "email": u["email"]} for u in cursor]
    return jsonify({"users": users}), 200
