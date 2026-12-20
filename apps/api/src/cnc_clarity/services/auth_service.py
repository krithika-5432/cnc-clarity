"""Authentication: registration, login with lockout, refresh rotation with reuse detection,
session revocation, password reset and invitations."""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from cnc_clarity.auth import passwords
from cnc_clarity.auth.tokens import create_access_token, hash_token, new_opaque_token
from cnc_clarity.config import get_settings
from cnc_clarity.core import ratelimit
from cnc_clarity.core.errors import AppError, Conflict, RateLimited, Unauthorized
from cnc_clarity.models import OneTimeToken, RefreshToken, User
from cnc_clarity.models.enums import Role, TokenPurpose
from cnc_clarity.services import audit
from cnc_clarity.services.email import send_email

log = logging.getLogger("cnc_clarity.auth")

GENERIC_LOGIN_ERROR = "Invalid email or password."
LOCKOUT_MESSAGE = "Too many failed sign-in attempts. Try again later."
RESET_TTL = timedelta(minutes=30)
INVITE_TTL = timedelta(hours=72)


@dataclass
class IssuedTokens:
    access_token: str
    refresh_token: str
    refresh_expires: datetime
    family_id: uuid.UUID
    remember: bool
    user: User


def now() -> datetime:
    return datetime.now(UTC)


def normalise_email(email: str) -> str:
    return email.strip().lower()


def register(db: Session, full_name: str, email: str, password: str, ip: str | None) -> User:
    s = get_settings()
    if not s.allow_self_registration:
        raise AppError("Self-registration is disabled. Ask an administrator for an invitation.",
                       code="registration_disabled", status_code=403)
    email = normalise_email(email)
    if db.scalar(select(User.id).where(User.email == email)):
        # Do not confirm that the address exists beyond what a unique constraint requires.
        raise Conflict("An account could not be created with these details.", code="registration_failed")
    user = User(full_name=full_name.strip(), email=email, password_hash=passwords.hash_password(password),
                role=Role(s.registration_default_role), password_changed_at=now())
    db.add(user)
    db.flush()
    audit.record(db, action="user.register", resource_type="user", resource_id=user.id, actor_id=user.id,
                 actor_email=email, ip=ip, after={"role": user.role, "email": email})
    db.commit()
    return user


def _issue(db: Session, user: User, family_id: uuid.UUID, remember: bool, ua: str | None,
           ip: str | None) -> IssuedTokens:
    s = get_settings()
    raw = new_opaque_token()
    expires = now() + timedelta(days=s.refresh_token_days)
    db.add(RefreshToken(user_id=user.id, token_hash=hash_token(raw), family_id=family_id, expires_at=expires,
                        user_agent=(ua or "")[:300] or None, ip_address=ip, remember=remember,
                        last_used_at=now()))
    return IssuedTokens(create_access_token(user.id, str(user.role), family_id), raw, expires, family_id, remember,
                        user)


def login(db: Session, email: str, password: str, remember: bool, ua: str | None, ip: str | None) -> IssuedTokens:
    s = get_settings()
    email = normalise_email(email)
    lock_key = f"login_fail:{email}"
    if ratelimit.peek(lock_key) >= s.login_max_failures:
        audit.record(db, action="auth.login", resource_type="user", actor_email=email, ip=ip, result="locked")
        db.commit()
        raise RateLimited(LOCKOUT_MESSAGE, code="account_locked",
                          details={"retry_after": s.login_lockout_minutes * 60})
    user = db.scalar(select(User).where(User.email == email))
    ok = passwords.verify_password(user.password_hash if user else None, password)
    if not ok or user is None or not user.is_active:
        ratelimit.incr(lock_key, s.login_lockout_minutes * 60)
        audit.record(db, action="auth.login", resource_type="user", resource_id=user.id if user else None,
                     actor_email=email, ip=ip, result="failure")
        db.commit()
        raise Unauthorized(GENERIC_LOGIN_ERROR, code="invalid_credentials")
    ratelimit.clear(lock_key)
    if passwords.needs_rehash(user.password_hash):
        user.password_hash = passwords.hash_password(password)
    user.last_login_at = now()
    tokens = _issue(db, user, uuid.uuid4(), remember, ua, ip)
    audit.record(db, action="auth.login", resource_type="user", resource_id=user.id, actor_id=user.id,
                 actor_email=email, ip=ip)
    db.commit()
    return tokens


def revoke_family(db: Session, family_id: uuid.UUID, reason: str) -> int:
    res = db.execute(
        update(RefreshToken)
        .where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now(), revoked_reason=reason)
    )
    return int(res.rowcount or 0)  # type: ignore[attr-defined]


def revoke_family_all(db: Session, user_id: uuid.UUID) -> None:
    db.execute(update(RefreshToken).where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
               .values(revoked_at=now(), revoked_reason="deactivated"))


def refresh(db: Session, raw_token: str | None, ua: str | None, ip: str | None) -> IssuedTokens:
    if not raw_token:
        raise Unauthorized("Session expired.", code="refresh_missing")
    token = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)).with_for_update())
    if token is None:
        raise Unauthorized("Session expired.", code="refresh_invalid")
    if token.revoked_at is not None:
        # Reuse of a rotated token: assume theft and revoke the whole family.
        revoke_family(db, token.family_id, "reuse_detected")
        audit.record(db, action="auth.refresh_reuse", resource_type="session", resource_id=token.family_id,
                     actor_id=token.user_id, ip=ip, result="failure")
        db.commit()
        raise Unauthorized("Session expired.", code="refresh_reused")
    if token.expires_at <= now():
        raise Unauthorized("Session expired.", code="refresh_expired")
    user = db.get(User, token.user_id)
    if user is None or not user.is_active:
        revoke_family(db, token.family_id, "user_inactive")
        db.commit()
        raise Unauthorized("Session expired.", code="refresh_invalid")
    issued = _issue(db, user, token.family_id, token.remember, ua, ip)
    token.revoked_at = now()
    token.revoked_reason = "rotated"
    db.commit()
    return issued


def logout(db: Session, raw_token: str | None, family_id: uuid.UUID | None, user: User | None,
           ip: str | None) -> None:
    fam = family_id
    if fam is None and raw_token:
        t = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)))
        fam = t.family_id if t else None
    if fam is not None:
        revoke_family(db, fam, "logout")
        audit.record(db, action="auth.logout", resource_type="session", resource_id=fam,
                     actor_id=user.id if user else None, actor_email=user.email if user else None, ip=ip)
    db.commit()


def list_sessions(db: Session, user_id: uuid.UUID) -> list[RefreshToken]:
    rows = db.scalars(
        select(RefreshToken)
        .where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None), RefreshToken.expires_at > now())
        .order_by(RefreshToken.created_at.desc())
    ).all()
    return list(rows)


def _create_one_time(db: Session, user: User, purpose: TokenPurpose, ttl: timedelta) -> str:
    raw = new_opaque_token()
    db.execute(update(OneTimeToken).where(OneTimeToken.user_id == user.id, OneTimeToken.purpose == purpose,
                                          OneTimeToken.used_at.is_(None)).values(used_at=now()))
    db.add(OneTimeToken(user_id=user.id, purpose=purpose, token_hash=hash_token(raw), expires_at=now() + ttl))
    return raw


def forgot_password(db: Session, email: str, ip: str | None) -> None:
    """Always succeeds from the caller's perspective. The token is only ever sent by email."""
    email = normalise_email(email)
    user = db.scalar(select(User).where(User.email == email))
    if user is not None and user.is_active:
        raw = _create_one_time(db, user, TokenPurpose.reset, RESET_TTL)
        link = f"{get_settings().web_origin}/reset-password?token={raw}"
        sent = send_email(user.email, "Reset your CNC Clarity password",
                          f"A password reset was requested for your CNC Clarity account.\n\n"
                          f"Open this link within 30 minutes to choose a new password:\n{link}\n\n"
                          f"If you did not request this, you can ignore this message.")
        audit.record(db, action="auth.forgot_password", resource_type="user", resource_id=user.id,
                     actor_email=email, ip=ip, result="success" if sent else "email_failed")
    else:
        audit.record(db, action="auth.forgot_password", resource_type="user", actor_email=email, ip=ip,
                     result="no_account")
    db.commit()


def reset_password(db: Session, raw: str, password: str, ip: str | None) -> None:
    tok = db.scalar(select(OneTimeToken).where(OneTimeToken.token_hash == hash_token(raw)).with_for_update())
    if tok is None or tok.used_at is not None or tok.expires_at <= now():
        raise AppError("This link is invalid or has expired.", code="token_invalid")
    user = db.get(User, tok.user_id)
    if user is None:
        raise AppError("This link is invalid or has expired.", code="token_invalid")
    tok.used_at = now()
    user.password_hash = passwords.hash_password(password)
    user.password_changed_at = now()
    if tok.purpose == TokenPurpose.invite:
        user.is_active = True
    # Revoke every existing session after a password change.
    db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
               .values(revoked_at=now(), revoked_reason="password_reset"))
    audit.record(db, action=f"auth.{tok.purpose}_complete", resource_type="user", resource_id=user.id,
                 actor_id=user.id, actor_email=user.email, ip=ip)
    db.commit()


def change_password(db: Session, user: User, current: str, new: str, keep_family: uuid.UUID,
                    ip: str | None) -> None:
    if not passwords.verify_password(user.password_hash, current):
        raise AppError("Current password is incorrect.", code="invalid_password")
    user.password_hash = passwords.hash_password(new)
    user.password_changed_at = now()
    db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None),
                                          RefreshToken.family_id != keep_family)
               .values(revoked_at=now(), revoked_reason="password_change"))
    audit.record(db, action="user.change_password", resource_type="user", resource_id=user.id,
                 actor_id=user.id, actor_email=user.email, ip=ip)
    db.commit()


def invite(db: Session, admin: User, full_name: str, email: str, role: Role, ip: str | None) -> tuple[User, bool]:
    email = normalise_email(email)
    if db.scalar(select(User.id).where(User.email == email)):
        raise Conflict("A user with this email already exists.", code="user_exists")
    user = User(full_name=full_name, email=email, role=role, is_active=False,
                password_hash=passwords.hash_password(new_opaque_token()))
    db.add(user)
    db.flush()
    raw = _create_one_time(db, user, TokenPurpose.invite, INVITE_TTL)
    link = f"{get_settings().web_origin}/reset-password?token={raw}&invite=1"
    sent = send_email(email, "You have been invited to CNC Clarity",
                      f"{admin.full_name} invited you to CNC Clarity as {role.value}.\n\n"
                      f"Open this link within 72 hours to set your password:\n{link}\n")
    audit.record(db, action="user.invite", resource_type="user", resource_id=user.id, actor_id=admin.id,
                 actor_email=admin.email, ip=ip, after={"email": email, "role": role},
                 result="success" if sent else "email_failed")
    db.commit()
    return user, sent
