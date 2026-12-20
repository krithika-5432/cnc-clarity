from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from cnc_clarity.auth.deps import CurrentUser, client_ip, get_current_user
from cnc_clarity.auth.permissions import permissions_for
from cnc_clarity.auth.tokens import (
    ACCESS_COOKIE,
    REFRESH_COOKIE,
    REFRESH_COOKIE_PATH,
    decode_access_token,
    new_csrf_token,
)
from cnc_clarity.config import get_settings
from cnc_clarity.core import ratelimit
from cnc_clarity.core.errors import NotFound
from cnc_clarity.core.middleware import CSRF_COOKIE
from cnc_clarity.db.session import get_db
from cnc_clarity.models import RefreshToken, User
from cnc_clarity.schemas.auth import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    MeOut,
    Preferences,
    ProfileUpdate,
    RegisterRequest,
    ResetPasswordRequest,
    SessionOut,
    UserOut,
)
from cnc_clarity.schemas.common import Message
from cnc_clarity.services import audit, auth_service

router = APIRouter(prefix="/auth", tags=["auth"])


def _set_cookies(response: Response, tokens: auth_service.IssuedTokens) -> None:
    s = get_settings()
    response.set_cookie(ACCESS_COOKIE, tokens.access_token, max_age=s.access_token_minutes * 60, httponly=True,
                        secure=s.cookie_secure, samesite=s.cookie_samesite, path="/")
    response.set_cookie(REFRESH_COOKIE, tokens.refresh_token,
                        max_age=s.refresh_token_days * 86400 if tokens.remember else None,
                        httponly=True, secure=s.cookie_secure, samesite="strict", path=REFRESH_COOKIE_PATH)
    # Session marker readable by Next.js middleware for redirects (contains no secret).
    response.set_cookie("cc_session", "1", max_age=s.refresh_token_days * 86400 if tokens.remember else None,
                        httponly=True, secure=s.cookie_secure, samesite=s.cookie_samesite, path="/")
    response.set_cookie(CSRF_COOKIE, new_csrf_token(), max_age=None, httponly=False, secure=s.cookie_secure,
                        samesite="strict", path="/")


def _clear_cookies(response: Response) -> None:
    for name, path in ((ACCESS_COOKIE, "/"), (REFRESH_COOKIE, REFRESH_COOKIE_PATH), ("cc_session", "/"),
                       (CSRF_COOKIE, "/")):
        response.delete_cookie(name, path=path)


def _me(current: CurrentUser) -> MeOut:
    base = UserOut.model_validate(current.user).model_dump()
    return MeOut(**base, permissions=permissions_for(current.user.role))


@router.post("/register", response_model=UserOut, status_code=201)
def register(body: RegisterRequest, request: Request, db: Session = Depends(get_db)) -> UserOut:
    ip = client_ip(request)
    ratelimit.enforce("register", ip or "unknown", limit=5, window=3600)
    user = auth_service.register(db, body.full_name, body.email, body.password, ip)
    return UserOut.model_validate(user)


@router.post("/login", response_model=MeOut)
def login(body: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)) -> MeOut:
    ip = client_ip(request)
    ratelimit.enforce("login_ip", ip or "unknown", limit=20, window=300,
                      message="Too many sign-in attempts from this network. Try again later.")
    tokens = auth_service.login(db, body.email, body.password, body.remember, request.headers.get("user-agent"), ip)
    _set_cookies(response, tokens)
    return _me(CurrentUser(user=tokens.user, session_id=tokens.family_id))


@router.post("/refresh", response_model=Message)
def refresh(request: Request, response: Response, db: Session = Depends(get_db)) -> Message:
    ip = client_ip(request)
    ratelimit.enforce("refresh", ip or "unknown", limit=60, window=60)
    try:
        tokens = auth_service.refresh(db, request.cookies.get(REFRESH_COOKIE), request.headers.get("user-agent"), ip)
    except Exception:
        _clear_cookies(response)
        raise
    _set_cookies(response, tokens)
    return Message(message="refreshed")


@router.post("/logout", response_model=Message)
def logout(request: Request, response: Response, db: Session = Depends(get_db)) -> Message:
    token = request.cookies.get(ACCESS_COOKIE)
    data = decode_access_token(token) if token else None
    family = uuid.UUID(data["sid"]) if data and data.get("sid") else None
    user = db.get(User, uuid.UUID(data["sub"])) if data else None
    auth_service.logout(db, request.cookies.get(REFRESH_COOKIE), family, user, client_ip(request))
    _clear_cookies(response)
    return Message(message="signed out")


@router.post("/forgot-password", response_model=Message)
def forgot_password(body: ForgotPasswordRequest, request: Request, db: Session = Depends(get_db)) -> Message:
    ip = client_ip(request)
    ratelimit.enforce("forgot_ip", ip or "unknown", limit=5, window=900)
    ratelimit.enforce("forgot_email", body.email.lower(), limit=3, window=900)
    auth_service.forgot_password(db, body.email, ip)
    return Message(message="If an account exists for this email, a reset link has been sent.")


@router.post("/reset-password", response_model=Message)
def reset_password(body: ResetPasswordRequest, request: Request, db: Session = Depends(get_db)) -> Message:
    ip = client_ip(request)
    ratelimit.enforce("reset_ip", ip or "unknown", limit=10, window=900)
    auth_service.reset_password(db, body.token, body.password, ip)
    return Message(message="Password updated. You can now sign in.")


@router.get("/me", response_model=MeOut)
def me(current: CurrentUser = Depends(get_current_user)) -> MeOut:
    return _me(current)


@router.patch("/me", response_model=MeOut)
def update_profile(body: ProfileUpdate, request: Request, db: Session = Depends(get_db),
                   current: CurrentUser = Depends(get_current_user)) -> MeOut:
    user = current.user
    before = {k: getattr(user, k) for k in body.model_fields_set}
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(user, k, v)
    audit.record(db, action="user.update_profile", resource_type="user", resource_id=user.id, actor_id=user.id,
                 actor_email=user.email, ip=client_ip(request), before=before,
                 after=body.model_dump(exclude_unset=True))
    db.add(user)
    db.commit()
    return _me(current)


@router.put("/me/preferences", response_model=MeOut)
def update_preferences(body: Preferences, db: Session = Depends(get_db),
                       current: CurrentUser = Depends(get_current_user)) -> MeOut:
    user = current.user
    user.preferences = body.model_dump(mode="json")
    db.add(user)
    db.commit()
    return _me(current)


@router.post("/change-password", response_model=Message)
def change_password(body: ChangePasswordRequest, request: Request, db: Session = Depends(get_db),
                    current: CurrentUser = Depends(get_current_user)) -> Message:
    ratelimit.enforce("change_pw", str(current.id), limit=5, window=900)
    auth_service.change_password(db, current.user, body.current_password, body.new_password, current.session_id,
                                 client_ip(request))
    return Message(message="Password changed. Other sessions were signed out.")


@router.get("/sessions", response_model=list[SessionOut])
def sessions(db: Session = Depends(get_db), current: CurrentUser = Depends(get_current_user)) -> list[SessionOut]:
    out = []
    for t in auth_service.list_sessions(db, current.id):
        out.append(SessionOut(id=t.family_id, created_at=t.created_at, last_used_at=t.last_used_at,
                              expires_at=t.expires_at, user_agent=t.user_agent,
                              ip_address=str(t.ip_address) if t.ip_address else None,
                              current=t.family_id == current.session_id))
    return out


@router.delete("/sessions/{session_id}", response_model=Message)
def revoke_session(session_id: uuid.UUID, request: Request, db: Session = Depends(get_db),
                   current: CurrentUser = Depends(get_current_user)) -> Message:
    owned = db.query(RefreshToken.id).filter(RefreshToken.family_id == session_id,
                                             RefreshToken.user_id == current.id).first()
    if owned is None:
        raise NotFound("Session not found.")
    auth_service.revoke_family(db, session_id, "user_revoked")
    audit.record(db, action="auth.revoke_session", resource_type="session", resource_id=session_id,
                 actor_id=current.id, actor_email=current.user.email, ip=client_ip(request))
    db.commit()
    return Message(message="Session revoked.")
