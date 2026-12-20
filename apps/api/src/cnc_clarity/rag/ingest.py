"""Manual discovery and ingestion.

Discovers PDFs under data/manuals/<brand>/ (folder defines the manufacturer, filenames are not
assumed), validates them, skips unchanged files by SHA-256, extracts pages, chunks, embeds and
stores everything in PostgreSQL with real per-job progress.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from cnc_clarity.config import get_settings
from cnc_clarity.models import EMBEDDING_DIMENSION, IngestionJob, Manual, ManualChunk
from cnc_clarity.models.enums import BRAND_FOLDERS, ControllerBrand, IndexStatus, JobStatus
from cnc_clarity.rag import embeddings
from cnc_clarity.rag.chunking import chunk_document, detect_series, norm_series
from cnc_clarity.rag.extract import PDFValidationError, extract, sha256_file, validate_pdf

log = logging.getLogger("cnc_clarity.ingest")


@dataclass
class DiscoveredPDF:
    brand: ControllerBrand
    path: Path
    relative: str


@dataclass
class IngestReport:
    manual_id: str | None
    file: str
    brand: str
    status: str  # indexed | skipped_unchanged | failed
    pages: int = 0
    chunks: int = 0
    alarm_chunks: int = 0
    ocr_pages: list[int] = field(default_factory=list)
    series: list[str] = field(default_factory=list)
    checksum: str | None = None
    error: str | None = None
    seconds: float = 0.0


def now() -> datetime:
    return datetime.now(UTC)


def discover(manuals_dir: Path | None = None) -> list[DiscoveredPDF]:
    base = (manuals_dir or get_settings().manuals_dir).resolve()
    found: list[DiscoveredPDF] = []
    for folder, brand in BRAND_FOLDERS.items():
        d = base / folder
        if not d.is_dir():
            continue
        for p in sorted(d.iterdir()):
            if p.is_file() and p.suffix.lower() == ".pdf" and not p.is_symlink():
                found.append(DiscoveredPDF(brand, p, f"{folder}/{p.name}"))
    return found


def register_manual(db: Session, pdf: DiscoveredPDF, uploaded_by: uuid.UUID | None = None,
                    original_filename: str | None = None) -> tuple[Manual, bool]:
    """Create or update the manuals row. Returns (manual, changed)."""
    checksum = sha256_file(pdf.path)
    manual = db.scalar(select(Manual).where(Manual.stored_filename == pdf.relative))
    if manual is None:
        manual = Manual(controller_brand=pdf.brand, document_name=pdf.path.stem.replace("_", " "),
                        original_filename=original_filename or pdf.path.name, stored_filename=pdf.relative,
                        file_checksum=checksum, file_size=pdf.path.stat().st_size, uploaded_by=uploaded_by)
        db.add(manual)
        db.flush()
        return manual, True
    changed = manual.file_checksum != checksum
    if changed:
        manual.file_checksum = checksum
        manual.file_size = pdf.path.stat().st_size
        manual.index_status = IndexStatus.not_indexed
    return manual, changed


def _log(job: IngestionJob, level: str, message: str) -> None:
    job.log = [*job.log, {"at": now().isoformat(), "level": level, "message": message}]


def _config_matches(manual: Manual) -> bool:
    cfg = manual.index_config or {}
    return manual.index_status == IndexStatus.indexed and cfg == embeddings.index_config()


def ingest_manual(db: Session, manual: Manual, job: IngestionJob, force: bool = False,
                  on_progress: Callable[[str], None] | None = None) -> IngestReport:
    t0 = datetime.now(UTC)
    path = (get_settings().manuals_dir / manual.stored_filename).resolve()
    report = IngestReport(manual_id=str(manual.id), file=manual.stored_filename, brand=manual.controller_brand.value,
                          status="failed", checksum=manual.file_checksum)

    def progress(msg: str) -> None:
        _log(job, "info", msg)
        db.commit()
        if on_progress:
            on_progress(msg)

    unchanged = not force and _config_matches(manual) and manual.chunk_count > 0
    job.status = JobStatus.running
    job.started_at = now()
    manual.index_status = IndexStatus.processing
    manual.last_error = None
    progress(f"Started {manual.stored_filename}")
    try:
        if not path.is_file() or not path.is_relative_to(get_settings().manuals_dir.resolve()):
            raise PDFValidationError("Manual file is missing from the manuals directory.")
        current = sha256_file(path)
        if unchanged and current == manual.file_checksum:
            manual.index_status = IndexStatus.indexed
            job.status = JobStatus.succeeded
            job.completed_at = now()
            report.status = "skipped_unchanged"
            report.chunks = manual.chunk_count
            report.pages = manual.page_count or 0
            progress("Unchanged checksum and embedding configuration; skipped.")
            return report

        manual.file_checksum = current
        page_count = validate_pdf(path)
        job.total_pages = page_count
        progress(f"Validated PDF: {page_count} pages, sha256 {current[:12]}")
        doc = extract(path)
        job.pages_processed = doc.page_count
        job.ocr_required_pages = doc.ocr_pages
        progress(f"Extracted text from {doc.page_count} pages; {len(doc.ocr_pages)} pages have insufficient "
                 f"extractable text and require OCR (not indexed).")
        series = detect_series(doc, manual.controller_brand)
        chunks = chunk_document(doc, manual.controller_brand)
        alarm_chunks = sum(1 for c in chunks if c.kind != "text")
        progress(f"Created {len(chunks)} chunks ({alarm_chunks} alarm-structured). Series detected: "
                 f"{', '.join(series) or 'unknown'}")
        if not chunks:
            raise PDFValidationError("No extractable text found; the PDF may be scanned and require OCR.")

        cfg = embeddings.index_config()
        if cfg["dimension"] != EMBEDDING_DIMENSION:
            raise PDFValidationError(
                f"Embedding dimension {cfg['dimension']} does not match the database vector column "
                f"({EMBEDDING_DIMENSION}). A migration is required before switching models.")

        db.execute(delete(ManualChunk).where(ManualChunk.manual_id == manual.id))
        series_label = "/".join(series) or None
        batch = 64
        for start in range(0, len(chunks), batch):
            part = chunks[start:start + batch]
            vectors = embeddings.embed_passages([c.embedding_text() for c in part])
            for offset, (c, vec) in enumerate(zip(part, vectors, strict=True)):
                db.add(ManualChunk(
                    manual_id=manual.id, controller_brand=manual.controller_brand, series=series_label,
                    alarm_code=c.alarm_code, alarm_codes_norm=c.codes_norm, alarm_title=c.alarm_title,
                    page_number=c.page_number, page_end=c.page_end, section=(c.section or None) and c.section[:300],
                    chunk_index=start + offset, chunk_kind=c.kind, chunk_text=c.text, embedding=vec,
                ))
            job.chunks_created = min(start + batch, len(chunks))
            db.flush()
            if (start // batch) % 10 == 0:
                progress(f"Embedded {job.chunks_created}/{len(chunks)} chunks")

        indexed_pages = len({p for c in chunks for p in range(c.page_number, c.page_end + 1)})
        manual.page_count = doc.page_count
        manual.series = series
        manual.series_norm = [norm_series(s) for s in series]
        if doc.title and manual.document_name == path.stem.replace("_", " "):
            manual.document_name = doc.title[:300]
        manual.embedding_model = cfg["model"]
        manual.embedding_dimension = cfg["dimension"]
        manual.index_config = cfg
        manual.chunk_count = len(chunks)
        manual.indexed_page_count = indexed_pages
        manual.ocr_required_pages = doc.ocr_pages
        manual.index_status = IndexStatus.indexed
        manual.indexed_at = now()
        job.chunks_created = len(chunks)
        job.status = JobStatus.succeeded
        job.completed_at = now()
        progress(f"Indexed {len(chunks)} chunks covering {indexed_pages} pages.")
        report.status = "indexed"
        report.pages, report.chunks, report.alarm_chunks = doc.page_count, len(chunks), alarm_chunks
        report.ocr_pages, report.series = doc.ocr_pages, series
    except Exception as exc:
        db.rollback()
        msg = str(exc) if isinstance(exc, PDFValidationError | embeddings.EmbeddingUnavailable) else \
            f"Ingestion failed ({type(exc).__name__})."
        log.error("ingestion failed for %s: %s", manual.stored_filename, type(exc).__name__)
        manual = db.merge(manual)
        job = db.merge(job)
        # Progress commits may have stored part of a new index; remove it so nothing half-built is
        # ever retrievable (retrieval also requires index_status = indexed).
        db.execute(delete(ManualChunk).where(ManualChunk.manual_id == manual.id))
        manual.chunk_count = 0
        manual.index_status = IndexStatus.failed
        manual.last_error = msg
        job.status = JobStatus.failed
        job.error_details = msg
        job.completed_at = now()
        _log(job, "error", msg)
        report.error = msg
    finally:
        report.seconds = (datetime.now(UTC) - t0).total_seconds()
        db.commit()
    return report


def create_job(db: Session, manual: Manual | None, job_type: str, triggered_by: uuid.UUID | None,
               retry_of: uuid.UUID | None = None) -> IngestionJob:
    job = IngestionJob(manual_id=manual.id if manual else None, job_type=job_type, status=JobStatus.queued,
                       triggered_by=triggered_by, retry_of=retry_of, log=[])
    db.add(job)
    db.commit()
    return job


def ingest_all(db: Session, force: bool = False, triggered_by: uuid.UUID | None = None,
               on_progress: Callable[[str], None] | None = None) -> list[IngestReport]:
    reports: list[IngestReport] = []
    for pdf in discover():
        try:
            validate_pdf(pdf.path)
        except PDFValidationError as exc:
            reports.append(IngestReport(None, pdf.relative, pdf.brand.value, "failed", error=str(exc)))
            continue
        manual, _changed = register_manual(db, pdf)
        db.commit()
        job = create_job(db, manual, "ingest", triggered_by)
        reports.append(ingest_manual(db, manual, job, force=force, on_progress=on_progress))
    return reports


def run_job(db: Session, job_id: uuid.UUID, force: bool = True) -> dict[str, Any]:
    """Entry point used by the background worker."""
    job = db.get(IngestionJob, job_id)
    if job is None:
        return {"error": "job not found"}
    if job.manual_id is None:
        reports = ingest_all(db, force=False, triggered_by=job.triggered_by)
        job = db.get(IngestionJob, job_id)
        if job is None:
            return {"error": "job disappeared"}
        job.status = JobStatus.failed if any(r.status == "failed" for r in reports) else JobStatus.succeeded
        job.started_at = job.started_at or now()
        job.completed_at = now()
        job.chunks_created = sum(r.chunks for r in reports)
        job.log = [{"at": now().isoformat(), "level": "info" if r.status != "failed" else "error",
                    "message": f"{r.file}: {r.status}" + (f" ({r.error})" if r.error else "")} for r in reports]
        db.commit()
        return {"reports": [r.__dict__ for r in reports]}
    manual = db.get(Manual, job.manual_id)
    if manual is None:
        job.status = JobStatus.failed
        job.error_details = "Manual no longer exists."
        db.commit()
        return {"error": "manual missing"}
    return ingest_manual(db, manual, job, force=force).__dict__
