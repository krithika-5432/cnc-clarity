# CNC Clarity

CNC Clarity is a CNC machine fault intelligence platform. It explains FANUC, Siemens SINUMERIK and
Mitsubishi controller alarms **only from the supplied manufacturer manuals, with document and page
citations**, shows how the same alarm was handled before using **your PostgreSQL fault history**, and
forecasts fault counts with **backtested statistical models**. The three sources are always shown separately.
When the evidence does not support an answer, it says: *Insufficient information available for this fault.*

AI runs locally: Ollama for generation and Sentence Transformers for embeddings. No external AI API key is
needed.

## 1. What it does

| Area | Summary |
|---|---|
| Diagnose | Alarm code + controller (or registered machine) -> hybrid retrieval restricted to that manufacturer -> grounded explanation with validated page citations -> separate historical statistics -> save the outcome to history |
| Assistant | Conversations routed to manual retrieval, SQL history or both; stage events over Server-Sent Events; clickable citations; feedback |
| Plant Insights | SQL aggregates, five charts with text alternatives, filters, drill-through to History, CSV export |
| Forecasting | Seasonal-naive vs exponential smoothing chosen by rolling-origin backtest; refuses when history is too short |
| History | Server-side filter/sort/pagination, audited edits, validated CSV import with dry-run |
| Manuals | Library with real index status and an authenticated page viewer with search |
| Administration | Users and roles, ingestion jobs, append-only audit log, live system health, synthetic-data removal |

## 2. Architecture

```text
Browser -> Caddy (single origin) -> Next.js 16 web          (/*)
                                 -> FastAPI API             (/api/*) -> PostgreSQL 16 + pgvector
                                                                      -> Ollama, Redis, data/manuals
arq worker -> ingestion, embedding, forecast training
```

Details: [docs/architecture/overview.md](docs/architecture/overview.md). Decisions: [docs/adr](docs/adr).

```text
apps/web            Next.js App Router, TypeScript strict, Tailwind v4, Radix, TanStack Query, RHF + Zod, Recharts
apps/api            FastAPI, SQLAlchemy 2, Alembic, PyMuPDF, Sentence Transformers, statsmodels
packages/api-schema OpenAPI document + generated TypeScript types (openapi-typescript / openapi-fetch)
data/manuals/<brand>/  PDFs (git-ignored)   data/seed/  synthetic CSVs   data/eval/  evaluation set
infra/              Dockerfiles, Caddyfile, PostgreSQL roles      scripts/  local Postgres, dev.ps1, eval builder
```

## 3. Technology stack

Frontend: Next.js 16, React 19, TypeScript 5 (strict), Tailwind CSS 4, Radix UI, TanStack Query 5, React Hook
Form, Zod 4, Recharts 3, Sonner, Lucide. Backend: Python 3.12, FastAPI, Pydantic 2, SQLAlchemy 2, Alembic,
psycopg 3, pgvector, Redis + arq, argon2-cffi, PyJWT, PyMuPDF, LangChain text splitters, Sentence Transformers
(`BAAI/bge-small-en-v1.5`), statsmodels, scikit-learn. Tooling: uv, pnpm, Ruff, mypy, Bandit, pip-audit,
pytest, Vitest, Testing Library, Playwright, Docker Compose, GitHub Actions, pre-commit, gitleaks.

## 4. Prerequisites

Python 3.12 (via uv), Node 22+ with pnpm 9, PostgreSQL 16 with pgvector (Docker or the bundled local server),
Ollama. Optional: Redis, Mailpit, Docker. Memory: about 8 GB free for `qwen2.5:7b-instruct`; use
`llama3.2:3b` below that.

## 5. Installation

```bash
cp .env.example .env
make setup
```

Windows PowerShell: `Copy-Item .env.example .env` then `.\scripts\dev.ps1 setup`. Full guide:
[docs/runbooks/local-development.md](docs/runbooks/local-development.md).

## 6. Environment configuration

All settings are typed and validated at startup (`apps/api/src/cnc_clarity/config.py`); see
[.env.example](.env.example). Production refuses to start with an empty, short or default `JWT_SECRET`, with
`COOKIE_SECURE=false`, or with the development database password. The browser only receives
`NEXT_PUBLIC_API_BASE_URL` (`/api/v1`); `API_INTERNAL_URL` is used server-side by Next.js.

## 7. Database setup

- Docker: `docker compose up -d db` creates `cnc_owner` (migrations), `cnc_app` (DML only) and
  `cnc_readonly` from `infra/postgres/init-roles.sql`.
- Without Docker: `make db-local` (`.\scripts\dev.ps1 db-local`) runs PostgreSQL 16 + pgvector from the
  `pgserver` package in `var/pgdata`.
- Migrations: `uv --project apps/api run python -m cnc_clarity.cli migrate` (run as `cnc_owner`).

## 8. Synthetic seed process

`make seed` loads 36 months of synthetic incidents for 18 machines (2,236 rows), all `is_synthetic = true`,
and trains forecasts. A "Demo data" banner is shown while they exist; remove them from Administration >
System after importing real data. See [docs/runbooks/synthetic-data.md](docs/runbooks/synthetic-data.md).

## 9. Ollama installation

Install from <https://ollama.com>, then `ollama pull qwen2.5:7b-instruct` (or `llama3.2:3b`). Compose
includes an `ollama` service with a persistent volume; for GPU use or macOS run Ollama natively and set
`LLM_BASE_URL=http://host.docker.internal:11434`.

## 10. Manual upload locations

Place PDFs in `data/manuals/fanuc/`, `data/manuals/siemens/`, `data/manuals/mitsubishi/` (any file name), or
upload them as an administrator in Administration > Ingestion. Manuals are never committed or served as
public files. See [docs/MANUALS.md](docs/MANUALS.md).

## 11. PDF ingestion

`make ingest` discovers, validates, hashes, extracts page text, reports pages that need OCR, chunks alarm
entries structurally, embeds, and stores chunks in PostgreSQL. Unchanged manuals are skipped.

## 12. Running the application

```bash
make create-admin    # interactive; no default password exists
make dev             # API :8000, web http://localhost:3000
```

Docker: `docker compose up -d --build`, then run `migrate`, `create-admin`, `seed` and `ingest` inside the
`api` container; open <http://localhost:8080>.

## 13. Testing

| Suite | Command | Result on 2026-11-07 |
|---|---|---|
| Backend (pytest, real PostgreSQL + pgvector) | `make test-api` | 58 passed |
| Frontend (Vitest + Testing Library) | `make test-web` | 12 passed |
| End-to-end (Playwright, running stack) | `E2E_ADMIN_EMAIL=... E2E_ADMIN_PASSWORD=... make e2e` | 11 passed (6 landing widths, 4 security, 1 full workflow) |
| Retrieval evaluation | `make eval` | Hit@5 1.0 / 1.0 / 1.0 (FANUC / Siemens / Mitsubishi), 0 isolation violations |

## 14. Security

Argon2id, short-lived JWT in HttpOnly cookies, rotating hashed refresh tokens with reuse detection, CSRF
double-submit, login lockout, Redis-backed rate limits, default-deny RBAC enforced server-side, append-only
audit log, separate database roles, authenticated document access, prompt-injection-resistant grounding with
citation validation. Permission matrix: [docs/security/PERMISSIONS.md](docs/security/PERMISSIONS.md). Audit
record and tool results: [docs/security/AUDIT.md](docs/security/AUDIT.md).

## 15. Known limitations

- Docker Compose, Caddy, Redis, the arq worker and Mailpit were configured but **not run** in the build
  environment (no Docker or Redis installed). The app was tested with local PostgreSQL, in-process job and
  rate-limit fallbacks, and file-based email.
- Tested with `llama3.2:3b` on CPU (the machine had about 5.6 GB free RAM). Answers were grounded and
  correctly cited, but the small model sometimes phrases control reactions as causes. `qwen2.5:7b-instruct`
  was not tested.
- The FANUC PDF is a machine-builder maintenance manual: 77 of 114 pages are drawings without extractable text
  (reported, not indexed) and alarm coverage is limited to its PLC alarm table. No OCR is applied.
- Hero photograph and Aspekta font are not bundled (TODO in [docs/ASSETS.md](docs/ASSETS.md)); a neutral
  placeholder and a system font stack are used.
- gitleaks, Trivy, Semgrep, OWASP ZAP and Lighthouse were not run (tools unavailable); see the audit record.
- Notification preferences are stored but alert emails are not sent.

## Licence

Apache-2.0. Manufacturer names are trademarks of their owners; CNC Clarity is not affiliated with them.
