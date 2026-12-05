"""Transaction history and authorized receipt lookup routes (/payments/history, /payments/{id})."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import AuthenticatedContext, get_current_auth
from app.schemas.transaction import TransactionHistoryResponse, TransactionResponse
from app.services import transaction_service

router = APIRouter(prefix="/payments", tags=["Transaction History"])


@router.get(
    "/history",
    response_model=TransactionHistoryResponse,
    summary="Query authorized transaction history with date, direction, type, status, and search filters",
)
def get_payment_history(
    date_preset: Optional[str] = Query(
        default="ALL",
        description="ALL | TODAY | YESTERDAY | LAST_7_DAYS | LAST_30_DAYS | THIS_MONTH | PREVIOUS_MONTH | CUSTOM",
    ),
    start_date: Optional[str] = Query(default=None, description="YYYY-MM-DD (used with CUSTOM)"),
    end_date: Optional[str] = Query(default=None, description="YYYY-MM-DD (used with CUSTOM)"),
    direction: Optional[str] = Query(default=None, description="ALL | INCOMING | OUTGOING"),
    transaction_type: Optional[str] = Query(
        default=None,
        description="ALL | BANK_TO_WALLET | WALLET_TO_WALLET | WALLET_TO_BANK",
    ),
    status: Optional[str] = Query(
        default=None,
        description="ALL | INITIATED | PENDING | PROCESSING | SUCCESSFUL | FAILED | CANCELLED | REVERSED",
    ),
    search: Optional[str] = Query(default=None, max_length=120),
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> TransactionHistoryResponse:
    return transaction_service.query_user_history(
        db,
        auth.user,
        date_preset=date_preset,
        start_date=start_date,
        end_date=end_date,
        direction=direction,
        transaction_type=transaction_type,
        tx_status=status,
        search=search,
    )


@router.get(
    "/{transaction_id}",
    response_model=TransactionResponse,
    summary="Retrieve full details of a single authorized transaction",
)
def get_payment_detail(
    transaction_id: str,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> TransactionResponse:
    return transaction_service.get_authorized_transaction_by_id(db, auth.user, transaction_id)
