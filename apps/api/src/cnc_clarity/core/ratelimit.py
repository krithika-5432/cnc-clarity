"""Fixed-window rate limiting backed by Redis, with an in-process fallback.

The fallback keeps limits enforced (per process) when Redis is down; /admin/system reports
Redis as unavailable so the degraded state is visible. See docs/adr/0006-rate-limiting.md.
"""

from __future__ import annotations

import contextlib
import threading
import time

import redis

from cnc_clarity.config import get_settings
from cnc_clarity.core.errors import RateLimited
from cnc_clarity.core.redis_client import get_redis

_memory: dict[str, tuple[int, float]] = {}
_lock = threading.Lock()


def _incr_memory(key: str, window: int) -> tuple[int, int]:
    now = time.time()
    with _lock:
        count, expires = _memory.get(key, (0, now + window))
        if now >= expires:
            count, expires = 0, now + window
        count += 1
        _memory[key] = (count, expires)
        return count, int(expires - now)


def incr(key: str, window: int) -> tuple[int, int]:
    """Increment the counter for key; returns (count, seconds_until_reset)."""
    client = get_redis()
    if client is not None:
        try:
            pipe = client.pipeline()
            pipe.incr(key)
            pipe.ttl(key)
            count, ttl = pipe.execute()
            if ttl is None or int(ttl) < 0:
                client.expire(key, window)
                ttl = window
            return int(count), int(ttl)
        except redis.RedisError:
            pass
    return _incr_memory(key, window)


def peek(key: str) -> int:
    client = get_redis()
    if client is not None:
        try:
            value = client.get(key)
            if not value:
                return 0
            # redis-py returns bytes (b"3"); str(b"3") would be "b'3'" and int() of that fails.
            return int(value.decode() if isinstance(value, bytes) else str(value))
        except redis.RedisError:
            pass
    with _lock:
        count, expires = _memory.get(key, (0, 0.0))
        return count if time.time() < expires else 0


def clear(key: str) -> None:
    client = get_redis()
    if client is not None:
        with contextlib.suppress(redis.RedisError):
            client.delete(key)
    with _lock:
        _memory.pop(key, None)


def reset_memory() -> None:
    with _lock:
        _memory.clear()


def enforce(scope: str, identity: str, limit: int, window: int, message: str | None = None) -> None:
    if not get_settings().rate_limit_enabled:
        return
    count, ttl = incr(f"rl:{scope}:{identity}", window)
    if count > limit:
        raise RateLimited(message or "Too many requests. Please wait and try again.",
                          details={"retry_after": max(ttl, 1)})
