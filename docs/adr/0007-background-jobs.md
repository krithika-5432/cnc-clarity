# ADR 0007: Background jobs (arq) with an in-process fallback

Status: Accepted (2026-11-07)

## Decision

- Long work (manual ingestion and embedding, forecast training) never runs inside the HTTP request. The API
  enqueues it to an arq worker (separate Compose service `worker`) backed by Redis (A5).
- Job state lives in PostgreSQL: `ingestion_jobs` (status, pages processed, chunks created, OCR pages,
  error, log) and `forecast_models`. The UI polls these records; progress shown is what the job wrote.
- When Redis is unavailable, `workers/jobs.py` runs the job on a single-thread executor in the API process.
  The response says which path was used (`execution: arq | in_process`).
- `make ingest` / `cnc-clarity ingest` runs the same pipeline synchronously from the command line and prints
  the per-file report.

## Consequences

Without Redis, a job is lost if the API process stops mid-run; the job row then remains `running` and a
re-index or retry can be started from Administration > Ingestion.
