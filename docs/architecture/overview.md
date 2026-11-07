# Architecture overview

```text
Browser ──HTTPS──> Caddy :8080 ──/api/*──> FastAPI (uvicorn) ──> PostgreSQL 16 + pgvector
                         │                     │  │  │
                         └────/*────> Next.js  │  │  └──> Ollama (local LLM)
                                               │  └─────> Redis (rate limits, arq queue)
                                               └────────> data/manuals/<brand>/*.pdf (not public)
                                    arq worker ──────────> same DB / manuals / models volumes
```

In development the Next.js dev server proxies `/api/v1/*` to `http://localhost:8000`, giving the same
single-origin behaviour without Caddy.

## Request flows

### Diagnose

1. `POST /api/v1/diagnose/analyze` validates input (Pydantic, unknown fields rejected).
2. If a machine is selected, its controller brand must match; its series becomes the default filter.
3. `ensure_index` checks that an indexed manual exists for the brand and that its embedding configuration
   matches the running one.
4. Exact code, full-text and vector queries run with brand/series filters; results are fused with RRF.
5. Relevance gate: an exact match is required for a typed alarm code. No match returns the refusal sentence
   without calling the LLM.
6. Exact-match chunks are sent to Ollama with the grounding prompt; output is validated (schema, citation ids,
   severity support). Failures produce `llm_unavailable` or `validation_failed`, with raw excerpts shown.
7. Historical statistics come from SQL (`repositories/history.py: alarm_history`), always for the same brand.
8. A `diagnoses` row stores inputs, retrieved chunk ids and scores, validated output and model metadata.
9. `POST /diagnose/{id}/save` creates a `fault_history` row whose provenance is copied from that row.

### Assistant

`POST /assistant/conversations/{id}/messages` returns `text/event-stream`. A rule-based router classifies
the question as `manual`, `history` or `combined`. Manual questions reuse the Diagnose retrieval and grounded
generation; history questions run SQL only (counts, machines, resolutions, downtime); combined questions run
both and return separately labelled blocks. The conversation's pinned manufacturer is never switched
automatically; a question that names another manufacturer gets a context-conflict notice. Each assistant
message stores its manual and history sources in `message_sources`; thumbs up/down go to `message_feedback`.

### Ingestion

`cnc-clarity ingest` (or an admin job) discovers PDFs per brand folder, validates (`%PDF-` signature,
PyMuPDF open, not encrypted with a password), hashes with SHA-256, skips unchanged manuals whose embedding
configuration still matches, extracts page text, strips repeated headers/footers, records pages with too
little text as needing OCR, chunks (brand parsers for alarm entries, recursive splitter fallback), embeds
and stores chunks with page ranges, section, series and alarm codes. Progress and logs are committed to the
`ingestion_jobs` row while running; on failure, partial chunks are deleted and the manual is marked failed.

## Data model (tables)

`users`, `refresh_tokens`, `one_time_tokens`, `machines`, `fault_history`, `manuals`, `manual_chunks`,
`ingestion_jobs`, `diagnoses`, `conversations`, `messages`, `message_sources`, `message_feedback`,
`forecast_models`, `audit_log`. See `apps/api/src/cnc_clarity/models/__init__.py` and the Alembic migration.

## Failure handling

| Condition | Behaviour |
|---|---|
| Database unavailable | 503 `database_unavailable`; readiness red |
| Redis unavailable | Rate limits and jobs fall back in-process; System page shows Redis unavailable |
| No manual index for brand | "RAG index is not available. Run the ingestion command." |
| Extraction failed / scanned pages | Job failed with message; OCR pages listed, not indexed |
| Embedding model unavailable | `embedding_unavailable` status, no retrieval |
| Embedding config mismatch | `embedding_mismatch` refusal until re-ingestion |
| Ollama unavailable / model missing | "Local LLM is unavailable." plus retrieved excerpts, no generated text |
| No / insufficient history | Counts shown as 0 occurrences; typical values "Not available" below 3 records; forecast "Insufficient history for a reliable forecast." with months/weeks still needed |
