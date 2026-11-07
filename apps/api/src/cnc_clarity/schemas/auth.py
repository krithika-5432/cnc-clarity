from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import EmailStr, Field, field_validator

import email_validator

from cnc_clarity.auth.passwords import password_problems
from cnc_clarity.config import get_settings
from cnc_clarity.schemas.common import ORMModel, StrictModel

if not get_settings().is_production:
    # Allow internal plant domains such as *.local / *.test during development and testing.
    email_validator.SPECIAL_USE_DOMAIN_NAMES = [
        d for d in email_validator.SPECIAL_USE_DOMAIN_NAMES if d not in {"local", "test"}]


def _check_password(value: str) -> str:
    problems = password_problems(value)
    if problems:
        raise ValueError(" ".join(problems))
    return value


class RegisterRequest(StrictModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: EmailStr
    password: str = Field(min_length=12, max_length=128)

    _pw = field_validator("password")(_check_password)


class LoginRequest(StrictModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    remember: bool = False


class ForgotPasswordRequest(StrictModel):
    email: EmailStr


class ResetPasswordRequest(StrictModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(min_length=12, max_length=128)

    _pw = field_validator("password")(_check_password)


class ChangePasswordRequest(StrictModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=12, max_length=128)

    _pw = field_validator("new_password")(_check_password)


class UserOut(ORMModel):
    id: uuid.UUID
    full_name: str
    email: str
    role: str
    is_active: bool
    phone: str | None = None
    job_title: str | None = None
    preferences: dict[str, Any] = {}
    created_at: datetime
    last_login_at: datetime | None = None


class MeOut(UserOut):
    permissions: list[str]


class ProfileUpdate(StrictModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=200)
    phone: str | None = Field(default=None, max_length=40, pattern=r"^[0-9+()\-\s]*$")
    job_title: str | None = Field(default=None, max_length=120)


class Preferences(StrictModel):
    theme: Literal["dark", "light", "system"] = "dark"
    default_controller: Literal["FANUC", "Siemens", "Mitsubishi"] | None = None
    default_machine_id: uuid.UUID | None = None
    notify_critical: bool = True
    notify_weekly_summary: bool = False
    sidebar_collapsed: bool = False


class SessionOut(ORMModel):
    id: uuid.UUID  # family id
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime
    user_agent: str | None
    ip_address: str | None
    current: bool
