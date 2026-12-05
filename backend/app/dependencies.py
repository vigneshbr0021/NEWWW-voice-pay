"""FastAPI authentication, session validation, and rate-limiting dependencies."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timezone
from typing import Optional

import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.models.device import UserDevice
from app.models.user import AuthenticationSession, User
from app.security import decode_access_token, hash_token, rate_limiter, utc_now

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass
class AuthenticatedContext:
    user: User
    session: AuthenticationSession
    device: Optional[UserDevice]


def _ensure_aware(dt):
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def enforce_rate_limit(
    request: Request,
    *,
    scope: str,
    limit: int,
    identifier: Optional[str] = None,
) -> None:
    client_host = request.client.host if request.client else "unknown"
    key = f"{scope}:{identifier or client_host}"
    allowed, retry_after = rate_limiter.check_and_record(key, limit=limit, window_seconds=60)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many requests. Please retry after {retry_after} seconds.",
            headers={"Retry-After": str(retry_after)},
        )


def get_current_auth(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedContext:
    """Authenticate Bearer JWT and verify active, unrevoked DB session and verified user."""
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        claims = decode_access_token(credentials.credentials, settings)
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except jwt.InvalidTokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user_id = claims.get("sub")
    session_id = claims.get("sid")
    jti = claims.get("jti")
    if not user_id or not session_id or not jti:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
        )

    jti_hash = hash_token(str(jti), settings.resolved_secret_key())
    auth_session = (
        db.query(AuthenticationSession)
        .filter(
            AuthenticationSession.id == str(session_id),
            AuthenticationSession.user_id == str(user_id),
            AuthenticationSession.token_jti_hash == jti_hash,
        )
        .first()
    )
    if not auth_session or auth_session.is_revoked:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session has been revoked or signed out.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    expires_at = _ensure_aware(auth_session.expires_at)
    if expires_at is not None and expires_at <= utc_now():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user = db.query(User).filter(User.id == str(user_id)).first()
    if not user or not user.mobile_verified or not user.email_verified:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Account is not active or verified.",
        )

    device: Optional[UserDevice] = None
    if auth_session.device_id:
        device = (
            db.query(UserDevice)
            .filter(
                UserDevice.id == auth_session.device_id,
                UserDevice.user_id == user.id,
            )
            .first()
        )
        if device and not device.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="This device has been revoked. Please sign in again.",
                headers={"WWW-Authenticate": "Bearer"},
            )

    return AuthenticatedContext(user=user, session=auth_session, device=device)
