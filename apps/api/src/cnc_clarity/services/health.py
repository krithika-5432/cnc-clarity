"""Real dependency health checks. A component is only "ok" when the check actually succeeds."""

from __future__ import annotations

from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from cnc_clarity.config import get_settings
from cnc_clarity.core.redis_client import redis_healthy
from cnc_clarity.llm.ollama import get_provider
from cnc_clarity.models import ForecastModel, Manual, ManualChunk
from cnc_clarity.models.enums import IndexStatus
from cnc_clarity.rag import embeddings


def database_ok(db: Session) -> tuple[bool, str]:
    try:
        db.execute(text("SELECT 1"))
        ext = db.execute(text("SELECT extversion FROM pg_extension WHERE extname = 'vector'")).scalar()
        return True, f"PostgreSQL reachable; pgvector {ext}" if ext else "PostgreSQL reachable; pgvector missing"
    except Exception as exc:
        db.rollback()
        return False, f"Database unavailable ({type(exc).__name__})"


def index_status(db: Session) -> dict[str, Any]:
    rows = db.execute(
        select(ManualChunk.controller_brand, func.count(ManualChunk.id))
        .join(Manual, Manual.id == ManualChunk.manual_id)
        .where(Manual.index_status == IndexStatus.indexed).group_by(ManualChunk.controller_brand)
    ).all()
    by_brand = {r[0].value if hasattr(r[0], "value") else r[0]: int(r[1]) for r in rows}
    manuals = db.scalars(select(Manual)).all()
    configs = {str(m.index_config) for m in manuals if m.index_status == IndexStatus.indexed}
    current = embeddings.index_config()
    mismatch = any(m.index_config != current for m in manuals if m.index_status == IndexStatus.indexed)
    return {
        "ready": bool(by_brand) and not mismatch,
        "chunks_by_brand": by_brand,
        "manuals_total": len(manuals),
        "manuals_indexed": sum(1 for m in manuals if m.index_status == IndexStatus.indexed),
        "manuals_failed": sum(1 for m in manuals if m.index_status == IndexStatus.failed),
        "embedding_mismatch": mismatch,
        "index_configs": len(configs),
    }


def readiness(db: Session, deep: bool = False) -> dict[str, Any]:
    s = get_settings()
    db_ok, db_detail = database_ok(db)
    idx = index_status(db) if db_ok else {"ready": False, "chunks_by_brand": {}, "detail": "database unavailable"}
    llm = get_provider().health()
    emb = embeddings.status()
    if deep and not emb["loaded"]:
        try:
            embeddings.get_model()
            emb = embeddings.status()
        except embeddings.EmbeddingUnavailable:
            emb = embeddings.status()
    forecast = None
    if db_ok:
        latest = db.scalar(select(ForecastModel).where(ForecastModel.status == "trained")
                           .order_by(ForecastModel.trained_at.desc()).limit(1))
        forecast = {"ready": latest is not None, "trained_at": latest.trained_at if latest else None,
                    "models_trained": db.scalar(select(func.count()).select_from(ForecastModel)
                                                .where(ForecastModel.status == "trained")) or 0}
    llm_ready = bool(llm["reachable"] and llm["model_available"])
    return {
        "ready": db_ok and idx["ready"] and llm_ready,
        "api_version": s.app_version,
        "environment": s.app_env,
        "database": {"ok": db_ok, "detail": db_detail},
        "redis": {"ok": redis_healthy(), "detail": "connected" if redis_healthy() else
                  "Redis unavailable: rate limits use in-process fallback; background jobs run in the API process"},
        "manual_index": idx,
        "embedding": {"ok": emb["error"] is None, "model": emb["model"], "loaded": emb["loaded"],
                      "dimension": emb["dimension"], "detail": emb["error"] or ("loaded" if emb["loaded"] else
                                                                                 "loads on first use")},
        "llm": {"ok": llm_ready, "provider": s.llm_provider, "model": s.llm_model, "base_url_configured": True,
                "reachable": llm["reachable"], "model_available": llm["model_available"], "detail": llm["detail"]},
        "forecasting": forecast or {"ready": False},
    }
