"""Authentication, OTP lifecycle, session issuance, and password reset service."""

from __future__ import annotations

import logging
import secrets
from datetime import timedelta, timezone
from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.config import Settings
from app.models.device import UserDevice
from app.models.profile import UserProfile
from app.models.settings import NotificationPreference, UserSetting
from app.models.user import AuthenticationSession, OtpVerification, User
from app.models.wallet import LinkedBankAccount, Wallet, WalletBalance
from app.schemas.auth import (
    AuthenticatedUserSummary,
    AuthTokenResponse,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    OtpChallengeResponse,
    ResetPasswordRequest,
    SignInRequest,
    SignUpRequest,
    SignUpResponse,
    VerifyOtpRequest,
    VerifyOtpResponse,
)
from app.security import (
    create_access_token,
    generate_secure_otp_code,
    hash_password,
    hash_token,
    mask_account_number,
    mask_email,
    mask_mobile,
    utc_now,
    verify_hmac_digest,
    verify_password,
)

logger = logging.getLogger("voicepay.auth")


def _ensure_aware(dt):
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def build_user_summary(user: User, db: Session) -> AuthenticatedUserSummary:
    wallet = db.query(Wallet).filter(Wallet.user_id == user.id).first()
    profile = db.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    return AuthenticatedUserSummary(
        id=user.id,
        full_name=user.full_name,
        country_code=user.country_code,
        mobile_number_masked=mask_mobile(user.country_code, user.mobile_number),
        e164_mobile_masked=mask_mobile(user.country_code, user.mobile_number),
        email=user.email,
        email_masked=mask_email(user.email),
        mobile_verified=user.mobile_verified,
        email_verified=user.email_verified,
        account_status=user.account_status,
        wallet_id=wallet.wallet_code if wallet else None,
        profile_picture_ref=profile.profile_picture_ref if profile else None,
        created_at=user.created_at,
    )


def _create_otp_challenge(
    db: Session,
    *,
    user: User,
    channel: str,
    purpose: str,
    destination_masked: str,
    settings: Settings,
) -> OtpChallengeResponse:
    # Invalidate any unconsumed older OTPs for the same user & purpose
    now = utc_now()
    (
        db.query(OtpVerification)
        .filter(
            OtpVerification.user_id == user.id,
            OtpVerification.purpose == purpose,
            OtpVerification.consumed_at.is_(None),
        )
        .update({"consumed_at": now})
    )

    code, is_dev_mock = generate_secure_otp_code(settings)
    expires_at = now + timedelta(seconds=settings.otp_expire_seconds)
    record = OtpVerification(
        user_id=user.id,
        channel=channel,
        purpose=purpose,
        destination_masked=destination_masked,
        code_hash=hash_token(code, settings.resolved_secret_key()),
        attempts=0,
        max_attempts=settings.otp_max_attempts,
        is_dev_mock=is_dev_mock,
        expires_at=expires_at,
    )
    db.add(record)
    db.flush()

    hint = (
        f"Development mock OTP active: {code} (disabled outside development)."
        if is_dev_mock
        else None
    )
    return OtpChallengeResponse(
        challenge_id=record.id,
        channel=channel,  # type: ignore[arg-type]
        purpose=purpose,
        destination_masked=destination_masked,
        expires_at=expires_at,
        dev_mock_otp_hint=hint,
    )


def _issue_session_token(
    db: Session,
    *,
    user: User,
    device: Optional[UserDevice],
    settings: Settings,
) -> AuthTokenResponse:
    jti = secrets.token_urlsafe(24)
    jti_hash = hash_token(jti, settings.resolved_secret_key())
    session_row = AuthenticationSession(
        user_id=user.id,
        device_id=device.id if device else None,
        token_jti_hash=jti_hash,
        is_revoked=False,
        expires_at=utc_now() + timedelta(minutes=settings.access_token_expire_minutes),
    )
    db.add(session_row)
    db.flush()

    token, expires_at = create_access_token(
        user_id=user.id,
        session_id=session_row.id,
        jti=jti,
        settings=settings,
    )
    session_row.expires_at = expires_at
    if device:
        device.last_active_at = utc_now()
    db.flush()

    return AuthTokenResponse(
        access_token=token,
        token_type="bearer",
        expires_at=expires_at,
        session_id=session_row.id,
        device_id=device.id if device else None,
        user=build_user_summary(user, db),
    )


def signup_user(
    db: Session,
    payload: SignUpRequest,
    settings: Settings,
) -> SignUpResponse:
    normalized_email = payload.email.strip().lower()
    e164_mobile = f"{payload.country_code}{payload.mobile_number}"

    existing_mobile = db.query(User).filter(User.e164_mobile == e164_mobile).first()
    if existing_mobile:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this mobile number already exists.",
        )

    existing_email = db.query(User).filter(User.email == normalized_email).first()
    if existing_email:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email address already exists.",
        )

    wallet_code = f"VPAY-INR-{secrets.token_hex(4).upper()}"
    user = User(
        full_name=payload.full_name,
        country_code=payload.country_code,
        mobile_number=payload.mobile_number,
        e164_mobile=e164_mobile,
        email=normalized_email,
        password_hash=hash_password(payload.password),
        mobile_verified=False,
        email_verified=False,
        account_status="PENDING_VERIFICATION",
    )
    db.add(user)
    db.flush()

    profile = UserProfile(user_id=user.id, kyc_status="NOT_STARTED")
    wallet = Wallet(
        wallet_code=wallet_code,
        user_id=user.id,
        currency="INR",
        status="ACTIVE",
        is_demo_wallet=True,
        max_balance_paise=settings.max_wallet_balance_paise,
        daily_deposit_limit_paise=settings.daily_deposit_limit_paise,
        daily_transfer_limit_paise=settings.daily_transfer_limit_paise,
        daily_withdrawal_limit_paise=settings.daily_withdrawal_limit_paise,
        single_tx_limit_paise=settings.single_tx_limit_paise,
    )
    db.add(profile)
    db.add(wallet)
    db.flush()

    wallet_balance = WalletBalance(
        wallet_id=wallet.id,
        available_balance_paise=settings.initial_demo_wallet_paise,
        reserved_offline_paise=0,
        pending_sync_paise=0,
    )
    user_settings = UserSetting(user_id=user.id)
    notif_prefs = NotificationPreference(user_id=user.id)
    primary_device = UserDevice(
        user_id=user.id,
        device_name=(payload.device_name or "Primary Web Browser").strip(),
        device_type=(payload.device_type or "Web Browser").strip(),
        is_active=True,
        attestation_status="NOT_ATTESTED_DEV",
    )
    demo_bank = LinkedBankAccount(
        user_id=user.id,
        bank_name="VoicePay Demo State Bank (DEMO)",
        account_holder_name=user.full_name,
        account_type="SAVINGS",
        masked_account_number=mask_account_number("4821"),
        ifsc_code="VPAY0001042",
        is_demo_account=True,
        is_active=True,
        provider_adapter="DEV_SIMULATED_BANK_ADAPTER",
    )
    db.add_all([wallet_balance, user_settings, notif_prefs, primary_device, demo_bank])

    otp_challenge = _create_otp_challenge(
        db,
        user=user,
        channel="MOBILE",
        purpose="SIGNUP_MOBILE",
        destination_masked=mask_mobile(user.country_code, user.mobile_number),
        settings=settings,
    )
    db.commit()
    logger.info("Registered new VoicePay account user_id=%s (pending OTP)", user.id)

    return SignUpResponse(
        user_id=user.id,
        full_name=user.full_name,
        e164_mobile=mask_mobile(user.country_code, user.mobile_number),
        email=mask_email(user.email),
        mobile_verified=False,
        email_verified=False,
        otp_challenge=otp_challenge,
        message="Account created. Verify your mobile OTP, then your email OTP to activate your wallet.",
    )


def verify_otp_challenge(
    db: Session,
    payload: VerifyOtpRequest,
    settings: Settings,
) -> VerifyOtpResponse:
    otp = db.query(OtpVerification).filter(OtpVerification.id == payload.challenge_id).first()
    if not otp:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired verification code.",
        )

    now = utc_now()
    if otp.consumed_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This verification code has already been used.",
        )

    expires_at = _ensure_aware(otp.expires_at)
    if expires_at is not None and expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Verification code has expired. Please request a new OTP.",
        )

    if otp.attempts >= otp.max_attempts:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Maximum OTP verification attempts exceeded. Please request a new OTP.",
        )

    if not verify_hmac_digest(payload.otp_code, otp.code_hash, settings.resolved_secret_key()):
        otp.attempts += 1
        db.commit()
        remaining = max(0, otp.max_attempts - otp.attempts)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Incorrect verification code. {remaining} attempt(s) remaining.",
        )

    otp.consumed_at = now
    user = db.query(User).filter(User.id == otp.user_id).first()
    if not user:
        db.commit()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")

    if otp.purpose == "SIGNUP_MOBILE":
        user.mobile_verified = True
        next_challenge = _create_otp_challenge(
            db,
            user=user,
            channel="EMAIL",
            purpose="SIGNUP_EMAIL",
            destination_masked=mask_email(user.email),
            settings=settings,
        )
        db.commit()
        return VerifyOtpResponse(
            verified=True,
            channel="MOBILE",
            purpose=otp.purpose,
            account_activated=False,
            next_otp_challenge=next_challenge,
            auth_session=None,
            message="Mobile number verified. Complete email OTP verification to activate your account.",
        )

    if otp.purpose == "SIGNUP_EMAIL":
        user.email_verified = True
        if user.mobile_verified:
            user.account_status = "ACTIVE"
        device = (
            db.query(UserDevice)
            .filter(UserDevice.user_id == user.id, UserDevice.is_active.is_(True))
            .order_by(UserDevice.registered_at.asc())
            .first()
        )
        auth_session = _issue_session_token(db, user=user, device=device, settings=settings)
        db.commit()
        return VerifyOtpResponse(
            verified=True,
            channel="EMAIL",
            purpose=otp.purpose,
            account_activated=True,
            next_otp_challenge=None,
            auth_session=auth_session,
            message="Email verified. Your VoicePay account and DEMO wallet are now active.",
        )

    db.commit()
    return VerifyOtpResponse(
        verified=True,
        channel=otp.channel,  # type: ignore[arg-type]
        purpose=otp.purpose,
        account_activated=user.account_status == "ACTIVE",
        message="Verification completed.",
    )


def signin_user(
    db: Session,
    payload: SignInRequest,
    settings: Settings,
) -> AuthTokenResponse:
    e164_mobile = f"{payload.country_code}{payload.mobile_number}"
    user = db.query(User).filter(User.e164_mobile == e164_mobile).first()

    # Deliberately generic error to avoid leaking whether an account or password is valid
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid mobile number or password.",
        )

    if not user.mobile_verified or not user.email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account verification is incomplete. Complete mobile and email OTP verification first.",
        )

    active_devices = (
        db.query(UserDevice)
        .filter(UserDevice.user_id == user.id, UserDevice.is_active.is_(True))
        .order_by(UserDevice.last_active_at.desc())
        .all()
    )

    device: Optional[UserDevice] = None
    if payload.device_name:
        requested = payload.device_name.strip().lower()
        for existing in active_devices:
            if existing.device_name.strip().lower() == requested:
                device = existing
                break
        if device is None:
            if len(active_devices) < settings.max_devices_per_account:
                device = UserDevice(
                    user_id=user.id,
                    device_name=payload.device_name.strip(),
                    device_type=(payload.device_type or "Web Browser").strip(),
                    is_active=True,
                    attestation_status="NOT_ATTESTED_DEV",
                )
                db.add(device)
                db.flush()
            else:
                device = active_devices[0]
    elif active_devices:
        device = active_devices[0]
    else:
        device = UserDevice(
            user_id=user.id,
            device_name="Primary Web Browser",
            device_type="Web Browser",
            is_active=True,
            attestation_status="NOT_ATTESTED_DEV",
        )
        db.add(device)
        db.flush()

    auth_response = _issue_session_token(db, user=user, device=device, settings=settings)
    db.commit()
    logger.info("User signed in user_id=%s session_id=%s", user.id, auth_response.session_id)
    return auth_response


def logout_session(db: Session, auth_session: AuthenticationSession) -> None:
    auth_session.is_revoked = True
    auth_session.revoked_at = utc_now()
    db.commit()
    logger.info("Signed out session_id=%s", auth_session.id)


def logout_all_sessions(db: Session, user: User) -> int:
    from app.services.security_service import record_security_event

    now = utc_now()
    revoked_count = (
        db.query(AuthenticationSession)
        .filter(
            AuthenticationSession.user_id == user.id,
            AuthenticationSession.is_revoked.is_(False),
        )
        .update({"is_revoked": True, "revoked_at": now})
    )
    record_security_event(
        db,
        user_id=user.id,
        kind="LOGOUT_ALL_DEVICES",
        outcome="INFO",
        summary=f"Signed out of all active sessions ({int(revoked_count)} session(s) revoked).",
    )
    db.commit()
    logger.info("Signed out all sessions user_id=%s count=%s", user.id, revoked_count)
    return int(revoked_count)


def start_forgot_password(
    db: Session,
    payload: ForgotPasswordRequest,
    settings: Settings,
) -> ForgotPasswordResponse:
    user: Optional[User] = None
    channel = "MOBILE"
    destination_masked = ""

    if payload.mobile_number:
        digits = "".join(ch for ch in payload.mobile_number if ch.isdigit())
        e164 = f"{payload.country_code.strip()}{digits}"
        user = db.query(User).filter(User.e164_mobile == e164).first()
        channel = "MOBILE"
        destination_masked = mask_mobile(payload.country_code.strip(), digits)
    elif payload.email:
        user = db.query(User).filter(User.email == payload.email.strip().lower()).first()
        channel = "EMAIL"
        destination_masked = mask_email(payload.email.strip().lower())

    generic_msg = (
        "If an active VoicePay account matches those details, a password reset OTP has been generated."
    )
    if not user:
        return ForgotPasswordResponse(message=generic_msg, otp_challenge=None)

    challenge = _create_otp_challenge(
        db,
        user=user,
        channel=channel,
        purpose="PASSWORD_RESET",
        destination_masked=destination_masked,
        settings=settings,
    )
    db.commit()
    return ForgotPasswordResponse(message=generic_msg, otp_challenge=challenge)


def complete_reset_password(
    db: Session,
    payload: ResetPasswordRequest,
    settings: Settings,
) -> None:
    otp = (
        db.query(OtpVerification)
        .filter(
            OtpVerification.id == payload.challenge_id,
            OtpVerification.purpose == "PASSWORD_RESET",
        )
        .first()
    )
    if not otp or otp.consumed_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or already-used password reset OTP.",
        )

    now = utc_now()
    expires_at = _ensure_aware(otp.expires_at)
    if expires_at is not None and expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password reset OTP has expired.",
        )

    if otp.attempts >= otp.max_attempts:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Maximum OTP verification attempts exceeded.",
        )

    if not verify_hmac_digest(payload.otp_code, otp.code_hash, settings.resolved_secret_key()):
        otp.attempts += 1
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Incorrect verification code.",
        )

    user = db.query(User).filter(User.id == otp.user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")

    otp.consumed_at = now
    user.password_hash = hash_password(payload.new_password)

    # Revoke all existing sessions on password reset for defense in depth
    (
        db.query(AuthenticationSession)
        .filter(
            AuthenticationSession.user_id == user.id,
            AuthenticationSession.is_revoked.is_(False),
        )
        .update({"is_revoked": True, "revoked_at": now})
    )
    db.commit()
    logger.info("Password reset completed and sessions revoked for user_id=%s", user.id)
