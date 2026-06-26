"""S3-compatible object storage for cached assets.

A thin async wrapper over boto3. boto3 is synchronous, so every call is pushed to
a worker thread via ``run_in_threadpool`` to avoid blocking the event loop. The
same code talks to MinIO (dev + Railway) and AWS S3 — only the endpoint/keys
differ — because they share the S3 API.

``Storage`` is a Protocol so tests can swap in an in-memory fake without touching
boto3 (see ``cache.get_or_fetch``, which depends on the Protocol, not the class).
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from fastapi.concurrency import run_in_threadpool

from app.config import settings


@runtime_checkable
class Storage(Protocol):
    async def get_object(self, key: str) -> bytes | None: ...
    async def put_object(self, key: str, data: bytes, content_type: str) -> None: ...


class S3Storage:
    """Boto3-backed S3/MinIO storage. One client per process (boto3 clients are
    thread-safe, which is what lets us hand calls to the threadpool)."""

    def __init__(self) -> None:
        self._bucket = settings.s3_bucket
        self._client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url,
            aws_access_key_id=settings.s3_access_key,
            aws_secret_access_key=settings.s3_secret_key,
            region_name=settings.s3_region,
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
        )

    def _ensure_bucket_sync(self) -> None:
        try:
            self._client.head_bucket(Bucket=self._bucket)
        except ClientError:
            self._client.create_bucket(Bucket=self._bucket)

    async def ensure_bucket(self) -> None:
        """Create the bucket if it's missing. Best-effort startup convenience."""
        await run_in_threadpool(self._ensure_bucket_sync)

    def _get_sync(self, key: str) -> bytes | None:
        try:
            resp = self._client.get_object(Bucket=self._bucket, Key=key)
            return resp["Body"].read()
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
                return None
            raise

    async def get_object(self, key: str) -> bytes | None:
        return await run_in_threadpool(self._get_sync, key)

    def _put_sync(self, key: str, data: bytes, content_type: str) -> None:
        self._client.put_object(
            Bucket=self._bucket, Key=key, Body=data, ContentType=content_type
        )

    async def put_object(self, key: str, data: bytes, content_type: str) -> None:
        await run_in_threadpool(self._put_sync, key, data, content_type)


# Lazy process-wide singleton so we don't build a client (or require S3 env) until
# the cache is actually used.
_storage: S3Storage | None = None


def get_storage() -> S3Storage:
    """FastAPI dependency / accessor for the shared storage client."""
    global _storage
    if _storage is None:
        _storage = S3Storage()
    return _storage
