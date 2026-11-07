from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

from pydantic import Field

from cnc_clarity.models.enums import FaultStatus, MaintenanceType, Severity, Shift
from cnc_clarity.schemas.common import ORMModel, StrictModel


class MachineBrief(ORMModel):
    id: uuid.UUID
    machine_name: str
    machine_code: str
    machine_type: str
    controller_brand: str
    controller_series: str
    location: str | None = None


class MachineOut(MachineBrief):
    manufacturer: str | None
    controller_model: str | None
    installation_date: date | None
    status: str
    operating_hours: int | None
    is_synthetic: bool
    created_at: datetime
    updated_at: datetime


class MachineCreate(StrictModel):
    machine_name: str = Field(min_length=1, max_length=120)
    machine_code: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9._\-]+$")
    machine_type: str = Field(min_length=1, max_length=80)
    manufacturer: str | None = Field(default=None, max_length=120)
    controller_brand: str = Field(pattern=r"^(FANUC|Siemens|Mitsubishi)$")
    controller_model: str | None = Field(default=None, max_length=80)
    controller_series: str = Field(min_length=1, max_length=80)
    installation_date: date | None = None
    location: str | None = Field(default=None, max_length=120)
    status: str = Field(default="active", pattern=r"^(active|maintenance|inactive)$")
    operating_hours: int | None = Field(default=None, ge=0)


class MachineUpdate(StrictModel):
    machine_name: str | None = Field(default=None, min_length=1, max_length=120)
    machine_type: str | None = Field(default=None, min_length=1, max_length=80)
    manufacturer: str | None = Field(default=None, max_length=120)
    controller_model: str | None = Field(default=None, max_length=80)
    controller_series: str | None = Field(default=None, min_length=1, max_length=80)
    installation_date: date | None = None
    location: str | None = Field(default=None, max_length=120)
    status: str | None = Field(default=None, pattern=r"^(active|maintenance|inactive)$")
    operating_hours: int | None = Field(default=None, ge=0)


class IncidentRow(ORMModel):
    id: uuid.UUID
    incident_number: int
    alarm_code: str
    alarm_category: str | None
    fault_description: str | None
    severity: Severity
    status: FaultStatus
    diagnosed_at: datetime
    resolved_at: datetime | None
    downtime_minutes: int | None
    is_synthetic: bool
    machine: MachineBrief


class IncidentDetail(IncidentRow):
    root_cause: str | None
    shift: Shift | None
    diagnosed_by: str | None
    troubleshooting: str | None
    resolution: str | None
    maintenance_type: MaintenanceType | None
    operating_hours_at_fault: int | None
    cost_impact: float | None
    source_document: str | None
    source_page: int | None
    retrieval_chunk_ids: list[str] | None
    model_name: str | None
    prompt_version: str | None
    diagnosis_id: uuid.UUID | None
    provenance: str
    created_by: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
    change_history: list[dict[str, Any]] = []


class IncidentUpdate(StrictModel):
    """Fields technicians may edit. Provenance fields are never client-editable."""

    alarm_category: str | None = Field(default=None, max_length=80)
    fault_description: str | None = Field(default=None, max_length=4000)
    root_cause: str | None = Field(default=None, max_length=4000)
    severity: Severity | None = None
    status: FaultStatus | None = None
    troubleshooting: str | None = Field(default=None, max_length=8000)
    resolution: str | None = Field(default=None, max_length=8000)
    resolved_at: datetime | None = None
    downtime_minutes: int | None = Field(default=None, ge=0, le=100000)
    maintenance_type: MaintenanceType | None = None
    cost_impact: float | None = Field(default=None, ge=0)


class ImportRowError(ORMModel):
    row: int
    field: str | None
    message: str


class ImportPreview(ORMModel):
    checksum: str
    total_rows: int
    valid_rows: int
    errors: list[ImportRowError]
    preview: list[dict[str, Any]]
    columns: list[str]
    can_import: bool


class ImportResult(ORMModel):
    batch_id: uuid.UUID
    imported: int
