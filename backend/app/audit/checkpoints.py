import base64
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey


def generate_ed25519_keypair_b64() -> tuple[str, str]:
    """Generate a base64-encoded (private_key_b64, public_key_b64) Ed25519 keypair."""
    priv = Ed25519PrivateKey.generate()
    pub = priv.public_key()
    priv_raw = priv.private_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PrivateFormat.Raw,
        encryption_algorithm=serialization.NoEncryption(),
    )
    pub_raw = pub.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    return base64.b64encode(priv_raw).decode("ascii"), base64.b64encode(pub_raw).decode("ascii")


def load_private_key(raw_value: str | None) -> Ed25519PrivateKey | None:
    """Load an Ed25519 private key from base64 raw 32-byte seed or PEM string."""
    if not raw_value or not isinstance(raw_value, str):
        return None
    cleaned = raw_value.strip()
    if cleaned.startswith("-----BEGIN"):
        key = serialization.load_pem_private_key(cleaned.encode("utf-8"), password=None)
        if isinstance(key, Ed25519PrivateKey):
            return key
        raise ValueError("Configured private key is not Ed25519.")
    raw_bytes = base64.b64decode(cleaned)
    return Ed25519PrivateKey.from_private_bytes(raw_bytes)


def load_public_key(raw_value: str | None, private_key: Ed25519PrivateKey | None = None) -> Ed25519PublicKey | None:
    """Load an Ed25519 public key from base64/PEM, or derive from private key if available."""
    if raw_value and isinstance(raw_value, str):
        cleaned = raw_value.strip()
        if cleaned.startswith("-----BEGIN"):
            key = serialization.load_pem_public_key(cleaned.encode("utf-8"))
            if isinstance(key, Ed25519PublicKey):
                return key
            raise ValueError("Configured public key is not Ed25519.")
        raw_bytes = base64.b64decode(cleaned)
        return Ed25519PublicKey.from_public_bytes(raw_bytes)
    if private_key is not None:
        return private_key.public_key()
    return None


def checkpoint_signing_message(sequence_number: int, chain_head_hash: str, signed_at: str, signing_key_id: str) -> bytes:
    """Canonical byte string signed for each audit checkpoint."""
    return f"{sequence_number}:{chain_head_hash}:{signed_at}:{signing_key_id}".encode("utf-8")


def sign_checkpoint(
    private_key: Ed25519PrivateKey,
    *,
    sequence_number: int,
    chain_head_hash: str,
    signed_at: str,
    signing_key_id: str,
) -> str:
    msg = checkpoint_signing_message(sequence_number, chain_head_hash, signed_at, signing_key_id)
    sig_bytes = private_key.sign(msg)
    return base64.b64encode(sig_bytes).decode("ascii")


def verify_checkpoint_signature(public_key: Ed25519PublicKey, checkpoint_doc: dict) -> bool:
    try:
        sig_bytes = base64.b64decode(checkpoint_doc["signature"])
        msg = checkpoint_signing_message(
            int(checkpoint_doc["sequence_number"]),
            checkpoint_doc["chain_head_hash"],
            checkpoint_doc["signed_at"],
            checkpoint_doc["signing_key_id"],
        )
        public_key.verify(sig_bytes, msg)
        return True
    except (InvalidSignature, KeyError, ValueError, TypeError):
        return False
