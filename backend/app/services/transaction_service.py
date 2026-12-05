"""Central atomic transaction engine for all three INR payment directions and history queries."""

from __future__ import annotations

import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import HTTPException, status
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.models.transaction import TransactionRecord, TransactionStatusHistory
from app.models.user import User
from app.models.wallet import LinkedBankAccount, Wallet, WalletBalance
from app.schemas.transaction import (
    BankToWalletRequest,
    PaymentExecutionResponse,
    TransactionHistoryResponse,
    TransactionHistorySummary,
    TransactionResponse,
    TransactionStatusEventResponse,
    WalletToBankRequest,
    WalletToWalletRequest,
)
from app.security import mask_mobile, utc_now
from app.services.wallet_service import (
    banking_provider_adapter,
    compute_daily_usage_paise,
    get_user_wallet_and_balance,
)

logger = logging.getLogger("voicepay.transactions")

SIMULATED_TX_DISCLAIMER = (
    "SIMULATED INR DEVELOPMENT TRANSACTION — No real bank deposit, withdrawal, "
    "or UPI transfer occurred."
)


def _ensure_aware(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def _lock_wallet_balance(db: Session, wallet_id: str) -> WalletBalance:
    """Lock wallet balance row (FOR UPDATE on PostgreSQL; atomic transaction on SQLite)."""
    query = db.query(WalletBalance).filter(WalletBalance.wallet_id == wallet_id)
    if db.bind is not None and db.bind.dialect.name != "sqlite":
        query = query.with_for_update()
    bal = query.first()
    if not bal:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet balance missing.")
    return bal


def _serialize_transaction(tx: TransactionRecord, viewer_user_id: str) -> TransactionResponse:
    if tx.transaction_type == "BANK_TO_WALLET":
        direction = "INCOMING"
    elif tx.transaction_type == "WALLET_TO_BANK":
        direction = "OUTGOING"
    else:
        direction = "INCOMING" if tx.receiver_user_id == viewer_user_id else "OUTGOING"

    events = [
        TransactionStatusEventResponse(
            from_status=ev.from_status,
            to_status=ev.to_status,
            detail=ev.detail,
            changed_at=ev.changed_at,
        )
        for ev in (tx.status_history or [])
    ]

    return TransactionResponse(
        transaction_id=tx.transaction_id,
        transaction_type=tx.transaction_type,  # type: ignore[arg-type]
        direction=direction,  # type: ignore[arg-type]
        amount_paise=tx.amount_paise,
        fee_paise=tx.fee_paise,
        currency="INR",
        status=tx.status,
        payment_mode=tx.payment_mode,
        sender_name=tx.sender_name,
        sender_masked_ref=tx.sender_masked_ref,
        receiver_name=tx.receiver_name,
        receiver_masked_ref=tx.receiver_masked_ref,
        note=tx.note,
        failure_reason=tx.failure_reason,
        is_demo_transaction=tx.is_demo_transaction,
        integration_mode=tx.integration_mode,
        disclaimer=SIMULATED_TX_DISCLAIMER,
        created_at=tx.created_at,
        updated_at=tx.updated_at,
        status_history=events,
    )


def _check_idempotency_replay(
    db: Session,
    *,
    initiator_user_id: str,
    idempotency_key: str,
    expected_type: str,
) -> Optional[PaymentExecutionResponse]:
    existing = (
        db.query(TransactionRecord)
        .filter(
            TransactionRecord.initiator_user_id == initiator_user_id,
            TransactionRecord.idempotency_key == idempotency_key,
        )
        .first()
    )
    if not existing:
        return None
    if existing.transaction_type != expected_type:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This idempotency key was already used for a different payment type.",
        )
    _, bal = get_user_wallet_and_balance(db, initiator_user_id)
    total = bal.available_balance_paise + bal.reserved_offline_paise + bal.pending_sync_paise
    return PaymentExecutionResponse(
        idempotent_replay=True,
        transaction=_serialize_transaction(existing, initiator_user_id),
        updated_available_balance_paise=bal.available_balance_paise,
        updated_total_balance_paise=total,
    )


def _validate_wallet_active(wallet: Wallet, label: str = "Wallet") -> None:
    if wallet.status != "ACTIVE":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{label} is currently {wallet.status} and cannot process transactions.",
        )


def _append_status_events(
    db: Session,
    tx: TransactionRecord,
    transitions: list[tuple[Optional[str], str, str]],
) -> None:
    for from_status, to_status, detail in transitions:
        db.add(
            TransactionStatusHistory(
                transaction_record_id=tx.id,
                from_status=from_status,
                to_status=to_status,
                detail=detail,
            )
        )


def execute_bank_to_wallet(
    db: Session,
    user: User,
    payload: BankToWalletRequest,
    *,
    settings: Optional[Settings] = None,
) -> PaymentExecutionResponse:
    """Direction A: BANK_TO_WALLET simulated INR deposit with atomic balance update."""
    replay = _check_idempotency_replay(
        db,
        initiator_user_id=user.id,
        idempotency_key=payload.idempotency_key,
        expected_type="BANK_TO_WALLET",
    )
    if replay:
        return replay

    if payload.transaction_auth_token:
        from app.services.security_service import consume_payment_auth_token

        consume_payment_auth_token(
            db,
            user=user,
            raw_token=payload.transaction_auth_token,
            action_type="BANK_TO_WALLET",
            amount_paise=payload.amount_paise,
            currency="INR",
            destination_ref=payload.bank_account_id,
            idempotency_or_intent_key=payload.idempotency_key,
            settings=settings or get_settings(),
        )

    wallet = db.query(Wallet).filter(Wallet.user_id == user.id).first()
    if not wallet:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet not found.")
    _validate_wallet_active(wallet)

    bank = (
        db.query(LinkedBankAccount)
        .filter(
            LinkedBankAccount.id == payload.bank_account_id,
            LinkedBankAccount.user_id == user.id,
            LinkedBankAccount.is_active.is_(True),
        )
        .first()
    )
    if not bank:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Linked demo bank account not found or does not belong to your account.",
        )

    banking_provider_adapter.validate_deposit_source(bank, payload.amount_paise)

    if payload.amount_paise > wallet.single_tx_limit_paise:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Deposit amount exceeds single-transaction limit.",
        )

    used = compute_daily_usage_paise(db, user.id)
    if used["deposit"] + payload.amount_paise > wallet.daily_deposit_limit_paise:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Deposit would exceed your daily deposit limit.",
        )

    try:
        bal = _lock_wallet_balance(db, wallet.id)
        projected_total = (
            bal.available_balance_paise
            + bal.reserved_offline_paise
            + bal.pending_sync_paise
            + payload.amount_paise
        )
        if projected_total > wallet.max_balance_paise:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Deposit would exceed maximum allowed DEMO wallet balance.",
            )

        bal.available_balance_paise += payload.amount_paise
        bal.updated_at = utc_now()

        tx_id = f"VPAY-B2W-{secrets.token_hex(4).upper()}"
        tx = TransactionRecord(
            transaction_id=tx_id,
            initiator_user_id=user.id,
            idempotency_key=payload.idempotency_key,
            transaction_type="BANK_TO_WALLET",
            amount_paise=payload.amount_paise,
            fee_paise=0,
            currency="INR",
            status="SUCCESSFUL",
            payment_mode="ONLINE",
            sender_user_id=None,
            sender_name=bank.bank_name,
            sender_masked_ref=bank.masked_account_number,
            receiver_user_id=user.id,
            receiver_name=user.full_name,
            receiver_masked_ref=wallet.wallet_code,
            linked_bank_account_id=bank.id,
            note=payload.note.strip() if payload.note else None,
            is_demo_transaction=True,
            integration_mode="SIMULATED_INR_DEV",
        )
        db.add(tx)
        db.flush()
        _append_status_events(
            db,
            tx,
            [
                (None, "INITIATED", "Bank-to-wallet demo deposit initiated."),
                ("INITIATED", "PROCESSING", "Simulated banking adapter validated masked demo account."),
                ("PROCESSING", "SUCCESSFUL", "DEMO INR credits added to available wallet balance."),
            ],
        )
        db.commit()
        db.refresh(tx)
        db.refresh(bal)
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        logger.exception("Database failure during bank-to-wallet deposit for user_id=%s", user.id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Deposit could not be completed due to a database error. No balances were changed.",
        )

    total = bal.available_balance_paise + bal.reserved_offline_paise + bal.pending_sync_paise
    return PaymentExecutionResponse(
        idempotent_replay=False,
        transaction=_serialize_transaction(tx, user.id),
        updated_available_balance_paise=bal.available_balance_paise,
        updated_total_balance_paise=total,
    )


def _resolve_recipient(db: Session, payload: WalletToWalletRequest) -> User:
    recipient: Optional[User] = None
    if payload.recipient_user_id:
        recipient = db.query(User).filter(User.id == payload.recipient_user_id).first()
    elif payload.recipient_wallet_id:
        wallet = (
            db.query(Wallet)
            .filter(Wallet.wallet_code == payload.recipient_wallet_id.strip().upper())
            .first()
        )
        if wallet:
            recipient = db.query(User).filter(User.id == wallet.user_id).first()
    elif payload.recipient_mobile:
        cleaned = payload.recipient_mobile.strip()
        digits = "".join(ch for ch in cleaned if ch.isdigit())
        recipient = (
            db.query(User)
            .filter(
                or_(
                    User.e164_mobile == cleaned,
                    User.mobile_number == digits,
                )
            )
            .first()
        )
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide recipient_user_id, recipient_wallet_id, or recipient_mobile.",
        )

    if not recipient or recipient.account_status != "ACTIVE":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Registered VoicePay recipient not found or not active.",
        )
    return recipient


def execute_wallet_to_wallet(
    db: Session,
    sender: User,
    payload: WalletToWalletRequest,
    *,
    settings: Optional[Settings] = None,
) -> PaymentExecutionResponse:
    """Direction B: WALLET_TO_WALLET atomic debit & credit with one shared transaction ID."""
    replay = _check_idempotency_replay(
        db,
        initiator_user_id=sender.id,
        idempotency_key=payload.idempotency_key,
        expected_type="WALLET_TO_WALLET",
    )
    if replay:
        return replay

    if payload.transaction_auth_token:
        from app.services.security_service import consume_payment_auth_token

        dest_ref = (
            payload.recipient_user_id
            or payload.recipient_wallet_id
            or payload.recipient_mobile
            or ""
        )
        consume_payment_auth_token(
            db,
            user=sender,
            raw_token=payload.transaction_auth_token,
            action_type="WALLET_TO_WALLET",
            amount_paise=payload.amount_paise,
            currency="INR",
            destination_ref=dest_ref,
            idempotency_or_intent_key=payload.idempotency_key,
            settings=settings or get_settings(),
        )

    recipient = _resolve_recipient(db, payload)
    if recipient.id == sender.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot transfer funds to your own wallet.",
        )

    sender_wallet = db.query(Wallet).filter(Wallet.user_id == sender.id).first()
    recipient_wallet = db.query(Wallet).filter(Wallet.user_id == recipient.id).first()
    if not sender_wallet or not recipient_wallet:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet not found.")

    _validate_wallet_active(sender_wallet, "Sender wallet")
    _validate_wallet_active(recipient_wallet, "Recipient wallet")

    if payload.amount_paise > sender_wallet.single_tx_limit_paise:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Transfer amount exceeds single-transaction limit.",
        )

    used = compute_daily_usage_paise(db, sender.id)
    if used["transfer"] + payload.amount_paise > sender_wallet.daily_transfer_limit_paise:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Transfer would exceed your daily transfer limit.",
        )

    try:
        # Lock both wallet balance rows in deterministic order to avoid deadlocks on PostgreSQL
        ordered_ids = sorted([sender_wallet.id, recipient_wallet.id])
        locked = {wid: _lock_wallet_balance(db, wid) for wid in ordered_ids}
        sender_bal = locked[sender_wallet.id]
        recipient_bal = locked[recipient_wallet.id]

        if sender_bal.available_balance_paise < payload.amount_paise:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Insufficient available DEMO wallet balance for this transfer.",
            )

        recipient_projected = (
            recipient_bal.available_balance_paise
            + recipient_bal.reserved_offline_paise
            + recipient_bal.pending_sync_paise
            + payload.amount_paise
        )
        if recipient_projected > recipient_wallet.max_balance_paise:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Recipient wallet cannot accept this transfer due to balance cap.",
            )

        now = utc_now()
        sender_bal.available_balance_paise -= payload.amount_paise
        sender_bal.updated_at = now
        recipient_bal.available_balance_paise += payload.amount_paise
        recipient_bal.updated_at = now

        tx_id = f"VPAY-W2W-{secrets.token_hex(4).upper()}"
        tx = TransactionRecord(
            transaction_id=tx_id,
            initiator_user_id=sender.id,
            idempotency_key=payload.idempotency_key,
            transaction_type="WALLET_TO_WALLET",
            amount_paise=payload.amount_paise,
            fee_paise=0,
            currency="INR",
            status="SUCCESSFUL",
            payment_mode="ONLINE",
            sender_user_id=sender.id,
            sender_name=sender.full_name,
            sender_masked_ref=mask_mobile(sender.country_code, sender.mobile_number),
            receiver_user_id=recipient.id,
            receiver_name=recipient.full_name,
            receiver_masked_ref=mask_mobile(recipient.country_code, recipient.mobile_number),
            linked_bank_account_id=None,
            note=payload.note.strip() if payload.note else None,
            is_demo_transaction=True,
            integration_mode="SIMULATED_INR_DEV",
        )
        db.add(tx)
        db.flush()
        _append_status_events(
            db,
            tx,
            [
                (None, "INITIATED", "Wallet-to-wallet transfer initiated."),
                ("INITIATED", "PROCESSING", "Debiting sender and crediting recipient atomically."),
                ("PROCESSING", "SUCCESSFUL", "Simulated wallet-to-wallet transfer completed."),
            ],
        )
        db.commit()
        db.refresh(tx)
        db.refresh(sender_bal)
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        logger.exception("Database failure during wallet-to-wallet transfer for user_id=%s", sender.id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Transfer could not be completed due to a database error. No balances were changed.",
        )

    total = (
        sender_bal.available_balance_paise
        + sender_bal.reserved_offline_paise
        + sender_bal.pending_sync_paise
    )
    return PaymentExecutionResponse(
        idempotent_replay=False,
        transaction=_serialize_transaction(tx, sender.id),
        updated_available_balance_paise=sender_bal.available_balance_paise,
        updated_total_balance_paise=total,
    )


def execute_wallet_to_bank(
    db: Session,
    user: User,
    payload: WalletToBankRequest,
    *,
    settings: Optional[Settings] = None,
) -> PaymentExecutionResponse:
    """Direction C: WALLET_TO_BANK simulated INR withdrawal with ownership & balance checks."""
    replay = _check_idempotency_replay(
        db,
        initiator_user_id=user.id,
        idempotency_key=payload.idempotency_key,
        expected_type="WALLET_TO_BANK",
    )
    if replay:
        return replay

    if payload.transaction_auth_token:
        from app.services.security_service import consume_payment_auth_token

        consume_payment_auth_token(
            db,
            user=user,
            raw_token=payload.transaction_auth_token,
            action_type="WALLET_TO_BANK",
            amount_paise=payload.amount_paise,
            currency="INR",
            destination_ref=payload.bank_account_id,
            idempotency_or_intent_key=payload.idempotency_key,
            settings=settings or get_settings(),
        )

    wallet = db.query(Wallet).filter(Wallet.user_id == user.id).first()
    if not wallet:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet not found.")
    _validate_wallet_active(wallet)

    bank = (
        db.query(LinkedBankAccount)
        .filter(
            LinkedBankAccount.id == payload.bank_account_id,
            LinkedBankAccount.user_id == user.id,
            LinkedBankAccount.is_active.is_(True),
        )
        .first()
    )
    if not bank:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Linked demo bank account not found or does not belong to your account.",
        )

    banking_provider_adapter.validate_withdrawal_destination(bank, payload.amount_paise)

    if payload.amount_paise > wallet.single_tx_limit_paise:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Withdrawal amount exceeds single-transaction limit.",
        )

    used = compute_daily_usage_paise(db, user.id)
    if used["withdrawal"] + payload.amount_paise > wallet.daily_withdrawal_limit_paise:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Withdrawal would exceed your daily withdrawal limit.",
        )

    try:
        bal = _lock_wallet_balance(db, wallet.id)
        if bal.available_balance_paise < payload.amount_paise:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Insufficient available DEMO wallet balance for this withdrawal.",
            )

        bal.available_balance_paise -= payload.amount_paise
        bal.updated_at = utc_now()

        tx_id = f"VPAY-W2B-{secrets.token_hex(4).upper()}"
        tx = TransactionRecord(
            transaction_id=tx_id,
            initiator_user_id=user.id,
            idempotency_key=payload.idempotency_key,
            transaction_type="WALLET_TO_BANK",
            amount_paise=payload.amount_paise,
            fee_paise=0,
            currency="INR",
            status="SUCCESSFUL",
            payment_mode="ONLINE",
            sender_user_id=user.id,
            sender_name=user.full_name,
            sender_masked_ref=wallet.wallet_code,
            receiver_user_id=None,
            receiver_name=bank.bank_name,
            receiver_masked_ref=bank.masked_account_number,
            linked_bank_account_id=bank.id,
            note=payload.note.strip() if payload.note else None,
            is_demo_transaction=True,
            integration_mode="SIMULATED_INR_DEV",
        )
        db.add(tx)
        db.flush()
        _append_status_events(
            db,
            tx,
            [
                (None, "INITIATED", "Wallet-to-bank demo withdrawal initiated."),
                ("INITIATED", "PROCESSING", "Simulated banking adapter verified masked bank target."),
                ("PROCESSING", "SUCCESSFUL", "DEMO INR withdrawal recorded and wallet debited."),
            ],
        )
        db.commit()
        db.refresh(tx)
        db.refresh(bal)
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        logger.exception("Database failure during wallet-to-bank withdrawal for user_id=%s", user.id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Withdrawal could not be completed due to a database error. No balances were changed.",
        )

    total = bal.available_balance_paise + bal.reserved_offline_paise + bal.pending_sync_paise
    return PaymentExecutionResponse(
        idempotent_replay=False,
        transaction=_serialize_transaction(tx, user.id),
        updated_available_balance_paise=bal.available_balance_paise,
        updated_total_balance_paise=total,
    )


def _resolve_date_bounds(
    date_preset: Optional[str],
    start_date: Optional[str],
    end_date: Optional[str],
) -> tuple[Optional[datetime], Optional[datetime]]:
    now = utc_now()
    today_start = datetime(now.year, now.month, now.day, tzinfo=timezone.utc)

    if not date_preset or date_preset == "ALL":
        return None, None
    if date_preset == "TODAY":
        return today_start, today_start + timedelta(days=1)
    if date_preset == "YESTERDAY":
        return today_start - timedelta(days=1), today_start
    if date_preset == "LAST_7_DAYS":
        return today_start - timedelta(days=6), today_start + timedelta(days=1)
    if date_preset == "LAST_30_DAYS":
        return today_start - timedelta(days=29), today_start + timedelta(days=1)
    if date_preset == "THIS_MONTH":
        month_start = datetime(now.year, now.month, 1, tzinfo=timezone.utc)
        return month_start, today_start + timedelta(days=1)
    if date_preset == "PREVIOUS_MONTH":
        this_month = datetime(now.year, now.month, 1, tzinfo=timezone.utc)
        prev_month_end = this_month
        prev_day = this_month - timedelta(days=1)
        prev_month_start = datetime(prev_day.year, prev_day.month, 1, tzinfo=timezone.utc)
        return prev_month_start, prev_month_end
    if date_preset == "CUSTOM":
        s_dt: Optional[datetime] = None
        e_dt: Optional[datetime] = None
        if start_date:
            try:
                parsed_s = datetime.fromisoformat(start_date)
                s_dt = datetime(parsed_s.year, parsed_s.month, parsed_s.day, tzinfo=timezone.utc)
            except ValueError:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid start_date format. Use YYYY-MM-DD.",
                )
        if end_date:
            try:
                parsed_e = datetime.fromisoformat(end_date)
                e_dt = datetime(parsed_e.year, parsed_e.month, parsed_e.day, tzinfo=timezone.utc) + timedelta(days=1)
            except ValueError:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid end_date format. Use YYYY-MM-DD.",
                )
        if s_dt and e_dt and s_dt >= e_dt:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="start_date cannot be later than end_date.",
            )
        return s_dt, e_dt

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Unsupported date_preset filter.",
    )


def query_user_history(
    db: Session,
    user: User,
    *,
    date_preset: Optional[str] = "ALL",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    direction: Optional[str] = None,
    transaction_type: Optional[str] = None,
    tx_status: Optional[str] = None,
    search: Optional[str] = None,
) -> TransactionHistoryResponse:
    """Return strictly authorized transaction records for the authenticated user."""
    start_bound, end_bound = _resolve_date_bounds(date_preset, start_date, end_date)

    query = db.query(TransactionRecord).filter(
        or_(
            TransactionRecord.sender_user_id == user.id,
            TransactionRecord.receiver_user_id == user.id,
        )
    )

    if transaction_type and transaction_type != "ALL":
        query = query.filter(TransactionRecord.transaction_type == transaction_type)
    if tx_status and tx_status != "ALL":
        query = query.filter(TransactionRecord.status == tx_status)
    if start_bound is not None:
        query = query.filter(TransactionRecord.created_at >= start_bound)
    if end_bound is not None:
        query = query.filter(TransactionRecord.created_at < end_bound)

    rows = query.order_by(TransactionRecord.created_at.desc()).all()

    results: List[TransactionResponse] = []
    search_lower = search.strip().lower() if search and search.strip() else None

    incoming_sum = 0
    outgoing_sum = 0

    for row in rows:
        serialized = _serialize_transaction(row, user.id)
        if direction and direction != "ALL" and serialized.direction != direction:
            continue
        if search_lower:
            haystack = " ".join(
                [
                    serialized.transaction_id,
                    serialized.sender_name,
                    serialized.sender_masked_ref,
                    serialized.receiver_name,
                    serialized.receiver_masked_ref,
                    serialized.note or "",
                ]
            ).lower()
            if search_lower not in haystack:
                continue

        results.append(serialized)
        if serialized.status == "SUCCESSFUL":
            if serialized.direction == "INCOMING":
                incoming_sum += serialized.amount_paise
            else:
                outgoing_sum += serialized.amount_paise

    return TransactionHistoryResponse(
        summary=TransactionHistorySummary(
            total_count=len(results),
            successful_incoming_paise=incoming_sum,
            successful_outgoing_paise=outgoing_sum,
            net_flow_paise=incoming_sum - outgoing_sum,
        ),
        transactions=results,
    )


def get_authorized_transaction_by_id(
    db: Session,
    user: User,
    transaction_id: str,
) -> TransactionResponse:
    row = (
        db.query(TransactionRecord)
        .filter(
            TransactionRecord.transaction_id == transaction_id,
            or_(
                TransactionRecord.sender_user_id == user.id,
                TransactionRecord.receiver_user_id == user.id,
            ),
        )
        .first()
    )
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaction record not found.",
        )
    return _serialize_transaction(row, user.id)
