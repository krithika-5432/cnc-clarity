# Runbook: local development (Windows and Unix)

## Prerequisites

- Python 3.12 via [uv](https://docs.astral.sh/uv/) (`pip install uv` works), Node.js 22+ and pnpm 9.
- PostgreSQL 16 with pgvector: Docker (`docker compose up -d db`) **or** the bundled local server
  (`make db-local` / `.\scripts\dev.ps1 db-local`), which needs no Docker.
- Ollama (<https://ollama.com>) running natively, with a model pulled:
  - `ollama pull qwen2.5:7b-instruct` (about 8 GB free RAM), or
  - `ollama pull llama3.2:3b` and set `LLM_MODEL=llama3.2:3b` in `.env`.
- Optional: Redis (rate limits shared across processes, arq worker) and Mailpit (password-reset emails).
  Without Mailpit set `SMTP_BACKEND=file` in development; emails are written to `var/mail-outbox/`.

## First run

Unix:

```bash
cp .env.example .env            # set passwords and JWT_SECRET
make db-local                   # or: docker compose up -d db redis mailpit
make setup
make create-admin
make seed
make ingest
make dev                        # http://localhost:3000
```

Windows PowerShell:

```powershell
Copy-Item .env.example .env
.\scripts\dev.ps1 db-local
.\scripts\dev.ps1 setup
.\scripts\dev.ps1 create-admin
.\scripts\dev.ps1 seed
.\scripts\dev.ps1 ingest
.\scripts\dev.ps1 dev
```

## Useful commands

| Task | Command |
|---|---|
| Run API only | `cd apps/api && uv run uvicorn cnc_clarity.main:app --reload` |
| Run worker | `cd apps/api && uv run arq cnc_clarity.workers.arq_worker.WorkerSettings` |
| Readiness JSON | `uv --project apps/api run python -m cnc_clarity.cli check` |
| Retrain forecasts | `make train` |
| Retrieval evaluation | `make eval` |
| Regenerate API types | `make openapi` |
| Stop local Postgres | `uv --project apps/api run python scripts/local_postgres.py stop` |

## Troubleshooting

- "RAG index is not available": run `make ingest`; check Administration > Ingestion for failures.
- "Local LLM is unavailable": start Ollama, check `LLM_BASE_URL`, and `ollama list` shows `LLM_MODEL`.
- Diagnosis takes over a minute on CPU: expected with local inference; the web proxy timeout is 300 s.
- Embedding model download fails: it is fetched once from Hugging Face into `var/models/`; copy that folder
  from another machine for offline installs.
