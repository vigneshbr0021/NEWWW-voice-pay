"""Pydantic v2 Schemas for VoicePay Stage 12 Blockchain Endpoints.

SECURITY INVARIANT:
- No schema ever accepts or returns private keys, RPC credentials, or PII.
"""

from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, Field

BlockchainLifecycleState = Literal[
    "LOCAL_ONLY",
    "LOCALLY_VERIFIED",
    "AWAITING_SYNC",
    "READY_FOR_SUBMISSION",
    "SUBMITTED",
    "PENDING_CONFIRMATION",
    "CONFIRMED",
    "REJECTED",
    "FAILED",
]


class BlockchainNetworkStatusResponse(BaseModel):
    connected: bool
    configured: bool
    web3_installed: bool
    network_name: str
    configured_chain_id: int
    live_chain_id: Optional[int] = None
    chain_id_matches: bool
    latest_block_number: Optional[int] = None
    contract_address: Optional[str] = None
    contract_deployed: bool
    signer_address: Optional[str] = None
    signer_configured: bool
    native_symbol: str
    status_label: str
    message: str
    disclaimer: str


class BlockchainPublicConfigResponse(BaseModel):
    enabled: bool
    configured: bool
    network_name: str
    chain_id: int
    rpc_host: Optional[str] = None
    contract_address: Optional[str] = None
    explorer_base_url: Optional[str] = None
    native_symbol: str
    confirmations_required: int
    rpc_timeout_seconds: int
    signer_configured: bool
    testnet_only_disclaimer: str


class BlockchainGasEstimateResponse(BaseModel):
    available: bool
    network_name: str
    chain_id: int
    native_symbol: str
    estimated_gas_units: Optional[int] = None
    gas_price_wei: Optional[str] = None
    gas_price_gwei: Optional[str] = None
    max_fee_per_gas_wei: Optional[str] = None
    max_priority_fee_per_gas_wei: Optional[str] = None
    estimated_fee_wei: Optional[str] = None
    estimated_fee_native: Optional[str] = None
    applies_to_local_offline_transfers: bool = False
    message: str


class BlockchainAnchorRequest(BaseModel):
    transaction_id: str = Field(..., min_length=4, max_length=64)
    idempotency_key: Optional[str] = Field(default=None, min_length=4, max_length=128)
    wait_for_confirmation: bool = Field(default=True)


class BlockchainAnchorRecordResponse(BaseModel):
    id: str
    transaction_id: str
    transaction_category: str
    canonical_transaction_hash: str
    tx_id_hash_bytes32: str
    payload_commitment_bytes32: str
    sender_wallet_ref_hash: str
    receiver_wallet_ref_hash: str
    blockchain_tx_hash: Optional[str] = None
    network_name: Optional[str] = None
    chain_id: Optional[int] = None
    contract_address: Optional[str] = None
    block_number: Optional[int] = None
    block_timestamp: Optional[datetime] = None
    confirmation_count: int = 0
    confirmations_required: int = 1
    gas_used: Optional[int] = None
    gas_price_wei: Optional[str] = None
    actual_fee_wei: Optional[str] = None
    actual_fee_native: Optional[str] = None
    native_symbol: str = "ETH"
    blockchain_status: BlockchainLifecycleState
    verification_status: str
    last_sync_status: str
    error_message: Optional[str] = None
    explorer_url: Optional[str] = None
    submitted_at: Optional[datetime] = None
    confirmed_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class BlockchainAnchorResponse(BaseModel):
    idempotent_replay: bool
    record: BlockchainAnchorRecordResponse
    stage11_checks: List[str]
    offline_vs_onchain_notice: str


class BlockchainVerifyResponse(BaseModel):
    transaction_id: str
    found: bool
    on_chain_verified: bool
    blockchain_status: BlockchainLifecycleState
    verification_status: str
    contract_status: str
    confirmation_count: int
    confirmations_required: int
    record: Optional[BlockchainAnchorRecordResponse] = None
    message: str


class BlockchainHistorySummary(BaseModel):
    total_records: int
    submitted_count: int
    confirmed_count: int
    pending_confirmation_count: int
    failed_or_rejected_count: int


class BlockchainHistoryResponse(BaseModel):
    summary: BlockchainHistorySummary
    records: List[BlockchainAnchorRecordResponse]


class BlockchainContractInfoResponse(BaseModel):
    contract_name: str
    contract_address: Optional[str] = None
    network_name: str
    chain_id: int
    explorer_address_url: Optional[str] = None
    abi_functions: List[str]
    abi_events: List[str]
    deployed: bool
    owner_address: Optional[str] = None
    total_commitments: Optional[int] = None
    relayer_address: Optional[str] = None
    relayer_authorized: Optional[bool] = None
    status_message: str
