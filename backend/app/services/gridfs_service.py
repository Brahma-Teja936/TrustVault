import hashlib
import io
import math
from bson import ObjectId
import gridfs
from gridfs.errors import NoFile
from pymongo.database import Database as PyMongoDatabase

from app.utils.validators import utc_now

DEFAULT_CHUNK_SIZE = 261120  # Standard GridFS 255 KiB chunk size


class _MockGridOut:
    """Chunked stream wrapper compatible with GridOut for mongomock-backed tests."""

    def __init__(self, db, file_doc: dict):
        self._db = db
        self._file_doc = file_doc
        self.length = file_doc["length"]
        self.filename = file_doc["filename"]
        self.metadata = file_doc.get("metadata", {})
        self._chunks = list(
            db["fs.chunks"].find({"files_id": file_doc["_id"]}).sort("n", 1)
        )
        self._pos = 0
        self._buffer = b"".join(bytes(c["data"]) for c in self._chunks)

    def read(self, size: int = -1) -> bytes:
        if size is None or size < 0:
            out = self._buffer[self._pos :]
            self._pos = len(self._buffer)
            return out
        out = self._buffer[self._pos : self._pos + size]
        self._pos += len(out)
        return out

    def close(self):
        pass


class _MockGridFSBucket:
    """
    Lightweight GridFSBucket adapter storing real `fs.files` and `fs.chunks`
    documents inside `mongomock` when `TEST_MONGO_URI` is not configured.
    Production and real MongoDB Atlas tests always use `pymongo`'s `gridfs.GridFSBucket`.
    """

    def __init__(self, db, bucket_name: str = "fs"):
        self._db = db
        self._files = db[f"{bucket_name}.files"]
        self._chunks = db[f"{bucket_name}.chunks"]

    def upload_from_stream(self, filename: str, source, metadata: dict | None = None) -> ObjectId:
        data = source.read() if hasattr(source, "read") else bytes(source)
        file_id = ObjectId()
        chunk_size = DEFAULT_CHUNK_SIZE
        num_chunks = max(1, math.ceil(len(data) / chunk_size)) if data else 0

        for idx in range(num_chunks):
            chunk_bytes = data[idx * chunk_size : (idx + 1) * chunk_size]
            self._chunks.insert_one({"files_id": file_id, "n": idx, "data": chunk_bytes})

        self._files.insert_one(
            {
                "_id": file_id,
                "filename": filename,
                "length": len(data),
                "chunkSize": chunk_size,
                "uploadDate": utc_now(),
                "md5": hashlib.md5(data).hexdigest(),
                "metadata": metadata or {},
            }
        )
        return file_id

    def open_download_stream(self, file_id: ObjectId) -> _MockGridOut:
        file_doc = self._files.find_one({"_id": file_id})
        if file_doc is None:
            raise NoFile(f"No file found for {file_id}")
        return _MockGridOut(self._db, file_doc)

    def delete(self, file_id: ObjectId) -> None:
        res = self._files.delete_one({"_id": file_id})
        self._chunks.delete_many({"files_id": file_id})
        if res.deleted_count == 0:
            raise NoFile(f"No file found for {file_id}")


def get_gridfs_bucket(db, bucket_name: str = "fs"):
    """Return PyMongo GridFSBucket for real MongoDB, or test adapter for mongomock."""
    if db is None:
        raise RuntimeError("Database is not initialized for GridFS.")
    if isinstance(db, PyMongoDatabase):
        return gridfs.GridFSBucket(db, bucket_name=bucket_name)
    return _MockGridFSBucket(db, bucket_name=bucket_name)


def store_file_in_gridfs(
    db,
    *,
    generated_filename: str,
    content: bytes,
    content_type: str,
    owner_id,
    checksum_sha256: str,
    bucket_name: str = "fs",
) -> ObjectId:
    """Store binary content in MongoDB GridFS (`fs.files` & `fs.chunks`)."""
    bucket = get_gridfs_bucket(db, bucket_name=bucket_name)
    return bucket.upload_from_stream(
        generated_filename,
        io.BytesIO(content),
        metadata={
            "owner_id": str(owner_id),
            "content_type": content_type,
            "checksum_sha256": checksum_sha256,
        },
    )


def open_gridfs_stream(db, file_id: ObjectId, bucket_name: str = "fs"):
    """Open a read stream for a GridFS file ObjectId."""
    bucket = get_gridfs_bucket(db, bucket_name=bucket_name)
    return bucket.open_download_stream(file_id)


def delete_file_from_gridfs(db, file_id: ObjectId, bucket_name: str = "fs") -> bool:
    """Delete a GridFS file and its chunks. Returns True if deleted or already absent."""
    if db is None or file_id is None:
        return False
    bucket = get_gridfs_bucket(db, bucket_name=bucket_name)
    try:
        bucket.delete(file_id)
        return True
    except NoFile:
        return True
    except Exception:
        return False
