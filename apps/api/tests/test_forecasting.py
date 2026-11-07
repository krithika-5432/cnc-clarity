from __future__ import annotations

import json

import numpy as np
import pandas as pd

from cnc_clarity.config import get_settings
from cnc_clarity.forecasting.models import select_and_forecast


def test_insufficient_history_returns_structured_unavailable():
    s = pd.Series([3.0] * 10, index=pd.date_range("2025-01-01", periods=10, freq="MS"))
    r = select_and_forecast(s, "monthly")
    assert r["status"] == "insufficient" and r["additional_needed"] == 8 and "forecast" not in r


def test_short_history_uses_non_seasonal_models_only():
    s = pd.Series(np.arange(24, dtype=float) + 5, index=pd.date_range("2024-01-01", periods=24, freq="MS"))
    r = select_and_forecast(s, "monthly")
    assert r["status"] == "trained" and r["seasonal"] is False
    assert r["model_type"] in {"naive", "ets_damped_trend"}
    assert "non-seasonal" in r["label"]


def test_seasonal_series_backtested_and_has_intervals():
    idx = pd.date_range("2023-01-01", periods=48, freq="MS")
    y = 20 + 6 * np.sin(2 * np.pi * idx.month / 12) + np.random.default_rng(1).normal(0, 1, 48)
    r = select_and_forecast(pd.Series(y, index=idx), "monthly")
    assert r["status"] == "trained" and r["seasonal"] is True
    assert set(r["metrics"]["backtest_mae"]) == {"baseline", "ets"}
    assert len(r["forecast"]) == 3
    assert all(f["lower"] <= f["value"] <= f["upper"] for f in r["forecast"])


def test_train_endpoint_admin_only_and_artefacts(client, as_role):
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.forecasting.service import train_all

    with session_scope() as db:
        results = train_all(db, None)
    assert all(r["status"] == "insufficient" for r in results)  # empty database: nothing fabricated
    files = list(get_settings().forecast_models_dir.glob("*.json"))
    art = json.loads(files[0].read_text())
    assert {"training_data_hash", "model_type", "metrics", "trained_at", "config"} <= set(art)
    as_role("viewer")
    view = client.get("/api/v1/forecasting?level=plant").json()
    assert view["available"] is False
