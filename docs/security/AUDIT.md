# Security audit record

Date: 2026-11-07. Environment: Windows 11, Python 3.12.16 (uv), Node 24.17, local PostgreSQL 16.2 + pgvector 0.6.2
(pgserver binaries), Ollama with `llama3.2:3b`. Redis, Docker, gitleaks, Trivy, Semgrep and OWASP ZAP were
**not installed** in this environment.

The 20 audit tasks from the specification are not built-in commands; each was performed manually as below.

| # | Task | What was done | Command / evidence | Result |
|---|---|---|---|---|
| 1 | /hide-api-key | No external API keys are used (local Ollama, local embeddings). Secrets only via environment; `.env` git-ignored; `.env.example` holds placeholders. | `git ls-files \| grep .env$` | Pass: no `.env` tracked |
| 2 | /check-env-variables | Typed settings (`config.py`) validated at startup; production refuses empty/short/default `JWT_SECRET`, `COOKIE_SECURE=false`, `SMTP_BACKEND=file` and the dev DB password. | `Settings._validate` | Pass |
| 3 | /protect-admin-routes | All admin endpoints use `require(<admin permission>)`; tests assert 403 for viewer, operator, technician and engineer. UI shows a 403 page. | `test_lower_roles_get_403_on_admin_routes`, E2E `a lower-role user cannot access administration` | Pass |
| 4 | /add-authentication | Argon2id, 15-min JWT access cookie, rotating hashed 7-day refresh tokens with reuse detection, logout and session revocation. | `tests/test_auth.py` (13 tests) | Pass |
| 5 | /check-user-access | Default-deny permission matrix; ownership checks on conversations, diagnoses and sessions. | `test_permission_matrix_is_monotonic`, `test_assistant_conversation_ownership` | Pass |
| 6 | /sanitize-forms | Pydantic models reject unknown fields (`extra="forbid"`), length/pattern limits; Zod on the client; alarm codes restricted to `[A-Za-z0-9 ._/-]`. | `test_register_assigns_safe_default_role_and_rejects_role_field`, `test_save_outcome_creates_history_with_server_provenance` | Pass |
| 7 | /protect-against-xss | React escapes all output; no `dangerouslySetInnerHTML`; CSP `default-src 'self'` on the web, `default-src 'none'` on JSON API responses. Manual text is rendered as text. | `grep -r dangerouslySetInnerHTML apps/web/src` (none) | Pass (CSP allows inline scripts/styles required by Next.js; see open findings) |
| 8 | /add-rate-limits | Login (per IP and per-email lockout), register, refresh, forgot/reset password, diagnose, assistant, uploads. Redis backend with in-process fallback. | `test_rate_limit_enforced`, `test_rate_limit_with_redis_backend`, `test_login_lockout_after_failures` | Pass (Redis itself not available locally; tested with fakeredis) |
| 9 | /secure-api-endpoints | Every non-public route requires authentication; generic error bodies without stack traces; request size limits (1 MB JSON, 10 MB CSV, 100 MB PDF). | `test_unauthenticated_requests_rejected`, `core/errors.py` | Pass |
| 10 | /check-cors-settings | No CORS middleware: single origin via reverse proxy (A4). Foreign `Origin` on unsafe requests rejected. | `test_cross_origin_post_rejected` | Pass |
| 11 | /add-security-headers | API: nosniff, DENY, Referrer-Policy, Permissions-Policy, COOP, CSP, HSTS in production, `no-store`. Web: same set via `next.config.ts`; Caddy adds HSTS. | `test_security_headers_present` | Pass |
| 12 | /turn-off-debug-mode | FastAPI `debug=False`; OpenAPI docs disabled in production; Next.js `poweredByHeader: false`. | `main.py` | Pass |
| 13 | /update-dependencies | Fresh resolution on 2026-11-07 (uv.lock, pnpm-lock.yaml). | `uv sync`, `pnpm install` | Done |
| 14 | /remove-unused-packages | slowapi and Framer Motion not added (ADR 0006/0010); every listed dependency is imported. | review | Pass |
| 15 | /check-exposed-files | Manuals stored outside `public/`, served only via authenticated endpoints with path-traversal guard; uploads get random server-side names. | `test_manual_file_requires_auth_and_blocks_traversal`, `git ls-files \| grep -i pdf` (none) | Pass |
| 16 | /secure-database | Separate owner/app/read-only roles; app role has no DDL; audit log append-only via revoke + trigger; parameterised SQL only. | `test_app_role_has_no_ddl`, `test_audit_log_is_append_only_for_app_role_and_owner` | Pass |
| 17 | /hash-passwords | Argon2id (`$argon2id$` prefix asserted). | `test_password_is_argon2id` | Pass |
| 18 | /check-git-for-secrets | gitleaks **not installed**; manual regex scan of all tracked files for AWS keys, private keys, Slack/GitHub/OpenAI-style tokens and populated `JWT_SECRET`. gitleaks runs in CI (`.github/workflows/ci.yml`) and pre-commit. | `git ls-files \| xargs grep -nIE "(AKIA...\|BEGIN ... PRIVATE\|ghp_...\|sk-...\|JWT_SECRET=.{8,})"` | No matches. gitleaks itself: **not run** |
| 19 | /run-security-audit | See tool table below. | | Partial |
| 20 | /make-no-mistakes | Full test suites, type checks and a production build run; findings fixed (see below). | | See open findings |

## Tool results

| Tool | Command | Result |
|---|---|---|
| Ruff (incl. `S` security rules) | `uv run ruff check src tests` | All checks passed |
| Bandit | `uv run bandit -q -r src -c pyproject.toml` | 0 issues after fixes. Fixed: 4 x B101 assert in runtime paths, B615 unpinned Hugging Face download (now pinned revision). 3 x B608 on retrieval SQL reviewed and annotated `# nosec B608`: queries are built only from constant fragments, all values are bound parameters. |
| mypy | `uv run mypy src` | Success: no issues found in 61 source files (19 typing issues fixed) |
| pip-audit | `uv run pip-audit` | No known vulnerabilities found (local package skipped as not on PyPI) |
| pnpm audit | `pnpm audit --prod` | No known vulnerabilities found |
| TypeScript | `tsc --noEmit` | No errors |
| gitleaks | n/a | **Not run** (not installed). Configured in CI and pre-commit. |
| Trivy | n/a | **Not run** (not installed). Configured in CI. |
| Semgrep | n/a | **Not run** (not installed). |
| OWASP ZAP | n/a | **Not run** (not installed; requires Docker or Java ZAP). Recommended: `docker run -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t http://host.docker.internal:8080` |
| Lighthouse | `npx lighthouse@12.8.2 http://localhost:3100/` (production build) | **Not run successfully**: chrome-launcher failed with `spawn UNKNOWN` in this environment. No scores are claimed. |

## Defects found and fixed during the audit

- `client_ip` passed non-IP strings into an `INET` column (500 on login from some clients). Now validated.
- Re-ingestion marked a manual `processing` before checking whether it was unchanged, so unchanged manuals
  were re-embedded. Fixed and covered by `test_reingest_skips_unchanged`.
- Mitsubishi servo alarms ("S01/S03/S04 0025") were not matchable by their displayed code. Fixed in the
  chunker; existing index backfilled; caught by the evaluation set.
- The LLM reported "LOW" (from the message "LOW WAY LUBE") as a manual-stated severity. Severity is now kept
  only when it appears on a severity/reaction line of a cited passage.

## Open findings / accepted risks

1. Web CSP allows `'unsafe-inline'` scripts and styles (required by Next.js without a nonce setup). Mitigated by
   React escaping and no HTML injection points. Follow-up: nonce-based CSP.
2. Without Redis, rate limits are per API process and in-process jobs are lost on restart (ADR 0007).
3. gitleaks, Trivy, Semgrep, OWASP ZAP and Lighthouse results are pending; run them where the tools are
   available (commands above).
4. Backups are not encrypted by the application; follow `docs/runbooks/backup.md` (encrypt with age/GPG).
5. Notification preferences are stored but alert emails are not implemented.
