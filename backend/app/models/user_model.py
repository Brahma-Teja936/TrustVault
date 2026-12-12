from app.utils.validators import iso_utc


def _public_security_questions(sq) -> dict:
    """Expose only question prompts and setup/migration status; NEVER return answer hashes."""
    if not sq:
        return {
            "configured": False,
            "migration_required": False,
            "predefined_id": None,
            "predefined_question": None,
            "custom_question": None,
        }
    if isinstance(sq, list) or sq.get("schema_version") != 2 or not sq.get("custom_question"):
        return {
            "configured": False,
            "migration_required": True,
            "predefined_id": None,
            "predefined_question": None,
            "custom_question": None,
        }
    return {
        "configured": True,
        "migration_required": False,
        "predefined_id": sq.get("predefined_id"),
        "predefined_question": sq.get("predefined_question"),
        "custom_question": sq.get("custom_question"),
    }


def serialize_user(user_doc: dict | None) -> dict | None:
    """Return safe public user fields; never include password_hash or answer hashes."""
    if not user_doc:
        return None
    full_name = user_doc.get("full_name") or user_doc.get("name", "")
    last_login = iso_utc(user_doc.get("last_login") or user_doc.get("last_login_at"))
    sq_status = _public_security_questions(user_doc.get("security_questions"))
    sa_sq = user_doc.get("super_admin_sq") if user_doc.get("role") == "super_admin" else None
    sa_sq_configured = bool(
        isinstance(sa_sq, dict)
        and sa_sq.get("schema_version") == 2
        and sa_sq.get("q1_id")
        and sa_sq.get("q1_text")
        and sa_sq.get("a1_hash")
        and sa_sq.get("q2_id")
        and sa_sq.get("q2_text")
        and sa_sq.get("a2_hash")
    )
    return {
        "id": str(user_doc["_id"]),
        "full_name": full_name,
        "name": full_name,  # Frontend alias
        "email": user_doc["email"],
        "phone": user_doc.get("phone", ""),
        "country": user_doc.get("country", ""),
        "state": user_doc.get("state", ""),
        "bio": user_doc.get("bio", ""),
        "theme": user_doc.get("theme", "Light"),
        "profile_image_id": str(user_doc["profile_image_id"]) if user_doc.get("profile_image_id") else None,
        "role": user_doc.get("role", "USER"),
        "is_active": bool(user_doc.get("is_active", False)),
        "account_status": user_doc.get(
            "account_status",
            "ACTIVE"
            if user_doc.get("is_active", False)
            else ("PERMANENTLY_DELETED" if user_doc.get("permanently_deleted") else "DISABLED"),
        ),
        "deleted_at": iso_utc(user_doc.get("deleted_at")),
        "security_questions_configured": sq_status["configured"],
        "security_questions_migration_required": sq_status["migration_required"],
        "security_questions": sq_status,
        "super_admin_sq_configured": sa_sq_configured,
        "super_admin_sq_questions": (
            [
                {"id": sa_sq["q1_id"], "question": sa_sq["q1_text"]},
                {"id": sa_sq["q2_id"], "question": sa_sq["q2_text"]},
            ]
            if sa_sq_configured
            else []
        ),
        "created_at": iso_utc(user_doc.get("created_at")),
        "updated_at": iso_utc(user_doc.get("updated_at")),
        "last_login": last_login,
        "last_login_at": last_login,  # Frontend alias
    }
