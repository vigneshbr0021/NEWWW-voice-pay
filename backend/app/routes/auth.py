"""Authentication REST API routes (/auth/*)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.dependencies import AuthenticatedContext, enforce_rate_limit, get_current_auth
from app.schemas.auth import (
    AuthenticatedUserSummary,
    AuthTokenResponse,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    MessageResponse,
    ResetPasswordRequest,
    SignInRequest,
    SignUpRequest,
    SignUpResponse,
    VerifyOtpRequest,
    VerifyOtpResponse,
    VerifyPasswordRequest,
)
from app.security import verify_password
from app.services import auth_service

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post(
    "/signup",
    response_model=SignUpResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new VoicePay account and issue initial mobile OTP",
)
def signup(
    payload: SignUpRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> SignUpResponse:
    enforce_rate_limit(
        request,
        scope="auth_signup",
        limit=settings.rate_limit_auth_per_minute,
        identifier=f"{payload.country_code}{payload.mobile_number}",
    )
    return auth_service.signup_user(db, payload, settings)


@router.post(
    "/verify-otp",
    response_model=VerifyOtpResponse,
    summary="Verify a mobile or email OTP challenge",
)
def verify_otp(
    payload: VerifyOtpRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> VerifyOtpResponse:
    enforce_rate_limit(
        request,
        scope="auth_verify_otp",
        limit=settings.rate_limit_otp_per_minute,
        identifier=payload.challenge_id,
    )
    return auth_service.verify_otp_challenge(db, payload, settings)


@router.post(
    "/signin",
    response_model=AuthTokenResponse,
    summary="Sign in with registered mobile number and password",
)
def signin(
    payload: SignInRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthTokenResponse:
    enforce_rate_limit(
        request,
        scope="auth_signin",
        limit=settings.rate_limit_auth_per_minute,
        identifier=f"{payload.country_code}{payload.mobile_number}",
    )
    return auth_service.signin_user(db, payload, settings)


@router.post(
    "/logout",
    response_model=MessageResponse,
    summary="Revoke the active authentication session",
)
def logout(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> MessageResponse:
    auth_service.logout_session(db, auth.session)
    return MessageResponse(ok=True, message="Signed out cleanly. Active session revoked.")


@router.post(
    "/logout-all",
    response_model=MessageResponse,
    summary="Revoke all active authentication sessions across all devices",
)
def logout_all(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> MessageResponse:
    revoked_count = auth_service.logout_all_sessions(db, auth.user)
    return MessageResponse(
        ok=True,
        message=f"Signed out of all devices ({revoked_count} active session(s) revoked).",
    )


@router.get(
    "/me",
    response_model=AuthenticatedUserSummary,
    summary="Retrieve the currently authenticated VoicePay user",
)
def get_me(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> AuthenticatedUserSummary:
    return auth_service.build_user_summary(auth.user, db)


@router.post(
    "/forgot-password",
    response_model=ForgotPasswordResponse,
    summary="Request a password reset OTP challenge",
)
def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ForgotPasswordResponse:
    identifier = payload.email or payload.mobile_number or "unknown"
    enforce_rate_limit(
        request,
        scope="auth_forgot_pw",
        limit=settings.rate_limit_otp_per_minute,
        identifier=str(identifier),
    )
    return auth_service.start_forgot_password(db, payload, settings)


@router.post(
    "/reset-password",
    response_model=MessageResponse,
    summary="Verify reset OTP and set a new password (revokes all active sessions)",
)
def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> MessageResponse:
    enforce_rate_limit(
        request,
        scope="auth_reset_pw",
        limit=settings.rate_limit_otp_per_minute,
        identifier=payload.challenge_id,
    )
    auth_service.complete_reset_password(db, payload, settings)
    return MessageResponse(
        ok=True,
        message="Password updated successfully. Please sign in with your new password.",
    )


@router.post(
    "/verify-password",
    response_model=MessageResponse,
    summary="Verify the authenticated user's account password without creating a new session",
)
def verify_account_password(
    payload: VerifyPasswordRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    settings: Settings = Depends(get_settings),
) -> MessageResponse:
    enforce_rate_limit(
        request,
        scope="auth_verify_pw",
        limit=settings.rate_limit_auth_per_minute,
        identifier=auth.user.id,
    )
    matched = verify_password(payload.password, auth.user.password_hash)
    return MessageResponse(
        ok=matched,
        message="Password verified." if matched else "Incorrect account password.",
    )
