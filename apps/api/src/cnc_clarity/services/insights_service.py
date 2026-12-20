"""Plant Insights aggregates, computed in PostgreSQL. Null means "not measurable", never a fake zero."""

from __future__ import annotations

import csv
import io
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from cnc_clarity.models import FaultHistory, Machine
from cnc_clarity.models.enums import FaultStatus, Severity
from cnc_clarity.repositories.history import FaultFilters, apply_filters


def _scoped(f: FaultFilters) -> Any:
    return apply_filters(select(FaultHistory.id).join(Machine, Machine.id == FaultHistory.machine_id), f).subquery()


def summary(db: Session, f: FaultFilters) -> dict[str, Any]:
    ids = _scoped(f)
    row = db.execute(
        select(
            func.count(FaultHistory.id),
            func.count(func.distinct(FaultHistory.machine_id)),
            func.count(FaultHistory.id).filter(FaultHistory.severity.in_([Severity.critical, Severity.high])),
            func.avg(func.extract("epoch", FaultHistory.resolved_at - FaultHistory.diagnosed_at) / 60.0)
            .filter(FaultHistory.resolved_at.is_not(None)),
            func.count(FaultHistory.resolved_at),
            func.count(FaultHistory.id).filter(FaultHistory.status.in_([FaultStatus.open, FaultStatus.in_progress])),
            func.sum(FaultHistory.downtime_minutes),
            func.bool_or(FaultHistory.is_synthetic),
            func.min(FaultHistory.diagnosed_at),
            func.max(FaultHistory.diagnosed_at),
        ).where(FaultHistory.id.in_(select(ids.c.id)))
    ).one()
    total, machines, high, mttr, n_resolved, open_, downtime, synth, first, last = row
    return {
        "total_incidents": int(total),
        "machines_affected": int(machines),
        "high_severity": int(high),
        "mean_time_to_resolve_minutes": round(float(mttr), 1) if mttr is not None and n_resolved > 0 else None,
        "resolved_count": int(n_resolved),
        "open_faults": int(open_),
        "total_downtime_minutes": int(downtime) if downtime is not None else None,
        "includes_synthetic": bool(synth),
        "first_incident": first,
        "last_incident": last,
    }


def severity(db: Session, f: FaultFilters) -> list[dict[str, Any]]:
    ids = _scoped(f)
    rows = db.execute(select(FaultHistory.severity, func.count()).where(FaultHistory.id.in_(select(ids.c.id)))
                      .group_by(FaultHistory.severity)).all()
    counts = {str(r[0].value if hasattr(r[0], "value") else r[0]): int(r[1]) for r in rows}
    return [{"severity": s.value, "count": counts.get(s.value, 0)} for s in Severity]


def controllers(db: Session, f: FaultFilters) -> list[dict[str, Any]]:
    ids = _scoped(f)
    rows = db.execute(select(Machine.controller_brand, func.count(FaultHistory.id),
                             func.sum(FaultHistory.downtime_minutes))
                      .join(FaultHistory, FaultHistory.machine_id == Machine.id)
                      .where(FaultHistory.id.in_(select(ids.c.id))).group_by(Machine.controller_brand)
                      .order_by(func.count(FaultHistory.id).desc())).all()
    return [{"controller_brand": r[0].value if hasattr(r[0], "value") else r[0], "count": int(r[1]),
             "downtime_minutes": int(r[2]) if r[2] is not None else None} for r in rows]


def trends(db: Session, f: FaultFilters, granularity: str = "month") -> list[dict[str, Any]]:
    ids = _scoped(f)
    unit = "week" if granularity == "week" else "month"
    period = func.date_trunc(unit, func.timezone("UTC", FaultHistory.diagnosed_at)).label("period")
    rows = db.execute(select(period, func.count(FaultHistory.id),
                             func.count(FaultHistory.id).filter(FaultHistory.severity.in_([Severity.critical,
                                                                                           Severity.high])))
                      .where(FaultHistory.id.in_(select(ids.c.id))).group_by(period).order_by(period)).all()
    if not rows:
        return []
    # Fill missing periods explicitly with zero (a period inside the observed range with no incidents).
    import pandas as pd

    idx = pd.date_range(rows[0][0], rows[-1][0], freq="MS" if unit == "month" else "W-MON")
    found = {pd.Timestamp(r[0]).normalize(): (int(r[1]), int(r[2])) for r in rows}
    return [{"period": ts.date().isoformat(), "count": found.get(ts.normalize(), (0, 0))[0],
             "high_severity": found.get(ts.normalize(), (0, 0))[1]} for ts in idx]


def recurring_alarms(db: Session, f: FaultFilters, limit: int = 10) -> list[dict[str, Any]]:
    ids = _scoped(f)
    rows = db.execute(select(FaultHistory.alarm_code, Machine.controller_brand, func.count(FaultHistory.id),
                             func.count(func.distinct(FaultHistory.machine_id)), func.max(FaultHistory.diagnosed_at))
                      .join(Machine, Machine.id == FaultHistory.machine_id)
                      .where(FaultHistory.id.in_(select(ids.c.id)))
                      .group_by(FaultHistory.alarm_code, Machine.controller_brand)
                      .order_by(func.count(FaultHistory.id).desc()).limit(limit)).all()
    return [{"alarm_code": r[0], "controller_brand": r[1].value if hasattr(r[1], "value") else r[1],
             "count": int(r[2]), "machines": int(r[3]), "last_occurrence": r[4]} for r in rows]


def downtime(db: Session, f: FaultFilters, limit: int = 18) -> list[dict[str, Any]]:
    ids = _scoped(f)
    rows = db.execute(select(Machine.id, Machine.machine_code, Machine.machine_name, func.sum(FaultHistory.downtime_minutes),
                             func.count(FaultHistory.downtime_minutes))
                      .join(FaultHistory, FaultHistory.machine_id == Machine.id)
                      .where(FaultHistory.id.in_(select(ids.c.id))).group_by(Machine.id)
                      .order_by(func.sum(FaultHistory.downtime_minutes).desc().nulls_last()).limit(limit)).all()
    return [{"machine_id": str(r[0]), "machine_code": r[1], "machine_name": r[2],
             "downtime_minutes": int(r[3]) if r[3] is not None else None, "records_with_downtime": int(r[4])}
            for r in rows]


def export_csv(db: Session, f: FaultFilters, max_rows: int = 50000) -> str:
    base: Any = select(FaultHistory, Machine).join(Machine, Machine.id == FaultHistory.machine_id)
    stmt = apply_filters(base, f)
    stmt = stmt.order_by(FaultHistory.diagnosed_at).limit(max_rows)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["incident_number", "is_synthetic", "machine_code", "controller_brand", "controller_series",
                "alarm_code", "severity", "status", "diagnosed_at", "resolved_at", "downtime_minutes",
                "root_cause", "resolution", "provenance"])
    for fh, m in db.execute(stmt).unique().all():
        w.writerow([fh.incident_number, "SYNTHETIC" if fh.is_synthetic else "real", m.machine_code,
                    m.controller_brand.value, m.controller_series, fh.alarm_code, fh.severity.value, fh.status.value,
                    fh.diagnosed_at.isoformat(), fh.resolved_at.isoformat() if fh.resolved_at else "",
                    fh.downtime_minutes if fh.downtime_minutes is not None else "", fh.root_cause or "",
                    fh.resolution or "", fh.provenance])
    return buf.getvalue()
