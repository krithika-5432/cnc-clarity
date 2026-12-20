"""Diagnose workflow: validate -> isolate controller -> hybrid retrieve -> relevance gate ->
grounded LLM -> citation validation -> separate SQL history lookup -> persist diagnosis row."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from cnc_clarity.config import get_settings
from cnc_clarity.core.errors import (
    INSUFFICIENT,
    LLM_UNAVAILABLE,
    NOT_AVAILABLE,
    RAG_UNAVAILABLE,
    AppError,
    Conflict,
    NotFound,
)
from cnc_clarity.llm import grounded
from cnc_clarity.llm.base import LLMUnavailable
from cnc_clarity.llm.ollama import get_provider
from cnc_clarity.models import Diagnosis, FaultHistory, Machine, User
from cnc_clarity.models.enums import ControllerBrand, FaultStatus, MaintenanceType, Severity
from cnc_clarity.rag import embeddings
from cnc_clarity.rag.chunking import norm_series
from cnc_clarity.rag.retrieval import EmbeddingMismatch, IndexUnavailable, retrieve
from cnc_clarity.repositories.history import alarm_history
from cnc_clarity.services import audit
from cnc_clarity.services.forecast_lookup import controller_outlook


def _history_block(db: Session, brand: ControllerBrand, code: str, machine_id: uuid.UUID | None) -> dict[str, Any]:
    data = alarm_history(db, brand.value, code, machine_id)
    data["source"] = "fault_history (PostgreSQL)"
    return data


def analyze(db: Session, user: User, *, controller_brand: ControllerBrand, alarm_code: str,
            controller_series: str | None, machine_id: uuid.UUID | None, machine_type: str | None,
            description: str | None) -> dict[str, Any]:
    machine = None
    if machine_id:
        machine = db.get(Machine, machine_id)
        if machine is None:
            raise NotFound("Machine not found.")
        if machine.controller_brand != controller_brand:
            raise AppError("The selected machine uses a different controller manufacturer.",
                           code="controller_mismatch", status_code=422)
        controller_series = controller_series or machine.controller_series
        machine_type = machine_type or machine.machine_type
    s = get_settings()
    inputs = {"controller_brand": controller_brand.value, "controller_series": controller_series,
              "alarm_code": alarm_code, "machine_id": str(machine_id) if machine_id else None,
              "machine_type": machine_type, "description": description}

    status = "answered"
    message: str | None = None
    manual: dict[str, Any] | None = None
    evidence: list[dict[str, Any]] = []
    retrieved_meta: list[dict[str, Any]] = []
    llm_output: dict[str, Any] | None = None
    model_name: str | None = None
    series_filter = controller_series if controller_series and norm_series(controller_series) else None

    try:
        query = f"{alarm_code} {description or ''}".strip()
        result = retrieve(db, brand=controller_brand, query=query, series=series_filter, alarm_code=alarm_code)
        evidence = [c.to_dict() for c in result.chunks]
        retrieved_meta = [{"chunk_id": e["chunk_id"], "score": e["score"], "sources": e["retrieval_sources"],
                           "page": e["page_number"]} for e in evidence]
        if not result.relevant:
            status, message = "insufficient", INSUFFICIENT
        else:
            provider = get_provider()
            model_name = provider.model
            try:
                gen = grounded.generate(
                    provider,
                    task=f"Explain controller alarm {alarm_code}: what it means, its causes and the checks or remedy "
                         f"stated in the evidence.",
                    context={"Controller manufacturer": controller_brand.value, "Alarm code": alarm_code,
                             "Operator description (untrusted)": (description or "")[:500] or None},
                    # Only the passages that match the requested code exactly are given to the model, so
                    # neighbouring alarms in the same table or section cannot leak into the answer.
                    chunks=[c for c in result.chunks if c.exact] or result.chunks)
            except LLMUnavailable as exc:
                status, message = "llm_unavailable", LLM_UNAVAILABLE
                llm_output = {"error": str(exc)}
            else:
                if gen.status == "answered" and gen.answer:
                    llm_output = gen.answer.model_dump()
                    cited_ids = {str(c.chunk_id) for c in gen.cited_chunks}
                    manual = {
                        "alarm_code": alarm_code,
                        "alarm_title": next((c.alarm_title for c in gen.cited_chunks if c.alarm_title), None),
                        "explanation": gen.answer.answer,
                        "possible_causes": gen.answer.possible_causes,
                        "recommended_checks": gen.answer.recommended_checks,
                        "severity_stated_in_manual": gen.answer.severity_stated_in_manual,
                        "citations": [
                            {"chunk_id": str(c.chunk_id), "label": c.citation_label(), "page_number": c.page_number,
                             "document_name": c.document_name, "manual_id": str(c.manual_id)}
                            for c in gen.cited_chunks],
                    }
                    for e in evidence:
                        e["cited"] = e["chunk_id"] in cited_ids
                elif gen.status == "insufficient":
                    status, message = "insufficient", INSUFFICIENT
                    llm_output = gen.answer.model_dump() if gen.answer else None
                else:
                    status = "validation_failed"
                    message = ("The generated answer failed citation validation and was discarded. "
                               "The retrieved manual passages are shown below without a generated summary.")
                    llm_output = {"discarded": True, "reason": gen.detail}
    except IndexUnavailable:
        status, message = "index_unavailable", RAG_UNAVAILABLE
    except EmbeddingMismatch as exc:
        status, message = "embedding_mismatch", f"Embedding model mismatch: {exc} Re-run ingestion."
    except embeddings.EmbeddingUnavailable:
        status, message = "embedding_unavailable", "Embedding model is unavailable."

    history = _history_block(db, controller_brand, alarm_code, machine_id)
    outlook = controller_outlook(db, controller_brand.value)

    diag = Diagnosis(user_id=user.id, machine_id=machine_id, controller_brand=controller_brand,
                     series=controller_series, alarm_code=alarm_code, input=inputs, retrieved=retrieved_meta,
                     llm_output=llm_output, outcome_status=status, refusal=status != "answered",
                     model_name=model_name, prompt_version=grounded.PROMPT_VERSION if model_name else None,
                     embedding_model=s.embedding_model if retrieved_meta else None)
    db.add(diag)
    db.flush()
    audit.record(db, action="diagnosis.analyze", resource_type="diagnosis", resource_id=diag.id, actor_id=user.id,
                 actor_email=user.email, details={"status": status, "alarm_code": alarm_code,
                                                  "controller_brand": controller_brand.value})
    db.commit()
    return {
        "diagnosis_id": str(diag.id), "status": status, "message": message, "inputs": inputs,
        "manual": manual, "evidence": evidence, "history": history,
        "forecast": outlook or {"available": False, "message": NOT_AVAILABLE},
        "model_name": model_name, "prompt_version": diag.prompt_version, "created_at": diag.created_at,
    }


def save_outcome(db: Session, user: User, diagnosis_id: uuid.UUID, *, resolved: bool, severity: Severity,
                 troubleshooting_notes: str | None, resolution: str | None, downtime_minutes: int | None,
                 machine_id: uuid.UUID | None, root_cause: str | None, ip: str | None) -> FaultHistory:
    diag = db.get(Diagnosis, diagnosis_id)
    if diag is None or diag.user_id != user.id:
        raise NotFound("Diagnosis not found.")
    if diag.saved_fault_id:
        raise Conflict("This diagnosis outcome has already been saved.", code="already_saved")
    target_machine_id = diag.machine_id or machine_id
    if target_machine_id is None:
        raise AppError("Select the registered machine this fault occurred on.", code="machine_required",
                       status_code=422)
    machine = db.get(Machine, target_machine_id)
    if machine is None or machine.controller_brand != diag.controller_brand:
        raise AppError("The machine must use the diagnosed controller manufacturer.", code="controller_mismatch",
                       status_code=422)
    # Provenance is copied from the stored diagnosis row on the server; the client never supplies it.
    cited = (diag.llm_output or {}).get("citations") or []
    chunk_ids = [r["chunk_id"] for r in diag.retrieved]
    first_cited = None
    if cited and diag.outcome_status == "answered":
        # Map E-labels back to the retrieved order to find the first cited chunk.
        label_to_idx = {f"E{i + 1}": i for i in range(len(diag.retrieved))}
        idx = label_to_idx.get(cited[0])
        first_cited = diag.retrieved[idx] if idx is not None else None
    source_document = None
    if first_cited:
        from cnc_clarity.models import ManualChunk

        ch = db.get(ManualChunk, uuid.UUID(first_cited["chunk_id"]))
        if ch is not None:
            from cnc_clarity.models import Manual

            m = db.get(Manual, ch.manual_id)
            source_document = m.document_name if m else None
    now = datetime.now(UTC)
    fault = FaultHistory(
        machine_id=machine.id, alarm_code=diag.alarm_code, severity=severity,
        fault_description=(diag.input or {}).get("description"), root_cause=root_cause,
        diagnosed_at=diag.created_at, diagnosed_by=user.full_name, troubleshooting=troubleshooting_notes,
        resolution=resolution, resolved_at=now if resolved else None, downtime_minutes=downtime_minutes,
        status=FaultStatus.resolved if resolved else FaultStatus.not_resolved,
        maintenance_type=MaintenanceType.corrective, operating_hours_at_fault=machine.operating_hours,
        source_document=source_document, source_page=first_cited["page"] if first_cited else None,
        retrieval_chunk_ids=chunk_ids or None, model_name=diag.model_name, prompt_version=diag.prompt_version,
        diagnosis_id=diag.id, provenance="diagnosis", is_synthetic=False, created_by=user.id,
    )
    db.add(fault)
    db.flush()
    diag.saved_fault_id = fault.id
    audit.record(db, action="diagnosis.save", resource_type="fault_history", resource_id=fault.id, actor_id=user.id,
                 actor_email=user.email, ip=ip, after={"alarm_code": diag.alarm_code, "status": fault.status,
                                                       "machine_code": machine.machine_code,
                                                       "diagnosis_id": diag.id})
    db.commit()
    db.refresh(fault)
    return fault


def recent_for_user(db: Session, user_id: uuid.UUID, limit: int = 5) -> list[Diagnosis]:
    return list(db.scalars(select(Diagnosis).where(Diagnosis.user_id == user_id)
                           .order_by(Diagnosis.created_at.desc()).limit(limit)).unique().all())


def options(db: Session) -> dict[str, Any]:
    """Selectable controllers/series come from indexed manual metadata and registered machines."""
    from cnc_clarity.models import Manual
    from cnc_clarity.models.enums import IndexStatus

    manuals = db.scalars(select(Manual).where(Manual.index_status == IndexStatus.indexed)).all()
    brands: dict[str, dict[str, Any]] = {}
    for m in manuals:
        b = brands.setdefault(m.controller_brand.value, {"controller_brand": m.controller_brand.value,
                                                         "series": [], "indexed": True})
        for srs in m.series:
            if srs not in b["series"]:
                b["series"].append(srs)
    machine_types = sorted({t for (t,) in db.execute(select(Machine.machine_type).distinct()).all()})
    return {"controllers": list(brands.values()), "machine_types": machine_types,
            "all_brands": [b.value for b in ControllerBrand]}
