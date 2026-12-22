# Deployment: Docker Compose + Tailscale Funnel (free)

The whole stack runs on one computer with Docker. Tailscale Funnel (free personal plan) gives it a fixed public
HTTPS address, `https://cnc-clarity.<tailnet>.ts.net`, without buying a domain or opening router ports.
Live instance: **https://cnc-clarity.tail8e1edb.ts.net** (while the host computer is on).

```
Browser --HTTPS--> Tailscale Funnel relay --> tailscaled (host) --> 127.0.0.1:8080 caddy --+--> /api/*  api:8000
                                                                                         +--> other    web:3000
api / worker --> db (PostgreSQL 16 + pgvector), redis, ollama (local LLM), mailpit (email catcher)
```

| Service | Purpose | Persistent data |
|---|---|---|
| `db` | PostgreSQL 16 with pgvector | volume `pgdata` |
| `redis` | rate limits, job queue | none (transient by design) |
| `ollama` | local LLM | volume `ollama` |
| `ollama-pull` | one-shot: downloads `LLM_MODEL` | |
| `migrate` | one-shot: Alembic migrations (schema-owner role) | |
| `api`, `worker` | FastAPI and the arq background worker | volumes `hf-models`, `forecast-models`; `./data/manuals` |
| `web` | Next.js production server | |
| `caddy` | single-origin reverse proxy, `127.0.0.1:8080` | volume `caddy-data` |
| `tunnel` | optional Cloudflare quick tunnel (`--profile cloudflare`), random address | |
| `mailpit` | catches outgoing email, UI `http://localhost:8025` | |

## Why the host is your own computer

No free cloud tier offers the memory a local LLM needs (Ollama with `llama3.2:3b` needs about 4 GB of RAM;
the full stack about 6–8 GB) together with PostgreSQL and the embedding model. The app therefore runs on your
computer, and **the public URL works only while the computer is on, awake and connected, and Docker Desktop is
running.**

## Requirements

- Windows 10/11 with WSL 2 and Docker Desktop, or Linux/macOS with Docker Engine + Compose v2.
  Docker Desktop: allow it at least 8 GB of memory (Settings > Resources).
- About 25 GB of free disk: images about 16 GB (the Ollama image alone is 8.6 GB), LLM 2 GB, embedding
  model, database and build cache. `docker system df` shows usage; `docker builder prune` frees build cache.
- In Docker Desktop keep "Start Docker Desktop when you sign in" enabled (Settings > General) so the site comes
  back by itself after a reboot.
- Python 3 on the host (only for the helper scripts).
- Tailscale for Windows/macOS/Linux and a free account at https://tailscale.com.

## First start

```powershell
git clone https://github.com/krithika-5432/cnc-clarity.git
cd cnc-clarity
git checkout deploy/docker-production
.\scripts\deploy.ps1 up
```

On Linux/macOS use `./scripts/deploy.sh up`. `up` does the following:

1. `scripts/make_env.py` writes `.env.docker` with random database passwords and JWT secret (once; it never
   overwrites). The file is git-ignored. Back it up: the `pgdata` volume keeps the passwords it was created with.
2. `docker compose up -d --build` builds the images, starts PostgreSQL, applies migrations (`migrate`),
   downloads the LLM (`ollama-pull`, first time only) and starts everything with `restart: unless-stopped`.
3. `scripts/tunnel_url.py` prints the public address once Funnel is set up (next section).

## Public address with Tailscale Funnel (once per computer)

```powershell
winget install -e --id Tailscale.Tailscale          # administrator prompt
tailscale up --hostname=cnc-clarity                 # open the printed link, click Connect
.\scripts\deploy.ps1 funnel                         # first time: open the printed link, click Enable
```

The address is `https://cnc-clarity.<tailnet>.ts.net` (`<tailnet>` is your Tailscale account's name, shown in
the admin console under DNS). Put it in `.env.docker` as `WEB_ORIGIN=https://cnc-clarity.<tailnet>.ts.net` and run
`docker compose --env-file .env.docker up -d api worker`. Funnel settings persist; the Tailscale service starts
with Windows. To take the site offline without stopping Docker: `tailscale funnel --https=443 off`.

No Tailscale? `docker compose --env-file .env.docker --profile cloudflare up -d tunnel` starts a Cloudflare quick
tunnel instead (no account; random `trycloudflare.com` address that changes on every restart).

Then create the first administrator, and optionally load data:

```powershell
.\scripts\deploy.ps1 admin    # prompts for email, name and password
.\scripts\deploy.ps1 seed     # synthetic demo history (labelled synthetic in the app) + forecast models
.\scripts\deploy.ps1 ingest   # index the manufacturer PDFs placed in .\data\manuals\<brand>\
```

Manufacturer manuals are not in the repository (licensing). Copy your own PDFs into
`data/manuals/fanuc`, `data/manuals/siemens`, `data/manuals/mitsubishi` before `ingest`, or upload them from
**Manuals** in the app as an administrator.

## Verified on Windows 11 (Docker Desktop 4.103, 16 GB RAM, CPU only)

Build, migrations, model download, seed, forecast training (API and arq worker), ingestion of three manuals,
login, every page and API endpoint, AI diagnosis (about 30 s per answer on CPU), assistant streaming, CSRF and
Origin checks, persistence across `down`/`up`, and all of it again over the public Tailscale Funnel URL (and, earlier, a Cloudflare quick tunnel).

## Day to day

| Task | Command |
|---|---|
| Start (after a reboot Docker restarts the containers by itself) | `.\scripts\deploy.ps1 up` |
| Public URL | `.\scripts\deploy.ps1 url` |
| Take the public URL offline / back online | `tailscale funnel --https=443 off` / `.\scripts\deploy.ps1 funnel` |
| Status | `.\scripts\deploy.ps1 status` |
| Logs | `.\scripts\deploy.ps1 logs` |
| Stop (data kept) | `.\scripts\deploy.ps1 down` |
| Stop and delete all data | `docker compose --env-file .env.docker down -v` (irreversible) |
| Local access without the tunnel | http://localhost:8080 |

## Security notes

- Only Caddy (`127.0.0.1:8080`) and Mailpit (`127.0.0.1:8025`) are published (plus `127.0.0.1:2000` when the
  optional Cloudflare tunnel runs), and only on the loopback interface. Funnel exposes only port 8080. PostgreSQL, Redis, Ollama and the API are internal.
- `APP_ENV=production`: the API refuses weak JWT secrets, development database passwords and insecure cookies,
  and hides the OpenAPI docs. Cookies are `Secure`, `HttpOnly`, `SameSite`.
- Public self-registration is off (`ALLOW_SELF_REGISTRATION=false`); administrators invite users from
  Admin > Users. Visitors who open "Get Started" see a message asking for an invitation. To let anyone sign up
  as a read-only viewer, set `ALLOW_SELF_REGISTRATION=true` in `.env.docker` and run
  `docker compose --env-file .env.docker up -d api` (viewers can still run AI diagnoses on your CPU, rate limited
  to 20 per minute each).
- The Origin check accepts `WEB_ORIGIN` and the host the request arrived on (needed for the changing quick-tunnel
  hostname); state-changing requests still need the double-submit CSRF token.
- Caddy takes the visitor address from `Cf-Connecting-Ip` (Cloudflare) or, in strict right-to-left mode, from the
  `X-Forwarded-For` entry the tunnel appended (Tailscale), so login rate limits apply per visitor rather than to
  everyone behind the tunnel and a client cannot spoof its address.
- Email goes to Mailpit, which does not deliver to real inboxes. Password-reset and invite links can be read
  at http://localhost:8025 on the host. Configure `SMTP_*` for real delivery.

## Frontend on Vercel (always online, free)

The Next.js frontend also runs on Vercel at **https://cnc-clarity.vercel.app**, so the website, 3D hero and demo
video stay online when the host computer is off. Its Next.js rewrite forwards `/api/v1/*` to the Funnel address,
so sign-in and all features work while the Docker stack is running; otherwise the app shows "The CNC Clarity API
is not reachable".

One-time setup (Vercel CLI, `npm i -g vercel`, from the repository root):

```powershell
vercel login
vercel link --yes --project cnc-clarity
vercel project update cnc-clarity --root-directory apps/web --framework nextjs --source-files-outside-root-directory --node-version 24.x
vercel env add API_INTERNAL_URL production      # value: https://cnc-clarity.<tailnet>.ts.net
vercel deploy --prod
```

Then allow the Vercel origin on the host: add `TRUSTED_ORIGINS=https://cnc-clarity.vercel.app` to `.env.docker`
and run `docker compose --env-file .env.docker up -d api worker`.

- `.vercelignore` uploads only `apps/web`, `packages/` and the workspace files: no `.env*`, database, manuals or
  backend code leave the computer.
- The rewrite target is fixed at build time: redeploy (`vercel deploy --prod`) after changing `API_INTERNAL_URL`.
- Requests reach the API from Vercel's servers, so per-IP rate limits apply to Vercel's addresses rather than to
  each visitor; per-account limits still apply.
- Verified: all pages, sign-in, AI diagnosis (about 35 s), assistant, background jobs through Vercel; with the
  host stopped, the public pages and video still load and sign-in shows the "not reachable" notice.

## Own domain (optional, the domain itself is not free)

For an address like `cnc-clarity.com`, add the domain to a free Cloudflare account, create a named tunnel in Zero Trust > Networks > Tunnels pointing to
`http://caddy:8080`, and replace the `tunnel` service command with
`["tunnel", "--no-autoupdate", "run", "--token", "${CLOUDFLARE_TUNNEL_TOKEN}"]`, with the token in
`.env.docker`. Set `WEB_ORIGIN` to that hostname.

## Backups

See [backup.md](backup.md). With Compose:
`docker compose --env-file .env.docker exec db pg_dump -U postgres -Fc cnc_clarity > backup.dump`.
