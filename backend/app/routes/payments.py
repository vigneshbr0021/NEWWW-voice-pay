"""Payment execution routes for all three simulated INR directions."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.dependencies import AuthenticatedContext, enforce_rate_limit, get_current_auth
from app.schemas.transaction import (
    BankToWalletRequest,
    PaymentExecutionResponse,
    WalletToBankRequest,
    WalletToWalletRequest,
)
from app.services import transaction_service

router = APIRouter(prefix="/payments", tags=["Payments (Simulated INR)"])


@router.post(
    "/bank-to-wallet",
    response_model=PaymentExecutionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Execute a simulated Bank-to-Wallet INR deposit",
)
def bank_to_wallet(
    payload: BankToWalletRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PaymentExecutionResponse:
    enforce_rate_limit(
        request,
        scope="pay_b2w",
        limit=settings.rate_limit_payment_per_minute,
        identifier=auth.user.id,
    )
    return transaction_service.execute_bank_to_wallet(db, auth.user, payload, settings=settings)


@router.post(
    "/wallet-to-wallet",
    response_model=PaymentExecutionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Execute an atomic simulated Wallet-to-Wallet INR transfer",
)
def wallet_to_wallet(
    payload: WalletToWalletRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PaymentExecutionResponse:
    enforce_rate_limit(
        request,
        scope="pay_w2w",
        limit=settings.rate_limit_payment_per_minute,
        identifier=auth.user.id,
    )
    return transaction_service.execute_wallet_to_wallet(db, auth.user, payload, settings=settings)


@router.post(
    "/wallet-to-bank",
    response_model=PaymentExecutionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Execute a simulated Wallet-to-Bank INR withdrawal",
)
def wallet_to_bank(
    payload: WalletToBankRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PaymentExecutionResponse:
    enforce_rate_limit(
        request,
        scope="pay_w2b",
        limit=settings.rate_limit_payment_per_minute,
        identifier=auth.user.id,
    )
    return transaction_service.execute_wallet_to_bank(db, auth.user, payload, settings=settings)
