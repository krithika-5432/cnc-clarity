"""Print the public HTTPS address of this CNC Clarity deployment.

    python scripts/tunnel_url.py

1. Tailscale Funnel (default): https://<machine>.<tailnet>.ts.net, fixed across restarts.
2. Cloudflare quick tunnel (optional `cloudflare` Compose profile): read from cloudflared's metrics endpoint
   (127.0.0.1:2000/quicktunnel); that address changes whenever the tunnel container is recreated.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

QUICK_TUNNEL = "http://127.0.0.1:2000/quicktunnel"
WINDOWS_TAILSCALE = Path(r"C:\Program Files\Tailscale\tailscale.exe")


def tailscale_funnel_url() -> str | None:
    exe = shutil.which("tailscale") or (str(WINDOWS_TAILSCALE) if WINDOWS_TAILSCALE.exists() else None)
    if not exe:
        return None
    try:
        status = json.loads(subprocess.run([exe, "status", "--json"], capture_output=True, text=True,
                                           timeout=15, check=True).stdout)
        funnel = subprocess.run([exe, "funnel", "status"], capture_output=True, text=True,
                                timeout=15, check=False).stdout
    except (OSError, subprocess.SubprocessError, ValueError):
        return None
    name = (status.get("Self") or {}).get("DNSName", "").rstrip(".")
    if status.get("BackendState") == "Running" and name and "Funnel on" in funnel:
        return f"https://{name}"
    return None


def quick_tunnel_url(wait_seconds: int) -> str | None:
    deadline = time.monotonic() + wait_seconds
    while True:
        try:
            with urllib.request.urlopen(QUICK_TUNNEL, timeout=5) as resp:
                hostname = json.load(resp).get("hostname")
            if hostname:
                return f"https://{hostname}"
        except OSError:
            pass
        if time.monotonic() >= deadline:
            return None
        time.sleep(3)


def main() -> int:
    url = tailscale_funnel_url() or quick_tunnel_url(wait_seconds=0 if "--no-wait" in sys.argv else 30)
    if url:
        print(url)
        return 0
    print("No public address found. Run 'tailscale funnel --bg 8080' (see docs/runbooks/deployment.md), "
          "or start the Cloudflare fallback: docker compose --env-file .env.docker --profile cloudflare up -d",
          file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
