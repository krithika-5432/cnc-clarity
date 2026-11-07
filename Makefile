# CNC Clarity developer commands (Unix shells). Windows PowerShell: scripts/dev.ps1 <command>.
API := apps/api
UV := uv --project $(API) run
.DEFAULT_GOAL := help

.PHONY: help setup db-local seed ingest dev dev-api dev-web worker test test-api test-web e2e audit create-admin \
        train eval openapi lint docker-up

help:
	@echo "setup        Install Python + JS dependencies, prepare .env, run migrations, check services"
	@echo "seed         Load synthetic demo history (flagged is_synthetic) and train forecasts"
	@echo "ingest       Discover, extract, chunk, embed and index manuals in data/manuals/<brand>/"
	@echo "dev          Start API and web (expects PostgreSQL; Redis and Ollama optional but reported)"
	@echo "test         Backend (pytest) and frontend (Vitest) tests"
	@echo "e2e          Playwright end-to-end tests (needs running stack)"
	@echo "audit        Ruff, Bandit, mypy, pip-audit, pnpm audit, gitleaks/trivy when installed"
	@echo "create-admin Create an administrator interactively (no default password)"

setup:
	@test -f .env || (cp .env.example .env && echo "Created .env from .env.example - edit secrets before continuing")
	uv sync --project $(API)
	pnpm install
	$(UV) python -m cnc_clarity.cli migrate
	$(UV) python -m cnc_clarity.cli check || true

# Local PostgreSQL 16 + pgvector without Docker (uses the pgserver dev dependency).
db-local:
	$(UV) python scripts/local_postgres.py start

seed:
	$(UV) python -m cnc_clarity.cli seed
	$(UV) python -m cnc_clarity.cli train-forecast

ingest:
	$(UV) python -m cnc_clarity.cli ingest

dev:
	$(MAKE) -j2 dev-api dev-web

dev-api:
	cd $(API) && uv run uvicorn cnc_clarity.main:app --host 127.0.0.1 --port 8000 --reload

dev-web:
	pnpm --filter @cnc-clarity/web dev

worker:
	cd $(API) && uv run arq cnc_clarity.workers.arq_worker.WorkerSettings

test: test-api test-web

test-api:
	cd $(API) && uv run pytest

test-web:
	pnpm --filter @cnc-clarity/web test

e2e:
	pnpm --filter @cnc-clarity/web e2e

eval:
	$(UV) python -m cnc_clarity.cli eval --out data/eval/results.json

train:
	$(UV) python -m cnc_clarity.cli train-forecast

openapi:
	$(UV) python -m cnc_clarity.cli export-openapi packages/api-schema/openapi.json
	pnpm --filter @cnc-clarity/api-schema generate

lint:
	cd $(API) && uv run ruff check src tests && uv run mypy src
	pnpm --filter @cnc-clarity/web typecheck

audit:
	cd $(API) && uv run ruff check --select S src
	cd $(API) && uv run bandit -q -r src -c pyproject.toml
	cd $(API) && uv run mypy src
	cd $(API) && uv run pip-audit
	pnpm audit --prod
	-command -v gitleaks >/dev/null && gitleaks detect --no-banner --config .gitleaks.toml || echo "gitleaks not installed: skipped"
	-command -v trivy >/dev/null && trivy fs --scanners vuln,secret,misconfig --skip-dirs node_modules . || echo "trivy not installed: skipped"

create-admin:
	$(UV) python -m cnc_clarity.cli create-admin

docker-up:
	docker compose up -d --build
