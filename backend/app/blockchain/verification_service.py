"""Stage 11 -> Stage 12 Mandatory Cryptographic Verification Gate & On-Chain Verifier.

SECURITY INVARIANT:
NO transaction commitment may ever be submitted to the blockchain unless it passes
full Stage 11 cryptographic, ownership lineage, value conservation, and conflict checks.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import List, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.blockchain.exceptions import BlockchainVerificationGateError
from app.models.crypto_security import CryptographicKey, TransactionHashRecord
from app.models.offline import (
    DeviceKeyReference,
    DigitalValueOutput,
    OfflineConflictRecord,
    OfflineTransaction,
    TransactionSignature,
)
from app.models.transaction import TransactionRecord
from app.models.user import User
from app.services.stage11_crypto import (
    canonicalize_payload,
    compute_canonical_transaction_hash,
    sha256_hex,
    verify_signature_versioned,
)
from app.services.stage11_security_service import verify_output_lineage


@dataclass(frozen=True)
class VerifiedAnchorCandidate:
    transaction_id: str
    category_name: str
    canonical_transaction_hash: str
    sender_user_id: Optional[str]
    receiver_user_id: Optional[str]
    sender_wallet_ref: str
    receiver_wallet_ref: str
    checks: List[str]


def _resolve_public_key_for_signature(
    db: Session,
    sig: TransactionSignature,
) -> Optional[str]:
    stage11_key = (
        db.query(CryptographicKey)
        .filter(CryptographicKey.key_id == sig.key_ref_id)
        .first()
    )
    if stage11_key:
        return stage11_key.public_key_pem

    stage10_key = (
        db.query(DeviceKeyReference)
        .filter(DeviceKeyReference.key_ref_id == sig.key_ref_id)
        .first()
    )
    if stage10_key:
        return stage10_key.public_key_pem_or_jwk
    return None


def verify_transaction_ready_for_anchoring(
    db: Session,
    user: User,
    transaction_id: str,
) -> VerifiedAnchorCandidate:
    """Enforce the complete Stage 11 verification gate before blockchain commitment creation.

    Checks performed for offline transactions:
    1. Transaction exists and caller is an authorized participant (sender or receiver).
    2. Not flagged CONFLICTED or REJECTED; zero double-spend conflict records referencing it.
    3. Canonical payload SHA-256 hash recomputed and matches stored hash.
    4. Sender Ed25519 / ECDSA signature cryptographically verified.
    5. Receiver acknowledgement signature verified if present.
    6. Input/output integer-paise value conservation verified (`sum(inputs) == transfer + change`).
    7. Output ownership lineage verified back to authorized issuer (`verify_output_lineage`).

    Also supports verified online transactions (BANK_TO_WALLET, WALLET_TO_WALLET, WALLET_TO_BANK)
    strictly scoped to the authenticated participant, computing a deterministic PII-free canonical hash.
    """
    clean_tx_id = transaction_id.strip()
    checks: List[str] = []

    off_tx = (
        db.query(OfflineTransaction)
        .filter(OfflineTransaction.transaction_id == clean_tx_id)
        .first()
    )

    if off_tx is not None:
        # 1. Access control — only sender or receiver may anchor
        if user.id not in {off_tx.sender_id, off_tx.receiver_id}:
            raise BlockchainVerificationGateError(
                "Unauthorized: only the sender or receiver of an offline transaction may anchor it."
            )
        checks.append("Caller verified as authorized transaction participant.")

        # 2. Double-spend / conflict / rejection gate
        if off_tx.sync_status in {"CONFLICTED", "REJECTED"}:
            raise BlockchainVerificationGateError(
                f"Cannot anchor transaction {clean_tx_id}: sync status is {off_tx.sync_status}."
            )
        conflict = (
            db.query(OfflineConflictRecord)
            .filter(
                or_(
                    OfflineConflictRecord.first_transaction_id == clean_tx_id,
                    OfflineConflictRecord.competing_transaction_id == clean_tx_id,
                )
            )
            .first()
        )
        if conflict:
            raise BlockchainVerificationGateError(
                f"Cannot anchor transaction {clean_tx_id}: double-spend conflict {conflict.conflict_id} exists."
            )
        checks.append("Zero double-spend conflicts confirmed.")

        # 3. Canonical SHA-256 hash integrity
        try:
            canonical_obj = json.loads(off_tx.canonical_payload_json)
            canonical_str = canonicalize_payload(canonical_obj)
            computed_hash = sha256_hex(canonical_str)
        except Exception as exc:
            raise BlockchainVerificationGateError(
                "Stored canonical payload is malformed and failed SHA-256 verification."
            ) from exc

        if computed_hash != off_tx.payload_sha256:
            raise BlockchainVerificationGateError(
                "Canonical SHA-256 hash mismatch — transaction payload integrity check failed."
            )
        checks.append("Canonical SHA-256 transaction hash verified.")

        # 4. Sender digital signature verification (Stage 11 Ed25519 or Stage 10 ECDSA P-256)
        sender_sig = (
            db.query(TransactionSignature)
            .filter(
                TransactionSignature.transaction_id == clean_tx_id,
                TransactionSignature.signer_role == "SENDER",
            )
            .first()
        )
        if not sender_sig:
            raise BlockchainVerificationGateError(
                f"Missing sender cryptographic signature for transaction {clean_tx_id}."
            )
        sender_pub = _resolve_public_key_for_signature(db, sender_sig)
        if not sender_pub:
            raise BlockchainVerificationGateError(
                f"Sender public key {sender_sig.key_ref_id} could not be resolved for verification."
            )
        sig_ok = verify_signature_versioned(
            algorithm=sender_sig.algorithm,
            public_key_material=sender_pub,
            canonical_json=canonical_str,
            signature_b64=sender_sig.signature_b64,
        )
        if not sig_ok:
            raise BlockchainVerificationGateError(
                f"Sender {sender_sig.algorithm} digital signature verification FAILED."
            )
        checks.append(f"Sender {sender_sig.algorithm} cryptographic signature verified.")

        # 5. Receiver acknowledgement signature verification when present
        receiver_ack = (
            db.query(TransactionSignature)
            .filter(
                TransactionSignature.transaction_id == clean_tx_id,
                TransactionSignature.signer_role == "RECEIVER_ACK",
            )
            .first()
        )
        if receiver_ack is not None:
            recv_pub = _resolve_public_key_for_signature(db, receiver_ack)
            if not recv_pub:
                raise BlockchainVerificationGateError(
                    "Receiver acknowledgement public key could not be resolved."
                )
            ack_canonical = canonicalize_payload(
                {
                    "acknowledgement": "RECEIVER_VERIFIED_AND_ACCEPTED",
                    "payload_sha256": off_tx.payload_sha256,
                    "receiver_id": off_tx.receiver_id,
                    "transaction_id": clean_tx_id,
                }
            )
            ack_ok = verify_signature_versioned(
                algorithm=receiver_ack.algorithm,
                public_key_material=recv_pub,
                canonical_json=ack_canonical,
                signature_b64=receiver_ack.signature_b64,
            )
            if not ack_ok:
                raise BlockchainVerificationGateError(
                    "Receiver acknowledgement signature verification FAILED."
                )
            checks.append("Receiver acknowledgement signature verified.")

        # 6. Value conservation check across inputs and outputs
        input_ids: List[str] = json.loads(off_tx.input_output_ids_json)
        input_rows = (
            db.query(DigitalValueOutput)
            .filter(DigitalValueOutput.output_id.in_(input_ids))
            .all()
        )
        if len(input_rows) != len(input_ids):
            raise BlockchainVerificationGateError(
                "One or more input digital value outputs are missing from ledger."
            )
        input_sum = sum(r.value_paise for r in input_rows)
        output_sum = off_tx.amount_paise + off_tx.change_amount_paise
        if input_sum != output_sum:
            raise BlockchainVerificationGateError(
                f"Value conservation failed: inputs={input_sum} paise != outputs={output_sum} paise."
            )
        checks.append("Input/output value conservation verified.")

        # 7. Ownership lineage verification via Stage 11 service
        lineage_result = verify_output_lineage(db, off_tx.receiver_output_id)
        if not lineage_result.valid:
            raise BlockchainVerificationGateError(
                "Stage 11 ownership lineage verification failed: "
                + "; ".join(lineage_result.errors)
            )
        checks.append(
            f"Ownership lineage verified across {lineage_result.hop_count} hop(s) back to issuer."
        )

        # Also check Stage 11 TransactionHashRecord consistency if present
        hash_rec = (
            db.query(TransactionHashRecord)
            .filter(TransactionHashRecord.transaction_id == clean_tx_id)
            .first()
        )
        if hash_rec and hash_rec.state in {"CONFLICTED", "REJECTED"}:
            raise BlockchainVerificationGateError(
                f"Stage 11 hash record state is {hash_rec.state}; anchoring blocked."
            )

        return VerifiedAnchorCandidate(
            transaction_id=clean_tx_id,
            category_name="OFFLINE_TRANSFER",
            canonical_transaction_hash=off_tx.payload_sha256,
            sender_user_id=off_tx.sender_id,
            receiver_user_id=off_tx.receiver_id,
            sender_wallet_ref=f"USER:{off_tx.sender_id}",
            receiver_wallet_ref=f"USER:{off_tx.receiver_id}",
            checks=checks,
        )

    # Support anchoring verified Stage 9 online transactions (BANK_TO_WALLET, WALLET_TO_WALLET, WALLET_TO_BANK)
    online_tx = (
        db.query(TransactionRecord)
        .filter(TransactionRecord.transaction_id == clean_tx_id)
        .first()
    )
    if online_tx is None:
        raise BlockchainVerificationGateError(
            f"Transaction {clean_tx_id} was not found in offline or online ledgers."
        )

    if user.id not in {online_tx.sender_user_id, online_tx.receiver_user_id}:
        raise BlockchainVerificationGateError(
            "Unauthorized: you may only anchor transactions belonging to your VoicePay account."
        )

    if online_tx.status != "SUCCESSFUL":
        raise BlockchainVerificationGateError(
            f"Only SUCCESSFUL transactions can be anchored on-chain (current status: {online_tx.status})."
        )

    # Build deterministic PII-free canonical hash for the online transaction
    online_canonical_payload = {
        "amount_paise": online_tx.amount_paise,
        "created_at": online_tx.created_at.isoformat() if online_tx.created_at else "",
        "currency": online_tx.currency,
        "fee_paise": online_tx.fee_paise,
        "receiver_ref": online_tx.receiver_wallet_id or online_tx.receiver_user_id or "BANK",
        "sender_ref": online_tx.sender_wallet_id or online_tx.sender_user_id or "BANK",
        "transaction_id": online_tx.transaction_id,
        "transaction_type": online_tx.transaction_type,
    }
    _, canonical_hash = compute_canonical_transaction_hash(online_canonical_payload)
    checks.extend(
        [
            "Caller verified as authorized transaction participant.",
            f"Online {online_tx.transaction_type} transaction confirmed SUCCESSFUL.",
            "Deterministic PII-free canonical SHA-256 commitment computed.",
        ]
    )

    return VerifiedAnchorCandidate(
        transaction_id=online_tx.transaction_id,
        category_name=online_tx.transaction_type,
        canonical_transaction_hash=canonical_hash,
        sender_user_id=online_tx.sender_user_id,
        receiver_user_id=online_tx.receiver_user_id,
        sender_wallet_ref=online_tx.sender_wallet_id or online_tx.sender_user_id or "BANK_SOURCE",
        receiver_wallet_ref=online_tx.receiver_wallet_id
        or online_tx.receiver_user_id
        or "BANK_DESTINATION",
        checks=checks,
    )
