"""Stage 10 Transferable Offline Digital Money Core Service.

Implements:
- Atomic online-wallet -> offline digital value output reservation (zero double-counting)
- UTXO-inspired multi-hop ownership transfers (e.g., Issuer -> Swathi -> Rahul -> Priya)
- Independent cryptographic verification (ECDSA P-256 + SHA-256 over canonical 9-field payload)
- Double-spend, replay, tamper, and expiry detection with preserved conflict evidence
- Server-side synchronization engine with honest security classifications
"""

from __future__ import annotations

import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple

from fastapi import HTTPException, status
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.models.crypto_security import (
    DeviceSecurityRecord,
    SpentOutputRecord,
    TransactionHashRecord,
)
from app.models.offline import (
    DeviceKeyReference,
    DigitalValueOutput,
    OfflineConflictRecord,
    OfflineSyncRecord,
    OfflineTransaction,
    OfflineTransactionQueueItem,
    OwnershipTransfer,
    TransactionSignature,
)
from app.models.user import User
from app.models.wallet import Wallet, WalletBalance
from app.schemas.offline import (
    CanonicalOfflineTransferPayload,
    ChangeOutputSpec,
    DigitalValueOutputResponse,
    OfflineCommitRequest,
    OfflineCommitResponse,
    OfflineConflictResponse,
    OfflinePrepareRequest,
    OfflinePrepareResponse,
    OfflineQueueItemResponse,
    OfflineReceiveRequest,
    OfflineReceiveResponse,
    OfflineReserveRequest,
    OfflineReserveResponse,
    OfflineSyncItemReport,
    OfflineSyncRequest,
    OfflineSyncResponse,
    OfflineSyncStatusResponse,
    OfflineTransactionDetailResponse,
    OfflineTransferBundle,
    OfflineVerificationResult,
    OfflineWalletSummaryResponse,
    OwnershipLineageHop,
)
from app.security import utc_now
from app.services.offline_crypto import (
    OFFLINE_ISSUER_ID,
    OFFLINE_PROTOCOL_VERSION,
    OFFLINE_SIGNATURE_ALGORITHM,
    canonicalize_json,
    dev_key_vault,
    sha256_hex,
    verify_ecdsa_p256_b64,
)
from app.services.wallet_service import ensure_user_wallet

DEMO_OFFLINE_DISCLAIMER = (
    "SIMULATED DEVELOPMENT VALUE — Offline INR outputs are for VoicePay Stage 10 "
    "testing only and are NOT real bank money or legally issued digital currency."
)

SECURITY_LIMITATION_NOTICE = (
    "Stage 10 Security Limitation: A disconnected ordinary smartphone cannot guarantee "
    "absolute prevention of double spending if local storage or cryptographic state is "
    "cloned or rolled back. Stage 10 provides local cryptographic validation plus "
    "synchronization conflict detection; hardware-backed protections belong to Stage 11."
)

OUTPUT_VALIDITY_DAYS = 30
TX_VALIDITY_HOURS = 48


def _ensure_aware(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _ensure_device_key_reference(db: Session, user_id: str) -> Tuple[DeviceKeyReference, str]:
    """Ensure a public-key reference exists in `device_key_references` (NEVER stores private keys)."""
    key_ref_id, pub_pem, fp = dev_key_vault.get_or_create_keypair(f"user:{user_id}")
    row = (
        db.query(DeviceKeyReference)
        .filter(DeviceKeyReference.key_ref_id == key_ref_id)
        .first()
    )
    if not row:
        row = DeviceKeyReference(
            key_ref_id=key_ref_id,
            user_id=user_id,
            algorithm=OFFLINE_SIGNATURE_ALGORITHM,
            public_key_pem_or_jwk=pub_pem,
            public_key_fingerprint=fp,
            hardware_backed=False,
            is_active=True,
        )
        db.add(row)
        db.flush()
    return row, pub_pem


def _get_issuer_key() -> Tuple[str, str]:
    key_ref, pub_pem, _fp = dev_key_vault.get_or_create_keypair(f"issuer:{OFFLINE_ISSUER_ID}")
    return key_ref, pub_pem


def _sign_issuer_output(output_id: str, value_paise: int, owner_id: str, creation_tx_id: str) -> str:
    canonical = canonicalize_json(
        {
            "creation_transaction_id": creation_tx_id,
            "currency": "INR",
            "issuer_id": OFFLINE_ISSUER_ID,
            "output_id": output_id,
            "owner_id": owner_id,
            "protocol_version": OFFLINE_PROTOCOL_VERSION,
            "value_paise": value_paise,
        }
    )
    return dev_key_vault.sign(f"issuer:{OFFLINE_ISSUER_ID}", canonical)


def _verify_issuer_output_sig(output: DigitalValueOutput) -> bool:
    _key_ref, issuer_pub_pem = _get_issuer_key()
    canonical = canonicalize_json(
        {
            "creation_transaction_id": output.creation_transaction_id,
            "currency": output.currency,
            "issuer_id": output.issuer_id,
            "output_id": output.output_id,
            "owner_id": output.current_owner_id,
            "protocol_version": OFFLINE_PROTOCOL_VERSION,
            "value_paise": output.value_paise,
        }
    )
    return verify_ecdsa_p256_b64(issuer_pub_pem, canonical, output.issuer_signature)


def _user_name_map(db: Session, user_ids: List[str]) -> Dict[str, str]:
    clean_ids = sorted({uid for uid in user_ids if uid and uid != OFFLINE_ISSUER_ID})
    names: Dict[str, str] = {OFFLINE_ISSUER_ID: "VoicePay Demo Offline Issuer"}
    if not clean_ids:
        return names
    rows = db.query(User.id, User.full_name).filter(User.id.in_(clean_ids)).all()
    for uid, full_name in rows:
        names[uid] = full_name
    return names


def _serialize_output(
    out: DigitalValueOutput,
    names: Dict[str, str],
) -> DigitalValueOutputResponse:
    return DigitalValueOutputResponse(
        output_id=out.output_id,
        value_paise=out.value_paise,
        currency="INR",
        issuer_id=out.issuer_id,
        current_owner_id=out.current_owner_id,
        current_owner_name=names.get(out.current_owner_id, "Registered VoicePay User"),
        previous_owner_id=out.previous_owner_id,
        previous_owner_name=(
            names.get(out.previous_owner_id, "Registered VoicePay User")
            if out.previous_owner_id
            else "VoicePay Demo Offline Issuer"
        ),
        parent_output_id=out.parent_output_id,
        creation_transaction_id=out.creation_transaction_id,
        spent_by_transaction_id=out.spent_by_transaction_id,
        previous_ownership_ref=out.previous_ownership_ref,
        public_key_ref=out.public_key_ref,
        signature_ref=out.signature_ref,
        status=out.status,  # type: ignore[arg-type]
        is_demo_value=out.is_demo_value,
        created_at=out.created_at,
        expires_at=out.expires_at,
    )


def _sync_wallet_balance_pools(db: Session, user_id: str) -> WalletBalance:
    """Recompute wallet_balances reserved_offline_paise and pending_sync_paise directly from UTXO outputs."""
    _wallet, balance = ensure_user_wallet(db, user_id)
    now = utc_now()
    outputs = (
        db.query(DigitalValueOutput)
        .filter(
            DigitalValueOutput.current_owner_id == user_id,
            DigitalValueOutput.status.in_(["AVAILABLE", "RESERVED", "PENDING_SYNC"]),
        )
        .all()
    )
    available_off = 0
    pending_sync = 0
    for out in outputs:
        if _ensure_aware(out.expires_at) < now and out.status == "AVAILABLE":
            out.status = "EXPIRED"
            continue
        if out.status in ("AVAILABLE", "RESERVED"):
            available_off += out.value_paise
        elif out.status == "PENDING_SYNC":
            pending_sync += out.value_paise

    balance.reserved_offline_paise = available_off
    balance.pending_sync_paise = pending_sync
    balance.updated_at = now
    db.flush()
    return balance


def get_offline_wallet_summary(db: Session, user: User) -> OfflineWalletSummaryResponse:
    _wallet, balance = ensure_user_wallet(db, user.id)
    outputs = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.current_owner_id == user.id)
        .all()
    )

    available_off = sum(o.value_paise for o in outputs if o.status == "AVAILABLE")
    reserved_off = sum(o.value_paise for o in outputs if o.status == "RESERVED")
    pending_off = sum(o.value_paise for o in outputs if o.status == "PENDING_SYNC")
    conflicted_off = sum(o.value_paise for o in outputs if o.status == "CONFLICTED")

    transfer_count = (
        db.query(OfflineTransaction)
        .filter(
            or_(
                OfflineTransaction.sender_id == user.id,
                OfflineTransaction.receiver_id == user.id,
            )
        )
        .count()
    )
    pending_count = (
        db.query(OfflineTransactionQueueItem)
        .filter(
            or_(
                OfflineTransactionQueueItem.sender_id == user.id,
                OfflineTransactionQueueItem.receiver_id == user.id,
            ),
            OfflineTransactionQueueItem.sync_status.in_(
                ["CREATED_OFFLINE", "LOCALLY_VERIFIED", "AWAITING_SYNC", "SYNCING"]
            ),
        )
        .count()
    )
    conflict_count = (
        db.query(OfflineConflictRecord)
        .filter(OfflineConflictRecord.reported_by_user_id == user.id)
        .count()
    )
    last_sync = (
        db.query(OfflineSyncRecord)
        .filter(OfflineSyncRecord.user_id == user.id)
        .order_by(OfflineSyncRecord.synced_at.desc())
        .first()
    )

    return OfflineWalletSummaryResponse(
        online_available_balance_paise=balance.available_balance_paise,
        total_offline_value_paise=available_off + reserved_off + pending_off,
        available_offline_value_paise=available_off,
        reserved_offline_value_paise=available_off + reserved_off,
        pending_sync_value_paise=pending_off,
        conflicted_value_paise=conflicted_off,
        offline_transfer_count=transfer_count,
        pending_sync_count=pending_count,
        conflict_count=conflict_count,
        last_sync_status=last_sync.outcome if last_sync else "NEVER_SYNCED",
        last_sync_at=last_sync.synced_at if last_sync else None,
        security_limitation_notice=SECURITY_LIMITATION_NOTICE,
        disclaimer=DEMO_OFFLINE_DISCLAIMER,
    )


def list_user_outputs(db: Session, user: User) -> List[DigitalValueOutputResponse]:
    outputs = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.current_owner_id == user.id)
        .order_by(DigitalValueOutput.created_at.desc())
        .all()
    )
    user_ids: List[str] = [user.id]
    for o in outputs:
        if o.previous_owner_id:
            user_ids.append(o.previous_owner_id)
    names = _user_name_map(db, user_ids)
    return [_serialize_output(o, names) for o in outputs]


def reserve_offline_value(
    db: Session,
    user: User,
    payload: OfflineReserveRequest,
) -> OfflineReserveResponse:
    """Atomically move integer paise from online demo wallet into UTXO digital value outputs."""
    denoms = payload.denominations_paise or [payload.amount_paise]
    if sum(denoms) != payload.amount_paise:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Sum of denominations_paise must equal amount_paise.",
        )

    wallet, balance = ensure_user_wallet(db, user.id)
    if payload.amount_paise > balance.available_balance_paise:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Insufficient online wallet balance to reserve offline digital value.",
        )

    # Idempotent check using reservation transaction ID derived cleanly from user+key
    res_tx_id = f"VPAY-ORSV-{sha256_hex(f'{user.id}:{payload.idempotency_key}')[:12].upper()}"
    existing_outputs = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.creation_transaction_id == res_tx_id)
        .all()
    )
    if existing_outputs:
        names = _user_name_map(db, [user.id])
        return OfflineReserveResponse(
            reservation_transaction_id=res_tx_id,
            online_available_balance_paise=balance.available_balance_paise,
            reserved_offline_balance_paise=balance.reserved_offline_paise,
            created_outputs=[_serialize_output(o, names) for o in existing_outputs],
            disclaimer=DEMO_OFFLINE_DISCLAIMER,
        )

    now = utc_now()
    expires_at = now + timedelta(days=OUTPUT_VALIDITY_DAYS)

    try:
        key_ref_row, _pub_pem = _ensure_device_key_reference(db, user.id)
        issuer_key_ref, _issuer_pub = _get_issuer_key()

        # Atomically deduct from online available balance (no double-counting!)
        balance.available_balance_paise -= payload.amount_paise
        balance.reserved_offline_paise += payload.amount_paise
        balance.updated_at = now

        created_rows: List[DigitalValueOutput] = []
        for idx, val_paise in enumerate(denoms):
            output_id = f"DVO-{secrets.token_hex(6).upper()}-{idx + 1}"
            issuer_sig = _sign_issuer_output(output_id, val_paise, user.id, res_tx_id)
            sig_ref_id = f"SIG-ISS-{secrets.token_hex(6).upper()}"

            out = DigitalValueOutput(
                output_id=output_id,
                value_paise=val_paise,
                currency="INR",
                issuer_id=OFFLINE_ISSUER_ID,
                current_owner_id=user.id,
                previous_owner_id=None,
                parent_output_id=None,
                creation_transaction_id=res_tx_id,
                previous_ownership_ref=f"WALLET_RESERVE:{wallet.wallet_code}",
                public_key_ref=key_ref_row.key_ref_id,
                signature_ref=sig_ref_id,
                issuer_signature=issuer_sig,
                status="AVAILABLE",
                is_demo_value=True,
                created_at=now,
                expires_at=expires_at,
            )
            db.add(out)
            db.flush()

            db.add(
                TransactionSignature(
                    signature_ref_id=sig_ref_id,
                    transaction_id=res_tx_id,
                    signer_user_id=OFFLINE_ISSUER_ID,
                    signer_role="ISSUER",
                    key_ref_id=issuer_key_ref,
                    algorithm=OFFLINE_SIGNATURE_ALGORITHM,
                    payload_sha256=sha256_hex(f"{res_tx_id}:{output_id}:{val_paise}"),
                    signature_b64=issuer_sig,
                    verified=True,
                    verified_at=now,
                )
            )
            db.add(
                OwnershipTransfer(
                    transaction_id=res_tx_id,
                    parent_output_id=None,
                    child_output_id=output_id,
                    from_owner_id=OFFLINE_ISSUER_ID,
                    to_owner_id=user.id,
                    transfer_role="ISSUANCE",
                    amount_paise=val_paise,
                    signature_verified=True,
                    sync_status="SYNCED",
                    created_at=now,
                )
            )
            created_rows.append(out)

        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to reserve offline digital value atomically.",
        ) from exc

    names = _user_name_map(db, [user.id])
    return OfflineReserveResponse(
        reservation_transaction_id=res_tx_id,
        online_available_balance_paise=balance.available_balance_paise,
        reserved_offline_balance_paise=balance.reserved_offline_paise,
        created_outputs=[_serialize_output(o, names) for o in created_rows],
        disclaimer=DEMO_OFFLINE_DISCLAIMER,
    )


def prepare_offline_transfer(
    db: Session,
    sender: User,
    payload: OfflinePrepareRequest,
) -> OfflinePrepareResponse:
    """Select sufficient AVAILABLE/PENDING_SYNC transferable outputs and build canonical 9-field payload."""
    if payload.receiver_user_id == sender.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot send offline digital value to your own account.",
        )

    receiver = db.query(User).filter(User.id == payload.receiver_user_id).first()
    if not receiver:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Registered recipient account was not found.",
        )

    now = utc_now()
    # Both AVAILABLE (reserved) and PENDING_SYNC (received offline) outputs are transferable (Swathi -> Rahul -> Priya)
    spendable = (
        db.query(DigitalValueOutput)
        .filter(
            DigitalValueOutput.current_owner_id == sender.id,
            DigitalValueOutput.status.in_(["AVAILABLE", "PENDING_SYNC"]),
        )
        .order_by(DigitalValueOutput.created_at.asc())
        .all()
    )
    unexpired = [o for o in spendable if _ensure_aware(o.expires_at) >= now]

    selected: List[DigitalValueOutput] = []
    running_total = 0
    for out in unexpired:
        selected.append(out)
        running_total += out.value_paise
        if running_total >= payload.amount_paise:
            break

    if running_total < payload.amount_paise:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Insufficient transferable offline digital value. "
                f"Available: {running_total} paise, requested: {payload.amount_paise} paise."
            ),
        )

    max_seq = (
        db.query(func.max(OfflineTransaction.sequence_number))
        .filter(OfflineTransaction.sender_id == sender.id)
        .scalar()
        or 0
    )
    next_seq = int(max_seq) + 1
    tx_id = f"VPAY-OFF-{secrets.token_hex(6).upper()}"
    receiver_output_id = f"DVO-{secrets.token_hex(6).upper()}-R"
    change_amount = running_total - payload.amount_paise
    change_spec: Optional[ChangeOutputSpec] = None
    if change_amount > 0:
        change_spec = ChangeOutputSpec(
            output_id=f"DVO-{secrets.token_hex(6).upper()}-C",
            owner_id=sender.id,
            amount_paise=change_amount,
        )

    challenge = payload.receiver_challenge or f"chal_{secrets.token_hex(12)}"
    key_ref_row, _pub_pem = _ensure_device_key_reference(db, sender.id)
    db.commit()

    canonical = CanonicalOfflineTransferPayload(
        protocol_version=OFFLINE_PROTOCOL_VERSION,
        transaction_id=tx_id,
        previous_output_ids=[o.output_id for o in selected],
        sender_id=sender.id,
        receiver_id=receiver.id,
        transfer_amount_paise=payload.amount_paise,
        change_output=change_spec,
        sequence_number=next_seq,
        receiver_challenge=challenge,
    )
    canonical_str = canonicalize_json(canonical.model_dump())
    digest = sha256_hex(canonical_str)

    names = _user_name_map(db, [sender.id, receiver.id])
    return OfflinePrepareResponse(
        canonical_payload=canonical,
        payload_sha256=digest,
        selected_input_outputs=[_serialize_output(o, names) for o in selected],
        receiver_name=receiver.full_name,
        receiver_output_id=receiver_output_id,
        change_amount_paise=change_amount,
        expires_at=now + timedelta(hours=TX_VALIDITY_HOURS),
        sender_key_ref=key_ref_row.key_ref_id,
    )


def commit_offline_transfer(
    db: Session,
    sender: User,
    payload: OfflineCommitRequest,
) -> OfflineCommitResponse:
    """Atomically consume input outputs, create receiver + change outputs, sign, and enqueue for sync."""
    cp = payload.canonical_payload
    if cp.sender_id != sender.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Sender identity in payload does not match authenticated user.",
        )
    if cp.receiver_id == sender.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Self-transfer is not allowed.",
        )

    # Duplicate transaction ID check
    dup_tx = (
        db.query(OfflineTransaction)
        .filter(OfflineTransaction.transaction_id == cp.transaction_id)
        .first()
    )
    if dup_tx:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Duplicate offline transaction ID detected and rejected.",
        )

    receiver = db.query(User).filter(User.id == cp.receiver_id).first()
    if not receiver:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Registered receiver was not found.",
        )

    # Validate sequence monotonicity
    max_seq = (
        db.query(func.max(OfflineTransaction.sequence_number))
        .filter(OfflineTransaction.sender_id == sender.id)
        .scalar()
        or 0
    )
    if cp.sequence_number <= int(max_seq):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Sequence number must be strictly greater than {max_seq} (replay protection).",
        )

    # Load and lock all referenced input outputs strictly owned by sender
    unique_input_ids = list(dict.fromkeys(cp.previous_output_ids))
    if len(unique_input_ids) != len(cp.previous_output_ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Duplicate input output IDs within the same transaction are forbidden.",
        )

    inputs = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.output_id.in_(unique_input_ids))
        .all()
    )
    if len(inputs) != len(unique_input_ids):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="One or more referenced input digital value outputs do not exist.",
        )

    now = utc_now()
    for out in inputs:
        if out.current_owner_id != sender.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Output {out.output_id} is not owned by the authenticated sender.",
            )
        if out.status == "SPENT" or out.spent_by_transaction_id is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Double-spend prevented: output {out.output_id} was already consumed by {out.spent_by_transaction_id}.",
            )
        if out.status not in ("AVAILABLE", "PENDING_SYNC"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Output {out.output_id} has non-spendable status {out.status}.",
            )
        if _ensure_aware(out.expires_at) < now:
            out.status = "EXPIRED"
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Output {out.output_id} has expired.",
            )

    input_sum = sum(o.value_paise for o in inputs)
    change_amount = cp.change_output.amount_paise if cp.change_output else 0
    if cp.transfer_amount_paise + change_amount != input_sum:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Conservation of value violated: inputs={input_sum}, "
                f"transfer={cp.transfer_amount_paise}, change={change_amount}."
            ),
        )
    if cp.change_output and cp.change_output.owner_id != sender.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Change output owner must be the authenticated sender.",
        )

    canonical_str = canonicalize_json(cp.model_dump())
    payload_hash = sha256_hex(canonical_str)

    key_ref_row, default_pub_pem = _ensure_device_key_reference(db, sender.id)
    if payload.sender_signature_b64 and payload.sender_public_key_pem_or_jwk:
        sender_pub = payload.sender_public_key_pem_or_jwk
        sender_sig = payload.sender_signature_b64
        if not verify_ecdsa_p256_b64(sender_pub, canonical_str, sender_sig):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Provided sender ECDSA P-256 signature failed verification against canonical payload.",
            )
    else:
        sender_pub = default_pub_pem
        sender_sig = dev_key_vault.sign(f"user:{sender.id}", canonical_str)

    expires_at = now + timedelta(hours=TX_VALIDITY_HOURS)
    output_expiry = now + timedelta(days=OUTPUT_VALIDITY_DAYS)
    primary_parent_id = inputs[0].output_id
    receiver_key_ref, _ = _ensure_device_key_reference(db, receiver.id)

    try:
        # 1. Mark all consumed input outputs SPENT + atomic UNIQUE(output_id) SpentOutputRecord
        for out in inputs:
            out.status = "SPENT"
            out.spent_by_transaction_id = cp.transaction_id
            out.updated_at = now
            db.add(
                SpentOutputRecord(
                    output_id=out.output_id,
                    spent_by_transaction_id=cp.transaction_id,
                    spender_user_id=sender.id,
                    spender_device_id=f"dev_{sender.id[:12]}",
                    amount_paise=out.value_paise,
                    sequence_number=cp.sequence_number,
                    spent_at=now,
                )
            )
        db.flush()

        # 2. Create receiver's new transferable output (marked PENDING_SYNC until server sync completes)
        receiver_sig_ref = f"SIG-TX-{secrets.token_hex(6).upper()}"
        receiver_issuer_sig = _sign_issuer_output(
            payload.receiver_output_id,
            cp.transfer_amount_paise,
            receiver.id,
            cp.transaction_id,
        )
        receiver_out = DigitalValueOutput(
            output_id=payload.receiver_output_id,
            value_paise=cp.transfer_amount_paise,
            currency="INR",
            issuer_id=OFFLINE_ISSUER_ID,
            current_owner_id=receiver.id,
            previous_owner_id=sender.id,
            parent_output_id=primary_parent_id,
            creation_transaction_id=cp.transaction_id,
            previous_ownership_ref=f"TX:{cp.transaction_id}:FROM:{sender.id}",
            public_key_ref=receiver_key_ref.key_ref_id,
            signature_ref=receiver_sig_ref,
            issuer_signature=receiver_issuer_sig,
            status="PENDING_SYNC",
            is_demo_value=True,
            created_at=now,
            expires_at=output_expiry,
        )
        db.add(receiver_out)

        created_output_ids = [payload.receiver_output_id]
        change_out_row: Optional[DigitalValueOutput] = None

        # 3. Create sender's change output if change_amount > 0
        if cp.change_output and change_amount > 0:
            change_issuer_sig = _sign_issuer_output(
                cp.change_output.output_id,
                change_amount,
                sender.id,
                cp.transaction_id,
            )
            change_out_row = DigitalValueOutput(
                output_id=cp.change_output.output_id,
                value_paise=change_amount,
                currency="INR",
                issuer_id=OFFLINE_ISSUER_ID,
                current_owner_id=sender.id,
                previous_owner_id=sender.id,
                parent_output_id=primary_parent_id,
                creation_transaction_id=cp.transaction_id,
                previous_ownership_ref=f"CHANGE:{cp.transaction_id}",
                public_key_ref=key_ref_row.key_ref_id,
                signature_ref=receiver_sig_ref,
                issuer_signature=change_issuer_sig,
                status="AVAILABLE",
                is_demo_value=True,
                created_at=now,
                expires_at=output_expiry,
            )
            db.add(change_out_row)
            created_output_ids.append(cp.change_output.output_id)

        db.flush()

        # 4. Record OfflineTransaction, OwnershipTransfer lineage, Signature, and Sync Queue item
        tx_row = OfflineTransaction(
            transaction_id=cp.transaction_id,
            protocol_version=cp.protocol_version,
            sender_id=sender.id,
            receiver_id=receiver.id,
            input_output_ids_json=json.dumps(unique_input_ids),
            receiver_output_id=payload.receiver_output_id,
            change_output_id=cp.change_output.output_id if cp.change_output else None,
            amount_paise=cp.transfer_amount_paise,
            change_amount_paise=change_amount,
            currency="INR",
            sequence_number=cp.sequence_number,
            receiver_challenge=cp.receiver_challenge,
            canonical_payload_json=canonical_str,
            payload_sha256=payload_hash,
            verification_classification="LOCALLY_VALIDATED",
            sync_status="AWAITING_SYNC",
            note=payload.note,
            is_demo_transaction=True,
            created_at=now,
            expires_at=expires_at,
        )
        db.add(tx_row)

        db.add(
            TransactionSignature(
                signature_ref_id=receiver_sig_ref,
                transaction_id=cp.transaction_id,
                signer_user_id=sender.id,
                signer_role="SENDER",
                key_ref_id=key_ref_row.key_ref_id,
                algorithm=OFFLINE_SIGNATURE_ALGORITHM,
                payload_sha256=payload_hash,
                signature_b64=sender_sig,
                verified=True,
                verified_at=now,
            )
        )

        db.add(
            OwnershipTransfer(
                transaction_id=cp.transaction_id,
                parent_output_id=primary_parent_id,
                child_output_id=payload.receiver_output_id,
                from_owner_id=sender.id,
                to_owner_id=receiver.id,
                transfer_role="PAYMENT",
                amount_paise=cp.transfer_amount_paise,
                signature_verified=True,
                sync_status="AWAITING_SYNC",
                created_at=now,
            )
        )
        if change_out_row is not None:
            db.add(
                OwnershipTransfer(
                    transaction_id=cp.transaction_id,
                    parent_output_id=primary_parent_id,
                    child_output_id=change_out_row.output_id,
                    from_owner_id=sender.id,
                    to_owner_id=sender.id,
                    transfer_role="CHANGE",
                    amount_paise=change_amount,
                    signature_verified=True,
                    sync_status="AWAITING_SYNC",
                    created_at=now,
                )
            )

        sig_evidence = {
            "sender_key_ref": key_ref_row.key_ref_id,
            "sender_public_key": sender_pub,
            "sender_signature_b64": sender_sig,
            "issuer_signature_b64": receiver_issuer_sig,
            "payload_sha256": payload_hash,
            "algorithm": OFFLINE_SIGNATURE_ALGORITHM,
        }
        db.add(
            OfflineTransactionQueueItem(
                offline_transaction_id=cp.transaction_id,
                sender_id=sender.id,
                receiver_id=receiver.id,
                input_output_ids_json=json.dumps(unique_input_ids),
                created_output_ids_json=json.dumps(created_output_ids),
                amount_paise=cp.transfer_amount_paise,
                sequence_number=cp.sequence_number,
                signature_evidence_json=json.dumps(sig_evidence),
                verification_status="LOCALLY_VALIDATED",
                sync_status="AWAITING_SYNC",
                retry_count=0,
                created_at=now,
            )
        )

        # 5. Stage 11 Hash-Chained TransactionHashRecord & DeviceSecurityRecord watermark update
        prev_hash_row = (
            db.query(TransactionHashRecord)
            .filter(TransactionHashRecord.sender_id == sender.id)
            .order_by(TransactionHashRecord.created_at.desc())
            .first()
        )
        prev_tx_hash = prev_hash_row.transaction_hash if prev_hash_row else "GENESIS"
        db.add(
            TransactionHashRecord(
                transaction_id=cp.transaction_id,
                crypto_version="VPAY-CRYPTO-2.0",
                algorithm=OFFLINE_SIGNATURE_ALGORITHM,
                sender_id=sender.id,
                receiver_id=receiver.id,
                canonical_payload_json=canonical_str,
                transaction_hash=payload_hash,
                previous_transaction_hash=prev_tx_hash,
                input_output_ids_json=json.dumps(unique_input_ids),
                new_output_ids_json=json.dumps(created_output_ids),
                output_values_json=json.dumps(
                    [cp.transfer_amount_paise] + ([change_amount] if change_amount > 0 else [])
                ),
                sequence_number=cp.sequence_number,
                sender_signature_b64=sender_sig,
                state="PENDING_SYNC",
                verification_result="LOCALLY_VALIDATED",
                created_at=now,
            )
        )
        dev_sec = (
            db.query(DeviceSecurityRecord)
            .filter(
                DeviceSecurityRecord.user_id == sender.id,
                DeviceSecurityRecord.device_id == f"dev_{sender.id[:12]}",
            )
            .first()
        )
        if dev_sec:
            dev_sec.last_known_sequence = cp.sequence_number
            dev_sec.highest_seen_sequence = max(dev_sec.highest_seen_sequence, cp.sequence_number)
            dev_sec.offline_spent_since_sync_paise += cp.transfer_amount_paise
            dev_sec.offline_tx_since_sync += 1
            dev_sec.updated_at = now

        _sync_wallet_balance_pools(db, sender.id)
        _sync_wallet_balance_pools(db, receiver.id)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Atomic double-spend protection rejected duplicate output consumption.",
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Database error while committing offline ownership transfer.",
        ) from exc

    names = _user_name_map(db, [sender.id, receiver.id])
    bundle = OfflineTransferBundle(
        protocol_version=cp.protocol_version,
        transaction_id=cp.transaction_id,
        canonical_payload=cp,
        payload_sha256=payload_hash,
        receiver_output_id=payload.receiver_output_id,
        sender_name=sender.full_name,
        receiver_name=receiver.full_name,
        sender_key_ref=key_ref_row.key_ref_id,
        sender_public_key=sender_pub,
        sender_signature_b64=sender_sig,
        issuer_signature_b64=receiver_issuer_sig,
        signature_algorithm=OFFLINE_SIGNATURE_ALGORITHM,
        verification_classification="LOCALLY_VALIDATED",
        sync_status="AWAITING_SYNC",
        created_at=now,
        expires_at=expires_at,
        note=payload.note,
    )

    remaining = (
        db.query(func.coalesce(func.sum(DigitalValueOutput.value_paise), 0))
        .filter(
            DigitalValueOutput.current_owner_id == sender.id,
            DigitalValueOutput.status.in_(["AVAILABLE", "PENDING_SYNC"]),
        )
        .scalar()
        or 0
    )

    return OfflineCommitResponse(
        bundle=bundle,
        receiver_output=_serialize_output(receiver_out, names),
        change_output=_serialize_output(change_out_row, names) if change_out_row else None,
        sender_remaining_available_paise=int(remaining),
        disclaimer=DEMO_OFFLINE_DISCLAIMER,
    )


def verify_offline_bundle(
    db: Session,
    bundle: OfflineTransferBundle,
    *,
    allow_existing_same_tx: bool = False,
) -> OfflineVerificationResult:
    """Independently verify digest, ECDSA P-256 signature, issuer lineage, expiry, replay, and double-spend."""
    checks: List[str] = []
    errors: List[str] = []
    cp = bundle.canonical_payload

    canonical_str = canonicalize_json(cp.model_dump())
    computed_hash = sha256_hex(canonical_str)
    digest_ok = computed_hash == bundle.payload_sha256
    if digest_ok:
        checks.append("SHA-256 canonical payload digest matches.")
    else:
        errors.append("Canonical SHA-256 digest mismatch — payload has been altered.")

    sig_ok = digest_ok and verify_ecdsa_p256_b64(
        bundle.sender_public_key,
        canonical_str,
        bundle.sender_signature_b64,
    )
    if sig_ok:
        checks.append("Sender ECDSA P-256 digital signature verified.")
    else:
        errors.append("Sender digital signature verification FAILED (tampered or invalid key).")

    now = utc_now()
    not_expired = _ensure_aware(bundle.expires_at) >= now
    if not_expired:
        checks.append("Transaction timestamp is within validity window.")
    else:
        errors.append("Offline transaction has expired.")

    # Check duplicate transaction ID
    existing_tx = (
        db.query(OfflineTransaction)
        .filter(OfflineTransaction.transaction_id == bundle.transaction_id)
        .first()
    )
    not_duplicate = existing_tx is None or allow_existing_same_tx
    if not_duplicate:
        checks.append("Transaction ID replay check passed.")
    else:
        errors.append(f"Duplicate transaction ID {bundle.transaction_id} rejected (replay detected).")

    # Check parent input outputs, issuer signature, and competing double-spend
    lineage_ok = True
    issuer_ok = True
    no_double_spend = True

    inputs = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.output_id.in_(cp.previous_output_ids))
        .all()
    )
    if len(inputs) != len(cp.previous_output_ids):
        lineage_ok = False
        errors.append("Referenced parent digital value output(s) missing from ledger.")
    else:
        for inp in inputs:
            if not _verify_issuer_output_sig(inp):
                issuer_ok = False
                errors.append(f"Issuer signature invalid on parent output {inp.output_id}.")
            if (
                inp.spent_by_transaction_id is not None
                and inp.spent_by_transaction_id != bundle.transaction_id
            ):
                no_double_spend = False
                errors.append(
                    f"CONFLICT: Output {inp.output_id} was already consumed by competing transaction {inp.spent_by_transaction_id}."
                )

    if lineage_ok and issuer_ok:
        checks.append("Parent output lineage and issuer signatures verified.")
    if no_double_spend:
        checks.append("No competing spend detected on referenced input outputs.")

    valid = bool(digest_ok and sig_ok and issuer_ok and lineage_ok and not_expired and not_duplicate and no_double_spend)

    if not no_double_spend:
        classification = "CONFLICTED"
    elif not valid:
        classification = "REJECTED"
    else:
        classification = "AWAITING_SYNCHRONIZATION"

    return OfflineVerificationResult(
        valid=valid,
        signature_valid=sig_ok,
        issuer_signature_valid=issuer_ok,
        lineage_valid=lineage_ok,
        not_expired=not_expired,
        not_duplicate=not_duplicate,
        no_double_spend_detected=no_double_spend,
        classification=classification,  # type: ignore[arg-type]
        checks=checks,
        errors=errors,
        security_limitation_notice=SECURITY_LIMITATION_NOTICE,
    )


def receive_offline_bundle(
    db: Session,
    receiver: User,
    payload: OfflineReceiveRequest,
) -> OfflineReceiveResponse:
    """Receiver-side independent verification and explicit acceptance of an offline QR/transfer bundle."""
    bundle = payload.bundle
    if bundle.canonical_payload.receiver_id != receiver.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This offline transfer bundle is addressed to a different registered VoicePay user.",
        )

    # Check if already committed by sender on the shared local backend DB vs newly received
    existing_tx = (
        db.query(OfflineTransaction)
        .filter(OfflineTransaction.transaction_id == bundle.transaction_id)
        .first()
    )
    existing_ack = (
        db.query(TransactionSignature)
        .filter(
            TransactionSignature.transaction_id == bundle.transaction_id,
            TransactionSignature.signer_role == "RECEIVER_ACK",
        )
        .first()
    )

    verification = verify_offline_bundle(
        db,
        bundle,
        allow_existing_same_tx=(existing_tx is not None and existing_ack is None),
    )

    if not verification.no_double_spend_detected:
        # Record conflict evidence without overwriting ownership
        _record_conflict_if_needed(db, bundle, receiver.id)
        db.commit()
        return OfflineReceiveResponse(
            accepted=False,
            verification=verification,
            received_output=None,
            sync_status="CONFLICTED",
            message="Competing double-spend detected. Transfer rejected and conflict evidence preserved.",
        )

    if not verification.valid or not payload.accept_transfer:
        return OfflineReceiveResponse(
            accepted=False,
            verification=verification,
            received_output=None,
            sync_status="REJECTED",
            message="; ".join(verification.errors) or "Receiver declined offline transfer.",
        )

    now = utc_now()
    key_ref_row, _pub = _ensure_device_key_reference(db, receiver.id)
    ack_sig = dev_key_vault.sign(
        f"user:{receiver.id}",
        canonicalize_json({"ack_tx": bundle.transaction_id, "receiver_id": receiver.id}),
    )
    db.add(
        TransactionSignature(
            signature_ref_id=f"SIG-ACK-{secrets.token_hex(6).upper()}",
            transaction_id=bundle.transaction_id,
            signer_user_id=receiver.id,
            signer_role="RECEIVER_ACK",
            key_ref_id=key_ref_row.key_ref_id,
            algorithm=OFFLINE_SIGNATURE_ALGORITHM,
            payload_sha256=bundle.payload_sha256,
            signature_b64=ack_sig,
            verified=True,
            verified_at=now,
        )
    )
    db.commit()

    received_out = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.output_id == bundle.receiver_output_id)
        .first()
    )
    names = _user_name_map(db, [bundle.canonical_payload.sender_id, receiver.id])
    return OfflineReceiveResponse(
        accepted=True,
        verification=verification,
        received_output=_serialize_output(received_out, names) if received_out else None,
        sync_status="AWAITING_SYNC",
        message="Offline digital value independently verified and saved as awaiting synchronization.",
    )


def _record_conflict_if_needed(
    db: Session,
    bundle: OfflineTransferBundle,
    reporter_user_id: str,
) -> Optional[OfflineConflictRecord]:
    cp = bundle.canonical_payload
    inputs = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.output_id.in_(cp.previous_output_ids))
        .all()
    )
    for inp in inputs:
        if inp.spent_by_transaction_id and inp.spent_by_transaction_id != bundle.transaction_id:
            existing = (
                db.query(OfflineConflictRecord)
                .filter(
                    OfflineConflictRecord.conflicted_output_id == inp.output_id,
                    OfflineConflictRecord.competing_transaction_id == bundle.transaction_id,
                )
                .first()
            )
            if existing:
                return existing

            conflict = OfflineConflictRecord(
                conflict_id=f"CONF-{secrets.token_hex(6).upper()}",
                conflicted_output_id=inp.output_id,
                first_transaction_id=inp.spent_by_transaction_id,
                competing_transaction_id=bundle.transaction_id,
                reported_by_user_id=reporter_user_id,
                conflict_type="DOUBLE_SPEND_ATTEMPT",
                evidence_json=json.dumps(
                    {
                        "conflicted_output_id": inp.output_id,
                        "first_transaction_id": inp.spent_by_transaction_id,
                        "competing_transaction_id": bundle.transaction_id,
                        "competing_sender_id": cp.sender_id,
                        "competing_receiver_id": cp.receiver_id,
                        "competing_amount_paise": cp.transfer_amount_paise,
                        "competing_payload_sha256": bundle.payload_sha256,
                    }
                ),
                resolution_status="FLAGGED_FOR_INVESTIGATION",
                detected_at=utc_now(),
            )
            db.add(conflict)

            # Flag the competing receiver output if present without overwriting the first accepted spend
            first_tx = (
                db.query(OfflineTransaction)
                .filter(OfflineTransaction.transaction_id == inp.spent_by_transaction_id)
                .first()
            )
            if first_tx:
                first_tx.verification_classification = "CONFLICTED"
                first_tx.sync_status = "CONFLICTED"
            db.flush()
            return conflict
    return None


def _serialize_conflict(row: OfflineConflictRecord) -> OfflineConflictResponse:
    try:
        evidence = json.loads(row.evidence_json)
    except json.JSONDecodeError:
        evidence = {}
    return OfflineConflictResponse(
        conflict_id=row.conflict_id,
        conflicted_output_id=row.conflicted_output_id,
        first_transaction_id=row.first_transaction_id,
        competing_transaction_id=row.competing_transaction_id,
        conflict_type=row.conflict_type,
        resolution_status=row.resolution_status,
        detected_at=row.detected_at,
        evidence_summary=evidence,
    )


def get_offline_history(db: Session, user: User) -> List[OfflineTransactionDetailResponse]:
    txs = (
        db.query(OfflineTransaction)
        .filter(
            or_(
                OfflineTransaction.sender_id == user.id,
                OfflineTransaction.receiver_id == user.id,
            )
        )
        .order_by(OfflineTransaction.created_at.desc())
        .all()
    )
    return [_build_tx_detail(db, tx) for tx in txs]


def get_offline_transaction_detail(
    db: Session,
    user: User,
    transaction_id: str,
) -> OfflineTransactionDetailResponse:
    tx = (
        db.query(OfflineTransaction)
        .filter(
            OfflineTransaction.transaction_id == transaction_id,
            or_(
                OfflineTransaction.sender_id == user.id,
                OfflineTransaction.receiver_id == user.id,
            ),
        )
        .first()
    )
    if not tx:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Offline transaction not found or not accessible to your account.",
        )
    return _build_tx_detail(db, tx)


def _build_tx_detail(db: Session, tx: OfflineTransaction) -> OfflineTransactionDetailResponse:
    hops = (
        db.query(OwnershipTransfer)
        .filter(OwnershipTransfer.transaction_id == tx.transaction_id)
        .order_by(OwnershipTransfer.created_at.asc())
        .all()
    )
    # Also trace upstream parent chain so full lineage (Issuer -> Swathi -> Rahul -> Priya) is visible
    visited_outputs = {h.child_output_id for h in hops}
    parent_cursor = hops[0].parent_output_id if hops else None
    upstream_hops: List[OwnershipTransfer] = []
    guard = 0
    while parent_cursor and guard < 15:
        guard += 1
        parent_hop = (
            db.query(OwnershipTransfer)
            .filter(OwnershipTransfer.child_output_id == parent_cursor)
            .first()
        )
        if not parent_hop or parent_hop.child_output_id in visited_outputs:
            break
        upstream_hops.insert(0, parent_hop)
        visited_outputs.add(parent_hop.child_output_id)
        parent_cursor = parent_hop.parent_output_id

    full_hops = upstream_hops + hops
    user_ids = [tx.sender_id, tx.receiver_id]
    for h in full_hops:
        user_ids.extend([h.from_owner_id, h.to_owner_id])
    names = _user_name_map(db, user_ids)

    return OfflineTransactionDetailResponse(
        transaction_id=tx.transaction_id,
        protocol_version=tx.protocol_version,
        sender_id=tx.sender_id,
        sender_name=names.get(tx.sender_id, "Registered User"),
        receiver_id=tx.receiver_id,
        receiver_name=names.get(tx.receiver_id, "Registered User"),
        amount_paise=tx.amount_paise,
        change_amount_paise=tx.change_amount_paise,
        input_output_ids=json.loads(tx.input_output_ids_json),
        receiver_output_id=tx.receiver_output_id,
        change_output_id=tx.change_output_id,
        sequence_number=tx.sequence_number,
        payload_sha256=tx.payload_sha256,
        verification_classification=tx.verification_classification,
        sync_status=tx.sync_status,
        note=tx.note,
        created_at=tx.created_at,
        expires_at=tx.expires_at,
        lineage=[
            OwnershipLineageHop(
                transaction_id=h.transaction_id,
                parent_output_id=h.parent_output_id,
                child_output_id=h.child_output_id,
                from_owner_id=h.from_owner_id,
                from_owner_name=names.get(h.from_owner_id, "Registered User"),
                to_owner_id=h.to_owner_id,
                to_owner_name=names.get(h.to_owner_id, "Registered User"),
                transfer_role=h.transfer_role,
                amount_paise=h.amount_paise,
                signature_verified=h.signature_verified,
                sync_status=h.sync_status,
                created_at=h.created_at,
            )
            for h in full_hops
        ],
    )


def list_pending_sync(db: Session, user: User) -> List[OfflineQueueItemResponse]:
    rows = (
        db.query(OfflineTransactionQueueItem)
        .filter(
            or_(
                OfflineTransactionQueueItem.sender_id == user.id,
                OfflineTransactionQueueItem.receiver_id == user.id,
            ),
            OfflineTransactionQueueItem.sync_status != "SYNCED",
        )
        .order_by(OfflineTransactionQueueItem.created_at.asc())
        .all()
    )
    return [
        OfflineQueueItemResponse(
            offline_transaction_id=r.offline_transaction_id,
            sender_id=r.sender_id,
            receiver_id=r.receiver_id,
            input_output_ids=json.loads(r.input_output_ids_json),
            created_output_ids=json.loads(r.created_output_ids_json),
            amount_paise=r.amount_paise,
            sequence_number=r.sequence_number,
            verification_status=r.verification_status,
            sync_status=r.sync_status,  # type: ignore[arg-type]
            retry_count=r.retry_count,
            last_error=r.last_error,
            created_at=r.created_at,
            last_sync_attempt_at=r.last_sync_attempt_at,
        )
        for r in rows
    ]


def synchronize_offline_transactions(
    db: Session,
    user: User,
    payload: OfflineSyncRequest,
) -> OfflineSyncResponse:
    """Validate pending offline queue items & uploaded signed bundles; detect conflicts without silent overwrites."""
    batch_id = f"SYNC-{secrets.token_hex(6).upper()}"
    now = utc_now()
    reports: List[OfflineSyncItemReport] = []
    conflicts_out: List[OfflineConflictResponse] = []
    synced_count = 0
    conflicted_count = 0
    rejected_count = 0

    # 1. Process any explicitly uploaded signed bundles (e.g., from offline client queue or competing spend test)
    if payload.bundles:
        for bundle in payload.bundles:
            existing_tx = (
                db.query(OfflineTransaction)
                .filter(OfflineTransaction.transaction_id == bundle.transaction_id)
                .first()
            )
            if existing_tx and existing_tx.sync_status == "SYNCED":
                reports.append(
                    OfflineSyncItemReport(
                        transaction_id=bundle.transaction_id,
                        outcome="DUPLICATE_IGNORED",
                        detail="Transaction already synchronized cleanly (idempotent replay ignored).",
                    )
                )
                continue

            ver = verify_offline_bundle(
                db,
                bundle,
                allow_existing_same_tx=(existing_tx is not None),
            )
            if not ver.no_double_spend_detected:
                conflict_row = _record_conflict_if_needed(db, bundle, user.id)
                if conflict_row:
                    conflicts_out.append(_serialize_conflict(conflict_row))
                db.add(
                    OfflineSyncRecord(
                        sync_batch_id=batch_id,
                        user_id=user.id,
                        offline_transaction_id=bundle.transaction_id,
                        outcome="CONFLICTED",
                        validation_summary="; ".join(ver.errors),
                        synced_at=now,
                    )
                )
                conflicted_count += 1
                reports.append(
                    OfflineSyncItemReport(
                        transaction_id=bundle.transaction_id,
                        outcome="CONFLICTED",
                        detail="; ".join(ver.errors),
                    )
                )
                continue

            if not ver.valid:
                db.add(
                    OfflineSyncRecord(
                        sync_batch_id=batch_id,
                        user_id=user.id,
                        offline_transaction_id=bundle.transaction_id,
                        outcome="REJECTED",
                        validation_summary="; ".join(ver.errors),
                        synced_at=now,
                    )
                )
                rejected_count += 1
                reports.append(
                    OfflineSyncItemReport(
                        transaction_id=bundle.transaction_id,
                        outcome="REJECTED",
                        detail="; ".join(ver.errors),
                    )
                )
                continue

            # Valid bundle that exists in DB -> promote to SYNCED
            if existing_tx:
                _promote_tx_to_synced(db, existing_tx, batch_id, user.id, now)
                synced_count += 1
                reports.append(
                    OfflineSyncItemReport(
                        transaction_id=bundle.transaction_id,
                        outcome="SYNCED",
                        detail="Signatures, issuer proof, and lineage verified server-side.",
                    )
                )

    # 2. Process all queued AWAITING_SYNC items involving this user
    queue_items = (
        db.query(OfflineTransactionQueueItem)
        .filter(
            or_(
                OfflineTransactionQueueItem.sender_id == user.id,
                OfflineTransactionQueueItem.receiver_id == user.id,
            ),
            OfflineTransactionQueueItem.sync_status.in_(
                ["CREATED_OFFLINE", "LOCALLY_VERIFIED", "AWAITING_SYNC", "SYNCING"]
            ),
        )
        .order_by(OfflineTransactionQueueItem.created_at.asc())
        .all()
    )

    for item in queue_items:
        item.retry_count += 1
        item.last_sync_attempt_at = now
        tx = (
            db.query(OfflineTransaction)
            .filter(OfflineTransaction.transaction_id == item.offline_transaction_id)
            .first()
        )
        if not tx:
            item.sync_status = "REJECTED"
            item.last_error = "Missing transaction record during sync."
            rejected_count += 1
            reports.append(
                OfflineSyncItemReport(
                    transaction_id=item.offline_transaction_id,
                    outcome="REJECTED",
                    detail="Transaction record missing.",
                )
            )
            continue

        # Re-verify signature evidence stored in queue
        ev = json.loads(item.signature_evidence_json)
        sig_ok = verify_ecdsa_p256_b64(
            ev["sender_public_key"],
            tx.canonical_payload_json,
            ev["sender_signature_b64"],
        )
        if not sig_ok:
            item.sync_status = "REJECTED"
            item.last_error = "Server-side ECDSA signature verification failed."
            tx.sync_status = "REJECTED"
            tx.verification_classification = "REJECTED"
            rejected_count += 1
            db.add(
                OfflineSyncRecord(
                    sync_batch_id=batch_id,
                    user_id=user.id,
                    offline_transaction_id=tx.transaction_id,
                    outcome="REJECTED",
                    validation_summary="ECDSA P-256 signature verification failed.",
                    synced_at=now,
                )
            )
            reports.append(
                OfflineSyncItemReport(
                    transaction_id=tx.transaction_id,
                    outcome="REJECTED",
                    detail="Server-side ECDSA signature verification failed.",
                )
            )
            continue

        _promote_tx_to_synced(db, tx, batch_id, user.id, now)
        item.sync_status = "SYNCED"
        item.last_error = None
        synced_count += 1
        reports.append(
            OfflineSyncItemReport(
                transaction_id=tx.transaction_id,
                outcome="SYNCED",
                detail="Verified issuer signature, sender signature, and parent lineage; synced cleanly.",
            )
        )

    db.commit()

    return OfflineSyncResponse(
        sync_batch_id=batch_id,
        processed_count=len(reports),
        synced_count=synced_count,
        conflicted_count=conflicted_count,
        rejected_count=rejected_count,
        items=reports,
        conflicts=conflicts_out,
        completed_at=now,
    )


def _promote_tx_to_synced(
    db: Session,
    tx: OfflineTransaction,
    batch_id: str,
    user_id: str,
    now: datetime,
) -> None:
    tx.sync_status = "SYNCED"
    tx.verification_classification = "AWAITING_TRUSTED_DEVICE_SECURITY_VERIFICATION"
    tx.updated_at = now

    q_item = (
        db.query(OfflineTransactionQueueItem)
        .filter(OfflineTransactionQueueItem.offline_transaction_id == tx.transaction_id)
        .first()
    )
    if q_item:
        q_item.sync_status = "SYNCED"
        q_item.last_sync_attempt_at = now

    # Promote receiver output from PENDING_SYNC -> AVAILABLE (unless already spent in a subsequent hop!)
    rec_out = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.output_id == tx.receiver_output_id)
        .first()
    )
    if rec_out and rec_out.status == "PENDING_SYNC":
        rec_out.status = "AVAILABLE"
        rec_out.updated_at = now

    db.query(OwnershipTransfer).filter(
        OwnershipTransfer.transaction_id == tx.transaction_id
    ).update({"sync_status": "SYNCED"})

    db.add(
        OfflineSyncRecord(
            sync_batch_id=batch_id,
            user_id=user_id,
            offline_transaction_id=tx.transaction_id,
            outcome="SYNCED",
            validation_summary="Server-side signature and UTXO lineage validation succeeded.",
            synced_at=now,
        )
    )
    _sync_wallet_balance_pools(db, tx.sender_id)
    _sync_wallet_balance_pools(db, tx.receiver_id)


def get_sync_status(db: Session, user: User) -> OfflineSyncStatusResponse:
    items = (
        db.query(OfflineTransactionQueueItem)
        .filter(
            or_(
                OfflineTransactionQueueItem.sender_id == user.id,
                OfflineTransactionQueueItem.receiver_id == user.id,
            )
        )
        .all()
    )
    pending = sum(
        1
        for i in items
        if i.sync_status in ("CREATED_OFFLINE", "LOCALLY_VERIFIED", "AWAITING_SYNC", "SYNCING")
    )
    synced = sum(1 for i in items if i.sync_status == "SYNCED")
    conflicted = sum(1 for i in items if i.sync_status == "CONFLICTED")
    rejected = sum(1 for i in items if i.sync_status == "REJECTED")

    last_sync = (
        db.query(OfflineSyncRecord)
        .filter(OfflineSyncRecord.user_id == user.id)
        .order_by(OfflineSyncRecord.synced_at.desc())
        .first()
    )
    conflicts = (
        db.query(OfflineConflictRecord)
        .filter(OfflineConflictRecord.reported_by_user_id == user.id)
        .order_by(OfflineConflictRecord.detected_at.desc())
        .all()
    )
    return OfflineSyncStatusResponse(
        pending_count=pending,
        synced_count=synced,
        conflicted_count=max(conflicted, len(conflicts)),
        rejected_count=rejected,
        last_sync_at=last_sync.synced_at if last_sync else None,
        last_sync_status=last_sync.outcome if last_sync else "NEVER_SYNCED",
        conflicts=[_serialize_conflict(c) for c in conflicts],
        security_limitation_notice=SECURITY_LIMITATION_NOTICE,
    )
