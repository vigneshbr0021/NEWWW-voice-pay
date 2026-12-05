"""Wallet, wallet balance (integer paise), and demo linked bank account ORM models."""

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
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _uuid_str() -> str:
    return str(uuid.uuid4())


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Wallet(Base):
    __tablename__ = "wallets"
    __table_args__ = (
        CheckConstraint("daily_deposit_limit_paise > 0", name="ck_wallet_daily_deposit_pos"),
        CheckConstraint("daily_transfer_limit_paise > 0", name="ck_wallet_daily_transfer_pos"),
        CheckConstraint("daily_withdrawal_limit_paise > 0", name="ck_wallet_daily_withdraw_pos"),
        CheckConstraint("single_tx_limit_paise > 0", name="ck_wallet_single_tx_pos"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    wallet_code: Mapped[str] = mapped_column(
        String(32), nullable=False, unique=True, index=True
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="ACTIVE")
    is_demo_wallet: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    max_balance_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=10_000_000)
    daily_deposit_limit_paise: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=2_500_000
    )
    daily_transfer_limit_paise: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=2_000_000
    )
    daily_withdrawal_limit_paise: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=2_000_000
    )
    single_tx_limit_paise: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=1_000_000
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now, onupdate=_utc_now
    )

    user = relationship("User", back_populates="wallet")
    balance = relationship(
        "WalletBalance", back_populates="wallet", uselist=False, cascade="all, delete-orphan"
    )


class WalletBalance(Base):
    """Stores all wallet INR balances strictly as non-negative integer paise (₹1 = 100 paise)."""

    __tablename__ = "wallet_balances"
    __table_args__ = (
        CheckConstraint("available_balance_paise >= 0", name="ck_wb_available_non_neg"),
        CheckConstraint("reserved_offline_paise >= 0", name="ck_wb_reserved_non_neg"),
        CheckConstraint("pending_sync_paise >= 0", name="ck_wb_pending_non_neg"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    wallet_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("wallets.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    available_balance_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    reserved_offline_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    pending_sync_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now, onupdate=_utc_now
    )

    wallet = relationship("Wallet", back_populates="balance")


class LinkedBankAccount(Base):
    """Stores strictly masked bank account metadata for demo deposits & withdrawals.

    NEVER stores bank passwords, UPI PINs, internet banking credentials, or card security codes.
    """

    __tablename__ = "linked_bank_accounts"
    __table_args__ = (
        Index("ix_linked_banks_user_active", "user_id", "is_active"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    bank_name: Mapped[str] = mapped_column(String(120), nullable=False)
    account_holder_name: Mapped[str] = mapped_column(String(120), nullable=False)
    account_type: Mapped[str] = mapped_column(String(32), nullable=False, default="SAVINGS")
    masked_account_number: Mapped[str] = mapped_column(String(32), nullable=False)
    ifsc_code: Mapped[str] = mapped_column(String(16), nullable=False)
    is_demo_account: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    provider_adapter: Mapped[str] = mapped_column(
        String(64), nullable=False, default="DEV_SIMULATED_BANK_ADAPTER"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now
    )
    removed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
