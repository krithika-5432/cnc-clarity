"""Typed application settings, validated at startup."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[4]

WEAK_SECRETS = {"", "changeme", "change-me", "secret", "dev", "development", "please-change-me"}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(REPO_ROOT / ".env"), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: Literal["development", "test", "production"] = "development"
    app_version: str = "0.1.0"

    database_url: str = "postgresql+psycopg://cnc_app:cnc_app_dev@localhost:5432/cnc_clarity"
    migration_database_url: str | None = None
    redis_url: str = "redis://localhost:6379/0"

    jwt_secret: str = ""
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 15
    refresh_token_days: int = 7
    cookie_secure: bool = False
    cookie_samesite: Literal["lax", "strict"] = "lax"

    web_origin: str = "http://localhost:3000"
    api_base_url: str = "http://localhost:8000"
    # Extra browser origins allowed to make state-changing requests, comma separated, e.g. the Vercel frontend
    # (https://cnc-clarity.vercel.app) that proxies /api/v1 to this API.
    trusted_origins: str = ""

    allow_self_registration: bool = True
    registration_default_role: Literal["viewer", "operator"] = "viewer"
    login_max_failures: int = 5
    login_lockout_minutes: int = 15

    llm_provider: Literal["ollama"] = "ollama"
    llm_base_url: str = "http://localhost:11434"
    llm_model: str = "qwen2.5:7b-instruct"
    llm_timeout_seconds: float = 180.0
    llm_temperature: float = Field(default=0.1, ge=0.0, le=0.1)

    embedding_model: str = "BAAI/bge-small-en-v1.5"
    # Pinned Hugging Face revision of the embedding model (supply-chain safety; change with the model).
    embedding_model_revision: str = "5c38ec7c405ec4b44b94cc5a9bb96e735b38267a"
    embedding_query_instruction: str = "Represent this sentence for searching relevant passages: "
    embedding_device: str = "cpu"
    hf_home: str | None = None

    manuals_dir: Path = REPO_ROOT / "data" / "manuals"
    forecast_models_dir: Path = REPO_ROOT / "models" / "forecasting"
    mail_outbox_dir: Path = REPO_ROOT / "var" / "mail-outbox"
    max_upload_mb: int = 100
    max_csv_mb: int = 10

    retrieval_top_k: int = 5
    retrieval_candidates: int = 30
    rrf_k: int = 60
    vector_relevance_threshold: float = 0.62

    smtp_backend: Literal["smtp", "file"] = "smtp"
    smtp_host: str = "localhost"
    smtp_port: int = 1025
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str = "CNC Clarity <no-reply@cnc-clarity.local>"
    smtp_starttls: bool = False

    rate_limit_enabled: bool = True
    expose_docs: bool = True

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def allowed_origins(self) -> set[str]:
        extra = {o.strip().rstrip("/") for o in self.trusted_origins.split(",") if o.strip()}
        return {self.web_origin.rstrip("/"), self.api_base_url.rstrip("/"), *extra}

    @property
    def effective_migration_url(self) -> str:
        return self.migration_database_url or self.database_url

    @model_validator(mode="after")
    def _validate(self) -> Settings:
        if self.is_production:
            if self.jwt_secret.lower() in WEAK_SECRETS or len(self.jwt_secret) < 32:
                raise ValueError("JWT_SECRET must be set to a random value of at least 32 characters in production")
            if not self.cookie_secure:
                raise ValueError("COOKIE_SECURE must be true in production")
            if self.smtp_backend == "file":
                raise ValueError("SMTP_BACKEND=file is not permitted in production")
            if "cnc_app_dev" in self.database_url:
                raise ValueError("Default development database password is not permitted in production")
            self.expose_docs = False
        elif not self.jwt_secret:
            # Development/test only: an ephemeral secret. Sessions do not survive restarts.
            import secrets

            self.jwt_secret = secrets.token_urlsafe(48)
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
