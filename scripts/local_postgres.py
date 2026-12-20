"""Run a local PostgreSQL 16 + pgvector cluster without Docker.

Uses the PostgreSQL binaries bundled by the `pgserver` Python package (dev dependency).
Intended for developer machines where Docker is not available (see docs/adr/0003).

Usage (from repo root):
    uv run --project apps/api python scripts/local_postgres.py start|stop|status|init
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "var" / "pgdata"
LOG = ROOT / "var" / "postgres.log"
PORT = os.environ.get("LOCAL_PG_PORT", "5432")


def _bin(name: str) -> str:
    import pgserver  # type: ignore[import-untyped]

    base = Path(pgserver.__file__).parent / "pginstall" / "bin"
    exe = base / (name + (".exe" if os.name == "nt" else ""))
    if not exe.exists():
        sys.exit(f"PostgreSQL binary not found: {exe}")
    return str(exe)


def _env_password(key: str, default: str) -> str:
    return os.environ.get(key, default)


def init() -> None:
    if (DATA / "PG_VERSION").exists():
        print(f"Cluster already initialised at {DATA}")
        return
    DATA.parent.mkdir(parents=True, exist_ok=True)
    su_pw = _env_password("LOCAL_PG_SUPERUSER_PASSWORD", "postgres_local_dev")
    with tempfile.NamedTemporaryFile("w", delete=False, suffix=".pw") as fh:
        fh.write(su_pw)
        pwfile = fh.name
    try:
        subprocess.run(
            [_bin("initdb"), "-D", str(DATA), "-U", "postgres", "--auth=scram-sha-256",
             f"--pwfile={pwfile}", "-E", "UTF8", "--locale=C"],
            check=True,
        )
    finally:
        os.unlink(pwfile)
    with open(DATA / "postgresql.conf", "a", encoding="utf-8") as conf:
        conf.write(f"\nlisten_addresses = 'localhost'\nport = {PORT}\n")
    print("Cluster initialised.")


def start() -> None:
    init()
    if status(quiet=True):
        print("PostgreSQL already running.")
    else:
        # Detach stdio so the postmaster does not inherit (and hold open) the caller's pipes.
        # On Windows give it its own hidden console: if it shares the caller's console and that
        # console closes, new backend processes fail with STATUS_DLL_INIT_FAILED (0xC0000142).
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
        subprocess.run(
            [_bin("pg_ctl"), "-D", str(DATA), "-l", str(LOG), "-w", "start"],
            check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=flags,
        )
    bootstrap_roles()


def bootstrap_roles() -> None:
    env = dict(os.environ, PGPASSWORD=_env_password("LOCAL_PG_SUPERUSER_PASSWORD", "postgres_local_dev"))
    sql = ROOT / "infra" / "postgres" / "init-roles.sql"
    subprocess.run(
        [_bin("psql"), "-h", "localhost", "-p", PORT, "-U", "postgres", "-d", "postgres", "-q",
         "-v", "ON_ERROR_STOP=1",
         "-v", f"owner_password={_env_password('DB_OWNER_PASSWORD', 'cnc_owner_dev')}",
         "-v", f"app_password={_env_password('DB_APP_PASSWORD', 'cnc_app_dev')}",
         "-v", f"readonly_password={_env_password('DB_READONLY_PASSWORD', 'cnc_readonly_dev')}",
         "-f", str(sql)],
        check=True, env=env,
    )
    print(f"Roles and database ready on localhost:{PORT}.")


def stop() -> None:
    subprocess.run([_bin("pg_ctl"), "-D", str(DATA), "-m", "fast", "stop"], check=False)


def status(quiet: bool = False) -> bool:
    if not (DATA / "PG_VERSION").exists():
        if not quiet:
            print("Not initialised.")
        return False
    res = subprocess.run([_bin("pg_ctl"), "-D", str(DATA), "status"], capture_output=True, text=True)
    if not quiet:
        print(res.stdout.strip() or res.stderr.strip())
    return res.returncode == 0


def destroy() -> None:
    stop()
    shutil.rmtree(DATA, ignore_errors=True)
    print("Local cluster removed.")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    {"init": init, "start": start, "stop": stop, "status": status, "destroy": destroy}[cmd]()
