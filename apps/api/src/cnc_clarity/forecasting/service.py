"""Forecast training, artefact storage and retrieval.

Primary views are plant-level and per-controller (A9); per-machine models are trained too but are
usually reported as insufficient. Artefacts are JSON files under models/forecasting/ containing the
training data hash, model type, metrics, training date and configuration.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import UTC, date, datetime, time
from typing import Any

import pandas as pd
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from cnc_clarity.config import get_settings
from cnc_clarity.forecasting.models import REQUIREMENTS, select_and_forecast
from cnc_clarity.models import FaultHistory, ForecastModel, Machine
from cnc_clarity.models.enums import ControllerBrand


def _period_expr(granularity: str) -> Any:
    unit = "week" if granularity == "weekly" else "month"
    return func.date_trunc(unit, func.timezone("UTC", FaultHistory.diagnosed_at))


def last_complete_period_start(granularity: str, today: date | None = None) -> pd.Timestamp:
    today = today or datetime.now(UTC).date()
    ts = pd.Timestamp(today)
    if granularity == "monthly":
        return ts.to_period("M").to_timestamp()  # current (incomplete) month start, excluded
    return (ts - pd.Timedelta(days=ts.weekday())).normalize()


def build_series(db: Session, granularity: str, scope: str, scope_value: str | None,
                 date_from: date | None = None, date_to: date | None = None) -> tuple[pd.Series, bool]:
    """Fault counts per period with missing periods filled explicitly with 0.

    The current incomplete period is excluded so partial counts are not treated as observations.
    """
    period = _period_expr(granularity).label("period")
    stmt = select(period, func.count(FaultHistory.id), func.bool_or(FaultHistory.is_synthetic)).join(
        Machine, Machine.id == FaultHistory.machine_id)
    if scope == "controller" and scope_value:
        stmt = stmt.where(Machine.controller_brand == scope_value)
    elif scope == "machine" and scope_value:
        stmt = stmt.where(Machine.machine_code == scope_value)
    cutoff = last_complete_period_start(granularity)
    stmt = stmt.where(FaultHistory.diagnosed_at < datetime.combine(cutoff.date(), time.min, tzinfo=UTC))
    if date_from:
        stmt = stmt.where(FaultHistory.diagnosed_at >= datetime.combine(date_from, time.min, tzinfo=UTC))
    if date_to:
        stmt = stmt.where(FaultHistory.diagnosed_at <= datetime.combine(date_to, time.max, tzinfo=UTC))
    rows = db.execute(stmt.group_by(period).order_by(period)).all()
    if not rows:
        return pd.Series(dtype=float), False
    synth = any(r[2] for r in rows)
    freq = "MS" if granularity == "monthly" else "W-MON"
    start = pd.Timestamp(rows[0][0]).tz_localize(None).normalize()
    end = cutoff - pd.tseries.frequencies.to_offset(freq)
    idx = pd.date_range(start, max(end, start), freq=freq)
    counts = {pd.Timestamp(r[0]).tz_localize(None).normalize(): int(r[1]) for r in rows}
    return pd.Series([counts.get(ts, 0) for ts in idx], index=idx, dtype=float), synth


def _hash(series: pd.Series) -> str:
    payload = json.dumps([[ts.isoformat(), float(v)] for ts, v in series.items()])
    return hashlib.sha256(payload.encode()).hexdigest()


def train_one(db: Session, scope: str, scope_value: str | None, granularity: str,
              triggered_by: uuid.UUID | None) -> ForecastModel:
    series, synth = build_series(db, granularity, scope, scope_value)
    result = select_and_forecast(series, granularity) if len(series) else {
        "status": "insufficient", "observations": 0, "required": REQUIREMENTS[granularity].min_nonseasonal,
        "additional_needed": REQUIREMENTS[granularity].min_nonseasonal, "seasonal": False}
    now = datetime.now(UTC)
    data_hash = _hash(series) if len(series) else None
    config = {"granularity": granularity, "scope": scope, "scope_value": scope_value,
              "requirements": REQUIREMENTS[granularity].__dict__, "interval": "80%",
              "excludes_current_incomplete_period": True}
    record = ForecastModel(scope=scope, scope_value=scope_value, granularity=granularity, status=result["status"],
                           model_type=result.get("model_type"), seasonal=bool(result.get("seasonal")),
                           training_data_hash=data_hash, observations=int(str(result.get("observations", 0))),
                           metrics=result.get("metrics", {}), config=config, includes_synthetic=synth,
                           message=result.get("label") or result.get("message"), triggered_by=triggered_by)
    db.add(record)
    db.flush()
    artefact = {
        "id": str(record.id), "trained_at": now.isoformat(), "training_data_hash": data_hash,
        "model_type": result.get("model_type"), "metrics": result.get("metrics", {}), "config": config,
        "status": result["status"], "includes_synthetic_data": synth,
        "history": [{"period": ts.date().isoformat(), "value": float(v)} for ts, v in series.items()],
        "forecast": result.get("forecast", []), "label": result.get("label"),
        "required": result.get("required"), "additional_needed": result.get("additional_needed"),
    }
    out_dir = get_settings().forecast_models_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{scope}_{(scope_value or 'all').replace(' ', '_')}_{granularity}_{record.id}.json"
    path.write_text(json.dumps(artefact, indent=2), encoding="utf-8")
    record.artefact_path = path.name
    return record


def train_all(db: Session, triggered_by: uuid.UUID | None) -> list[dict[str, Any]]:
    scopes: list[tuple[str, str | None]] = [("plant", None)] + [("controller", b.value) for b in ControllerBrand]
    scopes += [("machine", code) for (code,) in db.execute(select(Machine.machine_code).order_by(Machine.machine_code))]
    out = []
    for scope, value in scopes:
        for gran in ("monthly", "weekly"):
            rec = train_one(db, scope, value, gran, triggered_by)
            out.append({"scope": scope, "scope_value": value, "granularity": gran, "status": rec.status,
                        "model_type": rec.model_type, "observations": rec.observations,
                        "mae": (rec.metrics or {}).get("selected_mae")})
    db.commit()
    return out


def latest_model(db: Session, scope: str, scope_value: str | None, granularity: str) -> ForecastModel | None:
    stmt = select(ForecastModel).where(ForecastModel.scope == scope, ForecastModel.granularity == granularity)
    stmt = stmt.where(ForecastModel.scope_value == scope_value) if scope_value else \
        stmt.where(ForecastModel.scope_value.is_(None))
    return db.scalar(stmt.order_by(ForecastModel.trained_at.desc()).limit(1))


def load_artefact(model: ForecastModel) -> dict[str, Any] | None:
    if not model.artefact_path:
        return None
    path = (get_settings().forecast_models_dir / model.artefact_path).resolve()
    if not path.is_relative_to(get_settings().forecast_models_dir.resolve()) or not path.exists():
        return None
    data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return data


def forecast_view(db: Session, scope: str, scope_value: str | None, granularity: str,
                  date_from: date | None, date_to: date | None) -> dict[str, Any]:
    model = latest_model(db, scope, scope_value, granularity)
    actuals, synth = build_series(db, granularity, scope, scope_value, date_from, date_to)
    base = {
        "scope": scope, "scope_value": scope_value, "granularity": granularity,
        "actuals": [{"period": ts.date().isoformat(), "value": float(v)} for ts, v in actuals.items()],
        "includes_synthetic": synth,
        "requirements": REQUIREMENTS[granularity].__dict__,
    }
    if model is None:
        return {**base, "available": False, "status": "not_trained",
                "message": "No forecast model has been trained for this view. An administrator can train models."}
    art = load_artefact(model)
    if model.status != "trained" or art is None:
        return {**base, "available": False, "status": model.status, "observations": model.observations,
                "required": art.get("required") if art else None,
                "additional_needed": art.get("additional_needed") if art else None,
                "trained_at": model.trained_at, "message": "Insufficient history for a reliable forecast."
                if model.status == "insufficient" else (model.message or "Forecast model unavailable.")}
    first = art["history"][0]["period"] if art["history"] else None
    last = art["history"][-1]["period"] if art["history"] else None
    return {**base, "available": True, "status": "trained", "model_id": str(model.id),
            "model_type": model.model_type, "seasonal": model.seasonal, "label": art.get("label"),
            "trained_at": model.trained_at, "observations": model.observations, "metrics": model.metrics,
            "training_data_hash": model.training_data_hash, "coverage": {"first_period": first, "last_period": last},
            "forecast": art["forecast"], "model_includes_synthetic": model.includes_synthetic}
