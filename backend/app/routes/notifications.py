"""Notification preferences REST API routes (/notifications/preferences)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import AuthenticatedContext, get_current_auth
from app.schemas.settings import (
    NotificationPreferencesResponse,
    NotificationPreferencesUpdateRequest,
)
from app.services import notification_service

router = APIRouter(prefix="/notifications", tags=["Notifications"])


@router.get(
    "/preferences",
    response_model=NotificationPreferencesResponse,
    summary="Retrieve all 12 notification preferences for the authenticated user",
)
def get_notification_preferences(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> NotificationPreferencesResponse:
    return notification_service.get_notification_preferences(db, auth.user)


@router.put(
    "/preferences",
    response_model=NotificationPreferencesResponse,
    summary="Update notification preferences for the authenticated user",
)
def update_notification_preferences(
    payload: NotificationPreferencesUpdateRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> NotificationPreferencesResponse:
    return notification_service.update_notification_preferences(db, auth.user, payload)
