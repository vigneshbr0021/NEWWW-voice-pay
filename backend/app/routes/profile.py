"""User profile and registered member directory routes (/profile, /contacts)."""

from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.dependencies import AuthenticatedContext, get_current_auth
from app.models.profile import UserProfile
from app.models.user import OtpVerification, User
from app.models.wallet import Wallet
from app.schemas.user import (
    DirectoryMemberResponse,
    ProfileResponse,
    ProfileUpdateRequest,
)
from app.security import mask_email, mask_mobile, utc_now, verify_hmac_digest

router = APIRouter(tags=["User Profile"])


def _build_profile_response(user: User, db: Session) -> ProfileResponse:
    profile = db.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    if not profile:
        profile = UserProfile(user_id=user.id, kyc_status="NOT_STARTED")
        db.add(profile)
        db.commit()
        db.refresh(profile)

    wallet = db.query(Wallet).filter(Wallet.user_id == user.id).first()
    return ProfileResponse(
        user_id=user.id,
        full_name=user.full_name,
        country_code=user.country_code,
        mobile_number_masked=mask_mobile(user.country_code, user.mobile_number),
        email=user.email,
        email_masked=mask_email(user.email),
        mobile_verified=user.mobile_verified,
        email_verified=user.email_verified,
        account_status=user.account_status,
        display_note=profile.display_note,
        profile_picture_ref=profile.profile_picture_ref,
        kyc_status=profile.kyc_status,
        wallet_id=wallet.wallet_code if wallet else None,
        created_at=user.created_at,
        updated_at=profile.updated_at,
    )


@router.get(
    "/profile",
    response_model=ProfileResponse,
    summary="Retrieve the authenticated user's profile",
)
def get_profile(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> ProfileResponse:
    return _build_profile_response(auth.user, db)


@router.put(
    "/profile",
    response_model=ProfileResponse,
    summary="Update the authenticated user's own profile",
)
def update_profile(
    payload: ProfileUpdateRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ProfileResponse:
    # Strictly scoped to auth.user — caller can never modify another user's profile
    user = auth.user
    profile = db.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    if not profile:
        profile = UserProfile(user_id=user.id, kyc_status="NOT_STARTED")
        db.add(profile)

    if payload.full_name is not None:
        user.full_name = payload.full_name

    if payload.email is not None:
        normalized_email = payload.email.strip().lower()
        if normalized_email != user.email:
            duplicate = (
                db.query(User)
                .filter(User.email == normalized_email, User.id != user.id)
                .first()
            )
            if duplicate:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="That email address is already registered to another account.",
                )
            user.email = normalized_email

    # Mobile number changes require explicit verification rules
    if payload.mobile_number is not None or payload.country_code is not None:
        next_cc = payload.country_code or user.country_code
        next_mobile = payload.mobile_number or user.mobile_number
        next_e164 = f"{next_cc}{next_mobile}"
        if next_e164 != user.e164_mobile:
            if next_cc == "+91" and (len(next_mobile) != 10 or next_mobile[0] not in "6789"):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Indian (+91) mobile numbers must be 10 digits starting with 6-9.",
                )
            if not payload.mobile_verification_challenge_id or not payload.mobile_verification_otp:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Changing your mobile number requires a verified OTP challenge.",
                )
            otp = (
                db.query(OtpVerification)
                .filter(
                    OtpVerification.id == payload.mobile_verification_challenge_id,
                    OtpVerification.user_id == user.id,
                    OtpVerification.purpose == "MOBILE_CHANGE",
                    OtpVerification.consumed_at.is_(None),
                )
                .first()
            )
            if not otp or not verify_hmac_digest(
                payload.mobile_verification_otp, otp.code_hash, settings.resolved_secret_key()
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid OTP verification for mobile number change.",
                )
            dup_mobile = (
                db.query(User)
                .filter(User.e164_mobile == next_e164, User.id != user.id)
                .first()
            )
            if dup_mobile:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="That mobile number is already registered to another account.",
                )
            otp.consumed_at = utc_now()
            user.country_code = next_cc
            user.mobile_number = next_mobile
            user.e164_mobile = next_e164

    if payload.display_note is not None:
        profile.display_note = payload.display_note.strip() or None

    if payload.profile_picture_ref is not None:
        profile.profile_picture_ref = payload.profile_picture_ref or None

    now = utc_now()
    user.updated_at = now
    profile.updated_at = now
    db.commit()
    db.refresh(user)
    return _build_profile_response(user, db)


@router.get(
    "/contacts",
    response_model=List[DirectoryMemberResponse],
    summary="Search registered active VoicePay members (masked details only)",
)
def search_registered_members(
    q: Optional[str] = Query(default=None, max_length=64),
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> List[DirectoryMemberResponse]:
    query = db.query(User).filter(
        User.id != auth.user.id,
        User.account_status == "ACTIVE",
    )
    if q and q.strip():
        needle = f"%{q.strip()}%"
        query = query.filter(
            or_(
                User.full_name.ilike(needle),
                User.mobile_number.ilike(needle),
            )
        )
    members = query.order_by(User.full_name.asc()).limit(25).all()
    out: List[DirectoryMemberResponse] = []
    for member in members:
        wallet = db.query(Wallet).filter(Wallet.user_id == member.id).first()
        out.append(
            DirectoryMemberResponse(
                user_id=member.id,
                full_name=member.full_name,
                mobile_masked=mask_mobile(member.country_code, member.mobile_number),
                wallet_id=wallet.wallet_code if wallet else None,
            )
        )
    return out
