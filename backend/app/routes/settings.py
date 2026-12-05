"""User settings and support ticket REST API routes (/settings, /support/tickets)."""

from __future__ import annotations

import secrets

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import AuthenticatedContext, get_current_auth
from app.models.settings import SupportTicket, UserSetting
from app.models.user import User
from app.schemas.settings import (
    SupportTicketCreateRequest,
    SupportTicketListResponse,
    SupportTicketResponse,
    UserSettingsResponse,
    UserSettingsUpdateRequest,
)
from app.security import utc_now

router = APIRouter(tags=["Settings & Support"])

SUPPORT_TICKET_NOTICE = (
    "Saved to the VoicePay development database. No external customer-support desk "
    "or email delivery integration is connected in Stage 9."
)


def _get_or_create_settings(db: Session, user: User) -> UserSetting:
    row = db.query(UserSetting).filter(UserSetting.user_id == user.id).first()
    if not row:
        row = UserSetting(user_id=user.id)
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


def _serialize_settings(row: UserSetting) -> UserSettingsResponse:
    return UserSettingsResponse(
        language=row.language,  # type: ignore[arg-type]
        theme=row.theme,  # type: ignore[arg-type]
        auto_session_lock=row.auto_session_lock,
        session_timeout_minutes=row.session_timeout_minutes,  # type: ignore[arg-type]
        require_auth_on_reopen=row.require_auth_on_reopen,
        show_wallet_balance=row.show_wallet_balance,
        hide_sensitive_transaction_details=row.hide_sensitive_transaction_details,
        prefer_webauthn_passkey=row.prefer_webauthn_passkey,
        symbol_auth_enabled=row.symbol_auth_enabled,
        stronger_auth_above_2000=row.stronger_auth_above_2000,
        enable_offline_payment_attempts=row.enable_offline_payment_attempts,
        auto_sync_when_online=row.auto_sync_when_online,
        notify_offline_created=row.notify_offline_created,
        notify_offline_received=row.notify_offline_received,
        notify_sync_starts=row.notify_sync_starts,
        notify_sync_outcome=row.notify_sync_outcome,
        updated_at=row.updated_at,
    )


def _serialize_ticket(ticket: SupportTicket) -> SupportTicketResponse:
    return SupportTicketResponse(
        ticket_id=ticket.ticket_id,
        category=ticket.category,
        description=ticket.description,
        related_transaction_id=ticket.related_transaction_id,
        status=ticket.status,
        created_at=ticket.created_at,
        notice=SUPPORT_TICKET_NOTICE,
    )


@router.get(
    "/settings",
    response_model=UserSettingsResponse,
    summary="Retrieve persisted settings for the authenticated user",
)
def get_settings_route(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> UserSettingsResponse:
    return _serialize_settings(_get_or_create_settings(db, auth.user))


@router.put(
    "/settings",
    response_model=UserSettingsResponse,
    summary="Update persisted settings for the authenticated user",
)
def update_settings_route(
    payload: UserSettingsUpdateRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> UserSettingsResponse:
    row = _get_or_create_settings(db, auth.user)
    updates = payload.model_dump(exclude_unset=True)
    for field_name, value in updates.items():
        setattr(row, field_name, value)
    row.updated_at = utc_now()
    db.commit()
    db.refresh(row)
    return _serialize_settings(row)


@router.post(
    "/support/tickets",
    response_model=SupportTicketResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a user-scoped support ticket",
)
def create_support_ticket(
    payload: SupportTicketCreateRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> SupportTicketResponse:
    ticket = SupportTicket(
        ticket_id=f"VPAY-SUP-{secrets.token_hex(4).upper()}",
        user_id=auth.user.id,
        category=payload.category,
        description=payload.description,
        related_transaction_id=payload.related_transaction_id,
        status="OPEN_DEV",
    )
    db.add(ticket)
    db.commit()
    db.refresh(ticket)
    return _serialize_ticket(ticket)


@router.get(
    "/support/tickets",
    response_model=SupportTicketListResponse,
    summary="List support tickets owned by the authenticated user",
)
def list_support_tickets(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> SupportTicketListResponse:
    rows = (
        db.query(SupportTicket)
        .filter(SupportTicket.user_id == auth.user.id)
        .order_by(SupportTicket.created_at.desc())
        .all()
    )
    return SupportTicketListResponse(tickets=[_serialize_ticket(t) for t in rows])
