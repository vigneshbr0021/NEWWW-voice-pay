"""User profile, registered contacts lookup, and device management Pydantic schemas."""

from __future__ import annotations

import re
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

_COUNTRY_CODE_RE = re.compile(r"^\+\d{1,4}$")
_MOBILE_DIGITS_RE = re.compile(r"^\d{6,15}$")


class ProfileResponse(BaseModel):
    user_id: str
    full_name: str
    country_code: str
    mobile_number_masked: str
    email: str
    email_masked: str
    mobile_verified: bool
    email_verified: bool
    account_status: str
    display_note: Optional[str] = None
    profile_picture_ref: Optional[str] = None
    kyc_status: str
    wallet_id: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class ProfileUpdateRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "full_name": "Rahul K. Sharma",
                "display_note": "VoicePay INR Wallet",
                "profile_picture_ref": "avatar://rahul-default",
            }
        }
    )

    full_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    email: Optional[EmailStr] = None
    country_code: Optional[str] = Field(default=None, max_length=8)
    mobile_number: Optional[str] = Field(default=None, min_length=6, max_length=20)
    mobile_verification_otp: Optional[str] = Field(default=None, min_length=6, max_length=6)
    mobile_verification_challenge_id: Optional[str] = Field(default=None, max_length=64)
    display_note: Optional[str] = Field(default=None, max_length=160)
    profile_picture_ref: Optional[str] = Field(default=None, max_length=500_000)

    @field_validator("full_name")
    @classmethod
    def clean_full_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = " ".join(v.strip().split())
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return cleaned

    @field_validator("country_code")
    @classmethod
    def check_cc(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not _COUNTRY_CODE_RE.match(cleaned):
            raise ValueError("Country code must look like +91.")
        return cleaned

    @field_validator("mobile_number")
    @classmethod
    def check_mobile(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        digits = "".join(ch for ch in v if ch.isdigit())
        if not _MOBILE_DIGITS_RE.match(digits):
            raise ValueError("Mobile number must contain 6 to 15 digits.")
        return digits

    @field_validator("profile_picture_ref")
    @classmethod
    def block_unsafe_url_schemes(cls, v: Optional[str]) -> Optional[str]:
        if v is None or v == "":
            return v
        lowered = v.strip().lower()
        if lowered.startswith(("javascript:", "vbscript:", "data:text/html")):
            raise ValueError("Unsupported profile picture URL scheme.")
        return v.strip()


class DeviceResponse(BaseModel):
    device_id: str
    device_name: str
    device_type: str
    is_active: bool
    is_current_device: bool
    attestation_status: str
    attestation_notice: str
    registered_at: datetime
    last_active_at: datetime
    revoked_at: Optional[datetime] = None


class DeviceListResponse(BaseModel):
    max_devices: int
    active_count: int
    devices: List[DeviceResponse]


class DeviceRegisterRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "device_name": "Pixel 9 Browser (Demo)",
                "device_type": "Mobile Browser",
            }
        }
    )

    device_name: str = Field(..., min_length=2, max_length=120)
    device_type: str = Field(..., min_length=2, max_length=64)
    device_fingerprint: Optional[str] = Field(default=None, max_length=128)


class DeviceRevokeResponse(BaseModel):
    ok: bool = True
    device_id: str
    revoked_current_device: bool
    sessions_invalidated: int
    message: str


class DirectoryMemberResponse(BaseModel):
    user_id: str
    full_name: str
    mobile_masked: str
    wallet_id: Optional[str] = None
