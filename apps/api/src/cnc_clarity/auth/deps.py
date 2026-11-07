"""FastAPI dependencies for authentication and authorisation (server-side, default deny)."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from cnc_clarity.auth.permissions import has_permission
from cnc_clarity.auth.tokens import ACCESS_COOKIE, decode_access_token
from cnc_clarity.core.errors import Forbidden, Unauthorized
from cnc_clarity.db.session import get_db
from cnc_clarity.models import RefreshToken, User


@dataclass
class CurrentUser:
    user: User
    session_id: uuid.UUID

    @property
    def id(self) -> uuid.UUID:
        return self.user.id

    @property
    def role(self) -> str:
        return str(self.user.role)


def client_ip(request: Request) -> str | None:
    # Trust X-Forwarded-For only from the reverse proxy (first hop appended by Caddy/Next).
    import ipaddress

    fwd = request.headers.get("x-forwarded-for")
    candidate = fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else None)
    if not candidate:
        return None
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


def get_current_user(request: Request, db: Session = Depends(get_db)) -> CurrentUser:
    token = request.cookies.get(ACCESS_COOKIE)
    if not token:
        raise Unauthorized("Authentication required.")
    data = decode_access_token(token)
    if not data:
        raise Unauthorized("Session expired.", code="token_expired")
    try:
        user_id = uuid.UUID(data["sub"])
        family_id = uuid.UUID(data["sid"])
    except (KeyError, ValueError) as exc:
        raise Unauthorized("Authentication required.") from exc
    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise Unauthorized("Authentication required.")
    # Role is always read from the database, never from the token or the browser.
    revoked = db.execute(
        select(RefreshToken.id).where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None)).limit(1)
    ).first()
    if revoked is None:
        raise Unauthorized("Session has been revoked.", code="session_revoked")
    return CurrentUser(user=user, session_id=family_id)


def require(permission: str) -> Callable[..., CurrentUser]:
    def _dep(current: CurrentUser = Depends(get_current_user)) -> CurrentUser:
        if not has_permission(current.user.role, permission):
            raise Forbidden("You do not have permission to perform this action.")
        return current

    return _dep
