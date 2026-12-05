"""SQLAlchemy ORM models for Step 13 Continuation Security Enhancement.

Stores:
- WebAuthn passkey public keys ONLY (never raw fingerprint/face biometrics or private keys)
- Short-lived single-use WebAuthn challenges
- Active face-liveness single-use nonce challenges and completion outcomes
- Append-only security audit events
- Transaction-bound single-use payment authorization tokens
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _now() -> datetime:
    return datetime.now(timezone.utc)


class PasskeyCredential(Base):
    """Registered WebAuthn/Passkey public key credential (zero raw biometric data)."""

    __tablename__ = "passkey_credentials"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    credential_id: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    user_handle_b64: Mapped[str] = mapped_column(String(128), nullable=False)
    device_label: Mapped[str] = mapped_column(String(120), nullable=False)
    rp_id: Mapped[str] = mapped_column(String(120), nullable=False)
    public_key_pem: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    public_key_cose_b64: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    alg: Mapped[int] = mapped_column(Integer, nullable=False, default=-7)
    transports_json: Mapped[str] = mapped_column(Text, nullable=False, default='["internal"]')
    authenticator_attachment: Mapped[str] = mapped_column(
        String(32), nullable=False, default="platform"
    )
    sign_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_now)
    last_used_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class SecurityChallenge(Base):
    """Single-use cryptographic challenge for WebAuthn registration or login."""

    __tablename__ = "security_challenges"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    purpose: Mapped[str] = mapped_column(String(32), nullable=False)
    challenge_b64: Mapped[str] = mapped_column(String(128), nullable=False)
    rp_id: Mapped[str] = mapped_column(String(120), nullable=False)
    used_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_now)


class LivenessChallengeRecord(Base):
    """Server-issued single-use nonce challenge for active face-liveness verification."""

    __tablename__ = "liveness_challenge_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    nonce: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="PENDING")
    blinks_completed: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    left_turn_completed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    return_centre_1_completed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    right_turn_completed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    return_centre_2_completed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    multi_face_detected: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    failure_reason: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_now)


class BiometricSecurityEvent(Base):
    """Security audit event log for biometrics, liveness, payments, devices, and logout-all."""

    __tablename__ = "biometric_security_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    event_id: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    kind: Mapped[str] = mapped_column(String(64), nullable=False)
    outcome: Mapped[str] = mapped_column(String(16), nullable=False)
    summary: Mapped[str] = mapped_column(String(300), nullable=False)
    device_label: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    binding_hash: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_now)

    __table_args__ = (
        Index("ix_biometric_events_user_created", "user_id", "created_at"),
    )


class PaymentAuthorizationRecord(Base):
    """Single-use transaction-bound authorization proof before executing payments."""

    __tablename__ = "payment_authorization_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    action_type: Mapped[str] = mapped_column(String(40), nullable=False)
    amount_paise: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    destination_ref: Mapped[str] = mapped_column(String(160), nullable=False)
    idempotency_or_intent_key: Mapped[str] = mapped_column(String(120), nullable=False)
    binding_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    method_used: Mapped[str] = mapped_column(String(32), nullable=False)
    credential_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_now)
