"""Redis connection with honest availability reporting."""

from __future__ import annotations

import logging
import time

import redis

from cnc_clarity.config import get_settings

log = logging.getLogger("cnc_clarity.redis")

_client: redis.Redis | None = None
_last_failure: float = 0.0
_RETRY_SECONDS = 15.0


def set_client(client: redis.Redis | None) -> None:
    """Tests inject fakeredis here."""
    global _client, _last_failure
    _client = client
    _last_failure = 0.0


def get_redis() -> redis.Redis | None:
    """Return a live client, or None when Redis is unavailable (callers must degrade explicitly)."""
    global _client, _last_failure
    if _client is not None:
        return _client
    if time.monotonic() - _last_failure < _RETRY_SECONDS:
        return None
    try:
        client = redis.Redis.from_url(get_settings().redis_url, socket_connect_timeout=1, socket_timeout=1)
        client.ping()
        _client = client
        return client
    except redis.RedisError:
        _last_failure = time.monotonic()
        log.warning("Redis unavailable at configured REDIS_URL; using in-process fallbacks")
        return None


def redis_healthy() -> bool:
    client = get_redis()
    if client is None:
        return False
    try:
        return bool(client.ping())
    except redis.RedisError:
        set_client(None)
        return False
