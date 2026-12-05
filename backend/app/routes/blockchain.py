"""Stage 12 FastAPI Blockchain Integration & On-Chain Verification Routes.

Endpoints:
1. GET  /blockchain/network-status
2. GET  /blockchain/config
3. GET  /blockchain/gas-estimate
4. POST /blockchain/anchor
5. GET  /blockchain/transaction/{transaction_id}
6. GET  /blockchain/verify/{transaction_id}
7. GET  /blockchain/transaction-history
8. GET  /blockchain/contract-info
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.blockchain.config import get_blockchain_config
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
from app.blockchain.transaction_service import BlockchainTransactionService
from app.blockchain.web3_client import VoicePayWeb3Client
from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.schemas.blockchain import (
    BlockchainAnchorRecordResponse,
    BlockchainAnchorRequest,
    BlockchainAnchorResponse,
    BlockchainContractInfoResponse,
    BlockchainGasEstimateResponse,
    BlockchainHistoryResponse,
    BlockchainNetworkStatusResponse,
    BlockchainPublicConfigResponse,
    BlockchainVerifyResponse,
)

router = APIRouter(prefix="/blockchain", tags=["Stage 12 Blockchain"])

TESTNET_DISCLAIMER = (
    "TESTNET / LOCAL DEVELOPMENT ONLY: Testnet tokens never represent real INR or bank money. "
    "No personal data (names, mobiles, emails, bank accounts, or Aadhaar) is stored on-chain."
)
OFFLINE_VS_ONCHAIN_NOTICE = (
    "Offline transfers verified via Stage 11 cryptography remain usable locally without on-chain "
    "confirmation. Blockchain anchoring provides independent, immutable commitment verification "
    "once submitted and confirmed on the configured EVM network."
)


def get_blockchain_tx_service() -> BlockchainTransactionService:
    return BlockchainTransactionService()


def get_blockchain_web3_client() -> VoicePayWeb3Client:
    return VoicePayWeb3Client()


def get_blockchain_gas_service() -> BlockchainGasService:
    return BlockchainGasService()


def get_blockchain_contract_service() -> VoicePayContractService:
    return VoicePayContractService()


@router.get(
    "/network-status",
    response_model=BlockchainNetworkStatusResponse,
    summary="Check live EVM RPC connection, chain ID, block height, and contract deployment",
)
def blockchain_network_status(
    client: VoicePayWeb3Client = Depends(get_blockchain_web3_client),
) -> BlockchainNetworkStatusResponse:
    snap = client.check_network_status()
    return BlockchainNetworkStatusResponse(
        connected=snap.connected,
        configured=snap.configured,
        web3_installed=snap.web3_installed,
        network_name=snap.network_name,
        configured_chain_id=snap.configured_chain_id,
        live_chain_id=snap.live_chain_id,
        chain_id_matches=snap.chain_id_matches,
        latest_block_number=snap.latest_block_number,
        contract_address=snap.contract_address,
        contract_deployed=snap.contract_deployed,
        signer_address=snap.signer_address,
        signer_configured=snap.signer_configured,
        native_symbol=snap.native_symbol,
        status_label=snap.status_label,
        message=snap.message,
        disclaimer=TESTNET_DISCLAIMER,
    )


@router.get(
    "/config",
    response_model=BlockchainPublicConfigResponse,
    summary="Read non-secret blockchain network and contract configuration",
)
def blockchain_public_config() -> BlockchainPublicConfigResponse:
    cfg = get_blockchain_config()
    return BlockchainPublicConfigResponse(
        enabled=cfg.enabled,
        configured=cfg.is_fully_configured,
        network_name=cfg.network_name,
        chain_id=cfg.chain_id,
        rpc_host=cfg.rpc_host_display,
        contract_address=cfg.contract_address,
        explorer_base_url=cfg.explorer_base_url,
        native_symbol=cfg.native_symbol,
        confirmations_required=cfg.confirmations_required,
        rpc_timeout_seconds=cfg.rpc_timeout_seconds,
        signer_configured=cfg.is_signer_configured,
        testnet_only_disclaimer=TESTNET_DISCLAIMER,
    )


@router.get(
    "/gas-estimate",
    response_model=BlockchainGasEstimateResponse,
    summary="Retrieve real-time gas estimate for on-chain commitment anchoring",
)
def blockchain_gas_estimate(
    gas_service: BlockchainGasService = Depends(get_blockchain_gas_service),
) -> BlockchainGasEstimateResponse:
    snap = gas_service.estimate_anchor_gas()
    return BlockchainGasEstimateResponse(
        available=snap.available,
        network_name=snap.network_name,
        chain_id=snap.chain_id,
        native_symbol=snap.native_symbol,
        estimated_gas_units=snap.estimated_gas_units,
        gas_price_wei=snap.gas_price_wei,
        gas_price_gwei=snap.gas_price_gwei,
        max_fee_per_gas_wei=snap.max_fee_per_gas_wei,
        max_priority_fee_per_gas_wei=snap.max_priority_fee_per_gas_wei,
        estimated_fee_wei=snap.estimated_fee_wei,
        estimated_fee_native=snap.estimated_fee_native,
        applies_to_local_offline_transfers=snap.applies_to_local_offline_transfers,
        message=snap.message,
    )


@router.post(
    "/anchor",
    response_model=BlockchainAnchorResponse,
    summary="Verify via Stage 11 cryptography and anchor a VoicePay commitment on-chain",
)
def anchor_transaction_commitment(
    payload: BlockchainAnchorRequest,
    x_idempotency_key: Optional[str] = Header(default=None, alias="X-Idempotency-Key"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    tx_service: BlockchainTransactionService = Depends(get_blockchain_tx_service),
) -> BlockchainAnchorResponse:
    idem_key = payload.idempotency_key or x_idempotency_key
    try:
        record, replayed, checks = tx_service.anchor_transaction(
            db,
            current_user,
            transaction_id=payload.transaction_id,
            idempotency_key=idem_key,
            wait_for_confirmation=payload.wait_for_confirmation,
        )
    except BlockchainVerificationGateError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except BlockchainDuplicateError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except BlockchainConfigError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        ) from exc
    except BlockchainTimeoutError as exc:
        raise HTTPException(status_code=status.HTTP_504_GATEWAY_TIMEOUT, detail=str(exc)) from exc
    except (BlockchainConnectionError, BlockchainSubmissionError) as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

    return BlockchainAnchorResponse(
        idempotent_replay=replayed,
        record=BlockchainAnchorRecordResponse(**record),
        stage11_checks=checks,
        offline_vs_onchain_notice=OFFLINE_VS_ONCHAIN_NOTICE,
    )


@router.get(
    "/transaction/{transaction_id}",
    response_model=BlockchainAnchorRecordResponse,
    summary="Fetch blockchain anchoring details for a specific VoicePay transaction",
)
def get_blockchain_transaction(
    transaction_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    tx_service: BlockchainTransactionService = Depends(get_blockchain_tx_service),
) -> BlockchainAnchorRecordResponse:
    record = tx_service.get_transaction_anchor(db, current_user, transaction_id)
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No blockchain anchor record found for transaction {transaction_id}.",
        )
    return BlockchainAnchorRecordResponse(**record)


@router.get(
    "/verify/{transaction_id}",
    response_model=BlockchainVerifyResponse,
    summary="Independently verify a VoicePay transaction commitment against VoicePayRegistry",
)
def verify_blockchain_transaction(
    transaction_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    tx_service: BlockchainTransactionService = Depends(get_blockchain_tx_service),
) -> BlockchainVerifyResponse:
    try:
        result = tx_service.verify_anchored_transaction(db, current_user, transaction_id)
    except BlockchainConfigError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        ) from exc
    except BlockchainTimeoutError as exc:
        raise HTTPException(status_code=status.HTTP_504_GATEWAY_TIMEOUT, detail=str(exc)) from exc
    except BlockchainConnectionError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

    return BlockchainVerifyResponse(
        transaction_id=result["transaction_id"],
        found=result["found"],
        on_chain_verified=result["on_chain_verified"],
        blockchain_status=result["blockchain_status"],
        verification_status=result["verification_status"],
        contract_status=result["contract_status"],
        confirmation_count=result["confirmation_count"],
        confirmations_required=result["confirmations_required"],
        record=(
            BlockchainAnchorRecordResponse(**result["record"])
            if result["record"] is not None
            else None
        ),
        message=result["message"],
    )


@router.get(
    "/transaction-history",
    response_model=BlockchainHistoryResponse,
    summary="List user-scoped blockchain anchor records and confirmation counters",
)
def blockchain_transaction_history(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    tx_service: BlockchainTransactionService = Depends(get_blockchain_tx_service),
) -> BlockchainHistoryResponse:
    data = tx_service.list_history_for_user(
        db,
        current_user,
        status_filter=status_filter,
        limit=limit,
    )
    return BlockchainHistoryResponse(**data)


@router.get(
    "/contract-info",
    response_model=BlockchainContractInfoResponse,
    summary="Inspect deployed VoicePayRegistry contract metadata and authorization status",
)
def blockchain_contract_info(
    contract_service: VoicePayContractService = Depends(get_blockchain_contract_service),
) -> BlockchainContractInfoResponse:
    info = contract_service.get_contract_info()
    return BlockchainContractInfoResponse(**info)
