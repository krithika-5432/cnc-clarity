"""Manuals (authenticated viewer + upload), ingestion jobs and administration routes."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Any

import pymupdf
from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import EmailStr, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from cnc_clarity.auth.deps import CurrentUser, client_ip, require
from cnc_clarity.config import get_settings
from cnc_clarity.core import ratelimit
from cnc_clarity.core.errors import AppError, Forbidden, NotFound
from cnc_clarity.db.session import get_db
from cnc_clarity.models import AuditLog, IngestionJob, Manual, ManualChunk, User
from cnc_clarity.models.enums import BRAND_FOLDERS, ControllerBrand, JobStatus, Role
from cnc_clarity.rag.extract import PDFValidationError, validate_pdf
from cnc_clarity.rag.ingest import DiscoveredPDF, create_job, register_manual
from cnc_clarity.schemas.auth import UserOut
from cnc_clarity.schemas.common import Page, StrictModel
from cnc_clarity.services import audit, auth_service, history_service
from cnc_clarity.services.health import readiness
from cnc_clarity.workers.jobs import enqueue

router = APIRouter()


def _manual_out(m: Manual) -> dict[str, Any]:
    return {"id": str(m.id), "controller_brand": m.controller_brand.value, "document_name": m.document_name,
            "original_filename": m.original_filename, "series": m.series, "page_count": m.page_count,
            "chunk_count": m.chunk_count, "indexed_page_count": m.indexed_page_count,
            "ocr_required_pages": m.ocr_required_pages, "index_status": m.index_status.value,
            "indexed_at": m.indexed_at, "file_checksum": m.file_checksum, "file_size": m.file_size,
            "embedding_model": m.embedding_model, "embedding_dimension": m.embedding_dimension,
            "last_error": m.last_error, "created_at": m.created_at}


def _manual_path(m: Manual) -> Path:
    base = get_settings().manuals_dir.resolve()
    path = (base / m.stored_filename).resolve()
    if not path.is_relative_to(base) or not path.is_file():  # path traversal guard
        raise NotFound("Manual file is not available.")
    return path


# manuals
@router.get("/manuals", tags=["manuals"])
def manuals(db: Session = Depends(get_db), _: CurrentUser = Depends(require("manuals:read"))) -> list[dict[str, Any]]:
    return [_manual_out(m) for m in db.scalars(select(Manual).order_by(Manual.controller_brand, Manual.created_at))]


@router.get("/manuals/{manual_id}", tags=["manuals"])
def manual(manual_id: uuid.UUID, db: Session = Depends(get_db),
           _: CurrentUser = Depends(require("manuals:read"))) -> dict[str, Any]:
    m = db.get(Manual, manual_id)
    if m is None:
        raise NotFound("Manual not found.")
    return _manual_out(m)


@router.get("/manuals/{manual_id}/file", tags=["manuals"], response_class=FileResponse)
def manual_file(manual_id: uuid.UUID, db: Session = Depends(get_db),
                _: CurrentUser = Depends(require("manuals:read"))) -> FileResponse:
    m = db.get(Manual, manual_id)
    if m is None:
        raise NotFound("Manual not found.")
    safe_name = f"{m.controller_brand.value.lower()}-manual.pdf"
    return FileResponse(_manual_path(m), media_type="application/pdf",
                        headers={"Content-Disposition": f'inline; filename="{safe_name}"', "Cache-Control": "private, no-store"})


@router.get("/manuals/{manual_id}/page/{page_number}", tags=["manuals"])
def manual_page(manual_id: uuid.UUID, page_number: int, db: Session = Depends(get_db),
                _: CurrentUser = Depends(require("manuals:read"))) -> dict[str, Any]:
    m = db.get(Manual, manual_id)
    if m is None:
        raise NotFound("Manual not found.")
    doc = pymupdf.open(_manual_path(m))
    try:
        if page_number < 1 or page_number > doc.page_count:
            raise NotFound("Page out of range.")
        text = doc[page_number - 1].get_text("text")
    finally:
        doc.close()
    chunks = db.execute(select(ManualChunk.id, ManualChunk.alarm_code, ManualChunk.section)
                        .where(ManualChunk.manual_id == m.id, ManualChunk.page_number <= page_number,
                               ManualChunk.page_end >= page_number).order_by(ManualChunk.chunk_index)).all()
    return {"manual_id": str(m.id), "page_number": page_number, "page_count": m.page_count, "text": text,
            "needs_ocr": page_number in (m.ocr_required_pages or []),
            "chunks": [{"chunk_id": str(c[0]), "alarm_code": c[1], "section": c[2]} for c in chunks]}


@router.get("/manuals/{manual_id}/page/{page_number}/image", tags=["manuals"], response_class=Response)
def manual_page_image(manual_id: uuid.UUID, page_number: int, zoom: float = Query(default=1.5, ge=0.5, le=3.0),
                      db: Session = Depends(get_db), _: CurrentUser = Depends(require("manuals:read"))) -> Response:
    m = db.get(Manual, manual_id)
    if m is None:
        raise NotFound("Manual not found.")
    doc = pymupdf.open(_manual_path(m))
    try:
        if page_number < 1 or page_number > doc.page_count:
            raise NotFound("Page out of range.")
        png = doc[page_number - 1].get_pixmap(matrix=pymupdf.Matrix(zoom, zoom)).tobytes("png")
    finally:
        doc.close()
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=600"})


@router.get("/manuals/{manual_id}/search", tags=["manuals"])
def manual_search(manual_id: uuid.UUID, q: str = Query(min_length=2, max_length=100), db: Session = Depends(get_db),
                  _: CurrentUser = Depends(require("manuals:read"))) -> list[dict[str, Any]]:
    m = db.get(Manual, manual_id)
    if m is None:
        raise NotFound("Manual not found.")
    doc = pymupdf.open(_manual_path(m))
    hits: list[dict[str, Any]] = []
    try:
        needle = q.lower()
        for page in (doc[i] for i in range(doc.page_count)):
            text = page.get_text("text")
            pos = text.lower().find(needle)
            if pos >= 0:
                snippet = " ".join(text[max(0, pos - 80):pos + 120].split())
                hits.append({"page_number": int(page.number or 0) + 1, "snippet": snippet})
                if len(hits) >= 50:
                    break
    finally:
        doc.close()
    return hits


@router.post("/manuals/upload", status_code=202, tags=["manuals"])
async def upload_manual(request: Request, controller_brand: ControllerBrand = Form(...), file: UploadFile = File(...),
                        db: Session = Depends(get_db),
                        current: CurrentUser = Depends(require("manuals:upload"))) -> dict[str, Any]:
    s = get_settings()
    ratelimit.enforce("upload", str(current.id), limit=10, window=3600)
    original = Path(file.filename or "upload.pdf").name[:200]
    if not original.lower().endswith(".pdf"):
        raise AppError("Only .pdf files can be uploaded.", code="invalid_file", status_code=422)
    if file.content_type not in {"application/pdf", "application/x-pdf"}:
        raise AppError("File must have the application/pdf content type.", code="invalid_file", status_code=422)
    limit = s.max_upload_mb * 1024 * 1024
    folder = next(k for k, v in BRAND_FOLDERS.items() if v == controller_brand)
    stored = f"{folder}/upload-{uuid.uuid4().hex}.pdf"  # never trust the client filename
    target = (s.manuals_dir / stored).resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    size = 0
    with target.open("wb") as out:
        while chunk := await file.read(1024 * 1024):
            size += len(chunk)
            if size > limit:
                out.close()
                target.unlink(missing_ok=True)
                raise AppError(f"File exceeds {s.max_upload_mb} MB.", code="file_too_large", status_code=413)
            out.write(chunk)
    try:
        validate_pdf(target)
    except PDFValidationError as exc:
        target.unlink(missing_ok=True)
        audit.record(db, action="manual.upload", resource_type="manual", actor_id=current.id,
                     actor_email=current.user.email, ip=client_ip(request), result="rejected",
                     details={"reason": str(exc), "filename": original})
        db.commit()
        raise AppError(str(exc), code="invalid_pdf", status_code=422) from exc
    manual_row, _ = register_manual(db, DiscoveredPDF(controller_brand, target, stored), uploaded_by=current.id,
                                    original_filename=original)
    db.commit()
    job = create_job(db, manual_row, "ingest", current.id)
    audit.record(db, action="manual.upload", resource_type="manual", resource_id=manual_row.id, actor_id=current.id,
                 actor_email=current.user.email, ip=client_ip(request),
                 after={"filename": original, "brand": controller_brand.value, "size": size,
                        "checksum": manual_row.file_checksum})
    db.commit()
    how = enqueue("ingestion", str(job.id))
    return {"manual": _manual_out(manual_row), "job_id": str(job.id), "execution": how}


# ingestion
def _job_out(j: IngestionJob) -> dict[str, Any]:
    return {"id": str(j.id), "manual_id": str(j.manual_id) if j.manual_id else None,
            "manual_name": j.manual.document_name if j.manual else None,
            "controller_brand": j.manual.controller_brand.value if j.manual else None, "job_type": j.job_type,
            "status": j.status.value, "started_at": j.started_at, "completed_at": j.completed_at,
            "total_pages": j.total_pages, "pages_processed": j.pages_processed, "chunks_created": j.chunks_created,
            "ocr_required_pages": j.ocr_required_pages, "error_details": j.error_details, "log": j.log,
            "created_at": j.created_at, "retry_of": str(j.retry_of) if j.retry_of else None}


@router.get("/ingestion/jobs", tags=["ingestion"])
def jobs(db: Session = Depends(get_db), _: CurrentUser = Depends(require("ingestion:manage"))) -> list[dict[str, Any]]:
    rows = db.scalars(select(IngestionJob).order_by(IngestionJob.created_at.desc()).limit(100)).unique().all()
    return [_job_out(j) for j in rows]


def _busy(db: Session) -> bool:
    return bool(db.scalar(select(func.count()).select_from(IngestionJob)
                          .where(IngestionJob.status.in_([JobStatus.queued, JobStatus.running]),
                                 IngestionJob.created_at > datetime.now(UTC) - timedelta(hours=2))))


@router.post("/ingestion/start", status_code=202, tags=["ingestion"])
def start(request: Request, db: Session = Depends(get_db),
          current: CurrentUser = Depends(require("ingestion:manage"))) -> dict[str, Any]:
    if _busy(db):
        raise AppError("An ingestion job is already queued or running.", code="ingestion_busy", status_code=409)
    job = create_job(db, None, "discover", current.id)
    audit.record(db, action="ingestion.start", resource_type="ingestion_job", resource_id=job.id, actor_id=current.id,
                 actor_email=current.user.email, ip=client_ip(request))
    db.commit()
    return {"job_id": str(job.id), "execution": enqueue("ingestion", str(job.id))}


@router.post("/ingestion/reindex/{manual_id}", status_code=202, tags=["ingestion"])
def reindex(manual_id: uuid.UUID, request: Request, db: Session = Depends(get_db),
            current: CurrentUser = Depends(require("ingestion:manage"))) -> dict[str, Any]:
    m = db.get(Manual, manual_id)
    if m is None:
        raise NotFound("Manual not found.")
    if _busy(db):
        raise AppError("An ingestion job is already queued or running.", code="ingestion_busy", status_code=409)
    job = create_job(db, m, "reindex", current.id)
    audit.record(db, action="ingestion.reindex", resource_type="manual", resource_id=m.id, actor_id=current.id,
                 actor_email=current.user.email, ip=client_ip(request))
    db.commit()
    return {"job_id": str(job.id), "execution": enqueue("ingestion", str(job.id))}


@router.post("/ingestion/retry/{job_id}", status_code=202, tags=["ingestion"])
def retry(job_id: uuid.UUID, request: Request, db: Session = Depends(get_db),
          current: CurrentUser = Depends(require("ingestion:manage"))) -> dict[str, Any]:
    old = db.get(IngestionJob, job_id)
    if old is None:
        raise NotFound("Job not found.")
    if old.status != JobStatus.failed:
        raise AppError("Only failed jobs can be retried.", code="not_failed", status_code=409)
    job = create_job(db, old.manual, old.job_type, current.id, retry_of=old.id)
    audit.record(db, action="ingestion.retry", resource_type="ingestion_job", resource_id=job.id, actor_id=current.id,
                 actor_email=current.user.email, ip=client_ip(request), details={"retry_of": str(old.id)})
    db.commit()
    return {"job_id": str(job.id), "execution": enqueue("ingestion", str(job.id))}


# admin
class InviteRequest(StrictModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: EmailStr
    role: Role


class UserAdminUpdate(StrictModel):
    role: Role | None = None
    is_active: bool | None = None


@router.get("/admin/users", response_model=Page[UserOut], tags=["admin"])
def users(q: str | None = Query(default=None, max_length=100), role: Role | None = None,
          active: bool | None = None, page: int = Query(default=1, ge=1), page_size: int = Query(default=25, ge=1, le=100),
          db: Session = Depends(get_db), _: CurrentUser = Depends(require("users:manage"))) -> Page[UserOut]:
    stmt = select(User)
    if q:
        like = f"%{q.replace('%', '')}%"
        stmt = stmt.where(or_(User.email.ilike(like), User.full_name.ilike(like)))
    if role:
        stmt = stmt.where(User.role == role)
    if active is not None:
        stmt = stmt.where(User.is_active.is_(active))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(User.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    return Page[UserOut](items=[UserOut.model_validate(u) for u in rows], total=total, page=page, page_size=page_size)


@router.post("/admin/users/invite", response_model=UserOut, status_code=201, tags=["admin"])
def invite(body: InviteRequest, request: Request, db: Session = Depends(get_db),
           current: CurrentUser = Depends(require("users:manage"))) -> UserOut:
    user, _sent = auth_service.invite(db, current.user, body.full_name, body.email, body.role, client_ip(request))
    return UserOut.model_validate(user)


@router.patch("/admin/users/{user_id}", response_model=UserOut, tags=["admin"])
def update_user(user_id: uuid.UUID, body: UserAdminUpdate, request: Request, db: Session = Depends(get_db),
                current: CurrentUser = Depends(require("users:manage"))) -> UserOut:
    user = db.get(User, user_id)
    if user is None:
        raise NotFound("User not found.")
    if user.id == current.id and (body.role not in (None, Role.admin) or body.is_active is False):
        raise Forbidden("You cannot remove your own administrator access or deactivate yourself.")
    before = {"role": user.role, "is_active": user.is_active}
    changes = body.model_dump(exclude_unset=True)
    for k, v in changes.items():
        setattr(user, k, v)
    if body.is_active is False:
        auth_service.revoke_family_all(db, user.id)
    audit.record(db, action="user.admin_update", resource_type="user", resource_id=user.id, actor_id=current.id,
                 actor_email=current.user.email, ip=client_ip(request), before=before, after=changes)
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.get("/admin/audit", tags=["admin"])
def audit_log(actor: str | None = Query(default=None, max_length=320), action: str | None = Query(default=None, max_length=60),
              resource_type: str | None = Query(default=None, max_length=60), date_from: date | None = None,
              date_to: date | None = None, page: int = Query(default=1, ge=1),
              page_size: int = Query(default=50, ge=1, le=200), db: Session = Depends(get_db),
              _: CurrentUser = Depends(require("audit:read"))) -> dict[str, Any]:
    stmt = select(AuditLog)
    if actor:
        stmt = stmt.where(AuditLog.actor_email.ilike(f"%{actor.replace('%', '')}%"))
    if action:
        stmt = stmt.where(AuditLog.action.ilike(f"{action.replace('%', '')}%"))
    if resource_type:
        stmt = stmt.where(AuditLog.resource_type == resource_type)
    if date_from:
        stmt = stmt.where(AuditLog.created_at >= datetime.combine(date_from, time.min, tzinfo=UTC))
    if date_to:
        stmt = stmt.where(AuditLog.created_at < datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=UTC))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(AuditLog.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    return {"items": [{"id": str(r.id), "actor_email": r.actor_email, "actor_id": str(r.actor_id) if r.actor_id else None,
                       "action": r.action, "resource_type": r.resource_type, "resource_id": r.resource_id,
                       "ip_address": str(r.ip_address) if r.ip_address else None, "before": r.before, "after": r.after,
                       "result": r.result, "details": r.details, "created_at": r.created_at} for r in rows],
            "total": total, "page": page, "page_size": page_size}


@router.get("/admin/system", tags=["admin"])
def system(db: Session = Depends(get_db), _: CurrentUser = Depends(require("system:read"))) -> dict[str, Any]:
    return readiness(db, deep=True)


@router.post("/admin/synthetic/purge", tags=["admin"])
def purge(request: Request, db: Session = Depends(get_db),
          current: CurrentUser = Depends(require("synthetic:purge"))) -> dict[str, int]:
    return history_service.purge_synthetic(db, current.user, client_ip(request))
