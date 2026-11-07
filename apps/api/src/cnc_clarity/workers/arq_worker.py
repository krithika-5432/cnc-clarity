"""arq worker: `uv run arq cnc_clarity.workers.arq_worker.WorkerSettings`."""

from __future__ import annotations

import asyncio
from typing import Any

from arq.connections import RedisSettings

from cnc_clarity.config import get_settings
from cnc_clarity.workers.jobs import run_forecast_training, run_ingestion_job


async def task_ingestion(_ctx: dict[str, Any], job_id: str) -> dict[str, Any]:
    return await asyncio.to_thread(run_ingestion_job, job_id)


async def task_forecast(_ctx: dict[str, Any], triggered_by: str | None) -> list[dict[str, Any]]:
    return await asyncio.to_thread(run_forecast_training, triggered_by)


class WorkerSettings:
    functions = [task_ingestion, task_forecast]
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
    max_jobs = 1
    job_timeout = 60 * 60
