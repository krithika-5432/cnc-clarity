from __future__ import annotations

import enum


class Role(enum.StrEnum):
    viewer = "viewer"
    operator = "operator"
    technician = "technician"
    engineer = "engineer"
    admin = "admin"


ROLE_RANK = {Role.viewer: 0, Role.operator: 1, Role.technician: 2, Role.engineer: 3, Role.admin: 4}


class ControllerBrand(enum.StrEnum):
    fanuc = "FANUC"
    siemens = "Siemens"
    mitsubishi = "Mitsubishi"


BRAND_FOLDERS = {"fanuc": ControllerBrand.fanuc, "siemens": ControllerBrand.siemens,
                 "mitsubishi": ControllerBrand.mitsubishi}


class Severity(enum.StrEnum):
    critical = "critical"
    high = "high"
    medium = "medium"
    low = "low"


class FaultStatus(enum.StrEnum):
    open = "open"
    in_progress = "in_progress"
    resolved = "resolved"
    not_resolved = "not_resolved"


class MaintenanceType(enum.StrEnum):
    corrective = "corrective"
    preventive = "preventive"
    predictive = "predictive"
    inspection = "inspection"


class Shift(enum.StrEnum):
    day = "day"
    evening = "evening"
    night = "night"


class MachineStatus(enum.StrEnum):
    active = "active"
    maintenance = "maintenance"
    inactive = "inactive"


class IndexStatus(enum.StrEnum):
    not_indexed = "not_indexed"
    processing = "processing"
    indexed = "indexed"
    failed = "failed"


class JobStatus(enum.StrEnum):
    queued = "queued"
    running = "running"
    succeeded = "succeeded"
    failed = "failed"


class MessageRole(enum.StrEnum):
    user = "user"
    assistant = "assistant"


class TokenPurpose(enum.StrEnum):
    reset = "reset"
    invite = "invite"
