"""Build data/eval/questions.json from the actual supplied manuals.

Each candidate comes from an indexed alarm chunk and is then VERIFIED against the raw PyMuPDF text
of the expected PDF page (independently of the chunker): the alarm code and the first title words
must appear on that page, otherwise the question is discarded. Refusal questions use codes that
do not occur anywhere in that manufacturer's PDF text. Cross-manufacturer probes use codes that
exist in another manufacturer's manual only.

Usage: uv run --project apps/api python scripts/build_eval_set.py
"""

from __future__ import annotations

import json
import random
import re
from pathlib import Path

import pymupdf
from sqlalchemy import text

from cnc_clarity.config import get_settings
from cnc_clarity.db.session import session_scope

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "eval" / "questions.json"
PER_BRAND_CODE = 16
PER_BRAND_TITLE = 6
random.seed(11)


def page_texts(path: Path) -> list[str]:
    doc = pymupdf.open(path)
    try:
        return [re.sub(r"\s+", " ", p.get_text("text")) for p in doc]
    finally:
        doc.close()


def main() -> None:
    s = get_settings()
    questions: list[dict] = []
    full_text: dict[str, str] = {}
    with session_scope() as db:
        manuals = db.execute(text("select id, controller_brand, stored_filename from manuals where index_status='indexed'")).all()
        for mid, brand, stored in manuals:
            pages = page_texts(s.manuals_dir / stored)
            full_text[brand] = " ".join(pages)
            rows = db.execute(text("""
                select alarm_code, alarm_title, page_number, chunk_kind from manual_chunks
                where manual_id = :m and alarm_code is not null and alarm_title is not null
                  and chunk_text not like '%(continued)%' order by chunk_index"""), {"m": mid}).all()
            seen: set[str] = set()
            candidates = []
            for code, title, page, kind in rows:
                if code in seen or len(title) < 8:
                    continue
                seen.add(code)
                raw = pages[page - 1]
                bare = code.split()[-1]
                title_words = " ".join(re.findall(r"[A-Za-z]{3,}", title)[:3])
                if bare in raw and title_words and all(w.lower() in raw.lower() for w in title_words.split()):
                    candidates.append((code, title, page))
            step = max(1, len(candidates) // (PER_BRAND_CODE + PER_BRAND_TITLE))
            picked = candidates[::step][: PER_BRAND_CODE + PER_BRAND_TITLE]
            for i, (code, title, page) in enumerate(picked):
                clean_title = re.sub(r"\[Channel %1: \]\s*|%\d", "", title).strip()
                if i < PER_BRAND_CODE or brand == "FANUC":
                    questions.append({"id": f"{brand[:3].lower()}-code-{i + 1}", "controller_brand": brand,
                                      "question": f"What does alarm {code} mean?", "alarm_code": code,
                                      "expected_alarm_code": code, "expected_pages": [page],
                                      "expected_evidence": title, "verified_on_pdf_page": True})
                else:
                    questions.append({"id": f"{brand[:3].lower()}-title-{i + 1}", "controller_brand": brand,
                                      "question": f"Which alarm describes: {clean_title}?", "expected_pages": [page],
                                      "expected_evidence": title, "verified_on_pdf_page": True})
    # FANUC is a machine-builder manual with few alarm entries (A16): add verified procedure questions.
    fanuc_extra = [
        ("How do I adjust the spindle orient position?", "Spindle Orient Adjustment"),
        ("How do I clear an alarm on this machine?", "Clearing an Alarm"),
        ("How should the machine be levelled before use?", "Leveling the Machine"),
        ("What are the safety rules before operating the ATC?", "Safety Rules"),
    ]
    if "FANUC" in full_text:
        with session_scope() as db:
            mid, stored = db.execute(text("select id, stored_filename from manuals where controller_brand='FANUC'")).first()
            pages = page_texts(s.manuals_dir / stored)
        for i, (q, needle) in enumerate(fanuc_extra, start=1):
            hits = [n + 1 for n, p in enumerate(pages) if needle.lower() in p.lower()]
            if hits:
                questions.append({"id": f"fan-proc-{i}", "controller_brand": "FANUC", "question": q,
                                  "expected_pages": hits, "expected_evidence": needle, "verified_on_pdf_page": True})
    # Expected refusals: codes absent from that manufacturer's PDF text.
    for brand, txt in full_text.items():
        absent = [c for c in ("9871", "65432", "Q77 1234", "88123", "7319") if c not in txt][:4]
        for j, code in enumerate(absent, start=1):
            questions.append({"id": f"{brand[:3].lower()}-refuse-{j}", "controller_brand": brand,
                              "question": f"What does alarm {code} mean?", "alarm_code": code, "expect_refusal": True})
    # Cross-manufacturer probes: a code present in one manual only, asked of another manufacturer.
    with session_scope() as db:
        for brand in full_text:
            others = db.execute(text("""
                select distinct alarm_code from manual_chunks where controller_brand <> :b and alarm_code ~ '^[0-9]{4,6}$'
                limit 200"""), {"b": brand}).scalars().all()
            probe = [c for c in others if not re.search(rf"\b{re.escape(c)}\b", full_text[brand])][:3]
            for j, code in enumerate(probe, start=1):
                questions.append({"id": f"{brand[:3].lower()}-isolation-{j}", "controller_brand": brand,
                                  "question": f"What does alarm {code} mean?", "alarm_code": code,
                                  "expect_refusal": True, "note": "code exists only in another manufacturer's manual"})
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"generated_from": "supplied PDFs (verified against raw page text)",
                               "questions": questions}, indent=2), encoding="utf-8")
    counts: dict[str, int] = {}
    for q in questions:
        counts[q["controller_brand"]] = counts.get(q["controller_brand"], 0) + 1
    print(f"Wrote {len(questions)} questions to {OUT}: {counts}")


if __name__ == "__main__":
    main()
