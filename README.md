# CNC Clarity

**CNC alarm intelligence with answers cited from the manufacturer's manual.**

When a CNC machine stops with an alarm, enter the code and CNC Clarity explains what it means, the likely
causes and what to check, quoting the exact manual page. If the manual does not cover it, it says so instead of
guessing. It also shows how the same fault was fixed before, fault trends, and maintenance forecasts.
All AI runs locally with Ollama; no external AI service is used.

![CNC Clarity landing page](apps/web/public/images/hero/cnc-3d-poster.jpg)

## Live application

| Link | What it is | Available |
|---|---|---|
| **https://cnc-clarity.vercel.app** | Frontend on Vercel (main link) | Website always; sign-in and AI while the host computer is on |
| https://cnc-clarity.tail8e1edb.ts.net | Full app served directly from the host computer | While the host computer is on |

## Documentation

| Document | Contents |
|---|---|
| [Project documentation (PDF)](docs/CNC-Clarity-Documentation.pdf) | What the project is, how it works, architecture diagrams, tech stack, security, testing, novelty and user guide |
| [Deployment guide](docs/runbooks/deployment.md) | Step-by-step setup of both deployments, daily commands, security notes and backups |

## Features

- **Diagnose:** alarm code to explanation, causes and checks, with manual page citations
- **Assistant:** chat about alarms, manuals and past incidents
- **History:** past incidents and resolutions, CSV import
- **Insights:** recurring alarms, downtime, severity and trends
- **Forecasting:** statistical forecasts of fault counts, with backtest accuracy
- **Manuals:** FANUC, Siemens SINUMERIK and Mitsubishi Electric; each manufacturer kept separate
- **Admin:** users and roles, manual ingestion, audit log, system status

## Screenshots

**Diagnose:** explanation, causes and checks with manual page citations

![Diagnose](apps/web/public/images/screens/diagnose.png)

**Assistant:** answers from the manual and from plant history

![Assistant](apps/web/public/images/screens/assistant.png)

**Plant insights:** recurring alarms, downtime and trends

![Plant insights](apps/web/public/images/screens/insights.png)

## Deployment

The project uses two free deployments that work together.

### 1. Full app with Docker on the host computer

Everything (database, Redis, Ollama, API, worker, website and Caddy) runs in Docker on one computer, and
Tailscale Funnel publishes it at a fixed free HTTPS address. A free cloud server cannot run the AI model, so
**sign-in and AI features work only while this computer is on, awake and online, with Docker Desktop running.**

### 2. Frontend on Vercel (always online)

The Next.js frontend runs on Vercel's free plan, so the website, 3D hero and demo video load even when the host
computer is off. Vercel forwards API requests to the host computer, so every feature works whenever deployment 1
is running. When it is off, the site shows "The CNC Clarity API is not reachable".

Setup steps and commands for both: **[docs/runbooks/deployment.md](docs/runbooks/deployment.md)**.

## Security

Argon2id passwords, HttpOnly secure cookies, CSRF protection, role-based access, append-only audit log, rate
limiting, and a database role without schema rights. Secrets stay in `.env.docker`, which is never committed
or uploaded to Vercel.

## Notes

- Manufacturer manuals are not included (copyright); add your own PDFs.
- Demo history data is synthetic and marked as such in the app.
