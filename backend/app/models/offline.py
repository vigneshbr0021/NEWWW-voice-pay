"""Stage 10 Transferable Offline Digital Money SQLAlchemy ORM models (8 tables).

Tables:
1. digital_value_outputs      - UTXO-inspired individual INR digital value outputs (integer paise)
2. offline_transactions       - Signed offline ownership transfer records
3. ownership_transfers        - Auditable parent -> child output lineage edges
4. transaction_signatures     - Cryptographic signature & canonical digest evidence
5. offline_transaction_queue  - Persistent synchronization queue with retry metadata
6. offline_sync_records       - Server-side synchronization batch/item audit records
7. offline_conflict_records   - Preserved double-spend / competing-spend conflict evidence
8. device_key_references      - Public-key identity references (NEVER stores plaintext private keys)

All monetary values are stored strictly as integer paise (₹1.00 = 100 paise) and
represent simulated development INR value only.
"""

from __future__ import annotations

import uuid

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)

from app.database import Base
from app.security import utc_now


class DeviceKeyReference(Base):
    """Stores public-key identity references for devices/users (NEVER private keys)."""

    __tablename__ = "device_key_references"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    key_ref_id = Column(String(64), nullable=False, unique=True, index=True)
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    device_id = Column(
        String(36),
        ForeignKey("user_devices.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    algorithm = Column(String(32), nullable=False, default="ECDSA_P256_SHA256")
    public_key_pem_or_jwk = Column(Text, nullable=False)
    public_key_fingerprint = Column(String(64), nullable=False, index=True)
    hardware_backed = Column(Boolean, nullable=False, default=False)
    key_storage_notice = Column(
        String(255),
        nullable=False,
        default="Development software key reference only; hardware-backed keystore prepared for Stage 11.",
    )
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    revoked_at = Column(DateTime(timezone=True), nullable=True)


class DigitalValueOutput(Base):
    """UTXO-inspired individual digital value output record."""

    __tablename__ = "digital_value_outputs"
    __table_args__ = (
        CheckConstraint("value_paise > 0", name="ck_dvo_value_positive"),
        CheckConstraint(
            "status IN ('AVAILABLE','RESERVED','SPENT','PENDING_SYNC','CONFLICTED','EXPIRED','REJECTED')",
            name="ck_dvo_valid_status",
        ),
        Index("ix_dvo_owner_status", "current_owner_id", "status"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    output_id = Column(String(64), nullable=False, unique=True, index=True)
    value_paise = Column(Integer, nullable=False)
    currency = Column(String(8), nullable=False, default="INR")
    issuer_id = Column(String(64), nullable=False, index=True)
    current_owner_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    owner_public_key = Column(Text, nullable=True)
    previous_owner_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    parent_output_id = Column(
        String(64),
        ForeignKey("digital_value_outputs.output_id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    creation_transaction_id = Column(String(64), nullable=False, index=True)
    spent_by_transaction_id = Column(String(64), nullable=True, index=True)
    sequence_number = Column(Integer, nullable=False, default=1)
    previous_ownership_ref = Column(String(128), nullable=True)
    public_key_ref = Column(String(64), nullable=False)
    signature_ref = Column(String(64), nullable=False)
    issuer_signature = Column(Text, nullable=False)
    ownership_signature = Column(Text, nullable=True)
    status = Column(String(24), nullable=False, default="AVAILABLE", index=True)
    is_demo_value = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now)


class OfflineTransaction(Base):
    """Signed offline ownership transfer record (supports multi-hop Swathi -> Rahul -> Priya)."""

    __tablename__ = "offline_transactions"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="ck_offtx_amount_positive"),
        CheckConstraint("change_amount_paise >= 0", name="ck_offtx_change_nonneg"),
        CheckConstraint("sequence_number >= 1", name="ck_offtx_seq_positive"),
        UniqueConstraint("sender_id", "sequence_number", name="uq_offtx_sender_seq"),
        Index("ix_offtx_sender_created", "sender_id", "created_at"),
        Index("ix_offtx_receiver_created", "receiver_id", "created_at"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    transaction_id = Column(String(64), nullable=False, unique=True, index=True)
    protocol_version = Column(String(32), nullable=False, default="VPAY-OFFLINE-1.0")
    sender_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    receiver_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    input_output_ids_json = Column(Text, nullable=False)
    receiver_output_id = Column(String(64), nullable=False, index=True)
    change_output_id = Column(String(64), nullable=True, index=True)
    amount_paise = Column(Integer, nullable=False)
    change_amount_paise = Column(Integer, nullable=False, default=0)
    currency = Column(String(8), nullable=False, default="INR")
    sequence_number = Column(Integer, nullable=False)
    receiver_challenge = Column(String(128), nullable=False)
    canonical_payload_json = Column(Text, nullable=False)
    payload_sha256 = Column(String(64), nullable=False, index=True)
    verification_classification = Column(
        String(48),
        nullable=False,
        default="LOCALLY_VALIDATED",
    )
    sync_status = Column(
        String(32),
        nullable=False,
        default="AWAITING_SYNC",
        index=True,
    )
    note = Column(String(160), nullable=True)
    is_demo_transaction = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now)


class OwnershipTransfer(Base):
    """Explicit parent-output -> child-output ownership lineage audit trail."""

    __tablename__ = "ownership_transfers"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="ck_owntx_amount_positive"),
        Index("ix_owntx_parent_child", "parent_output_id", "child_output_id"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    transaction_id = Column(String(64), nullable=False, index=True)
    parent_output_id = Column(
        String(64),
        ForeignKey("digital_value_outputs.output_id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    child_output_id = Column(
        String(64),
        ForeignKey("digital_value_outputs.output_id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    from_owner_id = Column(String(64), nullable=False, index=True)
    to_owner_id = Column(String(64), nullable=False, index=True)
    transfer_role = Column(String(24), nullable=False)  # ISSUANCE | PAYMENT | CHANGE
    amount_paise = Column(Integer, nullable=False)
    signature_verified = Column(Boolean, nullable=False, default=False)
    sync_status = Column(String(32), nullable=False, default="AWAITING_SYNC")
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)


class TransactionSignature(Base):
    """Stores verifiable digital signatures and digests attached to offline transfers."""

    __tablename__ = "transaction_signatures"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    signature_ref_id = Column(String(64), nullable=False, unique=True, index=True)
    transaction_id = Column(String(64), nullable=False, index=True)
    signer_user_id = Column(String(64), nullable=False, index=True)
    signer_role = Column(String(24), nullable=False)  # ISSUER | SENDER | RECEIVER_ACK
    key_ref_id = Column(String(64), nullable=False)
    algorithm = Column(String(32), nullable=False, default="ECDSA_P256_SHA256")
    payload_sha256 = Column(String(64), nullable=False)
    signature_b64 = Column(Text, nullable=False)
    verified = Column(Boolean, nullable=False, default=False)
    verified_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)


class OfflineTransactionQueueItem(Base):
    """Persistent offline synchronization queue per transaction."""

    __tablename__ = "offline_transaction_queue"
    __table_args__ = (
        CheckConstraint(
            "sync_status IN ('CREATED_OFFLINE','LOCALLY_VERIFIED','AWAITING_SYNC','SYNCING','SYNCED','REJECTED','CONFLICTED')",
            name="ck_offq_valid_status",
        ),
        CheckConstraint("retry_count >= 0", name="ck_offq_retry_nonneg"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    offline_transaction_id = Column(String(64), nullable=False, unique=True, index=True)
    sender_id = Column(String(36), nullable=False, index=True)
    receiver_id = Column(String(36), nullable=False, index=True)
    input_output_ids_json = Column(Text, nullable=False)
    created_output_ids_json = Column(Text, nullable=False)
    amount_paise = Column(Integer, nullable=False)
    sequence_number = Column(Integer, nullable=False)
    signature_evidence_json = Column(Text, nullable=False)
    verification_status = Column(String(48), nullable=False, default="LOCALLY_VALIDATED")
    sync_status = Column(String(32), nullable=False, default="AWAITING_SYNC", index=True)
    retry_count = Column(Integer, nullable=False, default=0)
    last_error = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    last_sync_attempt_at = Column(DateTime(timezone=True), nullable=True)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now)


class OfflineSyncRecord(Base):
    """Audit log of synchronization attempts and server-side validation outcomes."""

    __tablename__ = "offline_sync_records"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    sync_batch_id = Column(String(64), nullable=False, index=True)
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    offline_transaction_id = Column(String(64), nullable=False, index=True)
    outcome = Column(String(32), nullable=False)  # SYNCED | REJECTED | CONFLICTED | DUPLICATE_IGNORED
    validation_summary = Column(Text, nullable=False)
    synced_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)


class OfflineConflictRecord(Base):
    """Preserved evidence when competing offline transactions attempt to spend the same output."""

    __tablename__ = "offline_conflict_records"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    conflict_id = Column(String(64), nullable=False, unique=True, index=True)
    conflicted_output_id = Column(String(64), nullable=False, index=True)
    first_transaction_id = Column(String(64), nullable=False, index=True)
    competing_transaction_id = Column(String(64), nullable=False, index=True)
    reported_by_user_id = Column(String(36), nullable=False, index=True)
    conflict_type = Column(String(48), nullable=False, default="DOUBLE_SPEND_ATTEMPT")
    evidence_json = Column(Text, nullable=False)
    resolution_status = Column(String(32), nullable=False, default="FLAGGED_FOR_INVESTIGATION")
    detected_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
