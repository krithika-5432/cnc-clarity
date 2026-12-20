"""Diagnose, assistant, history, insights and forecasting routes."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from cnc_clarity.auth.deps import CurrentUser, client_ip, require
from cnc_clarity.config import get_settings
from cnc_clarity.core import ratelimit
from cnc_clarity.core.errors import AppError
from cnc_clarity.db.session import get_db
from cnc_clarity.forecasting import service as forecasting
from cnc_clarity.models import ForecastModel
from cnc_clarity.models.enums import ControllerBrand, Severity
from cnc_clarity.repositories.history import FaultFilters, list_incidents
from cnc_clarity.schemas.common import Page, StrictModel
from cnc_clarity.schemas.history import (
    ImportPreview,
    ImportResult,
    IncidentDetail,
    IncidentRow,
    IncidentUpdate,
)
from cnc_clarity.services import assistant_service, diagnosis_service, history_service, insights_service
from cnc_clarity.workers.jobs import enqueue

router = APIRouter()


# diagnose
class AnalyzeRequest(StrictModel):
    controller_brand: ControllerBrand
    alarm_code: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9 ._/\-]+$")
    controller_series: str | None = Field(default=None, max_length=80)
    machine_id: uuid.UUID | None = None
    machine_type: str | None = Field(default=None, max_length=80)
    description: str | None = Field(default=None, max_length=1000)


class SaveOutcomeRequest(StrictModel):
    resolved: bool
    severity: Severity
    troubleshooting_notes: str | None = Field(default=None, max_length=8000)
    resolution: str | None = Field(default=None, max_length=8000)
    root_cause: str | None = Field(default=None, max_length=4000)
    downtime_minutes: int | None = Field(default=None, ge=0, le=100000)
    machine_id: uuid.UUID | None = None


@router.get("/diagnose/options", tags=["diagnose"])
def diagnose_options(db: Session = Depends(get_db), _: CurrentUser = Depends(require("diagnose:run"))) -> dict[str, Any]:
    return diagnosis_service.options(db)


@router.post("/diagnose/analyze", tags=["diagnose"])
def analyze(body: AnalyzeRequest, db: Session = Depends(get_db),
            current: CurrentUser = Depends(require("diagnose:run"))) -> dict[str, Any]:
    ratelimit.enforce("diagnose", str(current.id), limit=20, window=60)
    return diagnosis_service.analyze(db, current.user, controller_brand=body.controller_brand,
                                     alarm_code=body.alarm_code.strip(), controller_series=body.controller_series,
                                     machine_id=body.machine_id, machine_type=body.machine_type,
                                     description=body.description)


@router.post("/diagnose/{diagnosis_id}/save", response_model=IncidentDetail, status_code=201, tags=["diagnose"])
def save(diagnosis_id: uuid.UUID, body: SaveOutcomeRequest, request: Request, db: Session = Depends(get_db),
         current: CurrentUser = Depends(require("diagnose:save"))) -> IncidentDetail:
    fault = diagnosis_service.save_outcome(db, current.user, diagnosis_id, resolved=body.resolved,
                                           severity=body.severity, troubleshooting_notes=body.troubleshooting_notes,
                                           resolution=body.resolution, downtime_minutes=body.downtime_minutes,
                                           machine_id=body.machine_id, root_cause=body.root_cause,
                                           ip=client_ip(request))
    return IncidentDetail.model_validate(fault)


# assistant
class ConversationCreate(StrictModel):
    title: str | None = Field(default=None, max_length=200)
    machine_id: uuid.UUID | None = None
    controller_brand: ControllerBrand | None = None
    controller_series: str | None = Field(default=None, max_length=80)


class ConversationUpdate(StrictModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    machine_id: uuid.UUID | None = None
    controller_brand: ControllerBrand | None = None
    controller_series: str | None = Field(default=None, max_length=80)


class MessageCreate(StrictModel):
    content: str = Field(min_length=1, max_length=2000)


class FeedbackCreate(StrictModel):
    rating: Literal[-1, 1]
    comment: str | None = Field(default=None, max_length=2000)


def _conv_out(c: Any) -> dict[str, Any]:
    return {"id": str(c.id), "title": c.title, "machine_id": str(c.machine_id) if c.machine_id else None,
            "machine_code": c.machine.machine_code if c.machine else None,
            "controller_brand": c.controller_brand.value if c.controller_brand else None,
            "controller_series": c.controller_series, "created_at": c.created_at, "updated_at": c.updated_at}


def _msg_out(m: Any) -> dict[str, Any]:
    return {"id": str(m.id), "role": m.role.value, "content": m.content, "payload": m.payload, "route": m.route,
            "created_at": m.created_at}


@router.get("/assistant/conversations", tags=["assistant"])
def conversations(q: str | None = Query(default=None, max_length=100), db: Session = Depends(get_db),
                  current: CurrentUser = Depends(require("assistant:use"))) -> list[dict[str, Any]]:
    return [_conv_out(c) for c in assistant_service.list_conversations(db, current.user, q)]


@router.post("/assistant/conversations", status_code=201, tags=["assistant"])
def create_conversation(body: ConversationCreate, db: Session = Depends(get_db),
                        current: CurrentUser = Depends(require("assistant:use"))) -> dict[str, Any]:
    c = assistant_service.create_conversation(db, current.user, body.title, body.machine_id, body.controller_brand,
                                              body.controller_series)
    return _conv_out(c)


@router.get("/assistant/conversations/{conv_id}", tags=["assistant"])
def get_conversation(conv_id: uuid.UUID, db: Session = Depends(get_db),
                     current: CurrentUser = Depends(require("assistant:use"))) -> dict[str, Any]:
    c = assistant_service.get_conversation(db, current.user, conv_id)
    return {**_conv_out(c), "messages": [_msg_out(m) for m in assistant_service.messages_for(db, c.id)]}


@router.patch("/assistant/conversations/{conv_id}", tags=["assistant"])
def patch_conversation(conv_id: uuid.UUID, body: ConversationUpdate, db: Session = Depends(get_db),
                       current: CurrentUser = Depends(require("assistant:use"))) -> dict[str, Any]:
    c = assistant_service.update_conversation(db, current.user, conv_id, body.model_dump(exclude_unset=True))
    return _conv_out(c)


@router.delete("/assistant/conversations/{conv_id}", status_code=204, tags=["assistant"])
def delete_conversation(conv_id: uuid.UUID, db: Session = Depends(get_db),
                        current: CurrentUser = Depends(require("assistant:use"))) -> Response:
    assistant_service.delete_conversation(db, current.user, conv_id)
    return Response(status_code=204)


@router.post("/assistant/conversations/{conv_id}/messages", tags=["assistant"],
             response_class=StreamingResponse)
def post_message(conv_id: uuid.UUID, body: MessageCreate, db: Session = Depends(get_db),
                 current: CurrentUser = Depends(require("assistant:use"))) -> StreamingResponse:
    ratelimit.enforce("assistant", str(current.id), limit=15, window=60,
                      message="Too many assistant messages. Wait a moment and try again.")
    assistant_service.get_conversation(db, current.user, conv_id)  # ownership check before streaming
    stream = assistant_service.answer_stream(current.id, conv_id, body.content)
    return StreamingResponse(stream, media_type="text/event-stream",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@router.post("/assistant/messages/{message_id}/feedback", tags=["assistant"])
def message_feedback(message_id: uuid.UUID, body: FeedbackCreate, db: Session = Depends(get_db),
                     current: CurrentUser = Depends(require("assistant:use"))) -> dict[str, str]:
    assistant_service.feedback(db, current.user, message_id, body.rating, body.comment)
    return {"message": "Feedback recorded."}


# history
def history_filters(
    q: str | None = Query(default=None, max_length=100), machine_id: uuid.UUID | None = None,
    controller_brand: ControllerBrand | None = None, series: str | None = Query(default=None, max_length=80),
    severity: list[Severity] | None = Query(default=None), status: list[str] | None = Query(default=None),
    date_from: date | None = None, date_to: date | None = None, plant: str | None = Query(default=None, max_length=120),
    machine_type: str | None = Query(default=None, max_length=80), alarm_code: str | None = Query(default=None, max_length=40),
) -> FaultFilters:
    if status and any(s not in {"open", "in_progress", "resolved", "not_resolved"} for s in status):
        raise AppError("Invalid status filter.", code="validation_error", status_code=422)
    return FaultFilters(q=q, machine_id=machine_id, controller_brand=controller_brand.value if controller_brand else None,
                        series=series, severity=[s.value for s in severity] if severity else None, status=status,
                        date_from=date_from, date_to=date_to, plant=plant, machine_type=machine_type,
                        alarm_code=alarm_code)


@router.get("/history", response_model=Page[IncidentRow], tags=["history"])
def history(f: FaultFilters = Depends(history_filters),
            sort: Literal["incident", "alarm", "severity", "date", "status", "downtime", "machine", "controller"] = "date",
            order: Literal["asc", "desc"] = "desc", page: int = Query(default=1, ge=1, le=10000),
            page_size: int = Query(default=25, ge=1, le=100), db: Session = Depends(get_db),
            _: CurrentUser = Depends(require("history:read"))) -> Page[IncidentRow]:
    rows, total = list_incidents(db, f, sort, order, page, page_size)
    return Page[IncidentRow](items=[IncidentRow.model_validate(r) for r in rows], total=total, page=page,
                             page_size=page_size)


@router.get("/history/{incident_id}", response_model=IncidentDetail, tags=["history"])
def incident(incident_id: uuid.UUID, db: Session = Depends(get_db),
             _: CurrentUser = Depends(require("history:read"))) -> IncidentDetail:
    inc = history_service.get_incident(db, incident_id)
    out = IncidentDetail.model_validate(inc)
    out.change_history = history_service.change_history(db, inc.id)
    return out


@router.patch("/history/{incident_id}", response_model=IncidentDetail, tags=["history"])
def patch_incident(incident_id: uuid.UUID, body: IncidentUpdate, request: Request, db: Session = Depends(get_db),
                   current: CurrentUser = Depends(require("history:write"))) -> IncidentDetail:
    inc = history_service.update_incident(db, incident_id, body, current.user, client_ip(request))
    out = IncidentDetail.model_validate(inc)
    out.change_history = history_service.change_history(db, inc.id)
    return out


async def _read_csv(file: UploadFile) -> bytes:
    limit = get_settings().max_csv_mb * 1024 * 1024
    if not (file.filename or "").lower().endswith(".csv"):
        raise AppError("Upload a .csv file.", code="invalid_file", status_code=422)
    if file.content_type not in {"text/csv", "application/vnd.ms-excel", "application/csv", "text/plain",
                                 "application/octet-stream"}:
        raise AppError("File type must be CSV.", code="invalid_file", status_code=422)
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise AppError(f"CSV exceeds {get_settings().max_csv_mb} MB.", code="file_too_large", status_code=413)
    return content


@router.post("/history/import/preview", response_model=ImportPreview, tags=["history"])
async def import_preview(file: UploadFile = File(...), db: Session = Depends(get_db),
                         _: CurrentUser = Depends(require("history:import"))) -> dict[str, Any]:
    return history_service.preview_import(db, await _read_csv(file))


@router.post("/history/import/confirm", response_model=ImportResult, tags=["history"])
async def import_confirm(request: Request, file: UploadFile = File(...),
                         checksum: str = Form(min_length=64, max_length=64), db: Session = Depends(get_db),
                         current: CurrentUser = Depends(require("history:import"))) -> dict[str, Any]:
    return history_service.confirm_import(db, await _read_csv(file), checksum, current.user, client_ip(request))


# insights
@router.get("/insights/summary", tags=["insights"])
def insights_summary(f: FaultFilters = Depends(history_filters), db: Session = Depends(get_db),
                     _: CurrentUser = Depends(require("insights:read"))) -> dict[str, Any]:
    return insights_service.summary(db, f)


@router.get("/insights/severity", tags=["insights"])
def insights_severity(f: FaultFilters = Depends(history_filters), db: Session = Depends(get_db),
                      _: CurrentUser = Depends(require("insights:read"))) -> list[dict[str, Any]]:
    return insights_service.severity(db, f)


@router.get("/insights/controllers", tags=["insights"])
def insights_controllers(f: FaultFilters = Depends(history_filters), db: Session = Depends(get_db),
                         _: CurrentUser = Depends(require("insights:read"))) -> list[dict[str, Any]]:
    return insights_service.controllers(db, f)


@router.get("/insights/trends", tags=["insights"])
def insights_trends(f: FaultFilters = Depends(history_filters), granularity: Literal["month", "week"] = "month",
                    db: Session = Depends(get_db),
                    _: CurrentUser = Depends(require("insights:read"))) -> list[dict[str, Any]]:
    return insights_service.trends(db, f, granularity)


@router.get("/insights/recurring-alarms", tags=["insights"])
def insights_recurring(f: FaultFilters = Depends(history_filters), db: Session = Depends(get_db),
                       _: CurrentUser = Depends(require("insights:read"))) -> list[dict[str, Any]]:
    return insights_service.recurring_alarms(db, f)


@router.get("/insights/downtime", tags=["insights"])
def insights_downtime(f: FaultFilters = Depends(history_filters), db: Session = Depends(get_db),
                      _: CurrentUser = Depends(require("insights:read"))) -> list[dict[str, Any]]:
    return insights_service.downtime(db, f)


@router.get("/insights/filters", tags=["insights"])
def insights_filter_options(db: Session = Depends(get_db),
                            _: CurrentUser = Depends(require("insights:read"))) -> dict[str, Any]:
    from sqlalchemy import select

    from cnc_clarity.models import Machine

    machines = db.scalars(select(Machine).order_by(Machine.machine_code)).all()
    return {"plants": sorted({m.location for m in machines if m.location}),
            "machine_types": sorted({m.machine_type for m in machines}),
            "machines": [{"id": str(m.id), "machine_code": m.machine_code, "controller_brand": m.controller_brand.value}
                         for m in machines]}


@router.get("/insights/export", tags=["insights"], response_class=Response)
def insights_export(f: FaultFilters = Depends(history_filters), db: Session = Depends(get_db),
                    _: CurrentUser = Depends(require("insights:read"))) -> Response:
    return Response(insights_service.export_csv(db, f), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="cnc-clarity-faults.csv"'})


# forecasting
@router.get("/forecasting", tags=["forecasting"])
def forecast(level: Literal["plant", "controller", "machine"] = "plant", value: str | None = Query(default=None, max_length=80),
             granularity: Literal["monthly", "weekly"] = "monthly", date_from: date | None = None,
             date_to: date | None = None, db: Session = Depends(get_db),
             _: CurrentUser = Depends(require("forecast:read"))) -> dict[str, Any]:
    if level != "plant" and not value:
        raise AppError("Select a controller or machine for this level.", code="validation_error", status_code=422)
    view = forecasting.forecast_view(db, level, value if level != "plant" else None, granularity, date_from, date_to)
    if level == "machine" and value:
        from sqlalchemy import select

        from cnc_clarity.models import Machine
        from cnc_clarity.repositories.history import recurring_for_machine

        mid = db.scalar(select(Machine.id).where(Machine.machine_code == value))
        view["machine_patterns"] = recurring_for_machine(db, mid) if mid else []
    view["recurring_alarms"] = insights_service.recurring_alarms(
        db, FaultFilters(controller_brand=value if level == "controller" else None, date_from=date_from,
                         date_to=date_to), limit=8)
    return view


@router.get("/forecasting/models", tags=["forecasting"])
def forecast_models(db: Session = Depends(get_db), _: CurrentUser = Depends(require("forecast:read"))) -> list[dict[str, Any]]:
    from sqlalchemy import select

    rows = db.scalars(select(ForecastModel).order_by(ForecastModel.trained_at.desc()).limit(100)).all()
    return [{"id": str(r.id), "scope": r.scope, "scope_value": r.scope_value, "granularity": r.granularity,
             "status": r.status, "model_type": r.model_type, "seasonal": r.seasonal, "observations": r.observations,
             "metrics": r.metrics, "trained_at": r.trained_at, "training_data_hash": r.training_data_hash,
             "includes_synthetic": r.includes_synthetic, "message": r.message} for r in rows]


class TrainResponse(BaseModel):
    message: str
    execution: str


@router.post("/forecasting/train", response_model=TrainResponse, status_code=202, tags=["forecasting"])
def train(request: Request, db: Session = Depends(get_db),
          current: CurrentUser = Depends(require("forecast:train"))) -> TrainResponse:
    from cnc_clarity.services import audit

    audit.record(db, action="forecast.train", resource_type="forecast_models", actor_id=current.id,
                 actor_email=current.user.email, ip=client_ip(request))
    db.commit()
    how = enqueue("forecast", str(current.id))
    return TrainResponse(message="Training started. New models appear in the model list when complete.",
                         execution=how)
