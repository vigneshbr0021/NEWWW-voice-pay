"""Pydantic v2 schemas for Stage 10 Transferable Offline Digital Money APIs (/offline/*)."""

from __future__ import annotations

from datetime import datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

OutputStatus = Literal["AVAILABLE", "RESERVED", "SPENT", "PENDING_SYNC", "CONFLICTED", "EXPIRED"]
SyncStatus = Literal[
    "CREATED_OFFLINE",
    "LOCALLY_VERIFIED",
    "AWAITING_SYNC",
    "SYNCING",
    "SYNCED",
    "REJECTED",
    "CONFLICTED",
]
VerificationClass = Literal[
    "LOCALLY_VALIDATED",
    "AWAITING_TRUSTED_DEVICE_SECURITY_VERIFICATION",
    "AWAITING_SYNCHRONIZATION",
    "CONFLICTED",
    "REJECTED",
]


class ChangeOutputSpec(BaseModel):
    output_id: str = Field(..., min_length=6, max_length=64)
    owner_id: str = Field(..., min_length=4, max_length=64)
    amount_paise: int = Field(..., gt=0)


class CanonicalOfflineTransferPayload(BaseModel):
    """Exact 9-field canonical payload bound by the cryptographic digital signature."""

    protocol_version: str = Field(default="VPAY-OFFLINE-1.0", max_length=32)
    transaction_id: str = Field(..., min_length=8, max_length=64)
    previous_output_ids: List[str] = Field(..., min_length=1)
    sender_id: str = Field(..., min_length=4, max_length=64)
    receiver_id: str = Field(..., min_length=4, max_length=64)
    transfer_amount_paise: int = Field(..., gt=0)
    change_output: Optional[ChangeOutputSpec] = None
    sequence_number: int = Field(..., ge=1)
    receiver_challenge: str = Field(..., min_length=8, max_length=128)


class DigitalValueOutputResponse(BaseModel):
    output_id: str
    value_paise: int
    currency: Literal["INR"] = "INR"
    issuer_id: str
    current_owner_id: str
    current_owner_name: str
    previous_owner_id: Optional[str] = None
    previous_owner_name: Optional[str] = None
    parent_output_id: Optional[str] = None
    creation_transaction_id: str
    spent_by_transaction_id: Optional[str] = None
    previous_ownership_ref: Optional[str] = None
    public_key_ref: str
    signature_ref: str
    status: OutputStatus
    is_demo_value: bool = True
    created_at: datetime
    expires_at: datetime


class OfflineWalletSummaryResponse(BaseModel):
    currency: Literal["INR"] = "INR"
    online_available_balance_paise: int
    total_offline_value_paise: int
    available_offline_value_paise: int
    reserved_offline_value_paise: int
    pending_sync_value_paise: int
    conflicted_value_paise: int
    offline_transfer_count: int
    pending_sync_count: int
    conflict_count: int
    last_sync_status: str
    last_sync_at: Optional[datetime] = None
    is_demo_value: bool = True
    security_limitation_notice: str
    disclaimer: str


class OfflineReserveRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "amount_paise": 100000,
                "idempotency_key": "off-rsv-2026-0001",
                "denominations_paise": [100000],
            }
        }
    )

    amount_paise: int = Field(..., gt=0, le=5_000_000)
    idempotency_key: str = Field(..., min_length=8, max_length=120)
    denominations_paise: Optional[List[int]] = None

    @field_validator("denominations_paise")
    @classmethod
    def check_denoms(cls, v: Optional[List[int]]) -> Optional[List[int]]:
        if v is None:
            return None
        if len(v) == 0 or len(v) > 20:
            raise ValueError("denominations_paise must contain between 1 and 20 outputs.")
        if any(item <= 0 for item in v):
            raise ValueError("All output denominations must be positive integer paise.")
        return v


class OfflineReserveResponse(BaseModel):
    reservation_transaction_id: str
    online_available_balance_paise: int
    reserved_offline_balance_paise: int
    created_outputs: List[DigitalValueOutputResponse]
    disclaimer: str


class OfflinePrepareRequest(BaseModel):
    receiver_user_id: str = Field(..., min_length=4, max_length=64)
    amount_paise: int = Field(..., gt=0, le=5_000_000)
    receiver_challenge: Optional[str] = Field(default=None, min_length=8, max_length=128)
    note: Optional[str] = Field(default=None, max_length=160)


class OfflinePrepareResponse(BaseModel):
    canonical_payload: CanonicalOfflineTransferPayload
    payload_sha256: str
    selected_input_outputs: List[DigitalValueOutputResponse]
    receiver_name: str
    receiver_output_id: str
    change_amount_paise: int
    expires_at: datetime
    sender_key_ref: str


class OfflineCommitRequest(BaseModel):
    canonical_payload: CanonicalOfflineTransferPayload
    receiver_output_id: str = Field(..., min_length=6, max_length=64)
    sender_signature_b64: Optional[str] = None
    sender_public_key_pem_or_jwk: Optional[str] = None
    note: Optional[str] = Field(default=None, max_length=160)
    offline_mode_confirmed: bool = True


class OfflineTransferBundle(BaseModel):
    protocol_version: str
    transaction_id: str
    canonical_payload: CanonicalOfflineTransferPayload
    payload_sha256: str
    receiver_output_id: str
    sender_name: str
    receiver_name: str
    sender_key_ref: str
    sender_public_key: str
    sender_signature_b64: str
    issuer_signature_b64: str
    signature_algorithm: str
    verification_classification: VerificationClass
    sync_status: SyncStatus
    created_at: datetime
    expires_at: datetime
    note: Optional[str] = None


class OfflineCommitResponse(BaseModel):
    bundle: OfflineTransferBundle
    receiver_output: DigitalValueOutputResponse
    change_output: Optional[DigitalValueOutputResponse] = None
    sender_remaining_available_paise: int
    disclaimer: str


class OfflineVerifyRequest(BaseModel):
    bundle: OfflineTransferBundle


class OfflineVerificationResult(BaseModel):
    valid: bool
    signature_valid: bool
    issuer_signature_valid: bool
    lineage_valid: bool
    not_expired: bool
    not_duplicate: bool
    no_double_spend_detected: bool
    classification: VerificationClass
    checks: List[str]
    errors: List[str]
    security_limitation_notice: str


class OfflineReceiveRequest(BaseModel):
    bundle: OfflineTransferBundle
    accept_transfer: bool = True


class OfflineReceiveResponse(BaseModel):
    accepted: bool
    verification: OfflineVerificationResult
    received_output: Optional[DigitalValueOutputResponse] = None
    sync_status: SyncStatus
    message: str


class OwnershipLineageHop(BaseModel):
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


class OfflineTransactionDetailResponse(BaseModel):
    transaction_id: str
    protocol_version: str
    sender_id: str
    sender_name: str
    receiver_id: str
    receiver_name: str
    amount_paise: int
    change_amount_paise: int
    currency: Literal["INR"] = "INR"
    input_output_ids: List[str]
    receiver_output_id: str
    change_output_id: Optional[str] = None
    sequence_number: int
    payload_sha256: str
    verification_classification: str
    sync_status: str
    note: Optional[str] = None
    created_at: datetime
    expires_at: datetime
    lineage: List[OwnershipLineageHop]
    is_demo_transaction: bool = True


class OfflineQueueItemResponse(BaseModel):
    offline_transaction_id: str
    sender_id: str
    receiver_id: str
    input_output_ids: List[str]
    created_output_ids: List[str]
    amount_paise: int
    sequence_number: int
    verification_status: str
    sync_status: SyncStatus
    retry_count: int
    last_error: Optional[str] = None
    created_at: datetime
    last_sync_attempt_at: Optional[datetime] = None


class OfflineConflictResponse(BaseModel):
    conflict_id: str
    conflicted_output_id: str
    first_transaction_id: str
    competing_transaction_id: str
    conflict_type: str
    resolution_status: str
    detected_at: datetime
    evidence_summary: Dict[str, object]


class OfflineSyncRequest(BaseModel):
    bundles: Optional[List[OfflineTransferBundle]] = None


class OfflineSyncItemReport(BaseModel):
    transaction_id: str
    outcome: Literal["SYNCED", "REJECTED", "CONFLICTED", "DUPLICATE_IGNORED"]
    detail: str


class OfflineSyncResponse(BaseModel):
    sync_batch_id: str
    processed_count: int
    synced_count: int
    conflicted_count: int
    rejected_count: int
    items: List[OfflineSyncItemReport]
    conflicts: List[OfflineConflictResponse]
    completed_at: datetime


class OfflineSyncStatusResponse(BaseModel):
    pending_count: int
    synced_count: int
    conflicted_count: int
    rejected_count: int
    last_sync_at: Optional[datetime] = None
    last_sync_status: str
    conflicts: List[OfflineConflictResponse]
    security_limitation_notice: str
