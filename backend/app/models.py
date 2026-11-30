from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Issue(Base):
    """A master issue: one physical problem, any number of citizen reports."""

    __tablename__ = "issues"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(16), unique=True, index=True)
    category: Mapped[str] = mapped_column(String(32), index=True)
    status: Mapped[str] = mapped_column(String(16), default="new", index=True)
    title: Mapped[str] = mapped_column(String(160))
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    locality: Mapped[str] = mapped_column(String(64), default="")
    zone: Mapped[str] = mapped_column(String(16), default="")
    ward: Mapped[int] = mapped_column(Integer, default=0)
    department: Mapped[str] = mapped_column(String(64), default="")
    assignee: Mapped[str | None] = mapped_column(String(64), nullable=True)
    report_count: Mapped[int] = mapped_column(Integer, default=1)
    priority: Mapped[float] = mapped_column(Float, default=0.0, index=True)
    priority_factors: Mapped[dict] = mapped_column(JSON, default=dict)
    verification: Mapped[str] = mapped_column(String(16), default="unverified")
    nearest_poi: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    first_reported_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    last_reported_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    triaged_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)

    reports: Mapped[list[Report]] = relationship(back_populates="issue", order_by="Report.created_at")
    events: Mapped[list[IssueEvent]] = relationship(back_populates="issue", order_by="IssueEvent.created_at")


class Report(Base):
    """A single citizen submission and everything the pipeline inferred from it."""

    __tablename__ = "reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(16), unique=True, index=True)
    issue_id: Mapped[int | None] = mapped_column(ForeignKey("issues.id"), index=True, nullable=True)
    channel: Mapped[str] = mapped_column(String(16), default="web")
    text: Mapped[str] = mapped_column(Text)
    image_path: Mapped[str | None] = mapped_column(String(255), nullable=True)
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    text_category: Mapped[str] = mapped_column(String(32))
    text_confidence: Mapped[float] = mapped_column(Float)
    text_probs: Mapped[dict] = mapped_column(JSON, default=dict)
    vision_category: Mapped[str | None] = mapped_column(String(32), nullable=True)
    vision_confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    detections: Mapped[list] = mapped_column(JSON, default=list)
    fused_category: Mapped[str] = mapped_column(String(32), index=True)
    fused_confidence: Mapped[float] = mapped_column(Float)
    verification: Mapped[str] = mapped_column(String(16))
    urgency: Mapped[float] = mapped_column(Float, default=0.0)
    urgency_terms: Mapped[list] = mapped_column(JSON, default=list)
    merged: Mapped[bool] = mapped_column(default=False)
    distance_to_issue_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    timings_ms: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)

    issue: Mapped[Issue | None] = relationship(back_populates="reports")


class IssueEvent(Base):
    __tablename__ = "issue_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    issue_id: Mapped[int] = mapped_column(ForeignKey("issues.id"), index=True)
    kind: Mapped[str] = mapped_column(String(24))  # created | merged | status | assigned | note | rescored
    message: Mapped[str] = mapped_column(String(255))
    actor: Mapped[str] = mapped_column(String(64), default="system")
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    issue: Mapped[Issue] = relationship(back_populates="events")


class Setting(Base):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[dict] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)
