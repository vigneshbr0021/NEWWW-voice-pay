"""Stage 11 Advanced Cryptography & Double-Spending Protection ORM Models.

New tables added non-destructively via Migration v3:
1. cryptographic_keys         - Versioned Ed25519/ECDSA public keys + encrypted dev private key envelopes
2. spent_outputs              - Atomic UNIQUE(output_id) double-spend consumption registry
3. transaction_hash_records   - Canonical SHA-256 hash-chained transaction & state-machine audit log
4. replay_protection_records  - Unique challenge nonces, session IDs & replay defense records
5. device_security_records    - Per-device hardware protection posture, rollback watermarks & risk limits

SECURITY INVARIANT:
- Plaintext private keys are NEVER stored in any database column.
- When hardware-backed storage is unavailable in development, private keys are encrypted using
  AES-256-GCM before storage and explicitly marked `DEV_ENCRYPTED_SOFTWARE_VAULT_NON_PRODUCTION`.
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


class CryptographicKey(Base):
    """Per-user, per-device versioned cryptographic key record supporting rotation & revocation."""

    __tablename__ = "cryptographic_keys"
    __table_args__ = (
        CheckConstraint(
            "status IN ('ACTIVE','ROTATED','REVOKED')",
            name="ck_ckey_valid_status",
        ),
        CheckConstraint(
            "algorithm IN ('ED25519','ECDSA_P256_SHA256')",
            name="ck_ckey_valid_algorithm",
        ),
        Index("ix_ckey_user_device_status", "user_id", "device_id", "status"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    key_id = Column(String(64), nullable=False, unique=True, index=True)
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    device_id = Column(String(64), nullable=False, index=True)
    algorithm = Column(String(32), nullable=False, default="ED25519")
    crypto_version = Column(String(32), nullable=False, default="VPAY-CRYPTO-2.0")
    key_version = Column(Integer, nullable=False, default=1)
    public_key_pem = Column(Text, nullable=False)
    public_key_b64 = Column(String(255), nullable=False)
    public_key_fingerprint = Column(String(64), nullable=False, index=True)
    # Encrypted envelope ONLY (AES-256-GCM ciphertext + nonce) for non-production dev vault;
    # NEVER plaintext private key material. Remains NULL for client/hardware-held keys.
    encrypted_private_key_b64 = Column(Text, nullable=True)
    encryption_nonce_b64 = Column(String(64), nullable=True)
    hardware_backed = Column(Boolean, nullable=False, default=False)
    storage_tier = Column(
        String(64),
        nullable=False,
        default="DEV_ENCRYPTED_SOFTWARE_VAULT_NON_PRODUCTION",
    )
    status = Column(String(24), nullable=False, default="ACTIVE", index=True)
    rotated_from_key_id = Column(String(64), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    rotated_at = Column(DateTime(timezone=True), nullable=True)
    revoked_at = Column(DateTime(timezone=True), nullable=True)


class SpentOutputRecord(Base):
    """Atomic spent-output registry enforcing database-level single consumption via UNIQUE(output_id)."""

    __tablename__ = "spent_outputs"
    __table_args__ = (
        UniqueConstraint("output_id", name="uq_spent_outputs_output_id"),
        CheckConstraint("amount_paise > 0", name="ck_spent_amount_positive"),
        Index("ix_spent_tx_spender", "spent_by_transaction_id", "spender_user_id"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    output_id = Column(
        String(64),
        ForeignKey("digital_value_outputs.output_id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    spent_by_transaction_id = Column(String(64), nullable=False, index=True)
    spender_user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    spender_device_id = Column(String(64), nullable=True, index=True)
    amount_paise = Column(Integer, nullable=False)
    sequence_number = Column(Integer, nullable=False, default=1)
    spent_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)


class TransactionHashRecord(Base):
    """Canonical SHA-256 hash-linked transaction record and explicit transfer state machine."""

    __tablename__ = "transaction_hash_records"
    __table_args__ = (
        CheckConstraint(
            "state IN ('CREATED','PREPARED','RECEIVER_VERIFIED','COMMITTED','ACKNOWLEDGED','PENDING_SYNC','SYNCED','CONFLICTED','REJECTED')",
            name="ck_txhash_valid_state",
        ),
        Index("ix_txhash_sender_created", "sender_id", "created_at"),
        Index("ix_txhash_receiver_created", "receiver_id", "created_at"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    transaction_id = Column(String(64), nullable=False, unique=True, index=True)
    crypto_version = Column(String(32), nullable=False, default="VPAY-CRYPTO-2.0")
    algorithm = Column(String(32), nullable=False, default="ED25519")
    sender_id = Column(String(64), nullable=False, index=True)
    receiver_id = Column(String(64), nullable=False, index=True)
    canonical_payload_json = Column(Text, nullable=False)
    transaction_hash = Column(String(64), nullable=False, index=True)
    previous_transaction_hash = Column(String(64), nullable=False, default="GENESIS")
    input_output_ids_json = Column(Text, nullable=False)
    new_output_ids_json = Column(Text, nullable=False)
    output_values_json = Column(Text, nullable=False)
    sequence_number = Column(Integer, nullable=False)
    sender_signature_b64 = Column(Text, nullable=False)
    receiver_acknowledgement_b64 = Column(Text, nullable=True)
    state = Column(String(32), nullable=False, default="CREATED", index=True)
    verification_result = Column(String(32), nullable=False, default="PENDING")
    verification_details_json = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now)


class ReplayProtectionRecord(Base):
    """Tracks consumed receiver challenge nonces and session IDs to block replay attacks."""

    __tablename__ = "replay_protection_records"
    __table_args__ = (
        UniqueConstraint("challenge_nonce", name="uq_replay_challenge_nonce"),
        Index("ix_replay_sender_seq", "sender_id", "sequence_number"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    challenge_nonce = Column(String(128), nullable=False, index=True)
    session_id = Column(String(64), nullable=False, index=True)
    transaction_id = Column(String(64), nullable=True, unique=True, index=True)
    sender_id = Column(String(64), nullable=True, index=True)
    receiver_id = Column(String(64), nullable=False, index=True)
    receiver_device_id = Column(String(64), nullable=False)
    receiver_public_key_b64 = Column(String(255), nullable=False)
    sequence_number = Column(Integer, nullable=True)
    is_consumed = Column(Boolean, nullable=False, default=False)
    issued_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    consumed_at = Column(DateTime(timezone=True), nullable=True)


class DeviceSecurityRecord(Base):
    """Per-device offline security posture, rollback watermarks, and risk-limited offline caps."""

    __tablename__ = "device_security_records"
    __table_args__ = (
        UniqueConstraint("user_id", "device_id", name="uq_devsec_user_device"),
        CheckConstraint("last_known_sequence >= 0", name="ck_devsec_seq_nonneg"),
        CheckConstraint("offline_spent_since_sync_paise >= 0", name="ck_devsec_spent_nonneg"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    device_id = Column(String(64), nullable=False, index=True)
    hardware_backed_keystore = Column(Boolean, nullable=False, default=False)
    hardware_counter_available = Column(Boolean, nullable=False, default=False)
    protection_mode = Column(
        String(48),
        nullable=False,
        default="RISK_LIMITED_SOFTWARE_MODE",
    )
    last_known_sequence = Column(Integer, nullable=False, default=0)
    highest_seen_sequence = Column(Integer, nullable=False, default=0)
    rollback_detected_count = Column(Integer, nullable=False, default=0)
    offline_spent_since_sync_paise = Column(Integer, nullable=False, default=0)
    max_offline_spend_paise = Column(Integer, nullable=False, default=500_000)  # ₹5,000 risk cap
    offline_tx_since_sync = Column(Integer, nullable=False, default=0)
    max_offline_tx_before_sync = Column(Integer, nullable=False, default=10)
    offline_validity_hours = Column(Integer, nullable=False, default=48)
    is_revoked = Column(Boolean, nullable=False, default=False, index=True)
    revoked_reason = Column(String(255), nullable=True)
    last_sync_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now)
