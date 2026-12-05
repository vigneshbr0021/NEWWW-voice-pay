"""Transaction record and status history audit ORM models."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _uuid_str() -> str:
    return str(uuid.uuid4())


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class TransactionRecord(Base):
    """Auditable INR transaction ledger supporting BANK_TO_WALLET, WALLET_TO_WALLET, WALLET_TO_BANK."""

    __tablename__ = "transaction_records"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="ck_tx_amount_positive"),
        UniqueConstraint(
            "initiator_user_id",
            "idempotency_key",
            name="uq_tx_initiator_idempotency",
        ),
        Index("ix_tx_sender_created", "sender_user_id", "created_at"),
        Index("ix_tx_receiver_created", "receiver_user_id", "created_at"),
        Index("ix_tx_type_status", "transaction_type", "status"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    transaction_id: Mapped[str] = mapped_column(
        String(40), nullable=False, unique=True, index=True
    )
    initiator_user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    idempotency_key: Mapped[str] = mapped_column(String(120), nullable=False)
    transaction_type: Mapped[str] = mapped_column(
        String(32), nullable=False
    )  # BANK_TO_WALLET | WALLET_TO_WALLET | WALLET_TO_BANK
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    fee_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="INITIATED"
    )  # INITIATED | PENDING | PROCESSING | SUCCESSFUL | FAILED | CANCELLED | REVERSED
    payment_mode: Mapped[str] = mapped_column(String(16), nullable=False, default="ONLINE")

    sender_user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    sender_name: Mapped[str] = mapped_column(String(120), nullable=False)
    sender_masked_ref: Mapped[str] = mapped_column(String(64), nullable=False)

    receiver_user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    receiver_name: Mapped[str] = mapped_column(String(120), nullable=False)
    receiver_masked_ref: Mapped[str] = mapped_column(String(64), nullable=False)

    linked_bank_account_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("linked_bank_accounts.id", ondelete="SET NULL"), nullable=True
    )
    note: Mapped[str | None] = mapped_column(String(160), nullable=True)
    failure_reason: Mapped[str | None] = mapped_column(String(240), nullable=True)

    is_demo_transaction: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    integration_mode: Mapped[str] = mapped_column(
        String(32), nullable=False, default="SIMULATED_INR_DEV"
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now, index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now, onupdate=_utc_now
    )

    status_history = relationship(
        "TransactionStatusHistory",
        back_populates="transaction",
        cascade="all, delete-orphan",
        order_by="TransactionStatusHistory.changed_at.asc()",
    )


class TransactionStatusHistory(Base):
    """Immutable audit log of every status transition for a transaction."""

    __tablename__ = "transaction_status_history"
    __table_args__ = (
        Index("ix_tx_history_tx_id", "transaction_record_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    transaction_record_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("transaction_records.id", ondelete="CASCADE"),
        nullable=False,
    )
    from_status: Mapped[str | None] = mapped_column(String(24), nullable=True)
    to_status: Mapped[str] = mapped_column(String(24), nullable=False)
    detail: Mapped[str | None] = mapped_column(String(240), nullable=True)
    changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now
    )

    transaction = relationship("TransactionRecord", back_populates="status_history")
