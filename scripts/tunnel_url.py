"""Print the public HTTPS address of the running Cloudflare quick tunnel.

    python scripts/tunnel_url.py

cloudflared publishes the hostname it was given on its metrics endpoint (127.0.0.1:2000/quicktunnel).
The address changes every time the tunnel container is recreated.
"""

from __future__ import annotations

import json
import sys
import time
import urllib.request

ENDPOINT = "http://127.0.0.1:2000/quicktunnel"


def main() -> int:
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(ENDPOINT, timeout=5) as resp:
                hostname = json.load(resp).get("hostname")
            if hostname:
                print(f"https://{hostname}")
                return 0
        except OSError:
            pass
        time.sleep(3)
    print("Tunnel address not available yet. Check: docker compose --env-file .env.docker logs tunnel",
          file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
