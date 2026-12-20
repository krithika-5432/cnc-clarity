-- CNC Clarity database roles.
-- cnc_owner    : owns the schema, used only by Alembic migrations (DDL).
-- cnc_app      : application role, DML only, no DDL.
-- cnc_readonly : read-only analytics role.
-- Passwords are supplied by the bootstrap script via psql variables; never hardcode production passwords.

SELECT 'CREATE ROLE cnc_owner LOGIN PASSWORD ' || quote_literal(:'owner_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cnc_owner') \gexec
SELECT 'CREATE ROLE cnc_app LOGIN PASSWORD ' || quote_literal(:'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cnc_app') \gexec
SELECT 'CREATE ROLE cnc_readonly LOGIN PASSWORD ' || quote_literal(:'readonly_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cnc_readonly') \gexec

SELECT 'CREATE DATABASE cnc_clarity OWNER cnc_owner'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'cnc_clarity') \gexec

\connect cnc_clarity
CREATE EXTENSION IF NOT EXISTS vector;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO cnc_app, cnc_readonly;
GRANT CREATE ON SCHEMA public TO cnc_owner;
ALTER DEFAULT PRIVILEGES FOR ROLE cnc_owner IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO cnc_app;
ALTER DEFAULT PRIVILEGES FOR ROLE cnc_owner IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO cnc_app;
ALTER DEFAULT PRIVILEGES FOR ROLE cnc_owner IN SCHEMA public
    GRANT SELECT ON TABLES TO cnc_readonly;
