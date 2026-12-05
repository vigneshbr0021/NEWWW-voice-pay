"""Stage 12 Blockchain Transaction Lifecycle, Idempotent Anchoring & Sync Service.

Enforces the 9-state lifecycle:
- LOCAL_ONLY
- LOCALLY_VERIFIED
- AWAITING_SYNC
- READY_FOR_SUBMISSION
- SUBMITTED
- PENDING_CONFIRMATION
- CONFIRMED
- REJECTED
- FAILED

RULES:
- Never bypasses Stage 11 verification.
- Never fabricates blockchain transaction hashes, block numbers, confirmations, or CONFIRMED status.
- Keeps offline transfer status strictly separate from blockchain confirmation status.
- Enforces idempotency on submission (both by transaction_id and optional idempotency_key).
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.blockchain.config import BlockchainConfig, get_blockchain_config
from app.blockchain.contract_service import VoicePayContractService
from app.blockchain.exceptions import (
    BlockchainConfigError,
    BlockchainConnectionError,
    BlockchainDuplicateError,
    BlockchainSubmissionError,
    BlockchainTimeoutError,
    BlockchainVerificationGateError,
)
from app.blockchain.gas_service import BlockchainGasService
from app.blockchain.verification_service import verify_transaction_ready_for_anchoring
from app.blockchain.web3_client import VoicePayWeb3Client
from app.models.blockchain import BlockchainAnchorRecord
from app.models.user import User
from app.security import utc_now

logger = logging.getLogger("voicepay.blockchain.tx")


class BlockchainTransactionService:
    """Orchestrates anchoring, receipt confirmation tracking, and on-chain verification."""

    def __init__(
        self,
        config: Optional[BlockchainConfig] = None,
        web3_client: Optional[VoicePayWeb3Client] = None,
        contract_service: Optional[VoicePayContractService] = None,
        gas_service: Optional[BlockchainGasService] = None,
    ) -> None:
        self._config = config
        self._web3_client = web3_client or VoicePayWeb3Client(config=config)
        self._contract_service = contract_service or VoicePayContractService(
            web3_client=self._web3_client, config=config
        )
        self._gas_service = gas_service or BlockchainGasService(
            web3_client=self._web3_client, config=config
        )

    @property
    def config(self) -> BlockchainConfig:
        return self._config if self._config is not None else get_blockchain_config()

    def _serialize_anchor(self, rec: BlockchainAnchorRecord) -> Dict[str, Any]:
        cfg = self.config
        return {
            "id": rec.id,
            "transaction_id": rec.transaction_id,
            "transaction_category": rec.transaction_category,
            "canonical_transaction_hash": rec.canonical_transaction_hash,
            "tx_id_hash_bytes32": rec.tx_id_hash_bytes32,
            "payload_commitment_bytes32": rec.payload_commitment_bytes32,
            "sender_wallet_ref_hash": rec.sender_wallet_ref_hash,
            "receiver_wallet_ref_hash": rec.receiver_wallet_ref_hash,
            "blockchain_tx_hash": rec.blockchain_tx_hash,
            "network_name": rec.network_name,
            "chain_id": rec.chain_id,
            "contract_address": rec.contract_address,
            "block_number": rec.block_number,
            "block_timestamp": rec.block_timestamp,
            "confirmation_count": rec.confirmation_count,
            "confirmations_required": rec.confirmations_required,
            "gas_used": rec.gas_used,
            "gas_price_wei": rec.gas_price_wei,
            "actual_fee_wei": rec.actual_fee_wei,
            "actual_fee_native": rec.actual_fee_native,
            "native_symbol": rec.native_symbol,
            "blockchain_status": rec.blockchain_status,
            "verification_status": rec.verification_status,
            "last_sync_status": rec.last_sync_status,
            "error_message": rec.error_message,
            "explorer_url": cfg.build_explorer_tx_url(rec.blockchain_tx_hash),
            "submitted_at": rec.submitted_at,
            "confirmed_at": rec.confirmed_at,
            "created_at": rec.created_at,
            "updated_at": rec.updated_at,
        }

    def anchor_transaction(
        self,
        db: Session,
        user: User,
        *,
        transaction_id: str,
        idempotency_key: Optional[str] = None,
        wait_for_confirmation: bool = True,
    ) -> Tuple[Dict[str, Any], bool, List[str]]:
        """Verify via Stage 11 gate, create commitment, anchor on-chain, and persist real receipt."""
        clean_tx_id = transaction_id.strip()
        clean_idem = idempotency_key.strip() if idempotency_key else None

        # 1. Idempotency replay check by idempotency_key
        if clean_idem:
            by_idem = (
                db.query(BlockchainAnchorRecord)
                .filter(BlockchainAnchorRecord.idempotency_key == clean_idem)
                .first()
            )
            if by_idem is not None:
                if user.id not in {
                    by_idem.initiated_by_user_id,
                    by_idem.sender_user_id,
                    by_idem.receiver_user_id,
                }:
                    raise BlockchainVerificationGateError(
                        "Unauthorized access to existing anchor record."
                    )
                return (
                    self._serialize_anchor(by_idem),
                    True,
                    ["Idempotent replay returned existing blockchain anchor record."],
                )

        # 2. Check for existing submission on this transaction_id
        existing = (
            db.query(BlockchainAnchorRecord)
            .filter(BlockchainAnchorRecord.transaction_id == clean_tx_id)
            .first()
        )
        if existing is not None:
            if user.id not in {
                existing.initiated_by_user_id,
                existing.sender_user_id,
                existing.receiver_user_id,
            }:
                raise BlockchainVerificationGateError(
                    "Unauthorized access to existing anchor record."
                )
            if existing.blockchain_status in {
                "SUBMITTED",
                "PENDING_CONFIRMATION",
                "CONFIRMED",
            }:
                raise BlockchainDuplicateError(
                    f"Transaction {clean_tx_id} has already been submitted to blockchain "
                    f"(status={existing.blockchain_status}, tx_hash={existing.blockchain_tx_hash})."
                )

        # 3. MANDATORY STAGE 11 CRYPTOGRAPHIC & OWNERSHIP VERIFICATION GATE
        candidate = verify_transaction_ready_for_anchoring(db, user, clean_tx_id)
        verification_checks = list(candidate.checks)

        # 4. Prepare PII-free bytes32 commitment
        commitment = self._contract_service.build_commitment(
            transaction_id=candidate.transaction_id,
            canonical_transaction_hash=candidate.canonical_transaction_hash,
            sender_wallet_ref=candidate.sender_wallet_ref,
            receiver_wallet_ref=candidate.receiver_wallet_ref,
            category_name=candidate.category_name,
        )

        cfg = self.config

        # Upsert anchor record in READY_FOR_SUBMISSION before RPC call
        if existing is None:
            anchor = BlockchainAnchorRecord(
                transaction_id=candidate.transaction_id,
                initiated_by_user_id=user.id,
                sender_user_id=candidate.sender_user_id,
                receiver_user_id=candidate.receiver_user_id,
                transaction_category=candidate.category_name,
                canonical_transaction_hash=commitment.canonical_transaction_hash,
                tx_id_hash_bytes32=commitment.tx_id_hash_hex,
                payload_commitment_bytes32=commitment.payload_commitment_hex,
                sender_wallet_ref_hash=commitment.sender_wallet_ref_hex,
                receiver_wallet_ref_hash=commitment.receiver_wallet_ref_hex,
                network_name=cfg.network_name if cfg.is_rpc_configured else None,
                chain_id=cfg.chain_id if cfg.is_rpc_configured else None,
                contract_address=cfg.contract_address,
                confirmations_required=cfg.confirmations_required,
                native_symbol=cfg.native_symbol,
                blockchain_status="READY_FOR_SUBMISSION",
                verification_status="STAGE11_VERIFIED",
                last_sync_status="READY_FOR_SUBMISSION",
                idempotency_key=clean_idem,
            )
            db.add(anchor)
            try:
                db.commit()
            except IntegrityError as exc:
                db.rollback()
                raise BlockchainDuplicateError(
                    f"Transaction {clean_tx_id} already has a blockchain anchor record."
                ) from exc
            db.refresh(anchor)
        else:
            anchor = existing
            anchor.blockchain_status = "READY_FOR_SUBMISSION"
            anchor.verification_status = "STAGE11_VERIFIED"
            anchor.last_sync_status = "RETRYING_SUBMISSION"
            anchor.error_message = None
            anchor.network_name = cfg.network_name if cfg.is_rpc_configured else None
            anchor.chain_id = cfg.chain_id if cfg.is_rpc_configured else None
            anchor.contract_address = cfg.contract_address
            anchor.confirmations_required = cfg.confirmations_required
            if clean_idem and not anchor.idempotency_key:
                anchor.idempotency_key = clean_idem
            db.commit()
            db.refresh(anchor)

        # 5. Submit to configured EVM network (NEVER fabricates hash/block/status on failure!)
        try:
            receipt_result = self._contract_service.submit_commitment(
                commitment,
                wait_for_receipt=wait_for_confirmation,
            )
        except BlockchainDuplicateError as exc:
            anchor.blockchain_status = "REJECTED"
            anchor.verification_status = "DUPLICATE_REJECTED"
            anchor.last_sync_status = "DUPLICATE_ON_CHAIN"
            anchor.error_message = str(exc)
            db.commit()
            raise
        except (
            BlockchainConfigError,
            BlockchainTimeoutError,
            BlockchainConnectionError,
            BlockchainSubmissionError,
        ) as exc:
            anchor.blockchain_status = "FAILED"
            anchor.last_sync_status = "RPC_SUBMISSION_FAILED"
            anchor.error_message = str(exc)[:500]
            db.commit()
            raise

        # 6. Persist REAL returned transaction hash and receipt details
        now = utc_now()
        anchor.blockchain_tx_hash = receipt_result.blockchain_tx_hash
        anchor.submitted_at = anchor.submitted_at or now
        anchor.block_number = receipt_result.block_number
        anchor.block_timestamp = receipt_result.block_timestamp
        anchor.confirmation_count = receipt_result.confirmation_count
        anchor.gas_used = receipt_result.gas_used
        anchor.gas_price_wei = receipt_result.gas_price_wei
        anchor.actual_fee_wei = receipt_result.actual_fee_wei
        anchor.actual_fee_native = receipt_result.actual_fee_native
        anchor.error_message = None

        if receipt_result.block_number is None:
            anchor.blockchain_status = "SUBMITTED"
            anchor.last_sync_status = "SUBMITTED_AWAITING_RECEIPT"
        elif not receipt_result.tx_succeeded:
            anchor.blockchain_status = "FAILED"
            anchor.verification_status = "FAILED"
            anchor.last_sync_status = "ONCHAIN_EXECUTION_REVERTED"
            anchor.error_message = "EVM transaction reverted during execution."
        elif receipt_result.confirmation_count >= anchor.confirmations_required:
            # Verify commitment directly against contract view before marking CONFIRMED
            onchain_check = self._contract_service.verify_commitment_on_chain(
                tx_id_hash_bytes=commitment.tx_id_hash_bytes,
                payload_commitment_bytes=commitment.payload_commitment_bytes,
            )
            if onchain_check.on_chain_verified:
                anchor.blockchain_status = "CONFIRMED"
                anchor.verification_status = "ONCHAIN_VERIFIED"
                anchor.last_sync_status = "CONFIRMED_AND_VERIFIED"
                anchor.confirmed_at = now
                verification_checks.append(
                    f"Verified on-chain in block #{receipt_result.block_number} "
                    f"({receipt_result.confirmation_count} confirmation(s))."
                )
            else:
                anchor.blockchain_status = "PENDING_CONFIRMATION"
                anchor.verification_status = "MISMATCH"
                anchor.last_sync_status = "CONTRACT_STATE_MISMATCH"
        else:
            anchor.blockchain_status = "PENDING_CONFIRMATION"
            anchor.last_sync_status = (
                f"CONFIRMING ({receipt_result.confirmation_count}/{anchor.confirmations_required})"
            )

        db.commit()
        db.refresh(anchor)
        return self._serialize_anchor(anchor), False, verification_checks

    def get_transaction_anchor(
        self,
        db: Session,
        user: User,
        transaction_id: str,
    ) -> Optional[Dict[str, Any]]:
        rec = (
            db.query(BlockchainAnchorRecord)
            .filter(
                BlockchainAnchorRecord.transaction_id == transaction_id.strip(),
                or_(
                    BlockchainAnchorRecord.initiated_by_user_id == user.id,
                    BlockchainAnchorRecord.sender_user_id == user.id,
                    BlockchainAnchorRecord.receiver_user_id == user.id,
                ),
            )
            .first()
        )
        return self._serialize_anchor(rec) if rec else None

    def verify_anchored_transaction(
        self,
        db: Session,
        user: User,
        transaction_id: str,
    ) -> Dict[str, Any]:
        """Refresh receipt & verify commitment directly against live VoicePayRegistry state."""
        rec = (
            db.query(BlockchainAnchorRecord)
            .filter(
                BlockchainAnchorRecord.transaction_id == transaction_id.strip(),
                or_(
                    BlockchainAnchorRecord.initiated_by_user_id == user.id,
                    BlockchainAnchorRecord.sender_user_id == user.id,
                    BlockchainAnchorRecord.receiver_user_id == user.id,
                ),
            )
            .first()
        )
        if rec is None:
            return {
                "transaction_id": transaction_id.strip(),
                "found": False,
                "on_chain_verified": False,
                "blockchain_status": "LOCAL_ONLY",
                "verification_status": "UNVERIFIED",
                "contract_status": "NONE",
                "confirmation_count": 0,
                "confirmations_required": self.config.confirmations_required,
                "record": None,
                "message": (
                    "No blockchain anchor record exists for this transaction. "
                    "Offline transfers remain usable locally via Stage 11 verification without on-chain confirmation."
                ),
            }

        tx_id_bytes = bytes.fromhex(rec.tx_id_hash_bytes32.removeprefix("0x"))
        payload_bytes = bytes.fromhex(rec.payload_commitment_bytes32.removeprefix("0x"))

        # Refresh receipt if tx hash exists and block/confirmations are not yet finalized
        if rec.blockchain_tx_hash and rec.blockchain_status in {
            "SUBMITTED",
            "PENDING_CONFIRMATION",
            "CONFIRMED",
        }:
            try:
                receipt = self._contract_service.fetch_or_wait_receipt(
                    tx_hash_hex=rec.blockchain_tx_hash,
                    wait=False,
                )
                rec.block_number = receipt.block_number
                rec.block_timestamp = receipt.block_timestamp
                rec.confirmation_count = receipt.confirmation_count
                rec.gas_used = receipt.gas_used
                rec.gas_price_wei = receipt.gas_price_wei
                rec.actual_fee_wei = receipt.actual_fee_wei
                rec.actual_fee_native = receipt.actual_fee_native
            except Exception:
                # Proceed to contract read or report RPC failure cleanly below
                pass

        onchain = self._contract_service.verify_commitment_on_chain(
            tx_id_hash_bytes=tx_id_bytes,
            payload_commitment_bytes=payload_bytes,
        )

        rec.confirmation_count = max(rec.confirmation_count, onchain.confirmation_count)
        if onchain.contract_block_number and rec.block_number is None:
            rec.block_number = onchain.contract_block_number
        if onchain.registered_at and rec.block_timestamp is None:
            rec.block_timestamp = onchain.registered_at

        if onchain.on_chain_verified and rec.confirmation_count >= rec.confirmations_required:
            rec.blockchain_status = "CONFIRMED"
            rec.verification_status = "ONCHAIN_VERIFIED"
            rec.last_sync_status = "VERIFIED_ON_CHAIN"
            rec.confirmed_at = rec.confirmed_at or utc_now()
            rec.error_message = None
            msg = (
                f"Commitment independently verified on {rec.network_name or self.config.network_name} "
                f"(block #{rec.block_number}, {rec.confirmation_count} confirmation(s))."
            )
        elif onchain.contract_status == "DISPUTED":
            rec.blockchain_status = "REJECTED"
            rec.verification_status = "DISPUTED"
            rec.last_sync_status = "DISPUTED_ON_CHAIN"
            msg = "On-chain commitment is flagged DISPUTED on VoicePayRegistry."
        elif onchain.is_registered and rec.confirmation_count < rec.confirmations_required:
            rec.blockchain_status = "PENDING_CONFIRMATION"
            rec.last_sync_status = (
                f"CONFIRMING ({rec.confirmation_count}/{rec.confirmations_required})"
            )
            msg = (
                f"Transaction is registered on-chain with {rec.confirmation_count}/"
                f"{rec.confirmations_required} confirmations."
            )
        else:
            rec.verification_status = "MISMATCH" if onchain.is_registered else "UNVERIFIED"
            rec.last_sync_status = "NOT_FOUND_ON_CHAIN"
            msg = "Commitment was not verified as CONFIRMED on VoicePayRegistry."

        db.commit()
        db.refresh(rec)
        return {
            "transaction_id": rec.transaction_id,
            "found": True,
            "on_chain_verified": onchain.on_chain_verified,
            "blockchain_status": rec.blockchain_status,
            "verification_status": rec.verification_status,
            "contract_status": onchain.contract_status,
            "confirmation_count": rec.confirmation_count,
            "confirmations_required": rec.confirmations_required,
            "record": self._serialize_anchor(rec),
            "message": msg,
        }

    def list_history_for_user(
        self,
        db: Session,
        user: User,
        *,
        status_filter: Optional[str] = None,
        limit: int = 50,
    ) -> Dict[str, Any]:
        query = db.query(BlockchainAnchorRecord).filter(
            or_(
                BlockchainAnchorRecord.initiated_by_user_id == user.id,
                BlockchainAnchorRecord.sender_user_id == user.id,
                BlockchainAnchorRecord.receiver_user_id == user.id,
            )
        )
        all_rows = query.order_by(BlockchainAnchorRecord.created_at.desc()).all()

        submitted_count = sum(
            1
            for r in all_rows
            if r.blockchain_status in {"SUBMITTED", "PENDING_CONFIRMATION", "CONFIRMED"}
        )
        confirmed_count = sum(1 for r in all_rows if r.blockchain_status == "CONFIRMED")
        pending_count = sum(
            1
            for r in all_rows
            if r.blockchain_status
            in {"AWAITING_SYNC", "READY_FOR_SUBMISSION", "SUBMITTED", "PENDING_CONFIRMATION"}
        )
        failed_or_rejected_count = sum(
            1 for r in all_rows if r.blockchain_status in {"FAILED", "REJECTED"}
        )

        filtered = (
            [r for r in all_rows if r.blockchain_status == status_filter.strip().upper()]
            if status_filter
            else all_rows
        )
        return {
            "summary": {
                "total_records": len(all_rows),
                "submitted_count": submitted_count,
                "confirmed_count": confirmed_count,
                "pending_confirmation_count": pending_count,
                "failed_or_rejected_count": failed_or_rejected_count,
            },
            "records": [self._serialize_anchor(r) for r in filtered[: max(1, min(limit, 200))]],
        }
