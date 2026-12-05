"""Wallet management and demo linked bank account REST API routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import AuthenticatedContext, get_current_auth
from app.schemas.auth import MessageResponse
from app.schemas.wallet import (
    LinkDemoBankAccountRequest,
    LinkedBankAccountListResponse,
    LinkedBankAccountResponse,
    WalletBalanceSummary,
    WalletDetailResponse,
    WalletLimitsResponse,
    WalletOutputsResponse,
)
from app.services import wallet_service

router = APIRouter(tags=["Wallet & Bank Accounts"])


@router.get(
    "/wallet",
    response_model=WalletDetailResponse,
    summary="Retrieve full DEMO wallet details and integer-paise balances",
)
def get_wallet(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> WalletDetailResponse:
    return wallet_service.get_wallet_detail(db, auth.user)


@router.get(
    "/wallet/balance",
    response_model=WalletBalanceSummary,
    summary="Retrieve wallet balances in integer paise",
)
def get_wallet_balance(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> WalletBalanceSummary:
    return wallet_service.get_wallet_balance_summary(db, auth.user)


@router.get(
    "/wallet/limits",
    response_model=WalletLimitsResponse,
    summary="Retrieve daily and per-transaction DEMO wallet limits and today's usage",
)
def get_wallet_limits(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> WalletLimitsResponse:
    return wallet_service.get_wallet_limits(db, auth.user)


@router.get(
    "/wallet/outputs",
    response_model=WalletOutputsResponse,
    summary="Retrieve wallet balance pools prepared for future offline transferable outputs",
)
def get_wallet_outputs(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> WalletOutputsResponse:
    return wallet_service.get_wallet_outputs(db, auth.user)


@router.get(
    "/bank-accounts",
    response_model=LinkedBankAccountListResponse,
    summary="List masked demo bank accounts linked to the authenticated user",
)
def get_bank_accounts(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> LinkedBankAccountListResponse:
    return wallet_service.list_bank_accounts(db, auth.user)


@router.post(
    "/bank-accounts/link-demo",
    response_model=LinkedBankAccountResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Link a masked fictional demo bank account (no passwords or UPI PINs)",
)
def link_demo_bank_account(
    payload: LinkDemoBankAccountRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> LinkedBankAccountResponse:
    return wallet_service.link_demo_bank_account(db, auth.user, payload)


@router.delete(
    "/bank-accounts/{account_id}",
    response_model=MessageResponse,
    summary="Unlink a demo bank account owned by the authenticated user",
)
def delete_bank_account(
    account_id: str,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> MessageResponse:
    wallet_service.remove_bank_account(db, auth.user, account_id)
    return MessageResponse(ok=True, message="Demo bank account removed.")
