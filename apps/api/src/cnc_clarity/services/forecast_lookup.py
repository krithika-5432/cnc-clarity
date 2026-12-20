"""Controller-level forecast outlook used by Diagnose ("Prediction and Risk").

Only reports values from a stored, trained model; otherwise returns None so the UI shows
"Not available". No risk score or probability is computed.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from cnc_clarity.forecasting.service import latest_model, load_artefact


def controller_outlook(db: Session, brand: str) -> dict[str, Any] | None:
    model = latest_model(db, "controller", brand, "monthly")
    if model is None or model.status != "trained":
        return None
    art = load_artefact(model)
    if not art or not art.get("forecast"):
        return None
    nxt = art["forecast"][0]
    return {"available": True, "level": "controller", "controller_brand": brand,
            "period": nxt["period"], "expected_fault_count": nxt["value"], "lower": nxt.get("lower"),
            "upper": nxt.get("upper"), "interval": nxt.get("interval"), "model_type": model.model_type,
            "backtest_mae": (model.metrics or {}).get("selected_mae"), "trained_at": model.trained_at,
            "includes_synthetic": model.includes_synthetic,
            "note": "Forecast of total fault count for this controller brand next month; not a per-alarm risk."}
