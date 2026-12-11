from app.utils.validators import parse_object_id


def serialize_audit_events(db, events: list[dict]) -> list[dict]:
    """Enrich audit log records with actor email/name and document filename."""
    user_oids = set()
    doc_oids = set()
    for ev in events:
        for field in ("actor_id", "target_user_id"):
            oid = parse_object_id(ev.get(field))
            if oid is not None:
                user_oids.add(oid)
        d_oid = parse_object_id(ev.get("document_id"))
        if d_oid is not None:
            doc_oids.add(d_oid)

    users_map = {}
    if user_oids:
        for u in db.users.find({"_id": {"$in": list(user_oids)}}, {"full_name": 1, "name": 1, "email": 1}):
            u_name = u.get("full_name") or u.get("name", "")
            users_map[str(u["_id"])] = {"name": u_name, "email": u["email"]}

    docs_map = {}
    if doc_oids:
        for d in db.documents.find({"_id": {"$in": list(doc_oids)}}, {"original_filename": 1}):
            docs_map[str(d["_id"])] = d["original_filename"]

    serialized = []
    for ev in events:
        actor_info = users_map.get(ev.get("actor_id")) if ev.get("actor_id") else None
        target_info = users_map.get(ev.get("target_user_id")) if ev.get("target_user_id") else None
        details = ev.get("details") if ev.get("details") is not None else ev.get("metadata", {})
        event_hash = ev.get("event_hash") or ev.get("entry_hash")
        serialized.append(
            {
                "id": str(ev["_id"]),
                "sequence_number": ev["sequence_number"],
                "event_id": ev["event_id"],
                "actor_id": ev.get("actor_id"),
                "actor_role": ev.get("actor_role"),
                "actor_name": actor_info["name"] if actor_info else None,
                "actor_email": actor_info["email"] if actor_info else None,
                "action": ev["action"],
                "document_id": ev.get("document_id"),
                "document_filename": (
                    docs_map.get(ev.get("document_id"))
                    or (details.get("filename") if isinstance(details, dict) else None)
                )
                if ev.get("document_id")
                else None,
                "target_user_id": ev.get("target_user_id"),
                "target_user_email": target_info["email"] if target_info else None,
                "timestamp": ev["timestamp"],
                "outcome": ev["outcome"],
                "ip_address": ev.get("ip_address"),
                "user_agent": ev.get("user_agent"),
                "details": details,
                "metadata": details,  # Frontend alias
                "previous_hash": ev["previous_hash"],
                "event_hash": event_hash,
                "entry_hash": event_hash,  # Frontend alias
            }
        )
    return serialized
