# CNC Clarity

**CNC alarm intelligence with answers cited from the manufacturer's manual.**

When a CNC machine stops with an alarm, enter the code and CNC Clarity explains what it means, the likely
causes and what to check, quoting the exact manual page. If the manual does not cover it, it says so instead of
guessing. It also shows how the same fault was fixed before, fault trends, and maintenance forecasts.
All AI runs locally with Ollama; no external AI service is used.

**Live:** https://cnc-clarity.tail8e1edb.ts.net (hosted on the owner's computer; available while it is on)

## Features

- **Diagnose:** alarm code to explanation, causes and checks, with manual page citations
- **Assistant:** chat about alarms, manuals and past incidents
- **History:** past incidents and resolutions, CSV import
- **Insights:** recurring alarms, downtime, severity and trends
- **Forecasting:** statistical forecasts of fault counts, with backtest accuracy
- **Manuals:** FANUC, Siemens SINUMERIK and Mitsubishi Electric; each manufacturer kept separate
- **Admin:** users and roles, manual ingestion, audit log, system status

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS 4, Three.js |
| Backend | Python 3.12, FastAPI, SQLAlchemy, Alembic |
| Database | PostgreSQL 16 + pgvector |
| AI | Ollama (Llama 3.2 3B), BGE-small embeddings |
| Forecasting | statsmodels |
| Jobs and limits | Redis, arq worker |
| Deployment | Docker Compose, Caddy, Tailscale Funnel |

## Run with Docker

Requirements: Docker Desktop (8 GB memory for Docker), Python 3, about 25 GB free disk.

```powershell
.\scripts\deploy.ps1 up        # build and start everything (creates .env.docker with random secrets)
.\scripts\deploy.ps1 admin     # create the first administrator
.\scripts\deploy.ps1 seed      # optional: synthetic demo data (labelled in the app)
.\scripts\deploy.ps1 ingest    # index PDF manuals placed in data/manuals/<brand>/
.\scripts\deploy.ps1 funnel    # publish a public HTTPS address (needs Tailscale)
.\scripts\deploy.ps1 down      # stop (data is kept)
```

Linux/macOS: use `./scripts/deploy.sh` with the same commands. Local address: http://localhost:8080.
Full guide: [docs/runbooks/deployment.md](docs/runbooks/deployment.md).

## Project structure

```
apps/api/        FastAPI backend, worker, tests
apps/web/        Next.js frontend, unit and E2E tests
infra/           Dockerfiles, Caddy, PostgreSQL roles
scripts/         deployment and setup scripts
data/seed/       synthetic demo data
docs/            architecture, decisions, runbooks, security
```

## Security

Argon2id passwords, HttpOnly secure cookies, CSRF protection, role-based access, append-only audit log, rate
limiting, and a database role without schema rights. Secrets stay in `.env.docker`, which is never committed.

## Notes

- Manufacturer manuals are not included (copyright); add your own PDFs.
- Demo history data is synthetic and marked as such in the app.
