# Runbook: synthetic demo data

`make seed` runs `cnc_clarity.seed.generator` (deterministic seed `20261107`) and loads
`data/seed/machines.csv` and `data/seed/fault_history.csv` through the same validated CSV import used for
real data (provenance `synthetic_seed`). It refuses to seed twice.

Current dataset: 18 machines (6 FANUC 0i-MF, 6 Siemens 828D, 6 Mitsubishi M70V/M700V), 36 months
(2023-11 to 2026-10), 2,236 incidents. Every row has `is_synthetic = true`; descriptions, causes and
resolutions are prefixed `[SYNTHETIC]`.

Built-in patterns: FANUC increasing trend, Siemens decreasing, Mitsubishi flat; summer seasonality for
thermal, coolant and lubrication alarms; one to two chronic alarms per machine; severity-dependent downtime
(log-normal) and resolution time; incidents from the last 21 days may be open or in progress.

Alarm numbers were chosen to exist in the supplied manuals so Diagnose can show manual and historical
evidence together. The descriptive text is invented test data and is never used as manual knowledge.

Visibility: while synthetic rows exist the console shows a "Demo data" banner; History rows are marked
"demo"; drawers, Diagnose, Assistant and forecasts state that figures include synthetic records; CSV exports
carry a `SYNTHETIC`/`real` column.

Replacing with real data:

1. Register real machines (Administration or `POST /api/v1/machines`).
2. Import real history from History > Import CSV (engineer or admin); validation must pass with zero errors.
3. Administration > System > "Remove synthetic data" (or `cnc-clarity purge-synthetic`). This is audited.
4. Retrain forecasts (Forecasting > Retrain models, or `make train`).
