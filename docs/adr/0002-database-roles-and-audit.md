# ADR 0002: Database roles, append-only audit log and schema conventions

Status: Accepted (2026-11-07)

## Decision

- PostgreSQL 16 with pgvector. UUID primary keys, `timestamptz` columns stored in UTC.
- Three roles (`infra/postgres/init-roles.sql`):
  - `cnc_owner` owns the schema and is used only by Alembic (`MIGRATION_DATABASE_URL`).
  - `cnc_app` is the application role: SELECT/INSERT/UPDATE/DELETE only, no `CREATE` on the schema.
  - `cnc_readonly` has SELECT for analytics.
- The initial migration grants table privileges, revokes UPDATE/DELETE/TRUNCATE on `audit_log` from
  `cnc_app`, and installs a `BEFORE UPDATE OR DELETE` trigger that raises for every role. Both the
  revocation and the trigger are covered by tests (`test_audit_log_is_append_only_for_app_role_and_owner`).
- Enumerations are stored as `VARCHAR` with `CHECK` constraints (SQLAlchemy `native_enum=False`) so new
  values need only a constraint change, not an `ALTER TYPE` migration.
- `manual_chunks.tsv` is a stored generated `tsvector` (weighted: alarm code and title A, section B, body C)
  with a GIN index; `alarm_codes_norm` is a `text[]` with a GIN index for exact alarm matching.
- A `diagnoses` table (A6) stores every analysis with retrieved chunk ids and scores, the validated LLM
  output, refusal flag, model, prompt version and embedding model. Saving an outcome copies provenance from
  this row on the server; request bodies that try to supply provenance are rejected (unknown fields).
- Partitioning `manual_chunks` by manufacturer was not justified at ~5,000 chunks; isolation is enforced by
  the `WHERE controller_brand = :brand` predicate in every retrieval query (ADR 0004).

## Consequences

Tests truncate tables as the owner role (TRUNCATE does not fire row-level triggers). Backups must be taken
as the owner or a superuser (see `docs/runbooks/backup.md`).
