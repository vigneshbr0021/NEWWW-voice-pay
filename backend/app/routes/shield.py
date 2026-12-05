"""Stage 13 VoicePay Shield FastAPI routes.

Endpoints:
- POST /shield/analyze-url
- POST /shield/analyze-message
- POST /shield/analyze-qr
- POST /shield/payment-guard
- GET  /shield/report/{report_id}
- GET  /shield/reports
- DELETE /shield/reports
- POST /shield/report-feedback
- GET  /shield/security-summary
- GET  /shield/settings
- PUT  /shield/settings
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import AuthenticatedContext, enforce_rate_limit, get_current_auth
from app.schemas.shield import (
    AnalyzeMessageRequest,
    AnalyzeQrRequest,
    AnalyzeUrlRequest,
    PaymentGuardRequest,
    PaymentGuardResponse,
    ShieldAnalysisResponse,
    ShieldFeedbackRequest,
    ShieldFeedbackResponse,
    ShieldReportsListResponse,
    ShieldSecuritySummaryResponse,
    ShieldSettingsResponse,
    ShieldSettingsUpdateRequest,
)
from app.shield.report_service import (
    delete_user_reports,
    get_or_create_shield_settings,
    get_user_report_by_id,
    get_user_security_summary,
    list_user_reports,
    persist_analysis_report,
    record_shield_feedback,
    update_shield_settings,
)
from app.shield.risk_engine import VoicePayRiskEngine, default_risk_engine

router = APIRouter(prefix="/shield", tags=["VoicePay Shield"])


def get_risk_engine() -> VoicePayRiskEngine:
    return default_risk_engine


def _serialize_settings(row) -> ShieldSettingsResponse:
    return ShieldSettingsResponse(
        shield_enabled=bool(row.shield_enabled),
        payment_guard_enabled=bool(row.payment_guard_enabled),
        block_dangerous_payments=bool(row.block_dangerous_payments),
        warn_on_suspicious_payments=bool(row.warn_on_suspicious_payments),
        allow_unknown_with_caution=bool(row.allow_unknown_with_caution),
        enable_live_url_inspection=bool(row.enable_live_url_inspection),
        store_analysis_history=bool(row.store_analysis_history),
        retention_days=int(row.retention_days),
        updated_at=row.updated_at.isoformat() if row.updated_at else "",
    )


@router.post(
    "/analyze-url",
    response_model=ShieldAnalysisResponse,
    summary="Analyze a user-submitted URL with SSRF-protected lexical, domain, and phishing checks",
)
def analyze_url_endpoint(
    payload: AnalyzeUrlRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    engine: VoicePayRiskEngine = Depends(get_risk_engine),
) -> ShieldAnalysisResponse:
    enforce_rate_limit(request, scope="shield_analyze_url", limit=40, identifier=auth.user.id)
    user_settings = get_or_create_shield_settings(db, auth.user.id)

    live_fetch = (
        payload.allow_live_fetch
        if payload.allow_live_fetch is not None
        else bool(user_settings.enable_live_url_inspection)
    )
    result = engine.evaluate_url(payload.url, allow_live_fetch=live_fetch, db=db)
    persist_analysis_report(
        db,
        user_id=auth.user.id,
        result=result,
        source_channel=payload.source_channel,
        settings=user_settings,
    )
    data = result.to_dict()
    data["source_channel"] = payload.source_channel
    return ShieldAnalysisResponse(**data)


@router.post(
    "/analyze-message",
    response_model=ShieldAnalysisResponse,
    summary="Analyze user-pasted or shared SMS, WhatsApp, Telegram, LinkedIn, or email text",
)
def analyze_message_endpoint(
    payload: AnalyzeMessageRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    engine: VoicePayRiskEngine = Depends(get_risk_engine),
) -> ShieldAnalysisResponse:
    enforce_rate_limit(request, scope="shield_analyze_msg", limit=40, identifier=auth.user.id)
    user_settings = get_or_create_shield_settings(db, auth.user.id)

    live_fetch = (
        payload.allow_live_fetch
        if payload.allow_live_fetch is not None
        else bool(user_settings.enable_live_url_inspection)
    )
    result = engine.evaluate_message(
        payload.message,
        source_channel=payload.source_channel,
        allow_live_fetch=live_fetch,
        db=db,
    )
    persist_analysis_report(
        db,
        user_id=auth.user.id,
        result=result,
        source_channel=payload.source_channel,
        settings=user_settings,
    )
    data = result.to_dict()
    data["source_channel"] = payload.source_channel
    return ShieldAnalysisResponse(**data)


@router.post(
    "/analyze-qr",
    response_model=ShieldAnalysisResponse,
    summary="Analyze decoded QR payload safely without initiating any payment or navigation",
)
def analyze_qr_endpoint(
    payload: AnalyzeQrRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    engine: VoicePayRiskEngine = Depends(get_risk_engine),
) -> ShieldAnalysisResponse:
    enforce_rate_limit(request, scope="shield_analyze_qr", limit=40, identifier=auth.user.id)
    user_settings = get_or_create_shield_settings(db, auth.user.id)

    live_fetch = (
        payload.allow_live_fetch
        if payload.allow_live_fetch is not None
        else bool(user_settings.enable_live_url_inspection)
    )
    result = engine.evaluate_qr(
        payload.qr_payload,
        allow_live_fetch=live_fetch,
        db=db,
    )
    persist_analysis_report(
        db,
        user_id=auth.user.id,
        result=result,
        source_channel=payload.source_channel,
        settings=user_settings,
    )
    data = result.to_dict()
    data["source_channel"] = payload.source_channel
    return ShieldAnalysisResponse(**data)


@router.post(
    "/payment-guard",
    response_model=PaymentGuardResponse,
    summary="Evaluate VoicePay Payment Guard risk policy before payment confirmation",
)
def payment_guard_endpoint(
    payload: PaymentGuardRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
    engine: VoicePayRiskEngine = Depends(get_risk_engine),
) -> PaymentGuardResponse:
    enforce_rate_limit(request, scope="shield_payment_guard", limit=60, identifier=auth.user.id)
    user_settings = get_or_create_shield_settings(db, auth.user.id)

    evaluation = engine.evaluate_payment_guard(
        recipient_name=payload.recipient_name,
        payment_destination=payload.payment_destination,
        amount_inr=payload.amount_inr,
        note=payload.note,
        payment_url=payload.payment_url,
        source_message=payload.source_message,
        block_dangerous=bool(user_settings.block_dangerous_payments),
        warn_on_suspicious=bool(user_settings.warn_on_suspicious_payments),
        allow_unknown_with_caution=bool(user_settings.allow_unknown_with_caution),
        allow_live_fetch=bool(user_settings.enable_live_url_inspection),
        db=db,
    )
    return PaymentGuardResponse(**evaluation)


@router.get(
    "/report/{report_id}",
    response_model=ShieldAnalysisResponse,
    summary="Fetch a specific redacted VoicePay Shield report belonging to the authenticated user",
)
def get_report_endpoint(
    report_id: str,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> ShieldAnalysisResponse:
    report = get_user_report_by_id(db, auth.user.id, report_id)
    if report is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Security report not found for your account.",
        )
    return ShieldAnalysisResponse(**report)


@router.get(
    "/reports",
    response_model=ShieldReportsListResponse,
    summary="List recent VoicePay Shield analysis reports for the authenticated user",
)
def list_reports_endpoint(
    classification: Optional[str] = Query(None, description="SAFE, SUSPICIOUS, DANGEROUS, or UNKNOWN"),
    analysis_type: Optional[str] = Query(None, description="URL, MESSAGE, QR, or PAYMENT_GUARD"),
    limit: int = Query(30, ge=1, le=100),
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> ShieldReportsListResponse:
    reports = list_user_reports(
        db,
        auth.user.id,
        classification=classification,
        analysis_type=analysis_type,
        limit=limit,
    )
    return ShieldReportsListResponse(
        total=len(reports),
        reports=[ShieldAnalysisResponse(**r) for r in reports],
    )


@router.delete(
    "/reports",
    summary="Clear all stored VoicePay Shield history for the authenticated user",
)
def clear_reports_endpoint(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> dict:
    deleted = delete_user_reports(db, auth.user.id)
    return {"ok": True, "deleted_count": deleted, "message": f"Cleared {deleted} Shield report(s)."}


@router.post(
    "/report-feedback",
    response_model=ShieldFeedbackResponse,
    summary="Submit false-positive, confirmed-scam, or suspicious-link feedback on a report",
)
def report_feedback_endpoint(
    payload: ShieldFeedbackRequest,
    request: Request,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> ShieldFeedbackResponse:
    enforce_rate_limit(request, scope="shield_feedback", limit=30, identifier=auth.user.id)
    fb = record_shield_feedback(
        db,
        user_id=auth.user.id,
        report_id=payload.report_id,
        feedback_type=payload.feedback_type,
        user_note=payload.note,
    )
    if fb is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cannot record feedback: report not found for your account.",
        )
    return ShieldFeedbackResponse(
        ok=True,
        feedback_id=fb.id,
        report_id=fb.report_id,
        feedback_type=payload.feedback_type,
        message="Thank you. Your redacted feedback has been recorded for future Shield evaluation.",
    )


@router.get(
    "/security-summary",
    response_model=ShieldSecuritySummaryResponse,
    summary="Get VoicePay Shield scan summary and honest classifier status for the authenticated user",
)
def security_summary_endpoint(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> ShieldSecuritySummaryResponse:
    summary = get_user_security_summary(db, auth.user.id)
    return ShieldSecuritySummaryResponse(**summary)


@router.get(
    "/settings",
    response_model=ShieldSettingsResponse,
    summary="Get VoicePay Shield protection policy and retention settings",
)
def get_shield_settings_endpoint(
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> ShieldSettingsResponse:
    row = get_or_create_shield_settings(db, auth.user.id)
    return _serialize_settings(row)


@router.put(
    "/settings",
    response_model=ShieldSettingsResponse,
    summary="Update VoicePay Shield protection policy and retention settings",
)
def update_shield_settings_endpoint(
    payload: ShieldSettingsUpdateRequest,
    auth: AuthenticatedContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
) -> ShieldSettingsResponse:
    row = update_shield_settings(db, auth.user.id, payload.model_dump(exclude_unset=True))
    return _serialize_settings(row)
