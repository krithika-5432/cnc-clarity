"""Page-by-page PDF text extraction with PyMuPDF, header/footer cleaning and OCR detection."""

from __future__ import annotations

import hashlib
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

import pymupdf

MIN_TEXT_CHARS = 80  # pages below this (non-whitespace) are reported as needing OCR
_DIGITS = re.compile(r"\d+")


@dataclass
class PageText:
    number: int  # 1-based PDF page number (what citations and the viewer use)
    lines: list[str]
    raw_chars: int
    needs_ocr: bool
    section: str | None = None


@dataclass
class ExtractedDocument:
    path: Path
    page_count: int
    title: str | None
    metadata: dict[str, str]
    pages: list[PageText] = field(default_factory=list)
    first_pages_text: str = ""

    @property
    def ocr_pages(self) -> list[int]:
        return [p.number for p in self.pages if p.needs_ocr]


class PDFValidationError(Exception):
    pass


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def validate_pdf(path: Path) -> int:
    """Raise PDFValidationError unless the file is a readable PDF. Returns the page count."""
    with path.open("rb") as fh:
        if fh.read(5) != b"%PDF-":
            raise PDFValidationError("File is not a PDF (missing %PDF- signature).")
    try:
        doc = pymupdf.open(path)
    except Exception as exc:  # PyMuPDF raises several internal types
        raise PDFValidationError(f"PDF could not be opened: {type(exc).__name__}") from exc
    try:
        if doc.needs_pass:
            raise PDFValidationError("PDF is password protected and cannot be indexed.")
        if doc.page_count < 1:
            raise PDFValidationError("PDF has no pages.")
        return int(doc.page_count)
    finally:
        doc.close()


def _norm_line(line: str) -> str:
    return _DIGITS.sub("#", re.sub(r"\s+", " ", line.strip()))


def _toc_sections(doc: pymupdf.Document) -> dict[int, str]:
    toc = doc.get_toc(simple=True)
    mapping: dict[int, str] = {}
    if not toc:
        return mapping
    entries = sorted(((int(p), " ".join(str(t).split())) for _lvl, t, p in toc if int(p) > 0), key=lambda e: e[0])
    current: str | None = None
    idx = 0
    for page in range(1, doc.page_count + 1):
        while idx < len(entries) and entries[idx][0] <= page:
            current = entries[idx][1]
            idx += 1
        if current:
            mapping[page] = current
    return mapping


def extract(path: Path, progress: object = None) -> ExtractedDocument:
    doc = pymupdf.open(path)
    try:
        raw_pages: list[list[str]] = []
        for page in (doc[i] for i in range(doc.page_count)):
            text = page.get_text("text")
            raw_pages.append([ln.rstrip() for ln in text.replace("\r", "").split("\n")])
        sections = _toc_sections(doc)
        meta = {k: str(v) for k, v in (doc.metadata or {}).items() if v}
        result = ExtractedDocument(path=path, page_count=doc.page_count, title=meta.get("title") or None,
                                   metadata=meta)
    finally:
        doc.close()

    # Repeated header/footer detection: frequent normalised lines in the first 3 / last 4 positions.
    edge_counter: Counter[str] = Counter()
    for lines in raw_pages:
        content = [ln for ln in lines if ln.strip()]
        for ln in content[:3] + content[-4:]:
            edge_counter[_norm_line(ln)] += 1
    threshold = max(5, int(len(raw_pages) * 0.3))
    frequent = {k for k, v in edge_counter.items() if v >= threshold}

    for i, lines in enumerate(raw_pages, start=1):
        content = [ln for ln in lines if ln.strip()]
        n = len(content)
        cleaned: list[str] = []
        for pos, ln in enumerate(content):
            key = _norm_line(ln)
            at_top, at_bottom = pos < 3, pos >= n - 4
            if key in frequent and (at_top or at_bottom):
                # A bare number (page number) is only stripped at the outermost two positions,
                # so an alarm number that happens to sit near a page edge survives.
                if key == "#" and not (pos < 2 or pos >= n - 2):
                    cleaned.append(ln)
                continue
            cleaned.append(ln)
        chars = sum(len(ln.strip()) for ln in cleaned)
        result.pages.append(PageText(number=i, lines=cleaned, raw_chars=chars, needs_ocr=chars < MIN_TEXT_CHARS,
                                     section=sections.get(i)))
    result.first_pages_text = "\n".join("\n".join(p.lines) for p in result.pages[:3])
    return result
