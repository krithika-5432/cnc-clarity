# CNC Clarity

**CNC alarm intelligence with answers cited from the manufacturer's manual.**

When a CNC machine stops with an alarm, enter the code and CNC Clarity explains what it means, the likely
causes and what to check, quoting the exact manual page. If the manual does not cover it, it says so instead of
guessing. It also shows how the same fault was fixed before, fault trends, and maintenance forecasts.
All AI runs locally with Ollama; no external AI service is used.

## Live links

| Link | What it is | Available |
|---|---|---|
| **https://cnc-clarity.vercel.app** | Frontend on Vercel (main link) | Website always; sign-in and AI while the host computer is on |
| https://cnc-clarity.tail8e1edb.ts.net | Full app served directly from the host computer | While the host computer is on |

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
| Hosting | Docker Compose, Caddy, Tailscale Funnel, Vercel |

## Deployment

The project uses two free deployments that work together.

```
                         ┌───────────── Vercel (always on) ─────────────┐
Visitor ──HTTPS──────────► Next.js frontend: pages, 3D hero, demo video  │
                         │ /api/v1/* is forwarded to the host computer  │
                         └──────────────────────┬───────────────────────┘
                                                │ HTTPS (Tailscale Funnel)
                         ┌──────────────────────▼──── Host computer (Docker) ──┐
                         │ Caddy → FastAPI API + worker → PostgreSQL, Redis,   │
                         │         Next.js            Ollama (local AI)        │
                         └─────────────────────────────────────────────────────┘
```

### 1. Full app with Docker on the host computer (backend, AI, database)

Everything runs in Docker on one computer: database, Redis, Ollama, API, worker, website and Caddy.
Tailscale Funnel publishes it at a fixed free HTTPS address. A free cloud server cannot run the AI model, so this
computer is the server: **sign-in and AI features work only while it is on, awake and online, with Docker
Desktop running.**

Requirements: Docker Desktop (8 GB memory for Docker), Python 3, Tailscale, about 25 GB free disk.

```powershell
.\scripts\deploy.ps1 up        # build and start everything (creates .env.docker with random secrets)
.\scripts\deploy.ps1 admin     # create the first administrator
.\scripts\deploy.ps1 seed      # optional: synthetic demo data (labelled in the app)
.\scripts\deploy.ps1 ingest    # index PDF manuals placed in data/manuals/<brand>/
.\scripts\deploy.ps1 funnel    # publish at https://cnc-clarity.<tailnet>.ts.net
.\scripts\deploy.ps1 url       # print the public address
.\scripts\deploy.ps1 down      # stop (data is kept)
```

Linux/macOS: `./scripts/deploy.sh` with the same commands. Local address: http://localhost:8080.

### 2. Frontend on Vercel (always online)

The Next.js frontend is deployed on Vercel's free plan, so the website, 3D hero and demo video load even when
the host computer is off. Vercel forwards `/api/v1/*` to the host computer, so signing in and every feature work
whenever deployment 1 is running. When it is off, the site shows "The CNC Clarity API is not reachable".

| Vercel setting | Value |
|---|---|
| Root directory | `apps/web` (with "include files outside the root directory" on) |
| Framework | Next.js, Node.js 24 |
| Environment variable | `API_INTERNAL_URL=https://cnc-clarity.<tailnet>.ts.net` |

On the host, `.env.docker` contains `TRUSTED_ORIGINS=https://cnc-clarity.vercel.app` so the API accepts
requests from the Vercel site. Redeploy after frontend changes with `vercel deploy --prod` from the repository
root; `.vercelignore` makes sure only the frontend code is uploaded.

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
limiting, and a database role without schema rights. Secrets stay in `.env.docker`, which is never committed
or uploaded to Vercel.

## Notes

- Manufacturer manuals are not included (copyright); add your own PDFs.
- Demo history data is synthetic and marked as such in the app.

