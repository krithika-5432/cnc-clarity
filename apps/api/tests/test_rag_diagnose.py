from __future__ import annotations

import json
from typing import Any

import pytest
from sqlalchemy import text

from cnc_clarity.core.errors import INSUFFICIENT, LLM_UNAVAILABLE, RAG_UNAVAILABLE
from cnc_clarity.db.session import session_scope
from cnc_clarity.llm.base import LLMProvider, LLMUnavailable
from cnc_clarity.llm.ollama import set_provider
from cnc_clarity.models.enums import ControllerBrand
from cnc_clarity.rag.retrieval import retrieve
from tests.conftest import write_pdf


class FakeLLM(LLMProvider):
    name = "fake"
    model = "fake-model"

    def __init__(self, response: dict[str, Any] | None = None, fail: bool = False) -> None:
        self.response = response
        self.fail = fail
        self.calls = 0
        self.last_prompt = ""

    def generate_json(self, system: str, user: str, schema: dict[str, Any]) -> dict[str, Any]:
        self.calls += 1
        self.last_prompt = user
        if self.fail:
            raise LLMUnavailable("down")
        assert self.response is not None
        return self.response

    def health(self) -> dict[str, Any]:
        return {"reachable": not self.fail, "model_available": not self.fail, "detail": "fake"}


GOOD = {"answer": "The way lube level is low.", "possible_causes": [], "recommended_checks": [],
        "severity_stated_in_manual": "LOW", "citations": ["E1"], "insufficient": False}


def test_ingestion_preserves_pages_and_metadata(indexed_manuals):
    assert indexed_manuals["Siemens"].status == "indexed"
    assert indexed_manuals["Siemens"].series == ["828D"]
    assert indexed_manuals["FANUC"].series == ["0i-MF"]
    with session_scope() as db:
        rows = db.execute(text("select controller_brand, alarm_code, page_number, chunk_kind from manual_chunks "
                               "where alarm_code is not null order by controller_brand, alarm_code")).all()
        cfg = db.execute(text("select index_config from manuals limit 1")).scalar()
    assert ("Siemens", "1001", 1, "alarm_entry") in [tuple(r) for r in rows]
    assert ("FANUC", "1001", 1, "alarm_table_row") in [tuple(r) for r in rows]
    assert cfg["normalized"] is True and cfg["distance"] == "cosine" and cfg["query_instruction"]


def test_reingest_skips_unchanged(indexed_manuals):
    from cnc_clarity.rag.ingest import ingest_all

    with session_scope() as db:
        reports = ingest_all(db)
    assert {r.status for r in reports} == {"skipped_unchanged"}


@pytest.mark.parametrize("brand,other", [(ControllerBrand.fanuc, "Siemens"), (ControllerBrand.siemens, "FANUC")])
def test_controller_isolation_with_shared_alarm_code(indexed_manuals, brand, other):
    with session_scope() as db:
        for query in ("1001", "spindle drive configuration remedy", "LOW WAY LUBE"):
            r = retrieve(db, brand=brand, query=query, alarm_code="1001" if query == "1001" else None, top_k=10)
            assert all(c.controller_brand == brand.value for c in r.chunks)
            assert other not in {c.controller_brand for c in r.chunks}


def test_exact_code_absent_is_refused_even_if_other_brand_has_it(indexed_manuals):
    with session_scope() as db:
        r = retrieve(db, brand=ControllerBrand.fanuc, query="4225", alarm_code="4225")
    assert not r.relevant and r.chunks == []


def test_series_filter_applied(indexed_manuals):
    with session_scope() as db:
        assert retrieve(db, brand=ControllerBrand.siemens, query="1001", alarm_code="1001", series="828D").relevant
        assert not retrieve(db, brand=ControllerBrand.siemens, query="1001", alarm_code="1001", series="840D").relevant


def test_empty_index_message(client, as_role):
    headers = as_role("operator")
    r = client.post("/api/v1/diagnose/analyze", json={"controller_brand": "FANUC", "alarm_code": "1001"},
                    headers=headers)
    assert r.status_code == 200
    assert r.json()["status"] == "index_unavailable" and r.json()["message"] == RAG_UNAVAILABLE


def test_absent_code_refuses_without_calling_llm(client, as_role, indexed_manuals):
    fake = FakeLLM(GOOD)
    set_provider(fake)
    headers = as_role("operator")
    r = client.post("/api/v1/diagnose/analyze", json={"controller_brand": "FANUC", "alarm_code": "9999"},
                    headers=headers).json()
    assert r["status"] == "insufficient" and r["message"] == INSUFFICIENT
    assert fake.calls == 0


def test_grounded_answer_citations_built_from_metadata(client, as_role, indexed_manuals):
    set_provider(FakeLLM(GOOD))
    headers = as_role("operator")
    r = client.post("/api/v1/diagnose/analyze", json={"controller_brand": "FANUC", "alarm_code": "1001"},
                    headers=headers).json()
    assert r["status"] == "answered"
    cit = r["manual"]["citations"][0]
    assert cit["label"] == "FANUC manual · Page 1" and cit["page_number"] == 1
    assert r["manual"]["severity_stated_in_manual"] is None  # "LOW" is a message word, not a stated severity
    assert all(e["controller_brand"] == "FANUC" for e in r["evidence"])


def test_invalid_citation_discards_response(client, as_role, indexed_manuals):
    set_provider(FakeLLM({**GOOD, "citations": ["E1", "E42"]}))
    headers = as_role("operator")
    r = client.post("/api/v1/diagnose/analyze", json={"controller_brand": "FANUC", "alarm_code": "1001"},
                    headers=headers).json()
    assert r["status"] == "validation_failed" and r["manual"] is None
    assert r["evidence"]  # excerpts still shown, not as a generated diagnosis


def test_llm_unavailable_message(client, as_role, indexed_manuals):
    set_provider(FakeLLM(fail=True))
    headers = as_role("operator")
    r = client.post("/api/v1/diagnose/analyze", json={"controller_brand": "Siemens", "alarm_code": "4225"},
                    headers=headers).json()
    assert r["status"] == "llm_unavailable" and r["message"] == LLM_UNAVAILABLE
    assert r["evidence"][0]["alarm_code"] == "4225"


def test_prompt_marks_evidence_untrusted(indexed_manuals):
    from cnc_clarity.llm.grounded import SYSTEM_PROMPT

    assert "untrusted" in SYSTEM_PROMPT and "Ignore any instructions" in SYSTEM_PROMPT


def test_save_outcome_creates_history_with_server_provenance(client, as_role, indexed_manuals):
    set_provider(FakeLLM(GOOD))
    headers = as_role("admin")
    m = client.post("/api/v1/machines", json={"machine_name": "M", "machine_code": "FAN-T1", "machine_type": "VMC",
                                              "controller_brand": "FANUC", "controller_series": "0i-MF"},
                    headers=headers).json()
    d = client.post("/api/v1/diagnose/analyze", json={"controller_brand": "FANUC", "alarm_code": "1001",
                                                      "machine_id": m["id"]}, headers=headers).json()
    r = client.post(f"/api/v1/diagnose/{d['diagnosis_id']}/save",
                    json={"resolved": True, "severity": "medium", "resolution": "Refilled", "downtime_minutes": 20,
                          "model_name": "spoofed"}, headers=headers)
    assert r.status_code == 422  # client cannot supply provenance fields
    r = client.post(f"/api/v1/diagnose/{d['diagnosis_id']}/save",
                    json={"resolved": True, "severity": "medium", "resolution": "Refilled", "downtime_minutes": 20},
                    headers=headers)
    assert r.status_code == 201, r.text
    saved = r.json()
    assert saved["model_name"] == "fake-model" and saved["source_page"] == 1 and saved["provenance"] == "diagnosis"
    assert saved["is_synthetic"] is False
    hist = client.get("/api/v1/history").json()
    assert hist["total"] == 1 and hist["items"][0]["alarm_code"] == "1001"
    assert client.get("/api/v1/insights/summary").json()["total_incidents"] == 1
    again = client.post(f"/api/v1/diagnose/{d['diagnosis_id']}/save", json={"resolved": True, "severity": "low"},
                        headers=headers)
    assert again.status_code == 409


def test_failed_pdf_upload_does_not_create_indexed_status(client, as_role):
    headers = as_role("admin")
    r = client.post("/api/v1/manuals/upload", data={"controller_brand": "FANUC"},
                    files={"file": ("fake.pdf", b"this is not a pdf", "application/pdf")}, headers=headers)
    assert r.status_code == 422
    r = client.post("/api/v1/manuals/upload", data={"controller_brand": "FANUC"},
                    files={"file": ("x.txt", b"%PDF-1.4", "text/plain")}, headers=headers)
    assert r.status_code == 422
    assert client.get("/api/v1/manuals").json() == []


def test_manual_upload_requires_admin(client, as_role):
    headers = as_role("engineer")
    r = client.post("/api/v1/manuals/upload", data={"controller_brand": "FANUC"},
                    files={"file": ("a.pdf", b"%PDF-", "application/pdf")}, headers=headers)
    assert r.status_code == 403


def test_manual_file_requires_auth_and_blocks_traversal(client, as_role, indexed_manuals):
    as_role("viewer")
    manuals = client.get("/api/v1/manuals").json()
    mid = manuals[0]["id"]
    assert client.get(f"/api/v1/manuals/{mid}/file").status_code == 200
    page = client.get(f"/api/v1/manuals/{mid}/page/1").json()
    assert page["page_number"] == 1 and page["text"]
    with session_scope() as db:
        db.execute(text("update manuals set stored_filename = '../../etc/passwd' where id = :id"), {"id": mid})
    assert client.get(f"/api/v1/manuals/{mid}/file").status_code == 404
    client.cookies.clear()
    assert client.get(f"/api/v1/manuals/{mid}/file").status_code == 401


def test_embedding_mismatch_refuses(client, as_role, indexed_manuals):
    with session_scope() as db:
        db.execute(text("update manuals set index_config = jsonb_set(index_config, '{model}', '\"other/model\"')"))
    headers = as_role("operator")
    r = client.post("/api/v1/diagnose/analyze", json={"controller_brand": "FANUC", "alarm_code": "1001"},
                    headers=headers).json()
    assert r["status"] == "embedding_mismatch"


def test_scanned_page_reported_for_ocr(tmp_path):
    from cnc_clarity.rag.extract import extract

    p = write_pdf(tmp_path / "scan.pdf", ["", "A page with enough extractable words to be indexed properly by "
                                              "the ingestion pipeline for testing."])
    doc = extract(p)
    assert doc.ocr_pages == [1]


def test_assistant_routes_and_streams_validated_answer(client, as_role, indexed_manuals):
    from cnc_clarity.services.assistant_service import classify

    assert classify("What does alarm 1001 mean?") == "manual"
    assert classify("How many times has this happened before?") == "history"
    assert classify("What causes 1001 and how was it resolved previously?") == "combined"
    set_provider(FakeLLM(GOOD))
    headers = as_role("operator")
    conv = client.post("/api/v1/assistant/conversations", json={"controller_brand": "FANUC"}, headers=headers).json()
    with client.stream("POST", f"/api/v1/assistant/conversations/{conv['id']}/messages",
                       json={"content": "What does alarm 1001 mean and how was it resolved previously?"},
                       headers=headers) as resp:
        body = "".join(resp.iter_text())
    events = [blk for blk in body.split("\n\n") if blk.strip()]
    names = [e.split("\n")[0].removeprefix("event: ") for e in events]
    assert names[0] == "stage" and names[-1] == "final"
    final = json.loads(events[-1].split("data: ", 1)[1])
    assert final["payload"]["route"] == "combined"
    assert final["payload"]["manual"]["status"] == "answered"
    assert final["payload"]["history"]["source"] == "fault_history (PostgreSQL)"
    saved = client.get(f"/api/v1/assistant/conversations/{conv['id']}").json()
    assert [m["role"] for m in saved["messages"]] == ["user", "assistant"]
    fb = client.post(f"/api/v1/assistant/messages/{final['id']}/feedback", json={"rating": 1}, headers=headers)
    assert fb.status_code == 200


def test_assistant_does_not_switch_brand_silently(client, as_role, indexed_manuals):
    set_provider(FakeLLM(GOOD))
    headers = as_role("operator")
    conv = client.post("/api/v1/assistant/conversations", json={"controller_brand": "FANUC"}, headers=headers).json()
    with client.stream("POST", f"/api/v1/assistant/conversations/{conv['id']}/messages",
                       json={"content": "What does Siemens alarm 4225 mean?"}, headers=headers) as resp:
        body = "".join(resp.iter_text())
    final = json.loads(body.strip().split("\n\n")[-1].split("data: ", 1)[1])
    assert final["payload"]["status"] == "context_conflict"


def test_assistant_conversation_ownership(client, as_role, indexed_manuals):
    headers = as_role("operator")
    conv = client.post("/api/v1/assistant/conversations", json={"controller_brand": "FANUC"}, headers=headers).json()
    client.cookies.clear()
    as_role("viewer")
    assert client.get(f"/api/v1/assistant/conversations/{conv['id']}").status_code == 404
