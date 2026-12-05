"""Wallet management, daily limit computation, and banking provider adapter service."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import List, Protocol

from fastapi import HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.transaction import TransactionRecord
from app.models.user import User
from app.models.wallet import LinkedBankAccount, Wallet, WalletBalance
from app.schemas.wallet import (
    LinkDemoBankAccountRequest,
    LinkedBankAccountListResponse,
    LinkedBankAccountResponse,
    WalletBalanceSummary,
    WalletDetailResponse,
    WalletLimitsResponse,
    WalletOutputEntry,
    WalletOutputsResponse,
)
from app.security import mask_account_number, utc_now

DEMO_WALLET_DISCLAIMER = (
    "DEMO INR WALLET — Simulated development credits only. "
    "No real money, bank accounts, or UPI rails are connected."
)
DEMO_BANK_DISCLAIMER = (
    "DEMO LINKED BANK ACCOUNT — Masked fictional account metadata for simulated INR deposits "
    "and withdrawals. VoicePay never asks for or stores bank passwords or UPI PINs."
)


class IBankingProviderAdapter(Protocol):
    """Adapter boundary prepared for future authorized banking / payment-rail integrations."""

    adapter_name: str
    is_simulated: bool

    def validate_deposit_source(self, account: LinkedBankAccount, amount_paise: int) -> None: ...

    def validate_withdrawal_destination(self, account: LinkedBankAccount, amount_paise: int) -> None: ...


class SimulatedDevBankingAdapter:
    """Development-only adapter that validates masked demo bank accounts without real rail calls."""

    adapter_name = "DEV_SIMULATED_BANK_ADAPTER"
    is_simulated = True

    def validate_deposit_source(self, account: LinkedBankAccount, amount_paise: int) -> None:
        if not account.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected demo bank account is no longer active.",
            )
        if amount_paise <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Deposit amount must be positive.",
            )

    def validate_withdrawal_destination(
        self, account: LinkedBankAccount, amount_paise: int
    ) -> None:
        if not account.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected demo bank account is no longer active.",
            )
        if amount_paise <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Withdrawal amount must be positive.",
            )


banking_provider_adapter: IBankingProviderAdapter = SimulatedDevBankingAdapter()


def get_user_wallet_and_balance(db: Session, user_id: str) -> tuple[Wallet, WalletBalance]:
    wallet = db.query(Wallet).filter(Wallet.user_id == user_id).first()
    if not wallet:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet not found.")
    balance = db.query(WalletBalance).filter(WalletBalance.wallet_id == wallet.id).first()
    if not balance:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Wallet balance record not found."
        )
    return wallet, balance


def compute_daily_usage_paise(db: Session, user_id: str) -> dict[str, int]:
    """Sum today's UTC successful transactions by type for limit enforcement."""
    now = utc_now()
    start_of_day = datetime(now.year, now.month, now.day, tzinfo=timezone.utc)

    deposit_sum = (
        db.query(func.coalesce(func.sum(TransactionRecord.amount_paise), 0))
        .filter(
            TransactionRecord.initiator_user_id == user_id,
            TransactionRecord.transaction_type == "BANK_TO_WALLET",
            TransactionRecord.status == "SUCCESSFUL",
            TransactionRecord.created_at >= start_of_day,
        )
        .scalar()
        or 0
    )

    transfer_sum = (
        db.query(func.coalesce(func.sum(TransactionRecord.amount_paise), 0))
        .filter(
            TransactionRecord.sender_user_id == user_id,
            TransactionRecord.transaction_type == "WALLET_TO_WALLET",
            TransactionRecord.status == "SUCCESSFUL",
            TransactionRecord.created_at >= start_of_day,
        )
        .scalar()
        or 0
    )

    withdrawal_sum = (
        db.query(func.coalesce(func.sum(TransactionRecord.amount_paise), 0))
        .filter(
            TransactionRecord.sender_user_id == user_id,
            TransactionRecord.transaction_type == "WALLET_TO_BANK",
            TransactionRecord.status == "SUCCESSFUL",
            TransactionRecord.created_at >= start_of_day,
        )
        .scalar()
        or 0
    )

    return {
        "deposit": int(deposit_sum),
        "transfer": int(transfer_sum),
        "withdrawal": int(withdrawal_sum),
    }


def get_wallet_detail(db: Session, user: User) -> WalletDetailResponse:
    wallet, bal = get_user_wallet_and_balance(db, user.id)
    total = bal.available_balance_paise + bal.reserved_offline_paise + bal.pending_sync_paise
    return WalletDetailResponse(
        wallet_id=wallet.wallet_code,
        currency="INR",
        status=wallet.status,
        is_demo_wallet=wallet.is_demo_wallet,
        available_balance_paise=bal.available_balance_paise,
        reserved_offline_paise=bal.reserved_offline_paise,
        pending_sync_paise=bal.pending_sync_paise,
        total_balance_paise=total,
        daily_deposit_limit_paise=wallet.daily_deposit_limit_paise,
        daily_transfer_limit_paise=wallet.daily_transfer_limit_paise,
        daily_withdrawal_limit_paise=wallet.daily_withdrawal_limit_paise,
        single_tx_limit_paise=wallet.single_tx_limit_paise,
        max_balance_paise=wallet.max_balance_paise,
        disclaimer=DEMO_WALLET_DISCLAIMER,
        created_at=wallet.created_at,
        updated_at=bal.updated_at,
    )


def get_wallet_balance_summary(db: Session, user: User) -> WalletBalanceSummary:
    wallet, bal = get_user_wallet_and_balance(db, user.id)
    total = bal.available_balance_paise + bal.reserved_offline_paise + bal.pending_sync_paise
    return WalletBalanceSummary(
        wallet_id=wallet.wallet_code,
        currency="INR",
        available_balance_paise=bal.available_balance_paise,
        reserved_offline_paise=bal.reserved_offline_paise,
        pending_sync_paise=bal.pending_sync_paise,
        total_balance_paise=total,
        wallet_status=wallet.status,
        is_demo_wallet=wallet.is_demo_wallet,
        disclaimer=DEMO_WALLET_DISCLAIMER,
        updated_at=bal.updated_at,
    )


def get_wallet_limits(db: Session, user: User) -> WalletLimitsResponse:
    wallet, _ = get_user_wallet_and_balance(db, user.id)
    used = compute_daily_usage_paise(db, user.id)
    return WalletLimitsResponse(
        wallet_id=wallet.wallet_code,
        currency="INR",
        max_balance_paise=wallet.max_balance_paise,
        daily_deposit_limit_paise=wallet.daily_deposit_limit_paise,
        daily_deposit_used_paise=used["deposit"],
        daily_deposit_remaining_paise=max(0, wallet.daily_deposit_limit_paise - used["deposit"]),
        daily_transfer_limit_paise=wallet.daily_transfer_limit_paise,
        daily_transfer_used_paise=used["transfer"],
        daily_transfer_remaining_paise=max(0, wallet.daily_transfer_limit_paise - used["transfer"]),
        daily_withdrawal_limit_paise=wallet.daily_withdrawal_limit_paise,
        daily_withdrawal_used_paise=used["withdrawal"],
        daily_withdrawal_remaining_paise=max(
            0, wallet.daily_withdrawal_limit_paise - used["withdrawal"]
        ),
        single_tx_limit_paise=wallet.single_tx_limit_paise,
    )


def get_wallet_outputs(db: Session, user: User) -> WalletOutputsResponse:
    """Expose balance pool outputs prepared for future transferable offline digital-money stages."""
    wallet, bal = get_user_wallet_and_balance(db, user.id)
    outputs: List[WalletOutputEntry] = [
        WalletOutputEntry(
            output_id=f"{wallet.wallet_code}-POOL-AVAIL",
            pool="AVAILABLE",
            amount_paise=bal.available_balance_paise,
            state="SPENDABLE_ONLINE_DEMO",
            note="Available online DEMO INR balance.",
        ),
        WalletOutputEntry(
            output_id=f"{wallet.wallet_code}-POOL-OFFLINE",
            pool="RESERVED_OFFLINE",
            amount_paise=bal.reserved_offline_paise,
            state="RESERVED_OFFLINE_DEMO",
            note="Reserved pool prepared for future offline transferable outputs.",
        ),
        WalletOutputEntry(
            output_id=f"{wallet.wallet_code}-POOL-PENDING",
            pool="PENDING_SYNC",
            amount_paise=bal.pending_sync_paise,
            state="PENDING_RECONCILIATION_DEMO",
            note="Pending synchronization balance awaiting future online verification.",
        ),
    ]
    return WalletOutputsResponse(
        wallet_id=wallet.wallet_code,
        currency="INR",
        is_demo_wallet=wallet.is_demo_wallet,
        outputs=outputs,
        offline_architecture_note=(
            "Offline transferable value protocol is scheduled for a future stage. "
            "No blockchain confirmations are performed in Stage 9."
        ),
    )


def _serialize_bank_account(acc: LinkedBankAccount) -> LinkedBankAccountResponse:
    return LinkedBankAccountResponse(
        account_id=acc.id,
        bank_name=acc.bank_name,
        account_holder_name=acc.account_holder_name,
        account_type=acc.account_type,
        masked_account_number=acc.masked_account_number,
        ifsc_code=acc.ifsc_code,
        is_demo_account=acc.is_demo_account,
        provider_adapter=acc.provider_adapter,
        disclaimer=DEMO_BANK_DISCLAIMER,
        created_at=acc.created_at,
    )


def list_bank_accounts(db: Session, user: User) -> LinkedBankAccountListResponse:
    accounts = (
        db.query(LinkedBankAccount)
        .filter(
            LinkedBankAccount.user_id == user.id,
            LinkedBankAccount.is_active.is_(True),
        )
        .order_by(LinkedBankAccount.created_at.desc())
        .all()
    )
    return LinkedBankAccountListResponse(
        accounts=[_serialize_bank_account(a) for a in accounts],
        integration_notice=(
            "Simulated development bank accounts only. Prepared behind IBankingProviderAdapter "
            "for future authorized banking/UPI provider integrations."
        ),
    )


def link_demo_bank_account(
    db: Session,
    user: User,
    payload: LinkDemoBankAccountRequest,
) -> LinkedBankAccountResponse:
    active_count = (
        db.query(LinkedBankAccount)
        .filter(
            LinkedBankAccount.user_id == user.id,
            LinkedBankAccount.is_active.is_(True),
        )
        .count()
    )
    if active_count >= 5:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You can link up to 5 demo bank accounts per VoicePay account.",
        )

    bank_name = payload.bank_name.strip()
    if "(demo)" not in bank_name.lower():
        bank_name = f"{bank_name} (DEMO)"

    account = LinkedBankAccount(
        user_id=user.id,
        bank_name=bank_name,
        account_holder_name=payload.account_holder_name.strip(),
        account_type=payload.account_type,
        masked_account_number=mask_account_number(payload.account_last4),
        ifsc_code=payload.ifsc_code,
        is_demo_account=True,
        is_active=True,
        provider_adapter=banking_provider_adapter.adapter_name,
    )
    db.add(account)
    db.commit()
    db.refresh(account)
    return _serialize_bank_account(account)


def remove_bank_account(db: Session, user: User, account_id: str) -> None:
    account = (
        db.query(LinkedBankAccount)
        .filter(
            LinkedBankAccount.id == account_id,
            LinkedBankAccount.user_id == user.id,
            LinkedBankAccount.is_active.is_(True),
        )
        .first()
    )
    if not account:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Linked bank account not found.",
        )
    account.is_active = False
    account.removed_at = utc_now()
    db.commit()
