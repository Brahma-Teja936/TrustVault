import secrets
import uuid
import boto3
from botocore.config import Config as BotoConfig
from botocore.exceptions import BotoCoreError, ClientError


def build_s3_client(app):
    """Build a boto3 S3 client from app configuration using TLS (HTTPS)."""
    override = app.extensions.get("s3_client_override")
    if override is not None:
        return override

    kwargs = {
        "region_name": app.config.get("AWS_REGION", "us-east-1"),
        "config": BotoConfig(signature_version="s3v4", retries={"max_attempts": 3, "mode": "standard"}),
        "use_ssl": True,
    }
    key_id = app.config.get("AWS_ACCESS_KEY_ID")
    secret_key = app.config.get("AWS_SECRET_ACCESS_KEY")
    if key_id and secret_key:
        kwargs["aws_access_key_id"] = key_id
        kwargs["aws_secret_access_key"] = secret_key

    return boto3.client("s3", **kwargs)


def generate_random_s3_key() -> str:
    """Generate an unpredictable S3 storage key independent of original filename."""
    return f"vault/{uuid.uuid4().hex}/{secrets.token_hex(16)}.encbin"


def upload_private_object(s3_client, bucket_name: str, s3_key: str, data: bytes, mime_type: str) -> None:
    """Upload bytes to S3 with server-side encryption and no public ACL."""
    if not bucket_name:
        raise RuntimeError("S3_BUCKET_NAME is not configured.")
    s3_client.put_object(
        Bucket=bucket_name,
        Key=s3_key,
        Body=data,
        ContentType=mime_type,
        ServerSideEncryption="AES256",
    )


def get_private_object(s3_client, bucket_name: str, s3_key: str) -> dict:
    """Retrieve a private object from S3 for server-side streaming."""
    if not bucket_name:
        raise RuntimeError("S3_BUCKET_NAME is not configured.")
    return s3_client.get_object(Bucket=bucket_name, Key=s3_key)


def delete_private_object(s3_client, bucket_name: str, s3_key: str) -> bool:
    """Delete an object from S3. Returns True if deleted or already absent."""
    if not bucket_name:
        return False
    try:
        s3_client.delete_object(Bucket=bucket_name, Key=s3_key)
        return True
    except (BotoCoreError, ClientError):
        return False


def verify_bucket_is_private(s3_client, bucket_name: str) -> tuple[bool, dict]:
    """
    Verify S3 Block Public Access settings on the target bucket.
    Returns (is_private, details).
    """
    if not bucket_name:
        return False, {"error": "S3_BUCKET_NAME is not configured."}
    try:
        pab = s3_client.get_public_access_block(Bucket=bucket_name)
        cfg = pab.get("PublicAccessBlockConfiguration", {})
        all_blocked = all(
            bool(cfg.get(flag, False))
            for flag in (
                "BlockPublicAcls",
                "IgnorePublicAcls",
                "BlockPublicPolicy",
                "RestrictPublicBuckets",
            )
        )
        return all_blocked, {"public_access_block": cfg}
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "Unknown")
        return False, {"error": code}
