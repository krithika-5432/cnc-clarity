"""SQLAlchemy ORM models. Every table uses UUID primary keys and UTC timestamps."""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Computed,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    Sequence,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import ARRAY, INET, JSONB, TSVECTOR, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from cnc_clarity.db.base import Base, Timestamps, UUIDPk, utcnow
from cnc_clarity.models.enums import (
    ControllerBrand,
    FaultStatus,
    IndexStatus,
    JobStatus,
    MachineStatus,
    MaintenanceType,
    MessageRole,
    Role,
    Severity,
    Shift,
    TokenPurpose,
)

EMBEDDING_DIMENSION = 384  # BAAI/bge-small-en-v1.5; see docs/adr/0005-embeddings.md


def enum_col(e: type[enum.Enum], name: str) -> SAEnum:
    return SAEnum(
        e, name=name, native_enum=False, create_constraint=True, length=32,
        values_callable=lambda x: [m.value for m in x], validate_strings=True,
    )


def created_at_col() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now())


class User(UUIDPk, Timestamps, Base):
    __tablename__ = "users"
    full_name: Mapped[str] = mapped_column(String(200), nullable=False)
    email: Mapped[str] = mapped_column(String(320), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[Role] = mapped_column(enum_col(Role, "user_role"), nullable=False, default=Role.viewer)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    phone: Mapped[str | None] = mapped_column(String(40))
    job_title: Mapped[str | None] = mapped_column(String(120))
    preferences: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    password_changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class RefreshToken(UUIDPk, Base):
    __tablename__ = "refresh_tokens"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    family_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_reason: Mapped[str | None] = mapped_column(String(40))
    replaced_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    user_agent: Mapped[str | None] = mapped_column(String(300))
    ip_address: Mapped[str | None] = mapped_column(INET)
    remember: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = created_at_col()
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class OneTimeToken(UUIDPk, Base):
    """Password-reset and invitation tokens. Only the SHA-256 hash is stored."""

    __tablename__ = "one_time_tokens"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    purpose: Mapped[TokenPurpose] = mapped_column(enum_col(TokenPurpose, "token_purpose"), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = created_at_col()


class Machine(UUIDPk, Timestamps, Base):
    __tablename__ = "machines"
    machine_name: Mapped[str] = mapped_column(String(120), nullable=False)
    machine_code: Mapped[str] = mapped_column(String(40), nullable=False, unique=True)
    machine_type: Mapped[str] = mapped_column(String(80), nullable=False)
    manufacturer: Mapped[str | None] = mapped_column(String(120))  # machine builder (A12)
    controller_brand: Mapped[ControllerBrand] = mapped_column(enum_col(ControllerBrand, "controller_brand"), nullable=False)
    controller_model: Mapped[str | None] = mapped_column(String(80))
    controller_series: Mapped[str] = mapped_column(String(80), nullable=False)
    installation_date: Mapped[date | None] = mapped_column(Date)
    location: Mapped[str | None] = mapped_column(String(120))
    status: Mapped[MachineStatus] = mapped_column(enum_col(MachineStatus, "machine_status"), nullable=False,
                                                  default=MachineStatus.active)
    operating_hours: Mapped[int | None] = mapped_column(Integer, CheckConstraint("operating_hours >= 0"))
    is_synthetic: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (Index("ix_machines_brand_series", "controller_brand", "controller_series"),)


class FaultHistory(UUIDPk, Timestamps, Base):
    __tablename__ = "fault_history"
    incident_number: Mapped[int] = mapped_column(
        BigInteger, Sequence("fault_incident_seq", start=1000), nullable=False, unique=True)
    machine_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("machines.id", ondelete="RESTRICT"), nullable=False)
    alarm_code: Mapped[str] = mapped_column(String(40), nullable=False)
    alarm_category: Mapped[str | None] = mapped_column(String(80))
    fault_description: Mapped[str | None] = mapped_column(Text)
    root_cause: Mapped[str | None] = mapped_column(Text)
    severity: Mapped[Severity] = mapped_column(enum_col(Severity, "severity"), nullable=False)
    diagnosed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    shift: Mapped[Shift | None] = mapped_column(enum_col(Shift, "shift"))
    diagnosed_by: Mapped[str | None] = mapped_column(String(200))
    troubleshooting: Mapped[str | None] = mapped_column(Text)
    resolution: Mapped[str | None] = mapped_column(Text)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    downtime_minutes: Mapped[int | None] = mapped_column(Integer, CheckConstraint("downtime_minutes >= 0"))
    status: Mapped[FaultStatus] = mapped_column(enum_col(FaultStatus, "fault_status"), nullable=False)
    maintenance_type: Mapped[MaintenanceType | None] = mapped_column(enum_col(MaintenanceType, "maintenance_type"))
    operating_hours_at_fault: Mapped[int | None] = mapped_column(Integer)
    cost_impact: Mapped[float | None] = mapped_column(Numeric(12, 2))
    source_document: Mapped[str | None] = mapped_column(String(300))
    source_page: Mapped[int | None] = mapped_column(Integer)
    retrieval_chunk_ids: Mapped[list[str] | None] = mapped_column(ARRAY(String(36)))
    model_name: Mapped[str | None] = mapped_column(String(120))
    prompt_version: Mapped[str | None] = mapped_column(String(40))
    diagnosis_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("diagnoses.id", ondelete="SET NULL"))
    import_batch_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    provenance: Mapped[str] = mapped_column(String(40), nullable=False, default="manual_entry")
    is_synthetic: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    machine: Mapped[Machine] = relationship(lazy="joined")

    __table_args__ = (
        CheckConstraint("resolved_at IS NULL OR resolved_at >= diagnosed_at", name="ck_fault_resolved_after"),
        Index("ix_fault_alarm_code", "alarm_code"),
        Index("ix_fault_machine_diagnosed", "machine_id", "diagnosed_at"),
        Index("ix_fault_diagnosed_at", "diagnosed_at"),
        Index("ix_fault_severity_status", "severity", "status"),
        Index("ix_fault_is_synthetic", "is_synthetic"),
    )


class Manual(UUIDPk, Base):
    __tablename__ = "manuals"
    controller_brand: Mapped[ControllerBrand] = mapped_column(enum_col(ControllerBrand, "controller_brand"), nullable=False)
    document_name: Mapped[str] = mapped_column(String(300), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(300), nullable=False)
    stored_filename: Mapped[str] = mapped_column(String(300), nullable=False)  # path relative to manuals_dir
    file_checksum: Mapped[str] = mapped_column(String(64), nullable=False)
    file_size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    page_count: Mapped[int | None] = mapped_column(Integer)
    series: Mapped[list[str]] = mapped_column(ARRAY(String(80)), nullable=False, default=list, server_default="{}")
    series_norm: Mapped[list[str]] = mapped_column(ARRAY(String(80)), nullable=False, default=list, server_default="{}")
    embedding_model: Mapped[str | None] = mapped_column(String(200))
    embedding_dimension: Mapped[int | None] = mapped_column(Integer)
    index_config: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    index_status: Mapped[IndexStatus] = mapped_column(enum_col(IndexStatus, "index_status"), nullable=False,
                                                      default=IndexStatus.not_indexed)
    chunk_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    indexed_page_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    ocr_required_pages: Mapped[list[int]] = mapped_column(ARRAY(Integer), nullable=False, default=list, server_default="{}")
    indexed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = created_at_col()

    __table_args__ = (UniqueConstraint("stored_filename", name="uq_manual_stored_filename"),)


class ManualChunk(UUIDPk, Base):
    __tablename__ = "manual_chunks"
    manual_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("manuals.id", ondelete="CASCADE"), nullable=False)
    controller_brand: Mapped[ControllerBrand] = mapped_column(enum_col(ControllerBrand, "controller_brand"), nullable=False)
    series: Mapped[str | None] = mapped_column(String(120))
    alarm_code: Mapped[str | None] = mapped_column(String(60))
    alarm_codes_norm: Mapped[list[str]] = mapped_column(ARRAY(String(60)), nullable=False, default=list, server_default="{}")
    alarm_title: Mapped[str | None] = mapped_column(String(400))
    page_number: Mapped[int] = mapped_column(Integer, nullable=False)
    page_end: Mapped[int] = mapped_column(Integer, nullable=False)
    section: Mapped[str | None] = mapped_column(String(300))
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    chunk_kind: Mapped[str] = mapped_column(String(20), nullable=False)  # alarm_entry | alarm_table_row | text
    chunk_text: Mapped[str] = mapped_column(Text, nullable=False)
    tsv: Mapped[Any] = mapped_column(
        TSVECTOR,
        Computed(
            "setweight(to_tsvector('english', coalesce(alarm_code, '') || ' ' || coalesce(alarm_title, '')), 'A') || "
            "setweight(to_tsvector('english', coalesce(section, '')), 'B') || "
            "setweight(to_tsvector('english', chunk_text), 'C')",
            persisted=True,
        ),
    )
    embedding: Mapped[Any] = mapped_column(Vector(EMBEDDING_DIMENSION), nullable=True)
    created_at: Mapped[datetime] = created_at_col()

    __table_args__ = (
        UniqueConstraint("manual_id", "chunk_index", name="uq_chunk_manual_index"),
        Index("ix_chunks_brand", "controller_brand"),
        Index("ix_chunks_tsv", "tsv", postgresql_using="gin"),
        Index("ix_chunks_codes", "alarm_codes_norm", postgresql_using="gin"),
        Index("ix_chunks_manual_page", "manual_id", "page_number"),
    )


class IngestionJob(UUIDPk, Base):
    __tablename__ = "ingestion_jobs"
    manual_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("manuals.id", ondelete="CASCADE"))
    job_type: Mapped[str] = mapped_column(String(20), nullable=False, default="ingest")  # ingest | reindex | discover
    status: Mapped[JobStatus] = mapped_column(enum_col(JobStatus, "job_status"), nullable=False, default=JobStatus.queued)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    total_pages: Mapped[int | None] = mapped_column(Integer)
    pages_processed: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    chunks_created: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    ocr_required_pages: Mapped[list[int]] = mapped_column(ARRAY(Integer), nullable=False, default=list, server_default="{}")
    error_details: Mapped[str | None] = mapped_column(Text)
    log: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list, server_default="[]")
    triggered_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    retry_of: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = created_at_col()

    manual: Mapped[Manual | None] = relationship(lazy="joined")


class Diagnosis(UUIDPk, Base):
    __tablename__ = "diagnoses"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    machine_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("machines.id", ondelete="SET NULL"))
    controller_brand: Mapped[ControllerBrand] = mapped_column(enum_col(ControllerBrand, "controller_brand"), nullable=False)
    series: Mapped[str | None] = mapped_column(String(80))
    alarm_code: Mapped[str] = mapped_column(String(60), nullable=False)
    input: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    retrieved: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)  # [{chunk_id, score, ...}]
    llm_output: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    outcome_status: Mapped[str] = mapped_column(String(30), nullable=False)  # answered | insufficient | llm_unavailable ...
    refusal: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    model_name: Mapped[str | None] = mapped_column(String(120))
    prompt_version: Mapped[str | None] = mapped_column(String(40))
    embedding_model: Mapped[str | None] = mapped_column(String(200))
    saved_fault_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = created_at_col()

    machine: Mapped[Machine | None] = relationship(lazy="joined")


class Conversation(UUIDPk, Timestamps, Base):
    __tablename__ = "conversations"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False, default="New conversation")
    machine_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("machines.id", ondelete="SET NULL"))
    controller_brand: Mapped[ControllerBrand | None] = mapped_column(enum_col(ControllerBrand, "controller_brand"))
    controller_series: Mapped[str | None] = mapped_column(String(80))

    machine: Mapped[Machine | None] = relationship(lazy="joined")
    __table_args__ = (Index("ix_conversations_user_updated", "user_id", "updated_at"),)


class Message(UUIDPk, Base):
    __tablename__ = "messages"
    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False)
    role: Mapped[MessageRole] = mapped_column(enum_col(MessageRole, "message_role"), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    payload: Mapped[dict[str, Any] | None] = mapped_column(JSONB)  # structured validated answer
    route: Mapped[str | None] = mapped_column(String(20))
    created_at: Mapped[datetime] = created_at_col()

    sources: Mapped[list[MessageSource]] = relationship(lazy="selectin", cascade="all, delete-orphan")
    __table_args__ = (Index("ix_messages_conversation_created", "conversation_id", "created_at"),)


class MessageSource(UUIDPk, Base):
    __tablename__ = "message_sources"
    message_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), nullable=False, index=True)
    source_type: Mapped[str] = mapped_column(String(20), nullable=False)  # manual | history
    chunk_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("manual_chunks.id", ondelete="SET NULL"))
    fault_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fault_history.id", ondelete="SET NULL"))
    score: Mapped[float | None] = mapped_column(Float)
    cited: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    details: Mapped[dict[str, Any] | None] = mapped_column(JSONB)


class MessageFeedback(UUIDPk, Base):
    __tablename__ = "message_feedback"
    message_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    rating: Mapped[int] = mapped_column(Integer, CheckConstraint("rating IN (-1, 1)"), nullable=False)
    comment: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = created_at_col()
    __table_args__ = (UniqueConstraint("message_id", "user_id", name="uq_feedback_message_user"),)


class ForecastModel(UUIDPk, Base):
    __tablename__ = "forecast_models"
    scope: Mapped[str] = mapped_column(String(20), nullable=False)  # plant | controller | machine
    scope_value: Mapped[str | None] = mapped_column(String(80))
    granularity: Mapped[str] = mapped_column(String(10), nullable=False)  # monthly | weekly
    status: Mapped[str] = mapped_column(String(20), nullable=False)  # trained | insufficient | failed
    model_type: Mapped[str | None] = mapped_column(String(60))
    seasonal: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    training_data_hash: Mapped[str | None] = mapped_column(String(64))
    trained_at: Mapped[datetime] = created_at_col()
    observations: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    metrics: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    config: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    artefact_path: Mapped[str | None] = mapped_column(String(400))
    includes_synthetic: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    message: Mapped[str | None] = mapped_column(Text)
    job_status: Mapped[str] = mapped_column(String(20), nullable=False, default="succeeded")
    triggered_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    __table_args__ = (Index("ix_forecast_scope", "scope", "scope_value", "granularity", "trained_at"),)


class AuditLog(UUIDPk, Base):
    """Append-only. UPDATE/DELETE are blocked by a trigger and revoked from the app role."""

    __tablename__ = "audit_log"
    actor_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    actor_email: Mapped[str | None] = mapped_column(String(320))
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    resource_type: Mapped[str] = mapped_column(String(60), nullable=False)
    resource_id: Mapped[str | None] = mapped_column(String(80))
    ip_address: Mapped[str | None] = mapped_column(INET)
    before: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    after: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    result: Mapped[str] = mapped_column(String(20), nullable=False, default="success")
    details: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = created_at_col()

    __table_args__ = (
        Index("ix_audit_created", "created_at"),
        Index("ix_audit_actor", "actor_id"),
        Index("ix_audit_resource", "resource_type", "resource_id"),
        Index("ix_audit_action", "action"),
    )


__all__ = [
    "EMBEDDING_DIMENSION", "AuditLog", "Base", "Conversation", "Diagnosis", "FaultHistory", "ForecastModel",
    "IngestionJob", "Machine", "Manual", "ManualChunk", "Message", "MessageFeedback", "MessageSource",
    "OneTimeToken", "RefreshToken", "User",
]
