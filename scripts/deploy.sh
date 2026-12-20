#!/bin/sh
# CNC Clarity Docker deployment (Linux / macOS). Requires Docker with Compose v2 and Python 3.
#   ./scripts/deploy.sh up | funnel | url | status | logs | admin | seed | ingest | down
set -eu
cd "$(dirname "$0")/.."
compose() { docker compose --env-file .env.docker "$@"; }

case "${1:-help}" in
  up)     python3 scripts/make_env.py; compose up -d --build; python3 scripts/tunnel_url.py ;;
  funnel) tailscale funnel --bg 8080; python3 scripts/tunnel_url.py ;;
  url)    python3 scripts/tunnel_url.py ;;
  status) compose ps -a ;;
  logs)   compose logs -f --tail 100 ;;
  admin)  compose exec api cnc-clarity create-admin ;;
  seed)   compose exec api cnc-clarity seed; compose exec api cnc-clarity train-forecast ;;
  ingest) compose exec api cnc-clarity ingest ;;
  down)   compose down ;;
  *)      sed -n '2,3p' "$0" ;;
esac
