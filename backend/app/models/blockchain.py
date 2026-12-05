"""Stage 12 Blockchain Anchoring & On-Chain Verification ORM Model.

Added non-destructively via Migration v4 (`004_stage12_blockchain_anchoring`).

SECURITY & DATA INTEGRITY INVARIANTS:
- Never stores private keys, RPC secrets, or PII (names/mobiles/emails/Aadhaar).
- Enforces UNIQUE(transaction_id) and UNIQUE(blockchain_tx_hash) to prevent duplicates.
- Populates blockchain_tx_hash, block_number, block_timestamp, gas_used, and actual_fee
  ONLY from real RPC transaction receipts (never fabricated values).
- Keeps blockchain confirmation status strictly separate from Stage 10/11 offline transfer status.
"""

from __future__ import annotations

import uuid

from sqlalchemy import (
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
)

from app.database import Base
from app.security import utc_now

VALID_BLOCKCHAIN_STATUSES = (
    "LOCAL_ONLY",
    "LOCALLY_VERIFIED",
    "AWAITING_SYNC",
    "READY_FOR_SUBMISSION",
    "SUBMITTED",
    "PENDING_CONFIRMATION",
    "CONFIRMED",
    "REJECTED",
    "FAILED",
)


class BlockchainAnchorRecord(Base):
    """Links a VoicePay transaction to its privacy-preserving on-chain commitment."""

    __tablename__ = "blockchain_anchor_records"
    __table_args__ = (
        CheckConstraint(
            "blockchain_status IN ("
            "'LOCAL_ONLY','LOCALLY_VERIFIED','AWAITING_SYNC','READY_FOR_SUBMISSION',"
            "'SUBMITTED','PENDING_CONFIRMATION','CONFIRMED','REJECTED','FAILED')",
            name="ck_bcar_valid_status",
        ),
        CheckConstraint("confirmation_count >= 0", name="ck_bcar_conf_nonneg"),
        CheckConstraint("confirmations_required >= 1", name="ck_bcar_req_conf_pos"),
        Index("ix_bcar_sender_created", "sender_user_id", "created_at"),
        Index("ix_bcar_receiver_created", "receiver_user_id", "created_at"),
        Index("ix_bcar_status_created", "blockchain_status", "created_at"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    transaction_id = Column(String(64), nullable=False, unique=True, index=True)
    initiated_by_user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    sender_user_id = Column(String(64), nullable=True, index=True)
    receiver_user_id = Column(String(64), nullable=True, index=True)
    transaction_category = Column(
        String(32),
        nullable=False,
        default="OFFLINE_TRANSFER",
    )

    # Canonical Stage 11 SHA-256 hash & privacy-preserving bytes32 on-chain commitments (ZERO PII)
    canonical_transaction_hash = Column(String(64), nullable=False, index=True)
    tx_id_hash_bytes32 = Column(String(66), nullable=False, unique=True, index=True)
    payload_commitment_bytes32 = Column(String(66), nullable=False, index=True)
    sender_wallet_ref_hash = Column(String(66), nullable=False)
    receiver_wallet_ref_hash = Column(String(66), nullable=False)

    # Real blockchain receipt fields — strictly NULL until returned by an EVM node
    blockchain_tx_hash = Column(String(66), nullable=True, unique=True, index=True)
    network_name = Column(String(64), nullable=True)
    chain_id = Column(Integer, nullable=True, index=True)
    contract_address = Column(String(64), nullable=True, index=True)
    block_number = Column(Integer, nullable=True)
    block_timestamp = Column(DateTime(timezone=True), nullable=True)
    confirmation_count = Column(Integer, nullable=False, default=0)
    confirmations_required = Column(Integer, nullable=False, default=1)
    gas_used = Column(Integer, nullable=True)
    gas_price_wei = Column(String(64), nullable=True)
    actual_fee_wei = Column(String(64), nullable=True)
    actual_fee_native = Column(String(64), nullable=True)
    native_symbol = Column(String(16), nullable=False, default="ETH")

    # Separate lifecycle & verification state tracking
    blockchain_status = Column(
        String(32),
        nullable=False,
        default="READY_FOR_SUBMISSION",
        index=True,
    )
    verification_status = Column(
        String(32),
        nullable=False,
        default="STAGE11_VERIFIED",
    )
    last_sync_status = Column(String(64), nullable=False, default="NOT_SUBMITTED")
    idempotency_key = Column(String(128), nullable=True, unique=True, index=True)
    error_message = Column(String(500), nullable=True)

    submitted_at = Column(DateTime(timezone=True), nullable=True)
    confirmed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        onupdate=utc_now,
    )
