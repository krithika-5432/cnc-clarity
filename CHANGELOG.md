# Changelog

## 0.1.0 - 2026-11-07

Initial implementation.

- FastAPI backend: PostgreSQL 16 + pgvector schema (Alembic), owner/app/read-only roles, append-only audit log.
- Authentication: Argon2id, JWT access cookies, rotating refresh tokens with reuse detection, CSRF, lockout,
  password reset and invitations by email, session management.
- Manual ingestion for FANUC, Siemens and Mitsubishi PDFs with structure-aware alarm chunking, OCR reporting,
  bge-small embeddings and job tracking.
- Hybrid retrieval (exact code, full-text, vector, RRF) with strict controller isolation and a relevance gate.
- Grounded Ollama generation with citation validation (prompt grounded-v3); Diagnose and Assistant (SSE stages).
- Historical intelligence, Plant Insights aggregates, CSV import with dry-run, synthetic demo dataset.
- Forecasting with seasonal-naive and ETS models, rolling-origin backtests and JSON artefacts.
- Next.js 16 console: landing page, auth screens, Home, Insights, Diagnose, Assistant, Forecasting, History,
  Manuals viewer, Settings and Administration.
- Tests: 58 pytest, 12 Vitest, 11 Playwright; retrieval evaluation set built from the supplied manuals.
