# Security policy

Please report vulnerabilities privately through GitHub Security Advisories ("Report a vulnerability") on the
repository instead of opening a public issue. Include steps to reproduce, affected version and impact. We aim
to acknowledge reports within 5 working days.

Supported versions: the latest release on `main`.

Security design and the latest audit record: `docs/security/AUDIT.md` and `docs/security/PERMISSIONS.md`.
Deployment requirements: HTTPS via Caddy, `APP_ENV=production`, `COOKIE_SECURE=true`, a random
`JWT_SECRET` of at least 32 characters, unique database role passwords, and the database and Redis kept on the
internal network only.
