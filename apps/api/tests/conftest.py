"""Test fixtures.

Tests run against a real PostgreSQL + pgvector database (cnc_clarity_test), migrated with Alembic as
the owner role and accessed by the application as the restricted cnc_app role. Fixtures (fake
embedding model, fake LLM, tiny generated PDFs) exist only here, never in the running app.
"""

from __future__ import annotations

import hashlib
import os
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf
import pytest
from sqlalchemy import create_engine, text

os.environ.setdefault("APP_ENV", "test")
os.environ["RATE_LIMIT_ENABLED"] = "true"
os.environ["SMTP_BACKEND"] = "file"

PG_HOST = os.environ.get("TEST_PG_HOST", "localhost")
PG_PORT = os.environ.get("TEST_PG_PORT", "5432")
SUPER_URL = os.environ.get(
    "TEST_SUPERUSER_URL",
    f"postgresql+psycopg://postgres:{os.environ.get('LOCAL_PG_SUPERUSER_PASSWORD', 'postgres_local_dev')}@{PG_HOST}:{PG_PORT}/postgres")
OWNER_URL = f"postgresql+psycopg://cnc_owner:{os.environ.get('DB_OWNER_PASSWORD', 'cnc_owner_dev')}@{PG_HOST}:{PG_PORT}/cnc_clarity_test"
APP_URL = f"postgresql+psycopg://cnc_app:{os.environ.get('DB_APP_PASSWORD', 'cnc_app_dev')}@{PG_HOST}:{PG_PORT}/cnc_clarity_test"

os.environ["DATABASE_URL"] = APP_URL
os.environ["MIGRATION_DATABASE_URL"] = OWNER_URL


class FakeEmbedder:
    """Deterministic hashed bag-of-words embedder with the same dimension as bge-small (384)."""

    dim = 384

    def get_embedding_dimension(self) -> int:
        return self.dim

    def encode(self, texts: list[str], **_: Any) -> np.ndarray:
        out = np.zeros((len(texts), self.dim), dtype=np.float32)
        for i, t in enumerate(texts):
            for tok in re.findall(r"[a-z0-9]+", t.lower()):
                h = int(hashlib.md5(tok.encode(), usedforsecurity=False).hexdigest(), 16)
                out[i, h % self.dim] += 1.0
            n = np.linalg.norm(out[i])
            out[i] = out[i] / n if n else out[i]
            out[i, 0] += 0.0
        return out


@pytest.fixture(scope="session", autouse=True)
def database() -> Iterator[None]:
    sup = create_engine(SUPER_URL, isolation_level="AUTOCOMMIT")
    with sup.connect() as c:
        c.execute(text("DROP DATABASE IF EXISTS cnc_clarity_test WITH (FORCE)"))
        c.execute(text("CREATE DATABASE cnc_clarity_test OWNER cnc_owner"))
    sup.dispose()
    sup_test = create_engine(SUPER_URL.rsplit("/", 1)[0] + "/cnc_clarity_test", isolation_level="AUTOCOMMIT")
    with sup_test.connect() as c:
        c.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        c.execute(text("REVOKE CREATE ON SCHEMA public FROM PUBLIC"))
        c.execute(text("GRANT USAGE ON SCHEMA public TO cnc_app, cnc_readonly"))
        c.execute(text("GRANT CREATE ON SCHEMA public TO cnc_owner"))
    sup_test.dispose()

    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "migrations"))
    cfg.attributes["url"] = OWNER_URL
    command.upgrade(cfg, "head")

    from cnc_clarity.config import get_settings
    from cnc_clarity.db.session import reset_engine

    get_settings.cache_clear()
    reset_engine(APP_URL)
    yield
    reset_engine()


TABLES = ["message_feedback", "message_sources", "messages", "conversations", "fault_history", "diagnoses",
          "manual_chunks", "ingestion_jobs", "manuals", "forecast_models", "one_time_tokens", "refresh_tokens",
          "audit_log", "machines", "users"]


@pytest.fixture(autouse=True)
def clean(tmp_path: Path) -> Iterator[None]:
    owner = create_engine(OWNER_URL)
    with owner.begin() as c:
        c.execute(text(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY CASCADE"))
    owner.dispose()
    from cnc_clarity.config import get_settings
    from cnc_clarity.core import ratelimit
    from cnc_clarity.core.redis_client import set_client
    from cnc_clarity.llm.ollama import set_provider
    from cnc_clarity.rag import embeddings

    s = get_settings()
    s.manuals_dir = tmp_path / "manuals"
    s.forecast_models_dir = tmp_path / "models"
    s.mail_outbox_dir = tmp_path / "mail"
    s.smtp_backend = "file"
    ratelimit.reset_memory()
    set_client(None)
    import cnc_clarity.core.redis_client as rc

    rc._last_failure = 10**12  # treat Redis as unavailable: tests exercise the documented fallback
    embeddings.set_test_model(FakeEmbedder(), s.embedding_model)
    set_provider(None)
    yield
    set_provider(None)


@pytest.fixture
def client() -> Any:
    from fastapi.testclient import TestClient

    from cnc_clarity.main import create_app

    return TestClient(create_app(), base_url="http://localhost:3000")


def make_user(email: str, role: str, password: str = "Correct-Horse-42x") -> Any:
    from cnc_clarity.auth.passwords import hash_password
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.models import User
    from cnc_clarity.models.enums import Role

    with session_scope() as db:
        u = User(full_name=email.split("@")[0], email=email, password_hash=hash_password(password), role=Role(role))
        db.add(u)
        db.flush()
        return u.id


def login(client: Any, email: str, password: str = "Correct-Horse-42x") -> dict[str, str]:
    r = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return {"x-csrf-token": client.cookies.get("cc_csrf")}


@pytest.fixture
def as_role(client: Any) -> Any:
    def _as(role: str) -> dict[str, str]:
        email = f"{role}@plant.test"
        make_user(email, role)
        return login(client, email)

    return _as


def write_pdf(path: Path, pages: list[str]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    doc = pymupdf.open()
    for body in pages:
        page = doc.new_page()
        y = 60
        for line in body.split("\n"):
            page.insert_text((50, y), line, fontsize=9)
            y += 12
    doc.save(path)
    doc.close()
    return path


SIEMENS_PAGE = """SINUMERIK 828D Alarms
1001
[Channel %1: ] Spindle test alarm for isolation
Parameters:
%1 = Channel number
Explanation:
Siemens explanation text for the isolation test alarm.
Reaction:
NC Stop on alarm.
Remedy:
Siemens remedy: check the spindle drive configuration.
Programm
continuation:
Switch control OFF - ON.
4225
[Channel %1: ] Axis %2 declaration as rotary axis missing
Explanation:
The modulo functionality requires a rotary axis.
Reaction:
Mode group not ready.
Remedy:
Set MD30300 IS_ROT_AX."""

FANUC_PAGE = """FANUC 0i MF CONTROL MAINTENANCE MANUAL
4.11 PLC Alarms and Descriptions
0.0009
A001.0
1001
LOW WAY LUBE
0.0010
A001.1
1002
LOW AIR PRESSURE
0.0011
A001.2
2001
ATC HOME REMOVE TOOL FROM SPINDLE"""


@pytest.fixture
def indexed_manuals() -> dict[str, Any]:
    from cnc_clarity.config import get_settings
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.rag.ingest import ingest_all

    base = get_settings().manuals_dir
    write_pdf(base / "siemens" / "s.pdf", [SIEMENS_PAGE, "General introduction page about the diagnostics manual "
                                                        "and how alarms are structured in this document."])
    write_pdf(base / "fanuc" / "f.pdf", [FANUC_PAGE])
    with session_scope() as db:
        reports = ingest_all(db)
    return {r.brand: r for r in reports}
