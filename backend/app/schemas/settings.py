"""Settings, notification preferences, support tickets, and health check Pydantic schemas."""

from __future__ import annotations

import re
from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

_TX_ID_RE = re.compile(r"^[A-Za-z0-9_-]{3,64}$")


class UserSettingsResponse(BaseModel):
    language: Literal["en", "hi", "kn"]
    theme: Literal["light", "dark", "system"]
    auto_session_lock: bool
    session_timeout_minutes: Literal[1, 5, 10, 15]
    require_auth_on_reopen: bool
    show_wallet_balance: bool
    hide_sensitive_transaction_details: bool
    prefer_webauthn_passkey: bool
    symbol_auth_enabled: bool
    stronger_auth_above_2000: bool
    enable_offline_payment_attempts: bool
    auto_sync_when_online: bool
    notify_offline_created: bool
    notify_offline_received: bool
    notify_sync_starts: bool
    notify_sync_outcome: bool
    updated_at: datetime


class UserSettingsUpdateRequest(BaseModel):
    language: Optional[Literal["en", "hi", "kn"]] = None
    theme: Optional[Literal["light", "dark", "system"]] = None
    auto_session_lock: Optional[bool] = None
    session_timeout_minutes: Optional[Literal[1, 5, 10, 15]] = None
    require_auth_on_reopen: Optional[bool] = None
    show_wallet_balance: Optional[bool] = None
    hide_sensitive_transaction_details: Optional[bool] = None
    prefer_webauthn_passkey: Optional[bool] = None
    symbol_auth_enabled: Optional[bool] = None
    stronger_auth_above_2000: Optional[bool] = None
    enable_offline_payment_attempts: Optional[bool] = None
    auto_sync_when_online: Optional[bool] = None
    notify_offline_created: Optional[bool] = None
    notify_offline_received: Optional[bool] = None
    notify_sync_starts: Optional[bool] = None
    notify_sync_outcome: Optional[bool] = None


class NotificationPreferencesResponse(BaseModel):
    payment_sent_alerts: bool
    payment_received_alerts: bool
    bank_to_wallet_deposit_alerts: bool
    wallet_to_bank_withdrawal_alerts: bool
    offline_payment_pending_alerts: bool
    offline_sync_completed_alerts: bool
    offline_sync_failed_alerts: bool
    security_alerts: bool
    suspicious_activity_alerts: bool
    login_device_security_alerts: bool
    promotional_notifications: bool
    email_notifications: bool
    delivery_notice: str
    updated_at: datetime


class NotificationPreferencesUpdateRequest(BaseModel):
    payment_sent_alerts: Optional[bool] = None
    payment_received_alerts: Optional[bool] = None
    bank_to_wallet_deposit_alerts: Optional[bool] = None
    wallet_to_bank_withdrawal_alerts: Optional[bool] = None
    offline_payment_pending_alerts: Optional[bool] = None
    offline_sync_completed_alerts: Optional[bool] = None
    offline_sync_failed_alerts: Optional[bool] = None
    security_alerts: Optional[bool] = None
    suspicious_activity_alerts: Optional[bool] = None
    login_device_security_alerts: Optional[bool] = None
    promotional_notifications: Optional[bool] = None
    email_notifications: Optional[bool] = None


class SupportTicketCreateRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "category": "PAYMENT_ISSUE",
                "description": "Demo transfer receipt amount check during Stage 9 testing.",
                "related_transaction_id": "VPAY-W2W-9F3A1B2C",
            }
        }
    )

    category: Literal[
        "PAYMENT_ISSUE",
        "VOICE_RECOGNITION",
        "WALLET_BALANCE",
        "OFFLINE_SYNC",
        "SECURITY_PRIVACY",
        "ACCOUNT_PROFILE",
        "OTHER",
    ]
    description: str = Field(..., min_length=15, max_length=1000)
    related_transaction_id: Optional[str] = Field(default=None, max_length=64)

    @field_validator("description")
    @classmethod
    def clean_desc(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 15:
            raise ValueError("Problem description must be at least 15 characters.")
        return cleaned

    @field_validator("related_transaction_id")
    @classmethod
    def check_tx_id(cls, v: Optional[str]) -> Optional[str]:
        if v is None or v.strip() == "":
            return None
        cleaned = v.strip()
        if not _TX_ID_RE.match(cleaned):
            raise ValueError(
                "Related transaction ID may only contain letters, numbers, hyphens, or underscores."
            )
        return cleaned


class SupportTicketResponse(BaseModel):
    ticket_id: str
    category: str
    description: str
    related_transaction_id: Optional[str] = None
    status: str
    created_at: datetime
    notice: str


class SupportTicketListResponse(BaseModel):
    tickets: List[SupportTicketResponse]


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    version: str
    environment: str
    database_connected: bool
    database_dialect: str
    simulated_integrations: List[str]
