"""Stage 10 Transferable Offline Digital Money REST API routes (12 authenticated /offline/* endpoints)."""

from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.dependencies import AuthenticatedContext, enforce_rate_limit, get_current_auth
from app.schemas.crypto_security import (
    CheckDoubleSpendRequest,
    CheckDoubleSpendResponse,
    OfflineSecurityStatusResponse,
    ReportConflictRequest,
    ReportConflictResponse,
    ValidateTransferRequest,
    ValidateTransferResponse,
    VerifyLineageRequest,
    VerifyLineageResponse,
)
from app.schemas.offline import (
    DigitalValueOutputResponse,
    OfflineCommitRequest,
    OfflineCommitResponse,
    OfflinePrepareRequest,
    OfflinePrepareResponse,
    OfflineQueueItemResponse,
    OfflineReceiveRequest,
    OfflineReceiveResponse,
    OfflineReserveRequest,
    OfflineReserveResponse,
    OfflineSyncRequest,
    OfflineSyncResponse,
    OfflineSyncStatusResponse,
    OfflineTransactionDetailResponse,
    OfflineVerificationResult,
    OfflineVerifyRequest,
    OfflineWalletSummaryResponse,
)
from app.services import offline_service, stage11_security_service

router = APIRouter(prefix="/offline", tags=["Offline Digital Money (Stages 10-11)"])


@router.get(
    "/wallet",
    response_model=OfflineWalletSummaryResponse,
    summary="Retrieve offline digital value summary separated cleanly from online wallet balance",
)
def get_offline_wallet(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> OfflineWalletSummaryResponse:
    return offline_service.get_offline_wallet_summary(db, auth.user)


@router.get(
    "/outputs",
    response_model=List[DigitalValueOutputResponse],
    summary="List UTXO-inspired digital value outputs owned by the authenticated user",
)
def get_offline_outputs(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> List[DigitalValueOutputResponse]:
    return offline_service.list_user_outputs(db, auth.user)


@router.post(
    "/reserve",
    response_model=OfflineReserveResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Atomically reserve online demo INR into signed offline digital value outputs",
)
def reserve_offline(
    payload: OfflineReserveRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> OfflineReserveResponse:
    enforce_rate_limit(
        request,
        scope="offline_reserve",
        limit=settings.rate_limit_payment_per_minute,
        identifier=auth.user.id,
    )
    return offline_service.reserve_offline_value(db, auth.user, payload)


@router.post(
    "/prepare",
    response_model=OfflinePrepareResponse,
    summary="Select transferable outputs and build canonical 9-field payload for offline transfer",
)
def prepare_offline(
    payload: OfflinePrepareRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> OfflinePrepareResponse:
    return offline_service.prepare_offline_transfer(db, auth.user, payload)


@router.post(
    "/commit",
    response_model=OfflineCommitResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Atomically commit signed offline transfer, consume inputs, create receiver + change outputs",
)
def commit_offline(
    payload: OfflineCommitRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> OfflineCommitResponse:
    enforce_rate_limit(
        request,
        scope="offline_commit",
        limit=settings.rate_limit_payment_per_minute,
        identifier=auth.user.id,
    )
    return offline_service.commit_offline_transfer(db, auth.user, payload)


@router.post(
    "/receive",
    response_model=OfflineReceiveResponse,
    summary="Independently verify and accept a received offline digital value transfer bundle",
)
def receive_offline(
    payload: OfflineReceiveRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> OfflineReceiveResponse:
    return offline_service.receive_offline_bundle(db, auth.user, payload)


@router.post(
    "/verify",
    response_model=OfflineVerificationResult,
    summary="Independently verify signatures, lineage, expiry, replay, and conflicts on a transfer bundle",
)
def verify_offline(
    payload: OfflineVerifyRequest,
    _auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> OfflineVerificationResult:
    return offline_service.verify_offline_bundle(db, payload.bundle)


@router.get(
    "/history",
    response_model=List[OfflineTransactionDetailResponse],
    summary="Retrieve authorized offline transaction and ownership lineage history",
)
def get_offline_history(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> List[OfflineTransactionDetailResponse]:
    return offline_service.get_offline_history(db, auth.user)


@router.get(
    "/transaction/{transaction_id}",
    response_model=OfflineTransactionDetailResponse,
    summary="Inspect a single authorized offline transaction and its full parent ownership chain",
)
def get_offline_transaction(
    transaction_id: str,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> OfflineTransactionDetailResponse:
    return offline_service.get_offline_transaction_detail(db, auth.user, transaction_id)


@router.get(
    "/pending-sync",
    response_model=List[OfflineQueueItemResponse],
    summary="List offline transactions awaiting synchronization for the authenticated account",
)
def get_pending_sync(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> List[OfflineQueueItemResponse]:
    return offline_service.list_pending_sync(db, auth.user)


@router.post(
    "/sync",
    response_model=OfflineSyncResponse,
    summary="Upload and server-validate pending offline transactions, flagging any double-spend conflicts",
)
def sync_offline(
    payload: OfflineSyncRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> OfflineSyncResponse:
    return offline_service.synchronize_offline_transactions(db, auth.user, payload)


@router.get(
    "/sync-status",
    response_model=OfflineSyncStatusResponse,
    summary="Retrieve synchronization counts, last sync status, and preserved conflict records",
)
def get_sync_status(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> OfflineSyncStatusResponse:
    return offline_service.get_sync_status(db, auth.user)


# ---- Stage 11: Advanced Cryptography & Double-Spending Protection Routes ----


@router.post(
    "/validate-transfer",
    response_model=ValidateTransferResponse,
    summary="Run full 10-point cryptographic, lineage, replay, sequence, and double-spend validation",
)
def validate_transfer_stage11(
    payload: ValidateTransferRequest,
    _auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> ValidateTransferResponse:
    return stage11_security_service.validate_offline_transfer_stage11(db, payload)


@router.post(
    "/check-double-spend",
    response_model=CheckDoubleSpendResponse,
    summary="Check digital value outputs against atomic spent_outputs, duplicate IDs, and sequence rollback",
)
def check_double_spend(
    payload: CheckDoubleSpendRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> CheckDoubleSpendResponse:
    return stage11_security_service.check_double_spend(db, auth.user, payload)


@router.post(
    "/verify-lineage",
    response_model=VerifyLineageResponse,
    summary="Verify complete ownership lineage and strict integer-paise value conservation for an output",
)
def verify_lineage(
    payload: VerifyLineageRequest,
    _auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> VerifyLineageResponse:
    return stage11_security_service.verify_output_lineage(db, payload.output_id)


@router.get(
    "/ownership-history/{output_id}",
    response_model=VerifyLineageResponse,
    summary="Retrieve full verified ownership history chain for a digital value output",
)
def get_ownership_history(
    output_id: str,
    _auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> VerifyLineageResponse:
    return stage11_security_service.verify_output_lineage(db, output_id)


@router.get(
    "/security-status",
    response_model=OfflineSecurityStatusResponse,
    summary="Retrieve device key posture, hardware protection availability, risk limits, and conflict counts",
)
def get_security_status(
    device_id: Optional[str] = Query(default=None),
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> OfflineSecurityStatusResponse:
    return stage11_security_service.get_offline_security_status(db, auth.user, device_id=device_id)


@router.post(
    "/report-conflict",
    response_model=ReportConflictResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Record competing offline spend conflict evidence without overwriting original ownership",
)
def report_conflict(
    payload: ReportConflictRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> ReportConflictResponse:
    return stage11_security_service.report_offline_conflict(db, auth.user, payload)

