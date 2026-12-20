"""Structure-aware chunking of CNC manuals.

Primary strategy: detect real alarm-entry structures in the extracted text and keep each entry
(code, title, explanation/details, reaction, remedy) together. Pages not covered by an alarm
structure fall back to LangChain's recursive splitter (~1000 chars, 150 overlap).

Nothing here invents content: every chunk's text is taken from the PDF, and metadata that
cannot be found is left as None.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from langchain_text_splitters import RecursiveCharacterTextSplitter

from cnc_clarity.models.enums import ControllerBrand
from cnc_clarity.rag.extract import ExtractedDocument, PageText

MAX_ENTRY_CHARS = 2400
FALLBACK_SIZE = 1000
FALLBACK_OVERLAP = 150


def norm_code(code: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", code.upper())


def norm_series(series: str) -> str:
    return re.sub(r"[\s\-_/]", "", series.upper())


@dataclass
class Chunk:
    text: str
    page_number: int
    page_end: int
    section: str | None
    kind: str  # alarm_entry | alarm_table_row | text
    alarm_code: str | None = None
    alarm_title: str | None = None
    codes_norm: list[str] = field(default_factory=list)

    def embedding_text(self) -> str:
        head = []
        if self.alarm_code:
            head.append(f"Alarm {self.alarm_code}" + (f": {self.alarm_title}" if self.alarm_title else ""))
        if self.section:
            head.append(f"Section: {self.section}")
        return "\n".join([*head, self.text])


@dataclass
class _Line:
    text: str
    page: int
    section: str | None


def _flatten(pages: list[PageText]) -> list[_Line]:
    return [_Line(ln, p.number, p.section) for p in pages for ln in p.lines]


MAX_ENTRY_PAGES = 4


def _bounded(lines: list[_Line], start: int, end: int) -> list[_Line]:
    """An entry ends at the next entry, at a section change, or after MAX_ENTRY_PAGES pages."""
    first = lines[start]
    out = [first]
    for ln in lines[start + 1:end]:
        if ln.section != first.section or ln.page - first.page >= MAX_ENTRY_PAGES:
            break
        out.append(ln)
    return out


def _split_long(entry_text: str, header: str) -> list[str]:
    if len(entry_text) <= MAX_ENTRY_CHARS:
        return [entry_text]
    splitter = RecursiveCharacterTextSplitter(chunk_size=MAX_ENTRY_CHARS - len(header) - 20, chunk_overlap=200)
    parts = splitter.split_text(entry_text)
    # Every continuation keeps the alarm header so causes/remedies stay tied to their alarm.
    return [parts[0]] + [f"{header} (continued)\n{p}" for p in parts[1:]]


def _fallback(pages: list[PageText], covered: set[int]) -> list[Chunk]:
    splitter = RecursiveCharacterTextSplitter(chunk_size=FALLBACK_SIZE, chunk_overlap=FALLBACK_OVERLAP)
    chunks: list[Chunk] = []
    for p in pages:
        if p.number in covered or p.needs_ocr:
            continue
        text = "\n".join(ln.strip() for ln in p.lines if ln.strip())
        section = p.section or _heading(p.lines)
        for part in splitter.split_text(text):
            if len(part.strip()) >= 40:
                chunks.append(Chunk(text=part, page_number=p.number, page_end=p.number, section=section, kind="text"))
    return chunks


_HEADING = re.compile(r"^\s*(\d+(?:\.\d+){0,3})\s+([A-Z][^\n]{3,80})$")


def _heading(lines: list[str]) -> str | None:
    for ln in lines[:6]:
        m = _HEADING.match(ln)
        if m:
            return f"{m.group(1)} {m.group(2).strip()}"
    return None


# ---------------------------------------------------------------- Siemens SINUMERIK / SINAMICS
_SIEMENS_CODE = re.compile(r"^\s*(\d{4,6})\s*$")
_SIEMENS_FIELDS = ("Parameters:", "Explanation:", "Message value:", "Definitions:", "Reaction:", "Drive object:",
                   "Remedy:", "Cause:")


def _parse_siemens(pages: list[PageText]) -> tuple[list[Chunk], set[int]]:
    lines = _flatten(pages)
    starts: list[int] = []
    for i, ln in enumerate(lines):
        if not _SIEMENS_CODE.match(ln.text) or i + 2 >= len(lines):
            continue
        window = [x.text.strip() for x in lines[i + 2:i + 9]]
        title = lines[i + 1].text.strip()
        if title and not title.endswith(":") and any(w.startswith(_SIEMENS_FIELDS) for w in window):
            starts.append(i)
    chunks: list[Chunk] = []
    covered: set[int] = set()
    for n, s in enumerate(starts):
        e = starts[n + 1] if n + 1 < len(starts) else len(lines)
        block = _bounded(lines, s, e)
        code = block[0].text.strip()
        title = re.sub(r"^<location>", "", block[1].text.strip())
        body = "\n".join(x.text.strip() for x in block)
        header = f"Alarm {code}: {title}"
        first, last = block[0].page, block[-1].page
        covered.update(range(first, last + 1))
        for part in _split_long(body, header):
            chunks.append(Chunk(text=part, page_number=first, page_end=last, section=block[0].section,
                                kind="alarm_entry", alarm_code=code, alarm_title=title[:400],
                                codes_norm=[norm_code(code)]))
    return chunks, covered


# ---------------------------------------------------------------- Mitsubishi M700V/M70V/E70
_MITSU_ENTRY = re.compile(r"^\s*(EMG|[A-Z]\d{2}|\d{4})\s{2,}(.+?)\s*$")
_MITSU_SUBCODE = re.compile(r"^(.*?)\s{2,}([0-9A-Fa-fx]{4})(?:\s{2,}([0-9A-Fa-fx]{3,5}))?$")
_SECTION_PREFIXES = re.compile(r"\(([A-Z]\d{2}(?:/[A-Z]\d{2})*)\)")


def _parse_mitsubishi(pages: list[PageText]) -> tuple[list[Chunk], set[int]]:
    lines = _flatten(pages)
    starts: list[int] = []
    for i, ln in enumerate(lines):
        if not _MITSU_ENTRY.match(ln.text):
            continue
        nxt = next((x.text.strip() for x in lines[i + 1:i + 3] if x.text.strip()), "")
        if nxt.startswith("Details"):
            starts.append(i)
    chunks: list[Chunk] = []
    covered: set[int] = set()
    for n, s in enumerate(starts):
        e = starts[n + 1] if n + 1 < len(starts) else len(lines)
        block = _bounded(lines, s, e)
        m = _MITSU_ENTRY.match(block[0].text)
        if m is None:  # pragma: no cover - starts were selected by this regex
            continue
        prefix, rest = m.group(1), m.group(2)
        title, sub, extra = rest, None, None
        sm = _MITSU_SUBCODE.match(rest)
        if sm:
            title, sub, extra = sm.group(1).strip(), sm.group(2), sm.group(3)
        section = block[0].section
        codes: list[str] = []
        if prefix.isdigit():
            # e.g. "0046 Motor overheat" listed under "3.1 Servo Errors (S01/S03/S04)".
            display = prefix
            codes.append(norm_code(prefix))
            pm = _SECTION_PREFIXES.search(section or "")
            if pm:
                display = f"{pm.group(1)} {prefix}"
                codes += [norm_code(display)] + [norm_code(p + prefix) for p in pm.group(1).split("/")]
        else:
            display = " ".join(x for x in (prefix, sub, extra) if x)
            codes.append(norm_code(display))
            if sub:
                codes += [norm_code(prefix + sub), norm_code(sub)]
            codes.append(norm_code(prefix))
        body = "\n".join(x.text.strip() for x in block if x.text.strip())
        first, last = block[0].page, block[-1].page
        covered.update(range(first, last + 1))
        header = f"Alarm {display}: {title}"
        for part in _split_long(body, header):
            chunks.append(Chunk(text=part, page_number=first, page_end=last, section=section, kind="alarm_entry",
                                alarm_code=display, alarm_title=title[:400], codes_norm=list(dict.fromkeys(codes))))
    return chunks, covered


# ---------------------------------------------------------------- FANUC (machine builder PLC alarm tables)
_FANUC_ADDR = re.compile(r"^\s*A\d{3}\.\d\s*$")
_FANUC_NO = re.compile(r"^\s*\d\.\d{4}\s*$")
_FANUC_CODE = re.compile(r"^\s*(\d{4})\s*$")


def _parse_fanuc(pages: list[PageText]) -> tuple[list[Chunk], set[int]]:
    chunks: list[Chunk] = []
    covered: set[int] = set()
    for p in pages:
        content = [ln.strip() for ln in p.lines if ln.strip()]
        addr_idx = [i for i, ln in enumerate(content) if _FANUC_ADDR.match(ln)]
        if len(addr_idx) < 3:
            continue
        # Table caption: nearest preceding numbered heading on the page.
        caption = None
        for ln in content[: addr_idx[0]]:
            hm = _HEADING.match(ln)
            if hm:
                caption = f"{hm.group(1)} {hm.group(2).strip()}"
        section = caption or p.section
        for j, ai in enumerate(addr_idx):
            end = addr_idx[j + 1] if j + 1 < len(addr_idx) else len(content)
            cells = content[ai:end]
            if len(cells) < 2:
                continue
            cm = _FANUC_CODE.match(cells[1])
            if not cm:
                continue
            # Each message occupies one line of the table; anything after it is prose that follows the table.
            message = cells[2].strip() if len(cells) > 2 and not _FANUC_NO.match(cells[2]) else ""
            if not message:
                continue
            no = content[ai - 1] if ai > 0 and _FANUC_NO.match(content[ai - 1]) else None
            code = cm.group(1)
            row = f"NO. {no}  ADDRESS {cells[0]}  ALARM {code}  MESSAGE {message}" if no else \
                f"ADDRESS {cells[0]}  ALARM {code}  MESSAGE {message}"
            text = f"{section}\n{row}" if section else row
            chunks.append(Chunk(text=text, page_number=p.number, page_end=p.number, section=section,
                                kind="alarm_table_row", alarm_code=code, alarm_title=message[:400],
                                codes_norm=[norm_code(code)]))
        # The page still gets fallback text chunks for its prose, so it is not marked covered.
    return chunks, covered


PARSERS = {
    ControllerBrand.siemens: _parse_siemens,
    ControllerBrand.mitsubishi: _parse_mitsubishi,
    ControllerBrand.fanuc: _parse_fanuc,
}


def chunk_document(doc: ExtractedDocument, brand: ControllerBrand) -> list[Chunk]:
    structured, covered = PARSERS[brand](doc.pages)
    chunks = structured + _fallback(doc.pages, covered)
    chunks.sort(key=lambda c: (c.page_number, 0 if c.kind != "text" else 1))
    return chunks


# ---------------------------------------------------------------- series detection
def detect_series(doc: ExtractedDocument, brand: ControllerBrand) -> list[str]:
    """Controller series named on the manual's title pages or in its PDF metadata. Empty if not found."""
    text = " ".join([doc.title or "", doc.metadata.get("keywords", ""), doc.first_pages_text])
    found: list[str] = []
    if brand == ControllerBrand.fanuc:
        for m in re.finditer(r"FANUC\s+(\d{1,2}i)[\s\-]?([A-Z]{1,2})\b", text, flags=re.I):
            found.append(f"{m.group(1).lower()}-{m.group(2).upper()}")
    elif brand == ControllerBrand.siemens:
        for m in re.finditer(r"SINUMERIK\s+(\d{3}D(?:\s?sl)?)", text, flags=re.I):
            found.append(m.group(1).replace(" ", "").upper().replace("SL", "sl"))
    elif brand == ControllerBrand.mitsubishi:
        title = doc.title or doc.first_pages_text[:300]
        for m in re.finditer(r"\b(M\d{2,3}V|E\d{2})\b", title):
            found.append(m.group(1))
    return list(dict.fromkeys(found))
