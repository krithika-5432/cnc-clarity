# Contributing

1. Fork and create a branch from `main`.
2. Install: `make setup` (Windows: `.\scripts\dev.ps1 setup`) and `pre-commit install`.
3. Keep the evidence rules: manual knowledge, fault history and forecasts stay separate; never add hardcoded
   alarm explanations, fake statistics or invented citations to runtime code. Fixtures belong in tests only.
4. Schema changes go through Alembic migrations (`uv run alembic revision --autogenerate`), run as the owner role.
5. API changes: run `make openapi` and commit `packages/api-schema` so generated types stay in sync (CI checks).
6. Before opening a pull request: `make lint`, `make test`, and `make e2e` when UI flows change.
7. No emojis in code, UI, docs, logs or commit messages. Use Lucide icons in the UI.
8. Do not commit manufacturer PDFs, model weights, `.env` files or secrets.

Decisions that change architecture need an ADR in `docs/adr/`.
