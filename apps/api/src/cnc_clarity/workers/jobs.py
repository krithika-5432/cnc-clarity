"""Background job dispatch.

Primary: arq worker backed by Redis (separate compose service, `arq cnc_clarity.workers.arq_worker.WorkerSettings`).
Fallback when Redis is unavailable: a bounded thread pool inside the API process. Job state always
lives in PostgreSQL (ingestion_jobs / forecast_models) and is polled by the UI. See docs/adr/0007.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from cnc_clarity.config import get_settings
from cnc_clarity.core.redis_client import get_redis

log = logging.getLogger("cnc_clarity.jobs")
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="cnc-job")


def run_ingestion_job(job_id: str) -> dict[str, Any]:
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.rag.ingest import run_job

    with session_scope() as db:
        return run_job(db, uuid.UUID(job_id))


def run_forecast_training(triggered_by: str | None) -> list[dict[str, Any]]:
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.forecasting.service import train_all

    with session_scope() as db:
        return train_all(db, uuid.UUID(triggered_by) if triggered_by else None)


TASKS = {"ingestion": run_ingestion_job, "forecast": run_forecast_training}


def enqueue(task: str, *args: Any) -> str:
    """Returns 'arq' or 'in_process' so callers can report how the job is executed."""
    if get_redis() is not None:
        try:
            from arq import create_pool
            from arq.connections import RedisSettings

            async def _push() -> None:
                pool = await create_pool(RedisSettings.from_dsn(get_settings().redis_url))
                await pool.enqueue_job(f"task_{task}", *args)
                await pool.close()

            asyncio.run(_push())
            return "arq"
        except Exception as exc:
            log.warning("arq enqueue failed (%s); running in-process", type(exc).__name__)

    def _safe() -> None:
        try:
            TASKS[task](*args)
        except Exception:
            log.exception("background task %s failed", task)

    _executor.submit(_safe)
    return "in_process"
