# ADR 0009: Forecasting models, minimum history and artefacts

Status: Accepted (2026-11-07)

## Decision

- Series: fault counts per calendar month or ISO week (Monday), from PostgreSQL, with missing periods filled
  with explicit zeros. The current incomplete period is excluded.
- Candidates: seasonal-naive (naive when not seasonal) and statsmodels `ETSModel` (additive error, damped
  additive trend, additive seasonality when allowed).
- Minimum history (A9):
  - Monthly: >= 36 observations for seasonal models; 18-35 runs non-seasonal models only and is labelled so;
    < 18 returns "Insufficient history for a reliable forecast." with the number of months still needed.
  - Weekly: >= 116 (104 + 12-week holdout) for seasonal models; 52-115 non-seasonal; < 52 insufficient.
- Selection: rolling-origin backtest (6 origins x 3-month horizon monthly; 12 origins x 8-week horizon
  weekly), mean absolute error via scikit-learn; the lower MAE wins.
- Intervals: 80% prediction intervals from the ETS state-space model, or Hyndman's analytical intervals for
  (seasonal-)naive. None are shown when they cannot be computed.
- Scopes trained: plant, each controller manufacturer, each machine; monthly and weekly. Plant and controller
  views are primary; the page states which level is shown.
- Artefacts: `models/forecasting/<scope>_<value>_<granularity>_<id>.json` with training-data SHA-256, model
  type, metrics, training date, configuration, history and forecast. Only administrators can retrain.
- The LLM is never used for numbers. Diagnose shows a controller-level next-month count only when a trained
  model exists; it does not compute a per-alarm risk score.
