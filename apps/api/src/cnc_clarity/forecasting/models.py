"""Forecast models and rolling-origin backtesting.

Candidates:
  - seasonal_naive (or naive when the series is too short for seasonality)
  - exponential smoothing: ETS (statsmodels ETSModel) with additive trend, plus additive seasonality
    only when enough history exists (A9).

Prediction intervals:
  - ETS: model-based intervals from the state-space formulation (statsmodels).
  - (Seasonal-)naive: Hyndman's analytical intervals from the in-sample residual standard deviation.
No interval is produced when it cannot be computed.
"""

from __future__ import annotations

import math
import warnings
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd
from sklearn.metrics import mean_absolute_error

Z80 = 1.2816  # 80% interval


@dataclass
class Requirements:
    seasonal_period: int
    min_nonseasonal: int
    min_seasonal: int
    horizon: int
    backtest_origins: int


REQUIREMENTS = {
    # Monthly: seasonal models need >= 36 observations (3 seasons); non-seasonal >= 18.
    "monthly": Requirements(seasonal_period=12, min_nonseasonal=18, min_seasonal=36, horizon=3, backtest_origins=6),
    # Weekly: seasonal needs 104 (2 seasons) + a 12-week backtest holdout; non-seasonal >= 52.
    "weekly": Requirements(seasonal_period=52, min_nonseasonal=52, min_seasonal=104 + 12, horizon=8,
                           backtest_origins=12),
}


@dataclass
class FitResult:
    model_type: str
    forecast: np.ndarray
    lower: np.ndarray | None
    upper: np.ndarray | None
    details: dict[str, Any] = field(default_factory=dict)


def _naive(y: np.ndarray, h: int, m: int | None) -> FitResult:
    if m and len(y) >= m:
        fc = np.array([y[len(y) - m + (i % m)] for i in range(h)], dtype=float)
        resid = y[m:] - y[:-m]
        k = np.array([math.floor(i / m) + 1 for i in range(h)])
        name = "seasonal_naive"
    else:
        fc = np.repeat(float(y[-1]), h)
        resid = np.diff(y)
        k = np.arange(1, h + 1)
        name = "naive"
    sd = float(np.std(resid, ddof=1)) if len(resid) > 2 else None
    if sd is None or not np.isfinite(sd):
        return FitResult(name, fc, None, None)
    half = Z80 * sd * np.sqrt(k)
    return FitResult(name, fc, np.maximum(fc - half, 0), fc + half)


def _ets(y: np.ndarray, h: int, m: int | None) -> FitResult:
    from statsmodels.tsa.exponential_smoothing.ets import ETSModel

    seasonal = "add" if m else None
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        model = ETSModel(pd.Series(y.astype(float)), error="add", trend="add", damped_trend=True,
                         seasonal=seasonal, seasonal_periods=m if m else None)
        fit = model.fit(disp=False, maxiter=200)
        pred = fit.get_prediction(start=len(y), end=len(y) + h - 1)
        frame = pred.summary_frame(alpha=0.2)
    fc = np.maximum(frame["mean"].to_numpy(), 0)
    lower = np.maximum(frame["pi_lower"].to_numpy(), 0)
    upper = frame["pi_upper"].to_numpy()
    name = "ets_additive_seasonal_damped" if m else "ets_damped_trend"
    return FitResult(name, fc, lower, upper, {"aic": float(fit.aic)})


CANDIDATES = {"baseline": _naive, "ets": _ets}


def backtest(y: np.ndarray, fn: Any, m: int | None, horizon: int, origins: int) -> float | None:
    """Rolling-origin evaluation: refit at each origin, forecast `horizon` steps, average MAE."""
    errs_true: list[float] = []
    errs_pred: list[float] = []
    n = len(y)
    first_origin = n - horizon - origins + 1
    min_train = (2 * m) if m else 8
    for origin in range(max(first_origin, min_train), n - horizon + 1):
        train = y[:origin]
        try:
            res = fn(train, horizon, m)
        except Exception:  # model failed to converge on this window
            return None
        errs_true.extend(y[origin:origin + horizon].tolist())
        errs_pred.extend(res.forecast.tolist())
    if not errs_true:
        return None
    return float(mean_absolute_error(errs_true, errs_pred))


def select_and_forecast(series: pd.Series, granularity: str) -> dict[str, Any]:
    req = REQUIREMENTS[granularity]
    y = series.to_numpy(dtype=float)
    n = len(y)
    if n < req.min_nonseasonal:
        return {"status": "insufficient", "observations": n, "required": req.min_nonseasonal,
                "additional_needed": req.min_nonseasonal - n, "seasonal": False}
    seasonal = n >= req.min_seasonal
    m = req.seasonal_period if seasonal else None
    scores: dict[str, float | None] = {}
    for name, fn in CANDIDATES.items():
        scores[name] = backtest(y, fn, m, req.horizon, req.backtest_origins)
    valid = {k: v for k, v in scores.items() if v is not None}
    if not valid:
        return {"status": "failed", "observations": n, "message": "No model could be evaluated.", "seasonal": seasonal}
    best = min(valid, key=lambda k: valid[k])
    final = CANDIDATES[best](y, req.horizon, m)
    last = series.index[-1]
    freq = "MS" if granularity == "monthly" else "W-MON"
    future = pd.date_range(last, periods=req.horizon + 1, freq=freq)[1:]
    return {
        "status": "trained",
        "observations": n,
        "seasonal": seasonal,
        "seasonal_period": m,
        "model_type": final.model_type,
        "candidate": best,
        "metrics": {"backtest_mae": {k: (round(v, 3) if v is not None else None) for k, v in scores.items()},
                    "selected_mae": round(valid[best], 3), "backtest_origins": req.backtest_origins,
                    "horizon": req.horizon},
        "forecast": [
            {"period": ts.date().isoformat(), "value": round(float(v), 2),
             "lower": round(float(lo), 2) if final.lower is not None else None,
             "upper": round(float(hi), 2) if final.upper is not None else None,
             "interval": "80%" if final.lower is not None else None}
            for ts, v, lo, hi in zip(future, final.forecast,
                                     final.lower if final.lower is not None else [None] * req.horizon,
                                     final.upper if final.upper is not None else [None] * req.horizon, strict=True)
        ],
        "label": "seasonal model" if seasonal else
        f"non-seasonal model only (fewer than {req.min_seasonal} observations)",
    }
