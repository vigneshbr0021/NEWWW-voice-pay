"""Pydantic v2 schemas for Stage 11 Advanced Cryptography & Double-Spending Protection APIs."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field

CryptoAlgorithm = Literal["ED25519", "ECDSA_P256_SHA256"]
TransferStateMachine = Literal[
    "CREATED",
    "PREPARED",
    "RECEIVER_VERIFIED",
    "COMMITTED",
    "ACKNOWLEDGED",
    "PENDING_SYNC",
    "SYNCED",
    "CONFLICTED",
    "REJECTED",
]


# ---- Canonical Stage 11 Transaction Payload ----


class Stage11CanonicalTransactionPayload(BaseModel):
    """Deterministic canonical structure hashed with SHA-256 and signed with Ed25519."""

    crypto_version: str = Field(default="VPAY-CRYPTO-2.0", max_length=32)
    transaction_id: str = Field(..., min_length=6, max_length=64)
    sender_id: str = Field(..., min_length=4, max_length=64)
    receiver_id: str = Field(..., min_length=4, max_length=64)
    input_output_ids: List[str] = Field(..., min_length=1)
    output_values: List[int] = Field(..., min_length=1)
    currency: Literal["INR"] = "INR"
    sequence_number: int = Field(..., ge=1)
    previous_transaction_hash: str = Field(default="GENESIS", min_length=4, max_length=64)
    receiver_challenge: str = Field(..., min_length=8, max_length=128)


# ---- Key Management (/crypto/keys/*) ----


class KeyRegisterRequest(BaseModel):
    device_id: str = Field(..., min_length=4, max_length=64)
    algorithm: CryptoAlgorithm = "ED25519"
    # Optional client-held public key; if omitted, backend generates an Ed25519 pair inside its
    # AES-256-GCM encrypted development key vault (NEVER returning or storing plaintext private keys).
    public_key_pem: Optional[str] = None
    hardware_backed: bool = False


class KeyRotateRequest(BaseModel):
    device_id: str = Field(..., min_length=4, max_length=64)
    algorithm: CryptoAlgorithm = "ED25519"
    public_key_pem: Optional[str] = None
    reason: Optional[str] = Field(default="Scheduled key rotation", max_length=160)


class PublicKeyResponse(BaseModel):
    key_id: str
    user_id: str
    device_id: str
    algorithm: str
    crypto_version: str
    key_version: int
    public_key_pem: str
    public_key_b64: str
    public_key_fingerprint: str
    hardware_backed: bool
    storage_tier: str
    status: str
    rotated_from_key_id: Optional[str] = None
    created_at: datetime
    security_notice: str


# ---- Signing, Verification & Hashing (/crypto/*) ----


class CryptoSignRequest(BaseModel):
    device_id: str = Field(..., min_length=4, max_length=64)
    payload: Dict[str, Any]


class CryptoSignResponse(BaseModel):
    key_id: str
    device_id: str
    algorithm: str
    crypto_version: str
    canonical_payload: str
    payload_sha256: str
    signature_b64: str
    public_key_pem: str
    public_key_fingerprint: str
    storage_tier: str


class CryptoVerifyRequest(BaseModel):
    payload: Dict[str, Any]
    signature_b64: str = Field(..., min_length=16)
    public_key: str = Field(..., min_length=16)
    algorithm: CryptoAlgorithm = "ED25519"
    expected_sha256: Optional[str] = None


class CryptoVerifyResponse(BaseModel):
    valid: bool
    signature_valid: bool
    hash_matches: bool
    algorithm: str
    canonical_payload: str
    computed_sha256: str
    detail: str


class TransactionHashRequest(BaseModel):
    payload: Stage11CanonicalTransactionPayload


class TransactionHashResponse(BaseModel):
    crypto_version: str
    canonical_payload: str
    transaction_hash: str
    previous_transaction_hash: str


class OwnershipVerifyRequest(BaseModel):
    output_id: str = Field(..., min_length=4, max_length=64)
    expected_owner_id: Optional[str] = None


class OwnershipVerifyResponse(BaseModel):
    valid: bool
    output_id: str
    current_owner_id: Optional[str] = None
    current_owner_name: Optional[str] = None
    amount_paise: int = 0
    status: str
    issuer_verified: bool
    ownership_verified: bool
    lineage_verified: bool
    value_conserved: bool
    is_spent: bool
    checks: List[str]
    errors: List[str]


# ---- Stage 11 Extended Offline Security Endpoints (/offline/*) ----


class ValidateTransferRequest(BaseModel):
    canonical_payload: Stage11CanonicalTransactionPayload
    sender_signature_b64: str = Field(..., min_length=16)
    sender_public_key: str = Field(..., min_length=16)
    algorithm: CryptoAlgorithm = "ED25519"
    sender_device_id: Optional[str] = None
    receiver_challenge_nonce: Optional[str] = None
    transaction_session_id: Optional[str] = None
    expires_at: Optional[datetime] = None


class ValidateTransferResponse(BaseModel):
    valid: bool
    state: TransferStateMachine
    transaction_hash: str
    signature_valid: bool
    issuer_valid: bool
    ownership_valid: bool
    lineage_valid: bool
    value_conserved: bool
    sequence_valid: bool
    replay_protected: bool
    not_expired: bool
    no_double_spend: bool
    device_authorized: bool
    checks: List[str]
    errors: List[str]
    security_limitation_notice: str


class CheckDoubleSpendRequest(BaseModel):
    output_ids: List[str] = Field(..., min_length=1)
    transaction_id: Optional[str] = None
    sender_device_id: Optional[str] = None
    sequence_number: Optional[int] = None


class DoubleSpendCheckItem(BaseModel):
    output_id: str
    is_spent: bool
    spent_by_transaction_id: Optional[str] = None
    conflict_detected: bool
    status: str


class CheckDoubleSpendResponse(BaseModel):
    safe_to_spend: bool
    double_spend_detected: bool
    duplicate_transaction_detected: bool
    rollback_detected: bool
    items: List[DoubleSpendCheckItem]
    warnings: List[str]
    security_limitation_notice: str


class VerifyLineageRequest(BaseModel):
    output_id: str = Field(..., min_length=4, max_length=64)


class LineageHopAudit(BaseModel):
    hop_index: int
    transaction_id: str
    parent_output_id: Optional[str] = None
    child_output_id: str
    from_owner_id: str
    from_owner_name: str
    to_owner_id: str
    to_owner_name: str
    transfer_role: str
    amount_paise: int
    signature_verified: bool
    sync_status: str
    created_at: datetime


class VerifyLineageResponse(BaseModel):
    valid: bool
    output_id: str
    root_issuer_id: Optional[str] = None
    root_amount_paise: int = 0
    current_amount_paise: int = 0
    value_conserved: bool
    issuer_verified: bool
    hop_count: int
    hops: List[LineageHopAudit]
    checks: List[str]
    errors: List[str]


class OfflineSecurityStatusResponse(BaseModel):
    crypto_version: str
    primary_algorithm: str
    hardware_protection_available: bool
    protection_mode: str
    device_id: str
    device_revoked: bool
    active_key_id: Optional[str] = None
    active_key_version: int = 0
    public_key_fingerprint: Optional[str] = None
    storage_tier: str
    available_offline_balance_paise: int
    reserved_offline_balance_paise: int
    pending_sync_value_paise: int
    offline_spent_since_sync_paise: int
    max_offline_spend_paise: int
    offline_tx_since_sync: int
    max_offline_tx_before_sync: int
    verified_ownership_records: int
    rejected_transactions: int
    conflicting_transactions: int
    rollback_detected_count: int
    last_sync_at: Optional[datetime] = None
    security_limitation_notice: str
    disclaimer: str


class ReportConflictRequest(BaseModel):
    conflicted_output_id: str = Field(..., min_length=4, max_length=64)
    first_transaction_id: str = Field(..., min_length=4, max_length=64)
    competing_transaction_id: str = Field(..., min_length=4, max_length=64)
    conflict_type: str = Field(default="DOUBLE_SPEND_ATTEMPT", max_length=48)
    evidence: Dict[str, Any] = Field(default_factory=dict)


class ReportConflictResponse(BaseModel):
    conflict_id: str
    conflicted_output_id: str
    first_transaction_id: str
    competing_transaction_id: str
    resolution_status: str
    detected_at: datetime
    message: str
