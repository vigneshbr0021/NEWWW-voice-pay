"""Stage 11 Advanced Cryptographic REST API routes (7 authenticated /crypto/* endpoints).

Endpoints:
- POST /crypto/keys/register
- POST /crypto/keys/rotate
- GET  /crypto/keys/{device_id}/public
- POST /crypto/sign
- POST /crypto/verify
- POST /crypto/transaction/hash
- POST /crypto/ownership/verify

All endpoints enforce authentication via `get_current_auth`. Private keys are NEVER exposed
in any HTTP response and signing is strictly restricted to the authenticated user's own active device.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.dependencies import AuthenticatedContext, enforce_rate_limit, get_current_auth
from app.schemas.crypto_security import (
    CryptoSignRequest,
    CryptoSignResponse,
    CryptoVerifyRequest,
    CryptoVerifyResponse,
    KeyRegisterRequest,
    KeyRotateRequest,
    OwnershipVerifyRequest,
    OwnershipVerifyResponse,
    PublicKeyResponse,
    TransactionHashRequest,
    TransactionHashResponse,
)
from app.services import stage11_security_service

router = APIRouter(prefix="/crypto", tags=["Advanced Cryptography (Stage 11)"])


@router.post(
    "/keys/register",
    response_model=PublicKeyResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register or provision a per-device Ed25519 key pair (returns public key metadata only)",
)
def register_key(
    payload: KeyRegisterRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> PublicKeyResponse:
    return stage11_security_service.register_device_key(db, auth.user, payload)


@router.post(
    "/keys/rotate",
    response_model=PublicKeyResponse,
    summary="Rotate an active device Ed25519 key pair while preserving audit history",
)
def rotate_key(
    payload: KeyRotateRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> PublicKeyResponse:
    return stage11_security_service.rotate_device_key(db, auth.user, payload)


@router.get(
    "/keys/{device_id}/public",
    response_model=PublicKeyResponse,
    summary="Retrieve the active public key and SHA-256 fingerprint for a device",
)
def get_public_key(
    device_id: str,
    _auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> PublicKeyResponse:
    return stage11_security_service.get_device_public_key(db, device_id)


@router.post(
    "/sign",
    response_model=CryptoSignResponse,
    summary="Sign a canonical JSON payload strictly for the authenticated user's own active device",
)
def sign_payload(
    payload: CryptoSignRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> CryptoSignResponse:
    enforce_rate_limit(
        request,
        scope="crypto_sign",
        limit=settings.rate_limit_payment_per_minute,
        identifier=auth.user.id,
    )
    return stage11_security_service.sign_authorized_payload(db, auth.user, payload)


@router.post(
    "/verify",
    response_model=CryptoVerifyResponse,
    summary="Independently verify an Ed25519 or ECDSA P-256 signature over canonical JSON",
)
def verify_signature(
    payload: CryptoVerifyRequest,
    _auth: AuthenticatedContext = Depends(get_current_auth),
) -> CryptoVerifyResponse:
    return stage11_security_service.verify_crypto_signature(payload)


@router.post(
    "/transaction/hash",
    response_model=TransactionHashResponse,
    summary="Compute deterministic canonical JSON and SHA-256 hash for a Stage 11 transaction",
)
def hash_transaction(
    payload: TransactionHashRequest,
    _auth: AuthenticatedContext = Depends(get_current_auth),
) -> TransactionHashResponse:
    return stage11_security_service.hash_canonical_transaction(payload)


@router.post(
    "/ownership/verify",
    response_model=OwnershipVerifyResponse,
    summary="Verify current ownership, issuer authenticity, lineage, value conservation, and spent state",
)
def verify_ownership(
    payload: OwnershipVerifyRequest,
    _auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> OwnershipVerifyResponse:
    return stage11_security_service.verify_ownership(db, payload)
