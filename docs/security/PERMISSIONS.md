# Permission matrix

Source of truth: `apps/api/src/cnc_clarity/auth/permissions.py`. Default deny: a permission that is not
listed is refused for every role. The role is always read from the database on each request.

| Permission | Viewer | Operator | Technician | Engineer | Admin |
|---|:-:|:-:|:-:|:-:|:-:|
| machines:read | yes | yes | yes | yes | yes |
| machines:write | | | yes | yes | yes |
| history:read | yes | yes | yes | yes | yes |
| history:write (edit incidents) | | | yes | yes | yes |
| history:import (CSV) | | | | yes | yes |
| insights:read | yes | yes | yes | yes | yes |
| manuals:read (library, viewer, PDF) | yes | yes | yes | yes | yes |
| manuals:upload | | | | | yes |
| diagnose:run | yes | yes | yes | yes | yes |
| diagnose:save (record outcome) | | yes | yes | yes | yes |
| assistant:use | yes | yes | yes | yes | yes |
| forecast:read | yes | yes | yes | yes | yes |
| forecast:train | | | | | yes |
| ingestion:manage | | | | | yes |
| users:manage | | | | | yes |
| audit:read | | | | | yes |
| system:read | | | | | yes |
| synthetic:purge | | | | | yes |

Ownership checks: conversations and their messages/feedback are visible only to their owner (404
otherwise). A diagnosis can be saved only by the user who ran it. Sessions can be revoked only by their owner.

Self-registration creates `viewer` accounts (configurable to `operator` via `REGISTRATION_DEFAULT_ROLE`); the
register endpoint rejects any `role` field. Administrators cannot demote or deactivate themselves.
Machine access restrictions were removed per A11 (all roles may read all machines).
