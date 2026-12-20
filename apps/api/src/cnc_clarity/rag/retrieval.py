"""Hybrid retrieval: exact alarm-code match + PostgreSQL full-text + pgvector cosine, fused with RRF.

Controller isolation: every sub-query filters by controller_brand (and series when given) in its
WHERE clause, before any ORDER BY / ranking. A matching alarm number in another manufacturer's
manual can therefore never be returned (docs/adr/0004-retrieval.md).
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from cnc_clarity.config import get_settings
from cnc_clarity.models.enums import ControllerBrand
from cnc_clarity.rag import embeddings
from cnc_clarity.rag.chunking import norm_code, norm_series


class IndexUnavailable(Exception):
    pass


class EmbeddingMismatch(Exception):
    pass


@dataclass
class RetrievedChunk:
    chunk_id: uuid.UUID
    manual_id: uuid.UUID
    document_name: str
    controller_brand: str
    series: str | None
    page_number: int
    page_end: int
    section: str | None
    alarm_code: str | None
    alarm_title: str | None
    chunk_kind: str
    chunk_text: str
    score: float = 0.0
    sources: dict[str, dict[str, float]] = field(default_factory=dict)  # source -> {rank, value}

    @property
    def exact(self) -> bool:
        return "exact" in self.sources

    @property
    def similarity(self) -> float | None:
        v = self.sources.get("vector")
        return v["value"] if v else None

    def citation_label(self) -> str:
        return f"{self.controller_brand} manual · Page {self.page_number}"

    def to_dict(self) -> dict[str, Any]:
        return {
            "chunk_id": str(self.chunk_id), "manual_id": str(self.manual_id), "document_name": self.document_name,
            "controller_brand": self.controller_brand, "series": self.series, "page_number": self.page_number,
            "page_end": self.page_end, "section": self.section, "alarm_code": self.alarm_code,
            "alarm_title": self.alarm_title, "chunk_kind": self.chunk_kind, "text": self.chunk_text,
            "score": round(self.score, 6), "retrieval_sources": sorted(self.sources),
            "similarity": round(self.similarity, 4) if self.similarity is not None else None,
            "citation": self.citation_label(),
        }


@dataclass
class RetrievalResult:
    chunks: list[RetrievedChunk]
    relevant: bool
    reason: str
    code_requested: str | None


# SQL below is assembled only from the constant fragments _SELECT and _FILTER; every value is a bound parameter.
_SELECT = """
    c.id, c.manual_id, m.document_name, c.controller_brand, c.series, c.page_number, c.page_end, c.section,
    c.alarm_code, c.alarm_title, c.chunk_kind, c.chunk_text
"""
_FILTER = """
    c.controller_brand = :brand
    AND m.index_status = 'indexed'
    AND (CAST(:series AS text) IS NULL OR CAST(:series AS text) = ANY(m.series_norm))
"""

# Alarm-like tokens: 4-6 digits, letter+digits (M01, P38, F01611), optionally with a sub-code.
CODE_PATTERN = re.compile(r"\b(?:[A-Z]{1,3}\d{2,5}(?:[\s\-]+\d{4})?|\d{4,6})\b")


ALARM_WORDS = re.compile(r"\b(alarm|alarms|error|fault|code|message)\b", re.I)


def extract_alarm_code(question: str) -> str | None:
    m = CODE_PATTERN.search(question.upper())
    return m.group(0) if m else None


def index_state(db: Session, brand: ControllerBrand) -> dict[str, Any]:
    rows = db.execute(text("""
        SELECT index_config, chunk_count FROM manuals
        WHERE controller_brand = :brand AND index_status = 'indexed' AND chunk_count > 0
    """), {"brand": brand.value}).all()
    return {"manuals": len(rows), "configs": [r[0] for r in rows]}


def ensure_index(db: Session, brand: ControllerBrand) -> None:
    state = index_state(db, brand)
    if state["manuals"] == 0:
        raise IndexUnavailable(brand.value)
    current = embeddings.index_config()
    for cfg in state["configs"]:
        if cfg != current:
            raise EmbeddingMismatch(
                f"Index was built with {cfg.get('model') if cfg else 'unknown'} "
                f"({cfg.get('dimension') if cfg else '?'} dims); configured model is {current['model']}.")


def _ts_query(question: str) -> str | None:
    tokens = list(dict.fromkeys(t.lower() for t in re.findall(r"[A-Za-z0-9]{2,}", question)))[:30]
    return " | ".join(tokens) if tokens else None


def _rows(db: Session, sql: str, params: dict[str, Any]) -> list[Any]:
    return list(db.execute(text(sql), params).all())


def retrieve(db: Session, *, brand: ControllerBrand, query: str, series: str | None = None,
             alarm_code: str | None = None, top_k: int | None = None) -> RetrievalResult:
    s = get_settings()
    ensure_index(db, brand)
    k = top_k or s.retrieval_top_k
    n = s.retrieval_candidates
    params: dict[str, Any] = {"brand": brand.value, "series": norm_series(series) if series else None, "n": n}
    lists: dict[str, list[tuple[Any, float]]] = {}

    code = alarm_code or extract_alarm_code(query)
    code_norm = norm_code(code) if code else None
    if code_norm:
        rows = _rows(db, f"""
            SELECT {_SELECT}, (c.alarm_codes_norm[1] = :code) AS primary_match
            FROM manual_chunks c JOIN manuals m ON m.id = c.manual_id
            WHERE {_FILTER} AND :code = ANY(c.alarm_codes_norm)
            ORDER BY primary_match DESC, c.chunk_kind, c.page_number, c.chunk_index
            LIMIT :n""", {**params, "code": code_norm})  # nosec B608
        lists["exact"] = [(r, 1.0 if r.primary_match else 0.5) for r in rows]

    tsq = _ts_query(f"{code or ''} {query}")
    if tsq:
        rows = _rows(db, f"""
            SELECT {_SELECT}, ts_rank_cd(c.tsv, to_tsquery('english', :tsq)) AS rank
            FROM manual_chunks c JOIN manuals m ON m.id = c.manual_id
            WHERE {_FILTER} AND c.tsv @@ to_tsquery('english', :tsq)
            ORDER BY rank DESC LIMIT :n""", {**params, "tsq": tsq})  # nosec B608
        lists["fulltext"] = [(r, float(r.rank)) for r in rows]

    qvec = embeddings.embed_query(query if not code else f"Alarm {code} {query}")
    rows = _rows(db, f"""
        SELECT {_SELECT}, 1 - (c.embedding <=> CAST(:qvec AS vector)) AS sim
        FROM manual_chunks c JOIN manuals m ON m.id = c.manual_id
        WHERE {_FILTER} AND c.embedding IS NOT NULL
        ORDER BY c.embedding <=> CAST(:qvec AS vector) LIMIT :n""", {**params, "qvec": str(qvec)})  # nosec B608
    lists["vector"] = [(r, float(r.sim)) for r in rows]

    fused: dict[uuid.UUID, RetrievedChunk] = {}
    for source, items in lists.items():
        for rank, (r, value) in enumerate(items, start=1):
            ch = fused.get(r.id)
            if ch is None:
                ch = RetrievedChunk(r.id, r.manual_id, r.document_name, r.controller_brand, r.series, r.page_number,
                                    r.page_end, r.section, r.alarm_code, r.alarm_title, r.chunk_kind, r.chunk_text)
                fused[r.id] = ch
            ch.sources[source] = {"rank": rank, "value": value}
            ch.score += 1.0 / (s.rrf_k + rank)
    ranked = sorted(fused.values(), key=lambda c: c.score, reverse=True)

    # Defence in depth: never return a chunk from another manufacturer.
    ranked = [c for c in ranked if c.controller_brand == brand.value]

    # A code typed into the alarm field, or mentioned next to an alarm word, must be matched exactly.
    # Other identifiers (e.g. parameter MD10050, G28) fall through to the semantic gate.
    strict = bool(alarm_code) or bool(code_norm and ALARM_WORDS.search(query))
    if code_norm and (strict or any(c.exact for c in ranked)):
        exact = [c for c in ranked if c.exact]
        if not exact:
            return RetrievalResult([], False, f"Alarm code {code} was not found in the indexed {brand.value} manuals.",
                                   code)
        # Exact matches first so the cited evidence is about the requested alarm.
        others = [c for c in ranked if not c.exact]
        return RetrievalResult((exact + others)[:k], True, "exact alarm-code match", code)

    top = ranked[:k]
    best_sim = max((c.similarity or 0.0 for c in top), default=0.0)
    lexical = any("fulltext" in c.sources for c in top)
    if top and best_sim >= s.vector_relevance_threshold and lexical:
        return RetrievalResult(top, True, f"semantic match (similarity {best_sim:.2f})", None)
    return RetrievalResult(top, False, f"no passage met the relevance threshold (best similarity {best_sim:.2f})",
                           None)
