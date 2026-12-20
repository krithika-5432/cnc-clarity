"""Fault history: detail, audited edits, validated CSV import, synthetic-data separation."""

from __future__ import annotations

import csv
import hashlib
import io
import uuid
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from cnc_clarity.core.errors import AppError, NotFound
from cnc_clarity.models import AuditLog, FaultHistory, Machine, User
from cnc_clarity.models.enums import FaultStatus, MaintenanceType, Severity, Shift
from cnc_clarity.schemas.history import IncidentUpdate
from cnc_clarity.services import audit

REQUIRED_COLUMNS = ["machine_code", "alarm_code", "severity", "diagnosed_at", "status"]
OPTIONAL_COLUMNS = ["alarm_category", "fault_description", "root_cause", "shift", "diagnosed_by", "troubleshooting",
                    "resolution", "resolved_at", "downtime_minutes", "maintenance_type", "operating_hours_at_fault",
                    "cost_impact", "is_synthetic"]
MAX_IMPORT_ROWS = 20000


def get_incident(db: Session, incident_id: uuid.UUID) -> FaultHistory:
    inc = db.get(FaultHistory, incident_id)
    if inc is None:
        raise NotFound("Incident not found.")
    return inc


def change_history(db: Session, incident_id: uuid.UUID) -> list[dict[str, Any]]:
    rows = db.scalars(select(AuditLog).where(AuditLog.resource_type == "fault_history",
                                             AuditLog.resource_id == str(incident_id))
                      .order_by(AuditLog.created_at.desc()).limit(50)).all()
    return [{"at": r.created_at, "actor": r.actor_email, "action": r.action, "before": r.before, "after": r.after}
            for r in rows]


def update_incident(db: Session, incident_id: uuid.UUID, body: IncidentUpdate, actor: User,
                    ip: str | None) -> FaultHistory:
    inc = get_incident(db, incident_id)
    changes = body.model_dump(exclude_unset=True)
    if not changes:
        return inc
    before = {k: getattr(inc, k) for k in changes}
    for k, v in changes.items():
        setattr(inc, k, v)
    if inc.resolved_at and inc.resolved_at < inc.diagnosed_at:
        raise AppError("Resolved time cannot be before the diagnosis time.", code="invalid_resolved_at",
                       status_code=422)
    if "status" in changes and inc.status == FaultStatus.resolved and inc.resolved_at is None:
        inc.resolved_at = datetime.now(UTC)
        changes["resolved_at"] = inc.resolved_at
    audit.record(db, action="fault_history.update", resource_type="fault_history", resource_id=inc.id,
                 actor_id=actor.id, actor_email=actor.email, ip=ip, before=before, after=changes)
    db.commit()
    db.refresh(inc)
    return inc


# ---------------------------------------------------------------- CSV import
def _parse_dt(value: str) -> datetime:
    dt = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _bool(value: str) -> bool:
    v = value.strip().lower()
    if v in {"true", "1", "yes", "y"}:
        return True
    if v in {"false", "0", "no", "n", ""}:
        return False
    raise ValueError("must be true or false")


def parse_csv(db: Session, content: bytes) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[str], str]:
    """Validate every row. Returns (valid_records, errors, columns, checksum). Nothing is discarded silently."""
    checksum = hashlib.sha256(content).hexdigest()
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise AppError("CSV must be UTF-8 encoded.", code="csv_encoding", status_code=422) from exc
    reader = csv.DictReader(io.StringIO(text))
    columns = [c.strip() for c in (reader.fieldnames or [])]
    errors: list[dict[str, Any]] = []
    missing = [c for c in REQUIRED_COLUMNS if c not in columns]
    if missing:
        errors.append({"row": 0, "field": None, "message": f"Missing required columns: {', '.join(missing)}"})
        return [], errors, columns, checksum
    unknown = [c for c in columns if c not in REQUIRED_COLUMNS + OPTIONAL_COLUMNS]
    if unknown:
        errors.append({"row": 0, "field": None, "message": f"Unknown columns: {', '.join(unknown)}"})
        return [], errors, columns, checksum
    machines = {m.machine_code: m.id for m in db.scalars(select(Machine)).all()}
    records: list[dict[str, Any]] = []
    for line_no, raw in enumerate(reader, start=2):
        if line_no - 1 > MAX_IMPORT_ROWS:
            errors.append({"row": line_no, "field": None, "message": f"More than {MAX_IMPORT_ROWS} rows."})
            break
        row = {k.strip(): (v or "").strip() for k, v in raw.items() if k}
        rec: dict[str, Any] = {}
        row_errors: list[dict[str, Any]] = []

        def err(field: str, message: str, _row: int = line_no, _errs: list[dict[str, Any]] = row_errors) -> None:
            _errs.append({"row": _row, "field": field, "message": message})

        code = row.get("machine_code", "")
        if code not in machines:
            err("machine_code", f"Unknown machine_code '{code[:40]}'. Register the machine first.")
        else:
            rec["machine_id"] = machines[code]
        if not row.get("alarm_code") or len(row["alarm_code"]) > 40:
            err("alarm_code", "Required, max 40 characters.")
        else:
            rec["alarm_code"] = row["alarm_code"]
        for field, enum_cls, required in (("severity", Severity, True), ("status", FaultStatus, True),
                                          ("shift", Shift, False), ("maintenance_type", MaintenanceType, False)):
            v = row.get(field, "")
            if not v:
                if required:
                    err(field, "Required.")
                continue
            try:
                rec[field] = enum_cls(v.lower())
            except ValueError:
                err(field, f"Must be one of: {', '.join(e.value for e in enum_cls)}.")
        for field in ("diagnosed_at", "resolved_at"):
            v = row.get(field, "")
            if not v:
                if field == "diagnosed_at":
                    err(field, "Required (ISO 8601).")
                continue
            try:
                rec[field] = _parse_dt(v)
            except ValueError:
                err(field, "Must be an ISO 8601 date-time.")
        if rec.get("resolved_at") and rec.get("diagnosed_at") and rec["resolved_at"] < rec["diagnosed_at"]:
            err("resolved_at", "Cannot be before diagnosed_at.")
        for field in ("downtime_minutes", "operating_hours_at_fault"):
            v = row.get(field, "")
            if v:
                try:
                    n = int(v)
                    if n < 0:
                        raise ValueError
                    rec[field] = n
                except ValueError:
                    err(field, "Must be a non-negative integer.")
        if row.get("cost_impact"):
            try:
                rec["cost_impact"] = Decimal(row["cost_impact"])
            except InvalidOperation:
                err("cost_impact", "Must be a number.")
        try:
            rec["is_synthetic"] = _bool(row.get("is_synthetic", ""))
        except ValueError:
            err("is_synthetic", "Must be true or false.")
        for field in ("alarm_category", "fault_description", "root_cause", "diagnosed_by", "troubleshooting",
                      "resolution"):
            if row.get(field):
                limit = 80 if field == "alarm_category" else 200 if field == "diagnosed_by" else 8000
                if len(row[field]) > limit:
                    err(field, f"Max {limit} characters.")
                else:
                    rec[field] = row[field]
        if row_errors:
            errors.extend(row_errors)
        else:
            rec["_row"] = line_no
            records.append(rec)
    return records, errors, columns, checksum


def preview_import(db: Session, content: bytes) -> dict[str, Any]:
    records, errors, columns, checksum = parse_csv(db, content)
    total = len(records) + len({e["row"] for e in errors if e["row"] > 0})
    preview = [{k: (v.isoformat() if isinstance(v, datetime) else str(v) if isinstance(v, uuid.UUID | Decimal) else
                    v.value if hasattr(v, "value") else v) for k, v in r.items() if k != "machine_id"}
               for r in records[:20]]
    return {"checksum": checksum, "total_rows": total, "valid_rows": len(records), "errors": errors[:500],
            "preview": preview, "columns": columns, "can_import": not errors and bool(records)}


def confirm_import(db: Session, content: bytes, expected_checksum: str, actor: User | None, ip: str | None,
                   provenance: str = "csv_import") -> dict[str, Any]:
    records, errors, _cols, checksum = parse_csv(db, content)
    if checksum != expected_checksum:
        raise AppError("File changed since the preview. Run the preview again.", code="checksum_mismatch",
                       status_code=409)
    if errors:
        raise AppError("The file has validation errors. Fix them and preview again; no rows were imported.",
                       code="import_invalid", status_code=422, details={"error_count": len(errors)})
    if not records:
        raise AppError("The file contains no rows.", code="import_empty", status_code=422)
    batch = uuid.uuid4()
    for r in records:
        r.pop("_row", None)
        db.add(FaultHistory(**r, provenance=provenance, import_batch_id=batch, created_by=actor.id if actor else None))
    audit.record(db, action="fault_history.import", resource_type="import_batch", resource_id=batch,
                 actor_id=actor.id if actor else None, actor_email=actor.email if actor else "cli", ip=ip,
                 details={"rows": len(records), "checksum": checksum, "provenance": provenance,
                          "synthetic_rows": sum(1 for r in records if r.get("is_synthetic"))})
    db.commit()
    return {"batch_id": batch, "imported": len(records)}


def data_status(db: Session) -> dict[str, int]:
    synthetic = db.scalar(select(func.count()).select_from(FaultHistory).where(FaultHistory.is_synthetic)) or 0
    real = db.scalar(select(func.count()).select_from(FaultHistory).where(FaultHistory.is_synthetic.is_(False))) or 0
    synth_machines = db.scalar(select(func.count()).select_from(Machine).where(Machine.is_synthetic)) or 0
    return {"synthetic_records": int(synthetic), "real_records": int(real), "synthetic_machines": int(synth_machines)}


def purge_synthetic(db: Session, actor: User | None, ip: str | None) -> dict[str, int]:
    """Controlled separation: removes synthetic incidents (and synthetic machines with no real incidents)."""
    before = data_status(db)
    db.execute(delete(FaultHistory).where(FaultHistory.is_synthetic))
    real_machine_ids = select(FaultHistory.machine_id).where(FaultHistory.is_synthetic.is_(False))
    removed_machines = db.execute(delete(Machine).where(Machine.is_synthetic, Machine.id.not_in(real_machine_ids)))
    audit.record(db, action="synthetic.purge", resource_type="fault_history", actor_id=actor.id if actor else None,
                 actor_email=actor.email if actor else "cli", ip=ip, before=before,
                 details={"machines_removed": removed_machines.rowcount})  # type: ignore[attr-defined]
    db.commit()
    return {"removed_records": before["synthetic_records"],
            "removed_machines": int(removed_machines.rowcount or 0)}  # type: ignore[attr-defined]
