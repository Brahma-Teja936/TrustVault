import hashlib
import io
import os
import re
import zipfile

# Explicit allowlist: extension -> allowed declared MIME types
ALLOWED_EXTENSIONS = {
    ".pdf": {"application/pdf"},
    ".png": {"image/png"},
    ".jpg": {"image/jpeg"},
    ".jpeg": {"image/jpeg"},
    ".txt": {"text/plain"},
    ".csv": {"text/csv", "text/plain", "application/csv", "application/vnd.ms-excel"},
    ".docx": {"application/vnd.openxmlformats-officedocument.wordprocessingml.document"},
    ".xlsx": {"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"},
}

INLINE_VIEWABLE_EXTENSIONS = frozenset({".pdf", ".png", ".jpg", ".jpeg", ".txt", ".csv"})

CANONICAL_MIME_BY_EXT = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".txt": "text/plain; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}

_SAFE_FILENAME_CHARS = re.compile(r"[^A-Za-z0-9._ -]")


def sanitize_filename(raw_filename: str | None) -> tuple[str | None, str | None]:
    """Sanitize uploaded filename against path traversal, null bytes, and control characters."""
    if not isinstance(raw_filename, str) or not raw_filename.strip():
        return None, "A valid filename is required."
    if "\x00" in raw_filename:
        return None, "Invalid filename."
    # Reject explicit path traversal segments before stripping directory components
    if ".." in raw_filename.replace("\\", "/").split("/"):
        return None, "Invalid filename."

    base = os.path.basename(raw_filename.replace("\\", "/")).strip()
    if not base or base in (".", ".."):
        return None, "Invalid filename."

    cleaned = _SAFE_FILENAME_CHARS.sub("_", base).strip()
    if not cleaned or len(cleaned) > 200:
        return None, "Filename is invalid or too long."

    return cleaned, None


def _verify_signature(ext: str, content: bytes) -> bool:
    """Verify magic bytes / structural file signature to defeat extension and MIME spoofing."""
    if ext == ".pdf":
        return content.startswith(b"%PDF-")
    if ext == ".png":
        return content.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in (".jpg", ".jpeg"):
        return content.startswith(b"\xff\xd8\xff")
    if ext in (".txt", ".csv"):
        if b"\x00" in content:
            return False
        try:
            content.decode("utf-8")
            return True
        except UnicodeDecodeError:
            return False
    if ext == ".docx":
        if not content.startswith(b"PK\x03\x04"):
            return False
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as zf:
                return "word/document.xml" in zf.namelist()
        except zipfile.BadZipFile:
            return False
    if ext == ".xlsx":
        if not content.startswith(b"PK\x03\x04"):
            return False
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as zf:
                return "xl/workbook.xml" in zf.namelist()
        except zipfile.BadZipFile:
            return False
    return False


def validate_uploaded_file(file_storage, max_size: int) -> tuple[dict | None, str | None, int]:
    """
    Validate an uploaded Werkzeug FileStorage object:
    - Sanitize filename and check extension allowlist
    - Enforce size bounds (1 byte .. max_size)
    - Verify declared MIME type matches extension allowlist
    - Verify actual file signature / magic bytes
    - Compute SHA-256 checksum
    """
    if file_storage is None:
        return None, "No file provided.", 400

    clean_name, name_err = sanitize_filename(file_storage.filename)
    if name_err:
        return None, name_err, 400

    _, ext = os.path.splitext(clean_name)
    ext = ext.lower()
    if ext not in ALLOWED_EXTENSIONS:
        return None, f"File extension '{ext or '(none)'}' is not permitted.", 400

    declared_mime = (file_storage.mimetype or "").split(";")[0].strip().lower()
    if declared_mime not in ALLOWED_EXTENSIONS[ext]:
        return None, "Declared MIME type does not match the file extension.", 400

    # Read bounded stream (max_size + 1) to avoid unbounded memory allocation
    stream = file_storage.stream
    stream.seek(0)
    chunks = []
    total_read = 0
    while True:
        chunk = stream.read(65536)
        if not chunk:
            break
        total_read += len(chunk)
        if total_read > max_size:
            return None, f"File exceeds maximum allowed size of {max_size} bytes.", 413
        chunks.append(chunk)

    content = b"".join(chunks)
    if len(content) == 0:
        return None, "Empty files cannot be uploaded.", 400

    if not _verify_signature(ext, content):
        return None, "File content does not match the declared file type signature.", 400

    checksum = hashlib.sha256(content).hexdigest()
    return (
        {
            "original_filename": clean_name,
            "file_extension": ext,
            "mime_type": CANONICAL_MIME_BY_EXT[ext],
            "file_size": len(content),
            "sha256_checksum": checksum,
            "content": content,
        },
        None,
        200,
    )
