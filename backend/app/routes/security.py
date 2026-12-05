"""Security Enhancement REST API routes (/security/*)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header, Query, Request, status
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.dependencies import AuthenticatedContext, enforce_rate_limit, get_current_auth
from app.schemas.auth import AuthTokenResponse, MessageResponse
from app.schemas.security import (
    LivenessChallengeResponse,
    LivenessVerifyRequest,
    LivenessVerifyResponse,
    PasskeyLoginOptionsRequest,
    PasskeyLoginOptionsResponse,
    PasskeyLoginVerifyRequest,
    PasskeyRegisterOptionsRequest,
    PasskeyRegisterOptionsResponse,
    PasskeyRegisterVerifyRequest,
    PasskeyRegisterVerifyResponse,
    PaymentAuthorizeRequest,
    PaymentAuthorizeResponse,
    SecurityDevicesResponse,
    SecurityEventsResponse,
    SecurityStatusResponse,
)
from app.services import security_service

router = APIRouter(prefix="/security", tags=["Security & Biometrics"])


@router.post(
    "/passkeys/register/options",
    response_model=PasskeyRegisterOptionsResponse,
    summary="Issue WebAuthn registration options for the authenticated user",
)
def passkey_register_options(
    payload: PasskeyRegisterOptionsRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    origin: str | None = Header(default=None),
    host: str | None = Header(default=None),
) -> PasskeyRegisterOptionsResponse:
    return security_service.build_registration_options(
        db,
        user=auth.user,
        payload=payload,
        origin_header=origin,
        host_header=host,
    )


@router.post(
    "/passkeys/register/verify",
    response_model=PasskeyRegisterVerifyResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Verify WebAuthn registration attestation and store public key metadata only",
)
def passkey_register_verify(
    payload: PasskeyRegisterVerifyRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> PasskeyRegisterVerifyResponse:
    return security_service.verify_and_store_passkey_registration(
        db,
        user=auth.user,
        payload=payload,
    )


@router.post(
    "/passkeys/login/options",
    response_model=PasskeyLoginOptionsResponse,
    summary="Issue WebAuthn passkey login challenge options",
)
def passkey_login_options(
    payload: PasskeyLoginOptionsRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    origin: str | None = Header(default=None),
    host: str | None = Header(default=None),
) -> PasskeyLoginOptionsResponse:
    enforce_rate_limit(
        request,
        scope="passkey_login_opts",
        limit=settings.rate_limit_auth_per_minute,
        identifier=payload.mobile_number or "discoverable",
    )
    return security_service.build_login_options(
        db,
        payload=payload,
        origin_header=origin,
        host_header=host,
    )


@router.post(
    "/passkeys/login/verify",
    response_model=AuthTokenResponse,
    summary="Verify WebAuthn assertion signature and issue authenticated session",
)
def passkey_login_verify(
    payload: PasskeyLoginVerifyRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthTokenResponse:
    enforce_rate_limit(
        request,
        scope="passkey_login_verify",
        limit=settings.rate_limit_auth_per_minute,
        identifier=payload.credential_id,
    )
    return security_service.verify_passkey_login(
        db,
        payload=payload,
        settings=settings,
    )


@router.delete(
    "/passkeys/{credential_id}",
    response_model=MessageResponse,
    summary="Remove/revoke an enrolled passkey belonging to the authenticated user",
)
def delete_passkey(
    credential_id: str,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> MessageResponse:
    label = security_service.delete_passkey(
        db,
        user=auth.user,
        credential_id=credential_id,
    )
    return MessageResponse(ok=True, message=f"Passkey '{label}' removed cleanly.")


@router.post(
    "/liveness/challenge",
    response_model=LivenessChallengeResponse,
    summary="Issue a single-use active face-liveness challenge nonce",
)
def liveness_challenge(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> LivenessChallengeResponse:
    return security_service.issue_liveness_challenge(db, user=auth.user)


@router.post(
    "/liveness/verify",
    response_model=LivenessVerifyResponse,
    summary="Verify and consume a single-use active face-liveness challenge outcome",
)
def liveness_verify(
    payload: LivenessVerifyRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> LivenessVerifyResponse:
    return security_service.verify_liveness_challenge(
        db,
        user=auth.user,
        payload=payload,
    )


@router.post(
    "/payments/authorize",
    response_model=PaymentAuthorizeResponse,
    summary="Issue a single-use SHA-256 transaction-bound payment authorization token",
)
def authorize_payment(
    payload: PaymentAuthorizeRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PaymentAuthorizeResponse:
    enforce_rate_limit(
        request,
        scope="security_pay_auth",
        limit=settings.rate_limit_payment_per_minute,
        identifier=auth.user.id,
    )
    return security_service.authorize_payment(
        db,
        user=auth.user,
        payload=payload,
        settings=settings,
    )


@router.get(
    "/devices",
    response_model=SecurityDevicesResponse,
    summary="List registered devices and whether each device has an enrolled passkey",
)
def list_security_devices(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> SecurityDevicesResponse:
    return security_service.list_devices_with_passkeys(
        db,
        user=auth.user,
        current_device_id=auth.session.device_id,
        settings=settings,
    )


@router.delete(
    "/devices/{device_id}",
    response_model=MessageResponse,
    summary="Revoke a registered device and invalidate its sessions",
)
def revoke_security_device(
    device_id: str,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> MessageResponse:
    msg = security_service.revoke_security_device(
        db,
        auth_session=auth.session,
        user=auth.user,
        device_id=device_id,
    )
    return MessageResponse(ok=True, message=msg)


@router.get(
    "/events",
    response_model=SecurityEventsResponse,
    summary="List recent biometric, liveness, payment binding, and device audit events",
)
def list_security_events(
    limit: int = Query(default=40, ge=1, le=100),
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> SecurityEventsResponse:
    return security_service.list_security_events(
        db,
        user=auth.user,
        limit=limit,
    )


@router.get(
    "/status",
    response_model=SecurityStatusResponse,
    summary="Retrieve aggregated biometric enrollment, device, session, and liveness status",
)
def get_security_status(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> SecurityStatusResponse:
    return security_service.get_security_status(
        db,
        user=auth.user,
        settings=settings,
    )
