"""Conversational assistant sharing the Diagnose RAG pipeline and the PostgreSQL history queries.

Routing is deterministic (rule-based) so the evidence source for each question is predictable and
testable. SSE emits stage events and then only the final, validated answer (A7): unvalidated model
text is never streamed to the client.
"""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Iterator
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from cnc_clarity.core.errors import INSUFFICIENT, LLM_UNAVAILABLE, RAG_UNAVAILABLE, NotFound
from cnc_clarity.db.base import utcnow
from cnc_clarity.llm import grounded
from cnc_clarity.llm.base import LLMUnavailable
from cnc_clarity.llm.ollama import get_provider
from cnc_clarity.models import Conversation, Machine, Message, MessageFeedback, MessageSource, User
from cnc_clarity.models.enums import ControllerBrand, MessageRole
from cnc_clarity.rag import embeddings
from cnc_clarity.rag.retrieval import EmbeddingMismatch, IndexUnavailable, extract_alarm_code, retrieve
from cnc_clarity.repositories.history import alarm_history, recurring_for_machine
from cnc_clarity.services.audit import jsonable

HISTORY_RE = re.compile(
    r"\b(last time|previous(ly)?|history|historical|how many|how often|occurr\w*|happened|which machines?|"
    r"recur\w*|frequen\w*|downtime|resolved|resolution|repaired|incidents?|times|before)\b", re.I)
MANUAL_RE = re.compile(
    r"\b(mean|meaning|means|cause[sd]?|why|troubleshoot\w*|remed\w*|check\w*|steps?|manual|explain\w*|what is|"
    r"what does|reaction|procedure|how (do|to|can)|parameter|description|indicate\w*)\b", re.I)
BRAND_WORDS = {
    ControllerBrand.fanuc: re.compile(r"\bfanuc\b", re.I),
    ControllerBrand.siemens: re.compile(r"\b(siemens|sinumerik|sinamics)\b", re.I),
    ControllerBrand.mitsubishi: re.compile(r"\b(mitsubishi|meldas)\b", re.I),
}
SUGGESTED = [
    "What does alarm {code} mean according to the manual?",
    "What causes this alarm and what checks does the manual give?",
    "How was this alarm resolved previously?",
    "Which machines have had this alarm?",
]


def classify(question: str) -> str:
    h, m = bool(HISTORY_RE.search(question)), bool(MANUAL_RE.search(question))
    if h and m:
        return "combined"
    if h:
        return "history"
    return "manual"


# ---------------------------------------------------------------- conversations CRUD
def list_conversations(db: Session, user: User, q: str | None) -> list[Conversation]:
    stmt = select(Conversation).where(Conversation.user_id == user.id)
    if q:
        like = f"%{q.replace('%', '')}%"
        sub = select(Message.conversation_id).where(Message.content.ilike(like))
        stmt = stmt.where(or_(Conversation.title.ilike(like), Conversation.id.in_(sub)))
    return list(db.scalars(stmt.order_by(Conversation.updated_at.desc()).limit(100)).unique().all())


def get_conversation(db: Session, user: User, conv_id: uuid.UUID) -> Conversation:
    conv = db.get(Conversation, conv_id)
    if conv is None or conv.user_id != user.id:  # ownership check
        raise NotFound("Conversation not found.")
    return conv


def messages_for(db: Session, conv_id: uuid.UUID) -> list[Message]:
    return list(db.scalars(select(Message).where(Message.conversation_id == conv_id)
                           .order_by(Message.created_at)).unique().all())


def create_conversation(db: Session, user: User, title: str | None, machine_id: uuid.UUID | None,
                        brand: ControllerBrand | None, series: str | None) -> Conversation:
    if machine_id:
        machine = db.get(Machine, machine_id)
        if machine is None:
            raise NotFound("Machine not found.")
        brand = brand or machine.controller_brand
        series = series or machine.controller_series
    conv = Conversation(user_id=user.id, title=title or "New conversation", machine_id=machine_id,
                        controller_brand=brand, controller_series=series)
    db.add(conv)
    db.commit()
    db.refresh(conv)
    return conv


def update_conversation(db: Session, user: User, conv_id: uuid.UUID, changes: dict[str, Any]) -> Conversation:
    conv = get_conversation(db, user, conv_id)
    if changes.get("machine_id"):
        machine = db.get(Machine, changes["machine_id"])
        if machine is None:
            raise NotFound("Machine not found.")
        if "controller_brand" not in changes:
            changes["controller_brand"] = machine.controller_brand
            changes["controller_series"] = changes.get("controller_series") or machine.controller_series
    for k, v in changes.items():
        setattr(conv, k, v)
    db.commit()
    db.refresh(conv)
    return conv


def delete_conversation(db: Session, user: User, conv_id: uuid.UUID) -> None:
    conv = get_conversation(db, user, conv_id)
    db.delete(conv)
    db.commit()


def feedback(db: Session, user: User, message_id: uuid.UUID, rating: int, comment: str | None) -> None:
    msg = db.get(Message, message_id)
    if msg is None or msg.role != MessageRole.assistant:
        raise NotFound("Message not found.")
    get_conversation(db, user, msg.conversation_id)
    existing = db.scalar(select(MessageFeedback).where(MessageFeedback.message_id == message_id,
                                                       MessageFeedback.user_id == user.id))
    if existing:
        existing.rating, existing.comment = rating, comment
    else:
        db.add(MessageFeedback(message_id=message_id, user_id=user.id, rating=rating, comment=comment))
    db.commit()


# ---------------------------------------------------------------- answering
def _sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(jsonable(data), default=str)}\n\n"


def _carry_alarm_code(db: Session, conv_id: uuid.UUID) -> str | None:
    last = db.scalar(select(Message).where(Message.conversation_id == conv_id, Message.role == MessageRole.assistant)
                     .order_by(Message.created_at.desc()).limit(1))
    if last and last.payload:
        code = last.payload.get("alarm_code")
        return str(code) if code else None
    return None


def _history_text(h: dict[str, Any], machine_code: str | None) -> str:
    if h["total_occurrences"] == 0:
        return f"No incidents with alarm {h['alarm_code']} are recorded for {h['controller_brand']} machines."
    parts = [f"Alarm {h['alarm_code']} has {h['total_occurrences']} recorded occurrence(s) on "
             f"{h['machines_affected']} {h['controller_brand']} machine(s)."]
    if h["last_occurrence"]:
        parts.append(f"Last occurrence: {h['last_occurrence']:%Y-%m-%d}.")
    if h.get("on_selected_machine") and machine_code:
        parts.append(f"On {machine_code}: {h['on_selected_machine']['count']} occurrence(s).")
    if h["typical_resolution_minutes"] is not None:
        parts.append(f"Median resolution time: {h['typical_resolution_minutes']:.0f} minutes "
                     f"(from {h['resolution_sample_size']} resolved records).")
    else:
        parts.append("Typical resolution time cannot be calculated (fewer than "
                     f"{h['min_records_for_typical']} resolved records).")
    if h["average_downtime_minutes"] is not None:
        parts.append(f"Average downtime: {h['average_downtime_minutes']:.0f} minutes.")
    if h["recent_resolutions"]:
        r = h["recent_resolutions"][0]
        parts.append(f"Most recent recorded resolution ({r['machine_code']}, {r['diagnosed_at']:%Y-%m-%d}): "
                     f"{r['resolution']}")
    if h["includes_synthetic"]:
        parts.append("Note: these figures include synthetic demo records.")
    return " ".join(parts)


def answer_stream(user_id: uuid.UUID, conv_id: uuid.UUID, question: str) -> Iterator[str]:
    """Runs with its own DB session: the request-scoped session may close before streaming ends."""
    from cnc_clarity.db.session import session_factory

    db = session_factory()()
    try:
        user = db.get(User, user_id)
        if user is None:
            raise NotFound("User not found.")
        conv = get_conversation(db, user, conv_id)
        yield from _answer(db, conv, question)
    except Exception as exc:  # never leak internals into the stream
        db.rollback()
        import logging

        logging.getLogger("cnc_clarity.assistant").exception("assistant failure: %s", type(exc).__name__)
        yield _sse("error", {"message": "The assistant could not complete this request."})
    finally:
        db.close()


def _answer(db: Session, conv: Conversation, question: str) -> Iterator[str]:
    question = question.strip()
    user_msg = Message(conversation_id=conv.id, role=MessageRole.user, content=question)
    db.add(user_msg)
    if conv.title == "New conversation":
        conv.title = question[:60] + ("..." if len(question) > 60 else "")
    db.commit()
    yield _sse("stage", {"stage": "routing", "message_id": str(user_msg.id)})

    route = classify(question)
    brand = conv.controller_brand
    machine = conv.machine
    payload: dict[str, Any] = {"route": route, "status": "answered", "manual": None, "history": None,
                               "context": {"controller_brand": brand.value if brand else None,
                                           "controller_series": conv.controller_series,
                                           "machine_code": machine.machine_code if machine else None}}
    sources: list[MessageSource] = []
    answer_parts: list[str] = []

    mentioned = [b for b, rx in BRAND_WORDS.items() if rx.search(question)]
    if brand is None:
        payload["status"] = "context_required"
        answer_parts.append("Select a controller manufacturer (and optionally a series or machine) in the context "
                            "bar first. Manual evidence is always restricted to the selected manufacturer.")
    elif mentioned and brand not in mentioned:
        payload["status"] = "context_conflict"
        answer_parts.append(f"This conversation is pinned to {brand.value}, but your question mentions "
                            f"{', '.join(b.value for b in mentioned)}. Change the context explicitly to ask about "
                            f"another manufacturer; it will not be switched automatically.")
    else:
        explicit_code = extract_alarm_code(question)
        code = explicit_code or _carry_alarm_code(db, conv.id)
        payload["alarm_code"] = code

        if route in ("manual", "combined"):
            yield _sse("stage", {"stage": "retrieving"})
            try:
                query = question if explicit_code or not code else f"Alarm {code}. {question}"
                result = retrieve(db, brand=brand, query=query, series=conv.controller_series,
                                  alarm_code=None)
                yield _sse("stage", {"stage": "evidence_found", "count": len(result.chunks),
                                     "relevant": result.relevant})
                evidence = [c.to_dict() for c in result.chunks]
                manual_block: dict[str, Any] = {"status": "insufficient", "evidence": evidence,
                                                "source": "manufacturer manual"}
                if result.relevant:
                    yield _sse("stage", {"stage": "generating"})
                    provider = get_provider()
                    try:
                        # For combined questions the model only handles the manual part; history comes from SQL.
                        task = (f"Explain what the manual says about alarm {code}: its meaning, causes and remedy."
                                if route == "combined" and code else question[:1000])
                        gen = grounded.generate(provider, task=task,
                                                context={"Controller manufacturer": brand.value,
                                                         "Alarm code in context": code},
                                                chunks=[c for c in result.chunks if c.exact] or result.chunks)
                    except LLMUnavailable:
                        manual_block.update(status="llm_unavailable", message=LLM_UNAVAILABLE)
                    else:
                        yield _sse("stage", {"stage": "validating"})
                        if gen.status == "answered" and gen.answer:
                            cited = {str(c.chunk_id) for c in gen.cited_chunks}
                            for e in evidence:
                                e["cited"] = e["chunk_id"] in cited
                            manual_block.update(
                                status="answered", answer=gen.answer.answer,
                                possible_causes=gen.answer.possible_causes,
                                recommended_checks=gen.answer.recommended_checks,
                                severity_stated_in_manual=gen.answer.severity_stated_in_manual,
                                citations=[{"chunk_id": str(c.chunk_id), "label": c.citation_label(),
                                            "page_number": c.page_number, "manual_id": str(c.manual_id),
                                            "document_name": c.document_name} for c in gen.cited_chunks],
                                model_name=provider.model, prompt_version=grounded.PROMPT_VERSION)
                        elif gen.status == "validation_failed":
                            manual_block.update(status="validation_failed",
                                                message="The generated answer failed citation validation and was "
                                                        "discarded.")
                        else:
                            manual_block.update(status="insufficient", message=INSUFFICIENT)
                else:
                    manual_block["message"] = INSUFFICIENT
                for e in evidence:
                    sources.append(MessageSource(source_type="manual", chunk_id=uuid.UUID(e["chunk_id"]),
                                                 score=e["score"], cited=bool(e.get("cited")),
                                                 details={"page": e["page_number"], "citation": e["citation"]}))
                payload["manual"] = manual_block
            except IndexUnavailable:
                payload["manual"] = {"status": "index_unavailable", "message": RAG_UNAVAILABLE, "evidence": []}
            except EmbeddingMismatch as exc:
                payload["manual"] = {"status": "embedding_mismatch", "message": str(exc), "evidence": []}
            except embeddings.EmbeddingUnavailable:
                payload["manual"] = {"status": "embedding_unavailable", "message": "Embedding model is unavailable.",
                                     "evidence": []}

        if route in ("history", "combined"):
            yield _sse("stage", {"stage": "querying_history"})
            hist: dict[str, Any] | None = None
            if code:
                ah = alarm_history(db, brand.value, code, machine.id if machine else None)
                hist = {"status": "answered", "kind": "alarm", "data": ah,
                        "summary": _history_text(ah, machine.machine_code if machine else None),
                        "source": "fault_history (PostgreSQL)"}
                for r in ah["recent_resolutions"]:
                    sources.append(MessageSource(source_type="history", fault_id=uuid.UUID(r["incident_id"]),
                                                 details={"incident_number": r["incident_number"]}))
            elif machine:
                rec = recurring_for_machine(db, machine.id)
                summary = ("; ".join(f"{r['alarm_code']} ({r['occurrences']}x)" for r in rec[:5])
                           if rec else "No recurring alarms are recorded for this machine.")
                hist = {"status": "answered", "kind": "machine_recurring", "data": rec,
                        "summary": f"Recurring alarms on {machine.machine_code}: {summary}",
                        "source": "fault_history (PostgreSQL)"}
            else:
                hist = {"status": "insufficient", "message": INSUFFICIENT,
                        "summary": "Specify an alarm code or pin a machine to query fault history."}
            payload["history"] = hist

        m: dict[str, Any] | None = payload.get("manual")
        h: dict[str, Any] | None = payload.get("history")
        if m and m.get("status") == "answered":
            answer_parts.append(m["answer"])
        elif m:
            answer_parts.append(m.get("message") or INSUFFICIENT)
        if h:
            answer_parts.append(h.get("summary") or h.get("message") or INSUFFICIENT)
        statuses = [x.get("status") for x in (m, h) if x]
        if statuses and all(s != "answered" for s in statuses):
            payload["status"] = statuses[0] or "insufficient"

    content = "\n\n".join(answer_parts) or INSUFFICIENT
    msg = Message(conversation_id=conv.id, role=MessageRole.assistant, content=content,
                  payload=jsonable(payload), route=route)
    msg.sources = sources
    db.add(msg)
    conv.updated_at = utcnow()
    db.commit()
    db.refresh(msg)
    yield _sse("final", {"id": str(msg.id), "role": "assistant", "content": content, "payload": msg.payload,
                         "created_at": msg.created_at})
