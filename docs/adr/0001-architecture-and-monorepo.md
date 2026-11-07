# ADR 0001: Monorepo layout, single origin and service boundaries

Status: Accepted (2026-11-07)

## Context

CNC Clarity needs a typed web console, a Python API that owns retrieval, history and forecasting, a
relational store with vector search, and a local LLM. The specification fixes the stack and asks for an
`apps/` + `packages/` monorepo without generic `frontend/` and `backend/` folders.

## Decision

- `apps/web`: Next.js 16 App Router, TypeScript strict, Tailwind CSS v4, TanStack Query.
- `apps/api`: FastAPI on Python 3.12 with SQLAlchemy 2.0 (synchronous sessions), Alembic and Pydantic v2.
  Layers: `api/v1` (routers only) -> `services` (business logic) -> `repositories` / `rag` / `forecasting`
  (data access and algorithms) -> `models` (ORM).
- `packages/api-schema`: the FastAPI OpenAPI document and the TypeScript types generated from it with
  `openapi-typescript`; the web client uses `openapi-fetch` (A15). CI regenerates and fails on drift.
- Single origin (A4): the browser only talks to `/api/v1` on the web origin. Development uses a Next.js
  rewrite to the API; production uses Caddy (`/api/*` to FastAPI, everything else to Next.js). No CORS
  configuration and no cross-site cookies are needed.
- Synchronous SQLAlchemy sessions with FastAPI's threadpool. The heavy operations (embedding, LLM calls,
  PDF parsing) are CPU or network bound in libraries that are synchronous anyway; async database drivers
  would add complexity without a measurable benefit at this scale. Streaming responses run in their own
  session (see ADR 0008).

## Consequences

- One `uv.lock` lives in `apps/api` (the only Python project) instead of the repository root.
- The Next.js dev proxy needed `proxyTimeout` raised to 300 s and compression disabled so long CPU
  inference and Server-Sent Events work through it.
