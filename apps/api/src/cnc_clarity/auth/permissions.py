"""Permission matrix. Default deny: a permission not listed here is refused for everyone.

Documented in docs/security/PERMISSIONS.md.
"""

from __future__ import annotations

from cnc_clarity.models.enums import ROLE_RANK, Role

# permission -> minimum role
PERMISSIONS: dict[str, Role] = {
    "machines:read": Role.viewer,
    "machines:write": Role.technician,
    "history:read": Role.viewer,
    "history:write": Role.technician,
    "history:import": Role.engineer,
    "insights:read": Role.viewer,
    "manuals:read": Role.viewer,
    "manuals:upload": Role.admin,
    "diagnose:run": Role.viewer,
    "diagnose:save": Role.operator,
    "assistant:use": Role.viewer,
    "forecast:read": Role.viewer,
    "forecast:train": Role.admin,
    "ingestion:manage": Role.admin,
    "users:manage": Role.admin,
    "audit:read": Role.admin,
    "system:read": Role.admin,
    "synthetic:purge": Role.admin,
}


def has_permission(role: Role | str, permission: str) -> bool:
    minimum = PERMISSIONS.get(permission)
    if minimum is None:
        return False
    try:
        r = Role(role)
    except ValueError:
        return False
    return ROLE_RANK[r] >= ROLE_RANK[minimum]


def permissions_for(role: Role | str) -> list[str]:
    return sorted(p for p in PERMISSIONS if has_permission(role, p))
