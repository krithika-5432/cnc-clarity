"""Retrieval evaluation: Hit@5, MRR, top-1 citation page correctness, refusal correctness and
controller isolation, computed against data/eval/questions.json (built from the supplied PDFs).

This evaluates the retrieval + relevance gate (deterministic). LLM answer quality is not scored
automatically; see docs/runbooks/evaluation.md.
"""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from cnc_clarity.models.enums import ControllerBrand
from cnc_clarity.rag.chunking import norm_code
from cnc_clarity.rag.retrieval import retrieve


def _is_hit(chunk: Any, q: dict[str, Any]) -> bool:
    pages = set(q.get("expected_pages") or [])
    page_ok = not pages or any(p in pages for p in range(chunk.page_number, chunk.page_end + 1))
    code = q.get("expected_alarm_code")
    code_ok = not code or (chunk.alarm_code is not None and norm_code(code) in norm_code(chunk.alarm_code))
    return page_ok and code_ok


def run_evaluation(db: Session, questions_path: Path) -> dict[str, Any]:
    data = json.loads(questions_path.read_text(encoding="utf-8"))
    questions = data["questions"]
    by_brand: dict[str, dict[str, Any]] = defaultdict(lambda: {"n": 0, "hits": 0, "rr": 0.0, "top1_page": 0,
                                                               "refusal_n": 0, "refusal_ok": 0})
    details = []
    violations = 0
    for q in questions:
        brand = ControllerBrand(q["controller_brand"])
        res = retrieve(db, brand=brand, query=q["question"], alarm_code=q.get("alarm_code"),
                       series=q.get("series"), top_k=5)
        foreign = [c for c in res.chunks if c.controller_brand != brand.value]
        violations += len(foreign)
        m = by_brand[brand.value]
        row: dict[str, Any] = {"id": q["id"], "brand": brand.value, "question": q["question"],
                               "relevant": res.relevant, "foreign_chunks": len(foreign),
                               "top_pages": [c.page_number for c in res.chunks]}
        if q.get("expect_refusal"):
            m["refusal_n"] += 1
            ok = not res.relevant
            m["refusal_ok"] += int(ok)
            row["refusal_correct"] = ok
        else:
            m["n"] += 1
            rank = next((i for i, c in enumerate(res.chunks, start=1) if _is_hit(c, q)), None)
            if res.relevant and rank:
                m["hits"] += 1
                m["rr"] += 1.0 / rank
                if rank == 1:
                    m["top1_page"] += 1
            row["rank"] = rank if res.relevant else None
        details.append(row)
    summary = {}
    for brand_name, m in by_brand.items():
        n = max(m["n"], 1)
        summary[brand_name] = {
            "n": m["n"], "hit_at_5": round(m["hits"] / n, 3), "mrr": round(m["rr"] / n, 3),
            "citation_page_correct": round(m["top1_page"] / n, 3),
            "refusal_correct": f"{m['refusal_ok']}/{m['refusal_n']}",
        }
    return {"by_brand": summary, "isolation_violations": violations, "questions": len(questions),
            "details": details, "source": str(questions_path.name)}
