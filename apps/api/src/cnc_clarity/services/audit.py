"""Append-only audit logging."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Any

from sqlalchemy.orm import Session

from cnc_clarity.models import AuditLog

SENSITIVE_KEYS = {"password", "password_hash", "token", "token_hash", "secret"}


def jsonable(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: ("[redacted]" if k in SENSITIVE_KEYS else jsonable(v)) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [jsonable(v) for v in value]
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, Enum):
        return value.value
    return value


def record(
    db: Session, *, action: str, resource_type: str, resource_id: Any = None,
    actor_id: uuid.UUID | None = None, actor_email: str | None = None, ip: str | None = None,
    before: dict[str, Any] | None = None, after: dict[str, Any] | None = None,
    result: str = "success", details: dict[str, Any] | None = None,
) -> AuditLog:
    entry = AuditLog(
        actor_id=actor_id, actor_email=actor_email, action=action, resource_type=resource_type,
        resource_id=str(resource_id) if resource_id is not None else None, ip_address=ip,
        before=jsonable(before) if before is not None else None,
        after=jsonable(after) if after is not None else None,
        result=result, details=jsonable(details) if details is not None else None,
    )
    db.add(entry)
    return entry
