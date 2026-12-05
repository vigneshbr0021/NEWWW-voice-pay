"""Notification preferences persistence service (honest disclosure of delivery status)."""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.models.settings import NotificationPreference
from app.models.user import User
from app.schemas.settings import (
    NotificationPreferencesResponse,
    NotificationPreferencesUpdateRequest,
)
from app.security import utc_now

NOTIFICATION_DELIVERY_NOTICE = (
    "Preferences are persisted in the VoicePay database. Real email, SMS, and push "
    "notifications are not delivered until an external provider is connected."
)


def _get_or_create_prefs(db: Session, user: User) -> NotificationPreference:
    prefs = (
        db.query(NotificationPreference)
        .filter(NotificationPreference.user_id == user.id)
        .first()
    )
    if not prefs:
        prefs = NotificationPreference(user_id=user.id)
        db.add(prefs)
        db.commit()
        db.refresh(prefs)
    return prefs


def _serialize(prefs: NotificationPreference) -> NotificationPreferencesResponse:
    return NotificationPreferencesResponse(
        payment_sent_alerts=prefs.payment_sent_alerts,
        payment_received_alerts=prefs.payment_received_alerts,
        bank_to_wallet_deposit_alerts=prefs.bank_to_wallet_deposit_alerts,
        wallet_to_bank_withdrawal_alerts=prefs.wallet_to_bank_withdrawal_alerts,
        offline_payment_pending_alerts=prefs.offline_payment_pending_alerts,
        offline_sync_completed_alerts=prefs.offline_sync_completed_alerts,
        offline_sync_failed_alerts=prefs.offline_sync_failed_alerts,
        security_alerts=prefs.security_alerts,
        suspicious_activity_alerts=prefs.suspicious_activity_alerts,
        login_device_security_alerts=prefs.login_device_security_alerts,
        promotional_notifications=prefs.promotional_notifications,
        email_notifications=prefs.email_notifications,
        delivery_notice=NOTIFICATION_DELIVERY_NOTICE,
        updated_at=prefs.updated_at,
    )


def get_notification_preferences(db: Session, user: User) -> NotificationPreferencesResponse:
    return _serialize(_get_or_create_prefs(db, user))


def update_notification_preferences(
    db: Session,
    user: User,
    payload: NotificationPreferencesUpdateRequest,
) -> NotificationPreferencesResponse:
    prefs = _get_or_create_prefs(db, user)
    updates = payload.model_dump(exclude_unset=True)
    for field_name, value in updates.items():
        setattr(prefs, field_name, value)
    prefs.updated_at = utc_now()
    db.commit()
    db.refresh(prefs)
    return _serialize(prefs)
