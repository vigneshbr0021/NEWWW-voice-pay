"""Pydantic schemas for Universal Biometric Auth, Liveness, Devices, and Payment Binding (/security/*)."""

from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class PasskeyItem(BaseModel):
    credential_id: str
    user_name_masked: str
    device_label: str
    rp_id: str
    transports: List[str] = Field(default_factory=list)
    authenticator_attachment: str = "platform"
    sign_count: int = 0
    created_at: datetime
    last_used_at: Optional[datetime] = None


class PasskeyRegisterOptionsRequest(BaseModel):
    device_label: Optional[str] = Field(default=None, max_length=120)


class PasskeyRpInfo(BaseModel):
    id: str
    name: str


class PasskeyUserInfo(BaseModel):
    id: str
    name: str
    displayName: str


class PasskeyCredentialDescriptor(BaseModel):
    id: str
    type: Literal["public-key"] = "public-key"


class PasskeyRegisterPublicKeyOptions(BaseModel):
    challenge: str
    rp: PasskeyRpInfo
    user: PasskeyUserInfo
    excludeCredentials: List[PasskeyCredentialDescriptor] = Field(default_factory=list)


class PasskeyRegisterOptionsResponse(BaseModel):
    challenge_id: str
    public_key: PasskeyRegisterPublicKeyOptions


class PasskeyRegisterVerifyRequest(BaseModel):
    challenge_id: str = Field(..., min_length=8, max_length=64)
    credential_id: str = Field(..., min_length=8, max_length=255)
    client_data_json: str = Field(..., min_length=4)
    attestation_object: str = Field(..., min_length=4)
    public_key_spki_b64url: Optional[str] = None
    public_key_alg: Optional[int] = None
    device_label: Optional[str] = Field(default=None, max_length=120)
    transports: List[str] = Field(default_factory=lambda: ["internal"])
    authenticator_attachment: Optional[str] = Field(default="platform", max_length=32)


class PasskeyRegisterVerifyResponse(BaseModel):
    ok: bool = True
    credential: PasskeyItem
    message: str


class PasskeyLoginOptionsRequest(BaseModel):
    country_code: Optional[str] = Field(default="+91", max_length=8)
    mobile_number: Optional[str] = Field(default=None, max_length=20)


class PasskeyLoginPublicKeyOptions(BaseModel):
    challenge: str
    rpId: str
    allowCredentials: List[PasskeyCredentialDescriptor] = Field(default_factory=list)


class PasskeyLoginOptionsResponse(BaseModel):
    challenge_id: str
    public_key: PasskeyLoginPublicKeyOptions


class PasskeyLoginVerifyRequest(BaseModel):
    challenge_id: str = Field(..., min_length=8, max_length=64)
    credential_id: str = Field(..., min_length=8, max_length=255)
    client_data_json: str = Field(..., min_length=4)
    authenticator_data: str = Field(..., min_length=16)
    signature: str = Field(..., min_length=8)
    user_handle: Optional[str] = Field(default=None, max_length=128)
    device_name: Optional[str] = Field(default=None, max_length=120)
    device_type: Optional[str] = Field(default=None, max_length=64)


class LivenessChallengeResponse(BaseModel):
    challenge_id: str
    nonce: str
    expires_at: datetime
    max_duration_seconds: int


class LivenessVerifyRequest(BaseModel):
    challenge_id: str = Field(..., min_length=8, max_length=64)
    nonce: str = Field(..., min_length=8, max_length=128)
    blinks_completed: int = Field(..., ge=0, le=20)
    left_turn_completed: bool
    return_centre_1_completed: bool
    right_turn_completed: bool
    return_centre_2_completed: bool
    multi_face_detected: bool
    state_sequence: List[str] = Field(default_factory=list)


class LivenessVerifyResponse(BaseModel):
    ok: bool
    challenge_id: str
    status: Literal["VERIFICATION_SUCCESS", "VERIFICATION_FAILED"]
    blinks_completed: int
    failure_reason: Optional[str] = None
    completed_at: datetime
    demo_notice: str


class PaymentAuthorizeRequest(BaseModel):
    action_type: str = Field(..., min_length=3, max_length=40)
    amount_paise: int = Field(..., ge=0, le=10_000_000)
    currency: Literal["INR"] = "INR"
    destination_ref: str = Field(..., min_length=1, max_length=160)
    idempotency_or_intent_key: str = Field(..., min_length=3, max_length=120)
    method_used: Literal["webauthn_passkey", "symbol_sequence", "dev_password_fallback"]
    credential_id: Optional[str] = Field(default=None, max_length=255)
    client_data_json: Optional[str] = None
    authenticator_data: Optional[str] = None
    signature: Optional[str] = None


class PaymentAuthorizeResponse(BaseModel):
    ok: bool = True
    transaction_auth_token: str
    binding_hash: str
    expires_at: datetime


class SecurityDeviceItem(BaseModel):
    device_id: str
    device_name: str
    device_type: str
    is_active: bool
    is_current_device: bool
    has_passkey: bool
    attestation_status: str
    registered_at: datetime
    last_active_at: datetime
    revoked_at: Optional[datetime] = None


class SecurityDevicesResponse(BaseModel):
    max_devices: int
    active_count: int
    devices: List[SecurityDeviceItem]


class SecurityEventItem(BaseModel):
    event_id: str
    user_id: Optional[str] = None
    kind: str
    outcome: Literal["SUCCESS", "FAILURE", "INFO"]
    summary: str
    device_label: Optional[str] = None
    binding_hash: Optional[str] = None
    created_at: datetime


class SecurityEventsResponse(BaseModel):
    events: List[SecurityEventItem]


class SecurityStatusResponse(BaseModel):
    biometric_enrolled: bool
    passkey_count: int
    active_device_count: int
    max_devices: int
    active_session_count: int
    failed_auth_attempts_recent: int
    passkeys: List[PasskeyItem]
    last_liveness_status: Optional[str] = None
    last_liveness_at: Optional[datetime] = None
