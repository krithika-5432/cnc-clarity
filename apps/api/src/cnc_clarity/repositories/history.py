"""Fault-history queries. All parameterised; aggregates run in PostgreSQL."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from sqlalchemy import Select, and_, func, or_, select
from sqlalchemy.orm import Session

from cnc_clarity.models import FaultHistory, Machine
from cnc_clarity.rag.chunking import norm_code

SORTABLE = {
    "incident": FaultHistory.incident_number,
    "alarm": FaultHistory.alarm_code,
    "severity": FaultHistory.severity,
    "date": FaultHistory.diagnosed_at,
    "status": FaultHistory.status,
    "downtime": FaultHistory.downtime_minutes,
    "machine": Machine.machine_code,
    "controller": Machine.controller_brand,
}


@dataclass
class FaultFilters:
    q: str | None = None
    machine_id: uuid.UUID | None = None
    controller_brand: str | None = None
    series: str | None = None
    severity: list[str] | None = None
    status: list[str] | None = None
    date_from: date | None = None
    date_to: date | None = None
    plant: str | None = None
    machine_type: str | None = None
    alarm_code: str | None = None


def _day_start(d: date) -> datetime:
    return datetime.combine(d, time.min, tzinfo=UTC)


def apply_filters(stmt: Select[Any], f: FaultFilters) -> Select[Any]:
    conds = []
    if f.q:
        like = f"%{f.q.replace('%', '').replace('_', '')}%"
        conds.append(or_(FaultHistory.alarm_code.ilike(like), FaultHistory.fault_description.ilike(like),
                         FaultHistory.root_cause.ilike(like), FaultHistory.alarm_category.ilike(like)))
    if f.alarm_code:
        code = norm_code(f.alarm_code)
        conds.append(func.regexp_replace(func.upper(FaultHistory.alarm_code), "[^A-Z0-9]", "", "g") == code)
    if f.machine_id:
        conds.append(FaultHistory.machine_id == f.machine_id)
    if f.controller_brand:
        conds.append(Machine.controller_brand == f.controller_brand)
    if f.series:
        conds.append(func.upper(Machine.controller_series) == f.series.upper())
    if f.severity:
        conds.append(FaultHistory.severity.in_(f.severity))
    if f.status:
        conds.append(FaultHistory.status.in_(f.status))
    if f.date_from:
        conds.append(FaultHistory.diagnosed_at >= _day_start(f.date_from))
    if f.date_to:
        conds.append(FaultHistory.diagnosed_at < _day_start(f.date_to + timedelta(days=1)))
    if f.plant:
        conds.append(Machine.location == f.plant)
    if f.machine_type:
        conds.append(Machine.machine_type == f.machine_type)
    return stmt.where(and_(*conds)) if conds else stmt


def base_query() -> Select[Any]:
    return select(FaultHistory).join(Machine, Machine.id == FaultHistory.machine_id)


def list_incidents(db: Session, f: FaultFilters, sort: str, order: str, page: int,
                   page_size: int) -> tuple[list[FaultHistory], int]:
    stmt = apply_filters(base_query(), f)
    total = db.scalar(apply_filters(select(func.count()).select_from(FaultHistory).join(Machine), f)) or 0
    col = SORTABLE.get(sort, FaultHistory.diagnosed_at)
    stmt = stmt.order_by(col.desc().nulls_last() if order == "desc" else col.asc().nulls_last(),
                         FaultHistory.incident_number.desc())
    rows = db.scalars(stmt.offset((page - 1) * page_size).limit(page_size)).unique().all()
    return list(rows), int(total)


def alarm_history(db: Session, brand: str, alarm_code: str, machine_id: uuid.UUID | None = None,
                  limit: int = 5) -> dict[str, Any]:
    """Historical occurrences of an alarm for one controller brand (manual and history kept separate)."""
    f = FaultFilters(controller_brand=brand, alarm_code=alarm_code)
    filtered = apply_filters(select(FaultHistory.id).join(Machine, Machine.id == FaultHistory.machine_id), f).subquery()
    stats = db.execute(
        select(
            func.count(FaultHistory.id),
            func.count(func.distinct(FaultHistory.machine_id)),
            func.max(FaultHistory.diagnosed_at),
            func.avg(FaultHistory.downtime_minutes),
            func.sum(FaultHistory.downtime_minutes),
            func.count(FaultHistory.downtime_minutes),
            func.percentile_cont(0.5).within_group(
                func.extract("epoch", FaultHistory.resolved_at - FaultHistory.diagnosed_at) / 60.0),
            func.count(FaultHistory.resolved_at),
            func.bool_or(FaultHistory.is_synthetic),
        ).where(FaultHistory.id.in_(select(filtered.c.id)))
    ).one()
    total, machines, last, avg_dt, sum_dt, n_dt, median_res, n_res, any_synth = stats
    machine_rows = db.execute(
        select(Machine.id, Machine.machine_code, Machine.machine_name, func.count(FaultHistory.id),
               func.max(FaultHistory.diagnosed_at))
        .join(FaultHistory, FaultHistory.machine_id == Machine.id)
        .where(FaultHistory.id.in_(select(filtered.c.id)))
        .group_by(Machine.id).order_by(func.count(FaultHistory.id).desc()).limit(10)
    ).all()
    recent = db.scalars(
        select(FaultHistory).where(FaultHistory.id.in_(select(filtered.c.id)), FaultHistory.resolution.is_not(None))
        .order_by(FaultHistory.diagnosed_at.desc()).limit(limit)
    ).unique().all()
    on_machine = None
    if machine_id:
        cnt, last_m = db.execute(
            select(func.count(FaultHistory.id), func.max(FaultHistory.diagnosed_at))
            .where(FaultHistory.id.in_(select(filtered.c.id)), FaultHistory.machine_id == machine_id)
        ).one()
        on_machine = {"count": int(cnt), "last_occurrence": last_m}
    min_for_typical = 3
    return {
        "alarm_code": alarm_code,
        "controller_brand": brand,
        "total_occurrences": int(total),
        "machines_affected": int(machines),
        "last_occurrence": last,
        "includes_synthetic": bool(any_synth),
        "average_downtime_minutes": round(float(avg_dt), 1) if avg_dt is not None and n_dt >= min_for_typical else None,
        "total_downtime_minutes": int(sum_dt) if sum_dt is not None else None,
        "typical_resolution_minutes": round(float(median_res), 1) if median_res is not None and n_res >= min_for_typical
        else None,
        "resolution_sample_size": int(n_res),
        "min_records_for_typical": min_for_typical,
        "machines": [{"machine_id": str(r[0]), "machine_code": r[1], "machine_name": r[2], "occurrences": int(r[3]),
                      "last_occurrence": r[4]} for r in machine_rows],
        "recent_resolutions": [{
            "incident_id": str(x.id), "incident_number": x.incident_number, "machine_code": x.machine.machine_code,
            "diagnosed_at": x.diagnosed_at, "root_cause": x.root_cause, "resolution": x.resolution,
            "downtime_minutes": x.downtime_minutes, "is_synthetic": x.is_synthetic} for x in recent],
        "on_selected_machine": on_machine,
    }


def recurring_for_machine(db: Session, machine_id: uuid.UUID, limit: int = 10) -> list[dict[str, Any]]:
    rows = db.execute(
        select(FaultHistory.alarm_code, func.count(FaultHistory.id), func.max(FaultHistory.diagnosed_at),
               func.sum(FaultHistory.downtime_minutes))
        .where(FaultHistory.machine_id == machine_id)
        .group_by(FaultHistory.alarm_code).having(func.count(FaultHistory.id) >= 2)
        .order_by(func.count(FaultHistory.id).desc()).limit(limit)
    ).all()
    return [{"alarm_code": r[0], "occurrences": int(r[1]), "last_occurrence": r[2],
             "total_downtime_minutes": int(r[3]) if r[3] is not None else None} for r in rows]
