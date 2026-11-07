# ADR 0006: Authentication, sessions, CSRF and rate limiting

Status: Accepted (2026-11-07)

## Decision

- Passwords: Argon2id (argon2-cffi defaults). Minimum 12 characters with letters and numbers. A dummy hash
  equalises timing for unknown accounts.
- Access token: 15-minute HS256 JWT in the HttpOnly cookie `cc_access` (path `/`). It carries the session
  (refresh family) id; the role is always reloaded from the database, never trusted from the token.
- Refresh token: 7 days, opaque random value in the HttpOnly `SameSite=Strict` cookie `cc_refresh`, path
  `/api/v1/auth`. Only its SHA-256 is stored. Every refresh rotates it within the same family; presenting an
  already-rotated token revokes the whole family (reuse detection). A request whose family has no live token
  is rejected, so session revocation is immediate.
- "Remember me" makes the refresh cookie persistent; otherwise it is a browser-session cookie.
- CSRF: double-submit token (`cc_csrf` cookie, readable by JS, echoed in `X-CSRF-Token`) required on every
  unsafe method except the pre-session auth endpoints; all unsafe requests with a foreign `Origin` are
  rejected.
- Login lockout: 5 failures per email in 15 minutes locks that email for 15 minutes (counted for unknown
  emails too, so the response does not reveal whether an account exists).
- Rate limiting: fixed-window counters in Redis (`INCR`+`EXPIRE`). When Redis is unavailable the limiter
  falls back to an in-process counter so limits stay enforced per API process, and `/admin/system` reports
  Redis as unavailable. `slowapi` was not added: a 60-line limiter with the fallback was simpler and is fully
  tested (both backends).
- Password reset and invitations use single-use, hashed tokens (30 minutes / 72 hours) delivered by SMTP
  (Mailpit in development). Tokens are never logged. `SMTP_BACKEND=file` writes `.eml` files to
  `var/mail-outbox` for development without Mailpit and is refused in production.
