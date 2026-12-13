from pymongo.errors import DuplicateKeyError

from app.database.connection import get_client, run_in_transaction
from app.models.document_model import serialize_document
from app.services.audit_service import record_event
from app.services.authorization_service import can_view_document
from app.utils.validators import iso_utc, parse_object_id, utc_now


def _serialize_favourite(fav_doc: dict, document: dict, permission: str, owner: dict | None = None) -> dict:
    serialized_doc = serialize_document(document, permission=permission)
    owner_name = (owner.get("full_name") or owner.get("name") or owner.get("email", "Unknown")) if owner else "Unknown"
    return {
        "id": str(fav_doc["_id"]),
        "favourite_id": str(fav_doc["_id"]),
        "document_id": str(document["_id"]),
        "favourited_at": iso_utc(fav_doc.get("created_at")),
        "created_at": iso_utc(fav_doc.get("created_at")),
        "document": {
            **serialized_doc,
            "is_favourite": True,
        },
        "owner": {
            "id": str(document["owner_id"]),
            "full_name": owner_name,
            "name": owner_name,
            "email": owner.get("email", "") if owner else "",
        },
        "permission": permission,
        "is_owner": permission == "OWNER",
    }


def get_user_favourite_doc_ids(db, user_id) -> set[str]:
    """Return string IDs of documents favourited by `user_id`."""
    if db is None or user_id is None:
        return set()
    return {str(f["document_id"]) for f in db.favourites.find({"user_id": user_id}, {"document_id": 1})}


def list_user_favourites(db, *, user: dict) -> list[dict]:
    """
    Return the authenticated user's accessible favourites.
    Live authorization (`can_view_document`) is re-evaluated on every entry so
    revoked or deleted documents never appear or remain accessible.
    """
    favs = list(db.favourites.find({"user_id": user["_id"]}).sort("created_at", -1))
    if not favs:
        return []

    doc_ids = [f["document_id"] for f in favs]
    docs_by_id = {
        d["_id"]: d
        for d in db.documents.find(
            {"_id": {"$in": doc_ids}, "archived_at": None, "deleted_at": None, "account_deleted_at": None, "upload_status": "AVAILABLE"}
        )
    }
    owner_ids = list({d["owner_id"] for d in docs_by_id.values()})
    owners_by_id = {
        u["_id"]: u
        for u in db.users.find({"_id": {"$in": owner_ids}}, {"full_name": 1, "name": 1, "email": 1})
    }

    items = []
    for fav in favs:
        doc = docs_by_id.get(fav["document_id"])
        if doc is None:
            continue
        allowed, _, reason = can_view_document(db, user, doc)
        if not allowed:
            continue
        permission = "OWNER" if reason == "owner" else reason.split(":", 1)[-1]
        items.append(
            _serialize_favourite(
                fav,
                document=doc,
                permission=permission,
                owner=owners_by_id.get(doc["owner_id"]),
            )
        )
    return items


def add_favourite(
    db,
    *,
    user: dict,
    document_id_raw: str,
    request_id: str | None = None,
) -> tuple[dict | None, int, str | None]:
    """Mark an authorized document as favourite (duplicate entries rejected)."""
    doc_oid = parse_object_id(document_id_raw)
    if doc_oid is None:
        return None, 404, "Document not found."

    doc = db.documents.find_one(
        {"_id": doc_oid, "archived_at": None, "deleted_at": None, "account_deleted_at": None, "upload_status": "AVAILABLE"}
    )
    allowed, status_code, reason = can_view_document(db, user, doc)
    if not allowed:
        if doc is not None:
            record_event(
                db,
                action="ACCESS_DENIED",
                outcome="DENIED",
                actor_id=user["_id"],
                actor_role=user.get("role", "USER"),
                document_id=doc["_id"],
                request_id=request_id,
                details={"attempted_action": "DOCUMENT_FAVOURITED", "reason": reason},
            )
        return None, status_code, reason

    if db.favourites.find_one({"user_id": user["_id"], "document_id": doc["_id"]}):
        return None, 409, "Document is already in your favourites."

    now = utc_now()
    fav_doc = {
        "user_id": user["_id"],
        "document_id": doc["_id"],
        "created_at": now,
    }
    client = get_client()

    def _commit_fav(session):
        res = db.favourites.insert_one(fav_doc, session=session)
        fav_doc["_id"] = res.inserted_id
        record_event(
            db,
            action="DOCUMENT_FAVOURITED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=doc["_id"],
            request_id=request_id,
            details={"filename": doc.get("original_filename", "")},
            session=session,
        )

    try:
        run_in_transaction(client, _commit_fav)
    except DuplicateKeyError:
        return None, 409, "Document is already in your favourites."

    permission = "OWNER" if reason == "owner" else reason.split(":", 1)[-1]
    owner = db.users.find_one({"_id": doc["owner_id"]}, {"full_name": 1, "name": 1, "email": 1})
    return _serialize_favourite(fav_doc, document=doc, permission=permission, owner=owner), 201, None


def remove_favourite(
    db,
    *,
    user: dict,
    target_id_raw: str,
    request_id: str | None = None,
) -> tuple[bool, int, str]:
    """Remove a favourite belonging strictly to `user` (accepts document_id or favourite_id)."""
    target_oid = parse_object_id(target_id_raw)
    if target_oid is None:
        return False, 404, "Favourite not found."

    fav_doc = db.favourites.find_one(
        {
            "user_id": user["_id"],
            "$or": [{"document_id": target_oid}, {"_id": target_oid}],
        }
    )
    if fav_doc is None:
        return False, 404, "Favourite not found."

    client = get_client()

    def _commit_unfav(session):
        res = db.favourites.delete_one(
            {"_id": fav_doc["_id"], "user_id": user["_id"]},
            session=session,
        )
        if res.deleted_count == 0:
            return False
        record_event(
            db,
            action="DOCUMENT_UNFAVOURITED",
            outcome="SUCCESS",
            actor_id=user["_id"],
            actor_role=user.get("role", "USER"),
            document_id=fav_doc["document_id"],
            request_id=request_id,
            session=session,
        )
        return True

    removed = run_in_transaction(client, _commit_unfav)
    if not removed:
        return False, 404, "Favourite not found."
    return True, 200, "Removed from favourites."
