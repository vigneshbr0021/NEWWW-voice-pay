"""Authentication, OTP verification, and password reset Pydantic schemas."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

_COUNTRY_CODE_RE = re.compile(r"^\+\d{1,4}$")
_MOBILE_DIGITS_RE = re.compile(r"^\d{6,15}$")
_OTP_RE = re.compile(r"^\d{6}$")


def validate_password_strength(password: str) -> str:
    if len(password) < 8 or len(password) > 128:
        raise ValueError("Password must be between 8 and 128 characters.")
    if not re.search(r"[A-Z]", password):
        raise ValueError("Password must include at least one uppercase letter.")
    if not re.search(r"[a-z]", password):
        raise ValueError("Password must include at least one lowercase letter.")
    if not re.search(r"\d", password):
        raise ValueError("Password must include at least one digit.")
    if not re.search(r"[^A-Za-z0-9]", password):
        raise ValueError("Password must include at least one special character.")
    return password


class SignUpRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "full_name": "Rahul Sharma",
                "country_code": "+91",
                "mobile_number": "9876543210",
                "email": "rahul.sharma@example.com",
                "password": "VoicePay@2026",
                "confirm_password": "VoicePay@2026",
                "device_name": "Chrome on Windows",
                "device_type": "Desktop Browser",
            }
        }
    )

    full_name: str = Field(..., min_length=2, max_length=120)
    country_code: str = Field(default="+91", max_length=8)
    mobile_number: str = Field(..., min_length=6, max_length=20)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    confirm_password: str = Field(..., min_length=8, max_length=128)
    device_name: Optional[str] = Field(default="Primary Web Browser", max_length=120)
    device_type: Optional[str] = Field(default="Web Browser", max_length=64)

    @field_validator("full_name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        cleaned = " ".join(v.strip().split())
        if len(cleaned) < 2:
            raise ValueError("Full name must contain at least 2 characters.")
        return cleaned

    @field_validator("country_code")
    @classmethod
    def check_country_code(cls, v: str) -> str:
        cleaned = v.strip()
        if not _COUNTRY_CODE_RE.match(cleaned):
            raise ValueError("Country calling code must look like +91 or +1.")
        return cleaned

    @field_validator("mobile_number")
    @classmethod
    def check_mobile(cls, v: str) -> str:
        digits = "".join(ch for ch in v if ch.isdigit())
        if not _MOBILE_DIGITS_RE.match(digits):
            raise ValueError("Mobile number must contain 6 to 15 digits.")
        return digits

    @field_validator("password")
    @classmethod
    def check_password(cls, v: str) -> str:
        return validate_password_strength(v)

    @model_validator(mode="after")
    def check_indian_mobile_and_confirm(self) -> "SignUpRequest":
        if self.country_code == "+91" and (
            len(self.mobile_number) != 10 or self.mobile_number[0] not in "6789"
        ):
            raise ValueError("Indian (+91) mobile numbers must be 10 digits starting with 6-9.")
        if self.password != self.confirm_password:
            raise ValueError("Password and confirm password do not match.")
        return self


class OtpChallengeResponse(BaseModel):
    challenge_id: str
    channel: Literal["MOBILE", "EMAIL"]
    purpose: str
    destination_masked: str
    expires_at: datetime
    dev_mock_otp_hint: Optional[str] = None


class SignUpResponse(BaseModel):
    user_id: str
    full_name: str
    e164_mobile: str
    email: str
    mobile_verified: bool
    email_verified: bool
    otp_challenge: OtpChallengeResponse
    message: str


class VerifyOtpRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "challenge_id": "5b1f0d7e-1234-4a2c-9876-abcdef123456",
                "otp_code": "123456",
            }
        }
    )

    challenge_id: str = Field(..., min_length=8, max_length=64)
    otp_code: str = Field(..., min_length=6, max_length=6)

    @field_validator("otp_code")
    @classmethod
    def check_otp_digits(cls, v: str) -> str:
        cleaned = v.strip()
        if not _OTP_RE.match(cleaned):
            raise ValueError("OTP code must be a 6-digit numeric code.")
        return cleaned


class SignInRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "country_code": "+91",
                "mobile_number": "9876543210",
                "password": "VoicePay@2026",
                "device_name": "Chrome on Windows",
                "device_type": "Desktop Browser",
            }
        }
    )

    country_code: str = Field(default="+91", max_length=8)
    mobile_number: str = Field(..., min_length=6, max_length=20)
    password: str = Field(..., min_length=1, max_length=128)
    device_name: Optional[str] = Field(default=None, max_length=120)
    device_type: Optional[str] = Field(default=None, max_length=64)

    @field_validator("country_code")
    @classmethod
    def check_cc(cls, v: str) -> str:
        cleaned = v.strip()
        if not _COUNTRY_CODE_RE.match(cleaned):
            raise ValueError("Invalid country calling code.")
        return cleaned

    @field_validator("mobile_number")
    @classmethod
    def check_mob(cls, v: str) -> str:
        digits = "".join(ch for ch in v if ch.isdigit())
        if not _MOBILE_DIGITS_RE.match(digits):
            raise ValueError("Invalid mobile number format.")
        return digits


class AuthenticatedUserSummary(BaseModel):
    id: str
    full_name: str
    country_code: str
    mobile_number_masked: str
    e164_mobile_masked: str
    email: str
    email_masked: str
    mobile_verified: bool
    email_verified: bool
    account_status: str
    wallet_id: Optional[str] = None
    profile_picture_ref: Optional[str] = None
    created_at: datetime


class AuthTokenResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_at: datetime
    session_id: str
    device_id: Optional[str] = None
    user: AuthenticatedUserSummary


class VerifyOtpResponse(BaseModel):
    verified: bool
    channel: Literal["MOBILE", "EMAIL"]
    purpose: str
    account_activated: bool
    next_otp_challenge: Optional[OtpChallengeResponse] = None
    auth_session: Optional[AuthTokenResponse] = None
    message: str


class ForgotPasswordRequest(BaseModel):
    country_code: str = Field(default="+91", max_length=8)
    mobile_number: Optional[str] = Field(default=None, max_length=20)
    email: Optional[EmailStr] = None

    @model_validator(mode="after")
    def require_identifier(self) -> "ForgotPasswordRequest":
        if not self.mobile_number and not self.email:
            raise ValueError("Provide either your registered mobile number or email address.")
        return self


class ForgotPasswordResponse(BaseModel):
    message: str
    otp_challenge: Optional[OtpChallengeResponse] = None


class ResetPasswordRequest(BaseModel):
    challenge_id: str = Field(..., min_length=8, max_length=64)
    otp_code: str = Field(..., min_length=6, max_length=6)
    new_password: str = Field(..., min_length=8, max_length=128)
    confirm_password: str = Field(..., min_length=8, max_length=128)

    @field_validator("otp_code")
    @classmethod
    def check_otp(cls, v: str) -> str:
        cleaned = v.strip()
        if not _OTP_RE.match(cleaned):
            raise ValueError("OTP code must be a 6-digit numeric code.")
        return cleaned

    @field_validator("new_password")
    @classmethod
    def check_pw(cls, v: str) -> str:
        return validate_password_strength(v)

    @model_validator(mode="after")
    def check_match(self) -> "ResetPasswordRequest":
        if self.new_password != self.confirm_password:
            raise ValueError("New password and confirm password do not match.")
        return self


class VerifyPasswordRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=128)


class MessageResponse(BaseModel):
    ok: bool = True
    message: str
