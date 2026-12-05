"""Pydantic v2 request and response schemas for Stage 13 VoicePay Shield endpoints."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field, field_validator


SourceChannel = Literal[
    "MANUAL_PASTE",
    "SHARE_TO_VOICEPAY",
    "WEB_BROWSER",
    "SMS",
    "WHATSAPP",
    "TELEGRAM",
    "LINKEDIN",
    "EMAIL",
    "QR_SCAN",
    "QR_UPLOAD",
    "PAYMENT_REQUEST",
]

FeedbackType = Literal["FALSE_POSITIVE", "CONFIRMED_SCAM", "REPORT_SUSPICIOUS"]


class AnalyzeUrlRequest(BaseModel):
    url: str = Field(..., min_length=1, max_length=2048)
    source_channel: SourceChannel = "MANUAL_PASTE"
    allow_live_fetch: Optional[bool] = None

    @field_validator("url")
    @classmethod
    def _strip_url(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("URL must not be blank.")
        return cleaned


class AnalyzeMessageRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=10_000)
    source_channel: SourceChannel = "MANUAL_PASTE"
    allow_live_fetch: Optional[bool] = None

    @field_validator("message")
    @classmethod
    def _strip_msg(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Message content must not be blank.")
        return cleaned


class AnalyzeQrRequest(BaseModel):
    qr_payload: str = Field(..., min_length=1, max_length=4096)
    source_channel: Literal["QR_SCAN", "QR_UPLOAD", "MANUAL_PASTE"] = "QR_SCAN"
    allow_live_fetch: Optional[bool] = None

    @field_validator("qr_payload")
    @classmethod
    def _strip_qr(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("QR payload must not be blank.")
        return cleaned


class PaymentGuardRequest(BaseModel):
    recipient_name: str = Field("", max_length=160)
    payment_destination: str = Field("", max_length=512)
    amount_inr: float = Field(..., ge=0, le=10_000_000)
    note: str = Field("", max_length=500)
    payment_url: Optional[str] = Field(None, max_length=2048)
    source_message: Optional[str] = Field(None, max_length=5000)


class ShieldFeedbackRequest(BaseModel):
    report_id: str = Field(..., min_length=4, max_length=64)
    feedback_type: FeedbackType
    note: Optional[str] = Field(None, max_length=400)


class ShieldSettingsUpdateRequest(BaseModel):
    shield_enabled: Optional[bool] = None
    payment_guard_enabled: Optional[bool] = None
    block_dangerous_payments: Optional[bool] = None
    warn_on_suspicious_payments: Optional[bool] = None
    allow_unknown_with_caution: Optional[bool] = None
    enable_live_url_inspection: Optional[bool] = None
    store_analysis_history: Optional[bool] = None
    retention_days: Optional[int] = Field(None, ge=1, le=365)


class IndicatorSignalSchema(BaseModel):
    code: str
    category: str
    severity: str
    weight: int
    title: str
    explanation: str
    evidence: Optional[str] = None


class ShieldAnalysisResponse(BaseModel):
    analysis_id: str
    analysis_type: str
    source_channel: Optional[str] = None
    classification: Literal["SAFE", "SUSPICIOUS", "DANGEROUS", "UNKNOWN"]
    risk_score: int = Field(..., ge=0, le=100)
    reasons: List[str]
    indicators: List[IndicatorSignalSchema]
    recommended_action: str
    analyzed_at: str
    classifier_mode: str
    classifier_is_trained: bool
    score_disclaimer: str
    normalized_url: Optional[str] = None
    domain: Optional[str] = None
    redacted_preview: str
    input_hash_sha256: str
    user_reported_suspicious: bool = False
    technical_details: Dict[str, Any] = Field(default_factory=dict)


class PaymentGuardResponse(BaseModel):
    policy_action: Literal["ALLOW", "WARN_AND_CONFIRM", "BLOCK", "CAUTION_ALLOW"]
    blocked: bool
    requires_additional_confirmation: bool
    analysis: ShieldAnalysisResponse


class ShieldReportsListResponse(BaseModel):
    total: int
    reports: List[ShieldAnalysisResponse]


class ShieldFeedbackResponse(BaseModel):
    ok: bool
    feedback_id: str
    report_id: str
    feedback_type: FeedbackType
    message: str


class ShieldSettingsResponse(BaseModel):
    shield_enabled: bool
    payment_guard_enabled: bool
    block_dangerous_payments: bool
    warn_on_suspicious_payments: bool
    allow_unknown_with_caution: bool
    enable_live_url_inspection: bool
    store_analysis_history: bool
    retention_days: int
    updated_at: str


class ShieldSecuritySummaryResponse(BaseModel):
    shield_enabled: bool
    payment_guard_enabled: bool
    total_scans: int
    safe_count: int
    suspicious_count: int
    dangerous_count: int
    unknown_count: int
    url_scans: int
    message_scans: int
    qr_scans: int
    payment_guard_checks: int
    feedback_submitted: int
    classifier_status: Dict[str, Any]
    privacy_notice: str
