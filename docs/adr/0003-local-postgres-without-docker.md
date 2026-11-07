# ADR 0003: Local PostgreSQL without Docker for development

Status: Accepted (2026-11-07)

## Context

Docker Compose is the standard way to run the stack, but the initial development machine (Windows 11)
had no Docker, PostgreSQL or Redis installed.

## Decision

- Keep `docker-compose.yml` as the reference deployment (db, redis, ollama, mailpit, api, worker, web,
  caddy).
- Add `scripts/local_postgres.py`, which runs the PostgreSQL 16.2 + pgvector binaries shipped by the
  `pgserver` Python package (a dev dependency only). It initialises `var/pgdata`, listens on localhost and
  applies the same `init-roles.sql` as the Compose database.
- On Windows the postmaster is started with its own hidden console (`CREATE_NO_WINDOW`); when it shared the
  caller's console, new backends failed with `STATUS_DLL_INIT_FAILED` after that console closed.

## Consequences

The Docker Compose path was written but could not be executed in the development environment; it is
documented as untested in the final report and README.
