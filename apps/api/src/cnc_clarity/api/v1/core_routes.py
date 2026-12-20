"""Health, machines, home, search and data-status routes."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from cnc_clarity.auth.deps import CurrentUser, client_ip, get_current_user, require
from cnc_clarity.core.errors import Conflict, NotFound
from cnc_clarity.db.session import get_db
from cnc_clarity.models import Conversation, Diagnosis, FaultHistory, Machine
from cnc_clarity.models.enums import ControllerBrand, FaultStatus, MachineStatus, Severity
from cnc_clarity.schemas.common import Message
from cnc_clarity.schemas.history import IncidentRow, MachineCreate, MachineOut, MachineUpdate
from cnc_clarity.services import audit, history_service
from cnc_clarity.services.health import readiness

router = APIRouter()


@router.get("/health/live", tags=["health"])
def live() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/health/ready", tags=["health"])
def ready(db: Session = Depends(get_db)) -> JSONResponse:
    state = readiness(db)
    # Public readiness exposes component booleans only; details are on /admin/system.
    body = {
        "ready": state["ready"],
        "database": state["database"]["ok"],
        "manual_index": state["manual_index"]["ready"],
        "llm": state["llm"]["ok"],
        "redis": state["redis"]["ok"],
    }
    return JSONResponse(body, status_code=200 if state["ready"] else 503)


@router.get("/system/status", tags=["health"])
def system_status(db: Session = Depends(get_db), _: CurrentUser = Depends(get_current_user)) -> dict[str, Any]:
    """Readiness details for signed-in users (Home and the top-bar readiness panel)."""
    state = readiness(db)
    return {"ready": state["ready"], "api_version": state["api_version"], "database": state["database"],
            "manual_index": state["manual_index"], "embedding": state["embedding"], "llm": state["llm"],
            "redis": {"ok": state["redis"]["ok"]}, "forecasting": state["forecasting"]}


@router.get("/system/data-status", tags=["health"])
def data_status(db: Session = Depends(get_db), _: CurrentUser = Depends(get_current_user)) -> dict[str, int]:
    return history_service.data_status(db)


# ---------------------------------------------------------------- machines
@router.get("/machines", response_model=list[MachineOut], tags=["machines"])
def list_machines(db: Session = Depends(get_db), _: CurrentUser = Depends(require("machines:read")),
                  controller_brand: ControllerBrand | None = None) -> list[Machine]:
    stmt = select(Machine).order_by(Machine.machine_code)
    if controller_brand:
        stmt = stmt.where(Machine.controller_brand == controller_brand)
    return list(db.scalars(stmt).all())


@router.post("/machines", response_model=MachineOut, status_code=201, tags=["machines"])
def create_machine(body: MachineCreate, request: Request, db: Session = Depends(get_db),
                   current: CurrentUser = Depends(require("machines:write"))) -> Machine:
    m = Machine(**{**body.model_dump(), "controller_brand": ControllerBrand(body.controller_brand),
                   "status": MachineStatus(body.status)})
    db.add(m)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise Conflict("A machine with this code already exists.") from exc
    audit.record(db, action="machine.create", resource_type="machine", resource_id=m.id, actor_id=current.id,
                 actor_email=current.user.email, ip=client_ip(request), after=body.model_dump())
    db.commit()
    db.refresh(m)
    return m


@router.get("/machines/{machine_id}", response_model=MachineOut, tags=["machines"])
def get_machine(machine_id: uuid.UUID, db: Session = Depends(get_db),
                _: CurrentUser = Depends(require("machines:read"))) -> Machine:
    m = db.get(Machine, machine_id)
    if m is None:
        raise NotFound("Machine not found.")
    return m


@router.patch("/machines/{machine_id}", response_model=MachineOut, tags=["machines"])
def update_machine(machine_id: uuid.UUID, body: MachineUpdate, request: Request, db: Session = Depends(get_db),
                   current: CurrentUser = Depends(require("machines:write"))) -> Machine:
    m = db.get(Machine, machine_id)
    if m is None:
        raise NotFound("Machine not found.")
    changes = body.model_dump(exclude_unset=True)
    before = {k: getattr(m, k) for k in changes}
    for k, v in changes.items():
        setattr(m, k, MachineStatus(v) if k == "status" and v else v)
    audit.record(db, action="machine.update", resource_type="machine", resource_id=m.id, actor_id=current.id,
                 actor_email=current.user.email, ip=client_ip(request), before=before, after=changes)
    db.commit()
    db.refresh(m)
    return m


@router.delete("/machines/{machine_id}", response_model=Message, tags=["machines"])
def delete_machine(machine_id: uuid.UUID, request: Request, db: Session = Depends(get_db),
                   current: CurrentUser = Depends(require("machines:write"))) -> Message:
    m = db.get(Machine, machine_id)
    if m is None:
        raise NotFound("Machine not found.")
    if db.scalar(select(func.count()).select_from(FaultHistory).where(FaultHistory.machine_id == m.id)):
        raise Conflict("This machine has fault history and cannot be deleted. Set its status to inactive instead.")
    audit.record(db, action="machine.delete", resource_type="machine", resource_id=m.id, actor_id=current.id,
                 actor_email=current.user.email, ip=client_ip(request),
                 before={"machine_code": m.machine_code, "machine_name": m.machine_name})
    db.delete(m)
    db.commit()
    return Message(message="Machine deleted.")


# home
@router.get("/home", tags=["home"])
def home(db: Session = Depends(get_db), current: CurrentUser = Depends(get_current_user)) -> dict[str, Any]:
    attention = db.scalars(
        select(FaultHistory).where(FaultHistory.status.in_([FaultStatus.open, FaultStatus.in_progress]),
                                   FaultHistory.severity.in_([Severity.critical, Severity.high]))
        .order_by(FaultHistory.severity, FaultHistory.diagnosed_at.desc()).limit(5)
    ).unique().all()
    diags = db.scalars(select(Diagnosis).where(Diagnosis.user_id == current.id)
                       .order_by(Diagnosis.created_at.desc()).limit(5)).unique().all()
    conv = db.scalar(select(Conversation).where(Conversation.user_id == current.id)
                     .order_by(Conversation.updated_at.desc()).limit(1))
    return {
        "needs_attention": [IncidentRow.model_validate(x).model_dump() for x in attention],
        "recent_diagnoses": [{"id": str(d.id), "alarm_code": d.alarm_code, "controller_brand": d.controller_brand.value,
                              "series": d.series, "status": d.outcome_status, "created_at": d.created_at,
                              "machine_code": d.machine.machine_code if d.machine else None,
                              "saved": d.saved_fault_id is not None} for d in diags],
        "last_conversation": {"id": str(conv.id), "title": conv.title, "updated_at": conv.updated_at,
                              "controller_brand": conv.controller_brand.value if conv.controller_brand else None}
        if conv else None,
    }


# command palette search
@router.get("/search", tags=["home"])
def search(q: str = Query(min_length=1, max_length=60), db: Session = Depends(get_db),
           _: CurrentUser = Depends(get_current_user)) -> dict[str, Any]:
    like = f"%{q.replace('%', '').replace('_', '')}%"
    machines = db.scalars(select(Machine).where(or_(Machine.machine_code.ilike(like), Machine.machine_name.ilike(like)))
                          .limit(6)).all()
    alarms = db.execute(select(FaultHistory.alarm_code, Machine.controller_brand, func.count())
                        .join(Machine, Machine.id == FaultHistory.machine_id)
                        .where(FaultHistory.alarm_code.ilike(like))
                        .group_by(FaultHistory.alarm_code, Machine.controller_brand).limit(6)).all()
    incidents: list[FaultHistory] = []
    if q.isdigit():
        incidents = list(db.scalars(select(FaultHistory).where(FaultHistory.incident_number == int(q)).limit(3)).unique().all())
    return {
        "machines": [{"id": str(m.id), "machine_code": m.machine_code, "machine_name": m.machine_name,
                      "controller_brand": m.controller_brand.value} for m in machines],
        "alarm_codes": [{"alarm_code": a[0], "controller_brand": a[1].value, "occurrences": int(a[2])} for a in alarms],
        "incidents": [{"id": str(i.id), "incident_number": i.incident_number, "alarm_code": i.alarm_code}
                      for i in incidents],
    }
