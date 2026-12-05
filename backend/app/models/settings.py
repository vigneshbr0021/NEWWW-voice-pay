"""User settings, notification preferences, and support ticket ORM models."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _uuid_str() -> str:
    return str(uuid.uuid4())


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class UserSetting(Base):
    __tablename__ = "user_settings"
    __table_args__ = (
        CheckConstraint(
            "session_timeout_minutes IN (1, 5, 10, 15)",
            name="ck_settings_session_timeout_allowed",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    theme: Mapped[str] = mapped_column(String(16), nullable=False, default="light")

    # Privacy & Security
    auto_session_lock: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    session_timeout_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    require_auth_on_reopen: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    show_wallet_balance: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    hide_sensitive_transaction_details: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )

    # Authentication preferences (never stores secrets or raw sequences)
    prefer_webauthn_passkey: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    symbol_auth_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    stronger_auth_above_2000: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    # Offline payment preferences
    enable_offline_payment_attempts: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    auto_sync_when_online: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    notify_offline_created: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    notify_offline_received: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    notify_sync_starts: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    notify_sync_outcome: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now, onupdate=_utc_now
    )

    user = relationship("User", back_populates="settings")


class NotificationPreference(Base):
    """Stores all 12 Stage 8 notification preference flags scoped per authenticated user."""

    __tablename__ = "notification_preferences"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    payment_sent_alerts: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    payment_received_alerts: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    bank_to_wallet_deposit_alerts: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    wallet_to_bank_withdrawal_alerts: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    offline_payment_pending_alerts: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    offline_sync_completed_alerts: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    offline_sync_failed_alerts: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    security_alerts: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    suspicious_activity_alerts: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    login_device_security_alerts: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    promotional_notifications: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    email_notifications: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now, onupdate=_utc_now
    )

    user = relationship("User", back_populates="notification_preferences")


class SupportTicket(Base):
    __tablename__ = "support_tickets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    ticket_id: Mapped[str] = mapped_column(
        String(32), nullable=False, unique=True, index=True
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    category: Mapped[str] = mapped_column(String(40), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    related_transaction_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="OPEN_DEV")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now, index=True
    )
