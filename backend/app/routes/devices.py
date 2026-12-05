"""Device management REST API routes (/devices)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.dependencies import AuthenticatedContext, get_current_auth
from app.models.device import UserDevice
from app.models.user import AuthenticationSession
from app.schemas.user import (
    DeviceListResponse,
    DeviceRegisterRequest,
    DeviceResponse,
    DeviceRevokeResponse,
)
from app.security import utc_now

router = APIRouter(prefix="/devices", tags=["Device Management"])

ATTESTATION_NOTICE = (
    "Development device registration only. Hardware-backed device attestation is not implemented."
)


def _serialize_device(
    device: UserDevice,
    current_device_id: str | None,
) -> DeviceResponse:
    return DeviceResponse(
        device_id=device.id,
        device_name=device.device_name,
        device_type=device.device_type,
        is_active=device.is_active,
        is_current_device=(current_device_id is not None and device.id == current_device_id),
        attestation_status=device.attestation_status,
        attestation_notice=ATTESTATION_NOTICE,
        registered_at=device.registered_at,
        last_active_at=device.last_active_at,
        revoked_at=device.revoked_at,
    )


@router.get(
    "",
    response_model=DeviceListResponse,
    summary="List registered devices for the authenticated account (max 2 active)",
)
def list_devices(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DeviceListResponse:
    devices = (
        db.query(UserDevice)
        .filter(UserDevice.user_id == auth.user.id)
        .order_by(UserDevice.is_active.desc(), UserDevice.last_active_at.desc())
        .all()
    )
    active_count = sum(1 for d in devices if d.is_active)
    current_id = auth.session.device_id
    return DeviceListResponse(
        max_devices=settings.max_devices_per_account,
        active_count=active_count,
        devices=[_serialize_device(d, current_id) for d in devices],
    )


@router.post(
    "/register",
    response_model=DeviceResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new device (rejects a 3rd active device until one is revoked)",
)
def register_device(
    payload: DeviceRegisterRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DeviceResponse:
    active_count = (
        db.query(UserDevice)
        .filter(UserDevice.user_id == auth.user.id, UserDevice.is_active.is_(True))
        .count()
    )
    if active_count >= settings.max_devices_per_account:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Maximum of {settings.max_devices_per_account} active registered devices reached. "
                "Revoke an existing device before registering another."
            ),
        )

    device = UserDevice(
        user_id=auth.user.id,
        device_name=payload.device_name.strip(),
        device_type=payload.device_type.strip(),
        device_fingerprint=payload.device_fingerprint,
        is_active=True,
        attestation_status="NOT_ATTESTED_DEV",
    )
    db.add(device)
    db.commit()
    db.refresh(device)
    return _serialize_device(device, auth.session.device_id)


@router.delete(
    "/{device_id}",
    response_model=DeviceRevokeResponse,
    summary="Revoke a registered device and invalidate its sessions",
)
def revoke_device(
    device_id: str,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> DeviceRevokeResponse:
    device = (
        db.query(UserDevice)
        .filter(
            UserDevice.id == device_id,
            UserDevice.user_id == auth.user.id,
        )
        .first()
    )
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Registered device not found.",
        )
    if not device.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This device has already been revoked.",
        )

    now = utc_now()
    device.is_active = False
    device.revoked_at = now

    sessions_invalidated = (
        db.query(AuthenticationSession)
        .filter(
            AuthenticationSession.user_id == auth.user.id,
            AuthenticationSession.device_id == device.id,
            AuthenticationSession.is_revoked.is_(False),
        )
        .update({"is_revoked": True, "revoked_at": now})
    )
    revoked_current = auth.session.device_id == device.id
    if revoked_current:
        auth.session.is_revoked = True
        auth.session.revoked_at = now

    db.commit()
    return DeviceRevokeResponse(
        ok=True,
        device_id=device.id,
        revoked_current_device=revoked_current,
        sessions_invalidated=int(sessions_invalidated),
        message=(
            "Current device revoked. Your active session has been signed out."
            if revoked_current
            else "Device revoked and associated sessions invalidated."
        ),
    )
