"""Persistence, retention, feedback, settings, and summary service for VoicePay Shield."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.models.shield import (
    FraudReport,
    MessageAnalysisRecord,
    ShieldFeedback,
    ShieldModelVersion,
    ShieldUserSettings,
    SuspiciousDomain,
    UrlAnalysisRecord,
)
from app.shield.ml_classifier import default_shield_classifier
from app.shield.models import (
    AnalysisType,
    RiskClassification,
    ShieldAnalysisResult,
    redact_sensitive_text,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def get_or_create_shield_settings(db: Session, user_id: str) -> ShieldUserSettings:
    row = db.query(ShieldUserSettings).filter(ShieldUserSettings.user_id == user_id).first()
    if row is None:
        row = ShieldUserSettings(user_id=user_id)
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


def update_shield_settings(
    db: Session,
    user_id: str,
    updates: Dict[str, Any],
) -> ShieldUserSettings:
    row = get_or_create_shield_settings(db, user_id)
    allowed_fields = {
        "shield_enabled",
        "payment_guard_enabled",
        "block_dangerous_payments",
        "warn_on_suspicious_payments",
        "allow_unknown_with_caution",
        "enable_live_url_inspection",
        "store_analysis_history",
        "retention_days",
    }
    for key, val in updates.items():
        if key in allowed_fields and val is not None:
            setattr(row, key, val)
    row.updated_at = _utc_now()
    db.commit()
    db.refresh(row)
    return row


def ensure_default_model_version_row(db: Session) -> ShieldModelVersion:
    status = default_shield_classifier.get_model_status()
    row = (
        db.query(ShieldModelVersion)
        .filter(ShieldModelVersion.version_tag == status["model_version"])
        .first()
    )
    if row is None:
        row = ShieldModelVersion(
            version_tag=status["model_version"],
            model_family=status["model_family"],
            is_trained=status["is_trained"],
            is_active=True,
            notes=status["honesty_notice"],
        )
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


def purge_expired_reports(db: Session, user_id: str) -> int:
    """Remove expired reports for the current user according to retention settings."""
    now = _utc_now()
    expired = (
        db.query(FraudReport)
        .filter(
            FraudReport.user_id == user_id,
            FraudReport.expires_at.isnot(None),
            FraudReport.expires_at <= now,
        )
        .all()
    )
    count = len(expired)
    for row in expired:
        db.delete(row)
    if count:
        db.commit()
    return count


def persist_analysis_report(
    db: Session,
    *,
    user_id: str,
    result: ShieldAnalysisResult,
    source_channel: str = "MANUAL_PASTE",
    settings: Optional[ShieldUserSettings] = None,
) -> Optional[FraudReport]:
    """Persist redacted security analysis report respecting user history/retention preferences."""
    user_settings = settings or get_or_create_shield_settings(db, user_id)
    if not user_settings.store_analysis_history:
        return None

    ensure_default_model_version_row(db)
    now = _utc_now()
    expires_at = now + timedelta(days=max(1, int(user_settings.retention_days or 30)))

    report = FraudReport(
        id=result.analysis_id,
        user_id=user_id,
        analysis_type=result.analysis_type,
        source_channel=source_channel,
        input_hash_sha256=result.input_hash_sha256,
        redacted_preview=result.redacted_preview[:255],
        normalized_url=result.normalized_url[:1020] if result.normalized_url else None,
        domain=result.domain[:250] if result.domain else None,
        risk_score=int(result.risk_score),
        classification=result.classification.value,
        classifier_mode=result.classifier_mode,
        reasons_json=json.dumps(result.reasons),
        indicators_json=json.dumps([i.to_dict() for i in result.indicators]),
        recommended_action=result.recommended_action,
        technical_details_json=json.dumps(result.technical_details),
        created_at=result.analyzed_at,
        expires_at=expires_at,
    )
    db.add(report)
    db.flush()

    tech = result.technical_details or {}
    if result.analysis_type == AnalysisType.URL.value and result.normalized_url:
        dom = tech.get("domain_summary") or {}
        db.add(
            UrlAnalysisRecord(
                report_id=report.id,
                user_id=user_id,
                normalized_url=result.normalized_url[:1020],
                domain=result.domain[:250] if result.domain else None,
                scheme=str(tech.get("scheme") or ""),
                is_shortened=bool(dom.get("is_shortener", False)),
                is_ip_literal=bool(dom.get("is_ip_literal", False)),
                has_homograph=bool(dom.get("has_homograph", False)),
                lookalike_target=dom.get("lookalike_brand"),
                levenshtein_distance=dom.get("levenshtein_distance"),
                unusual_port=tech.get("port"),
                redirect_count=len(tech.get("redirect_chain") or []),
                redirect_chain_json=json.dumps(tech.get("redirect_chain") or []),
                ssrf_blocked=not bool(tech.get("ssrf_allowed", True)),
                ssrf_reason=tech.get("ssrf_reason"),
                tls_https=str(tech.get("scheme") or "").lower() == "https",
                lexical_features_json=json.dumps(tech.get("lexical_features") or {}),
            )
        )
    elif result.analysis_type == AnalysisType.MESSAGE.value:
        extracted_urls = tech.get("extracted_urls") or []
        db.add(
            MessageAnalysisRecord(
                report_id=report.id,
                user_id=user_id,
                source_channel=source_channel,
                message_sha256=result.input_hash_sha256,
                redacted_snippet=result.redacted_preview[:240],
                char_length=int(tech.get("char_length") or 0),
                extracted_urls_count=len(extracted_urls),
                extracted_urls_json=json.dumps(extracted_urls),
                detected_categories_json=json.dumps(tech.get("detected_categories") or []),
                redactions_applied=int(tech.get("redactions_applied") or 0),
            )
        )

    # Track dangerous/lookalike domains in suspicious_domains for local intelligence
    if result.domain and result.classification == RiskClassification.DANGEROUS:
        dom_info = tech.get("domain_summary") or {}
        existing_dom = (
            db.query(SuspiciousDomain).filter(SuspiciousDomain.domain == result.domain).first()
        )
        if existing_dom is None:
            db.add(
                SuspiciousDomain(
                    domain=result.domain,
                    category="LOOKALIKE_PHISHING" if dom_info.get("lookalike_brand") else "HIGH_RISK_DOMAIN",
                    impersonated_brand=dom_info.get("lookalike_brand"),
                    risk_weight=min(100, int(result.risk_score)),
                    source="SHIELD_ANALYZER",
                    report_count=1,
                    is_confirmed_malicious=False,
                    first_seen_at=now,
                    last_seen_at=now,
                )
            )
        else:
            existing_dom.report_count = int(existing_dom.report_count or 0) + 1
            existing_dom.last_seen_at = now

    db.commit()
    db.refresh(report)
    return report


def serialize_fraud_report(row: FraudReport) -> Dict[str, Any]:
    return {
        "analysis_id": row.id,
        "analysis_type": row.analysis_type,
        "source_channel": row.source_channel,
        "classification": row.classification,
        "risk_score": row.risk_score,
        "reasons": json.loads(row.reasons_json or "[]"),
        "indicators": json.loads(row.indicators_json or "[]"),
        "recommended_action": row.recommended_action,
        "analyzed_at": row.created_at.isoformat() if row.created_at else _utc_now().isoformat(),
        "classifier_mode": row.classifier_mode,
        "classifier_is_trained": row.classifier_mode not in {"RULE_BASED_HEURISTIC", "EXPERIMENTAL"},
        "score_disclaimer": (
            "Risk score (0–100) reflects weighted heuristic indicators, not a statistically "
            "calibrated probability. SAFE means no significant warning indicators were detected "
            "by available checks — it is not a guarantee."
        ),
        "normalized_url": row.normalized_url,
        "domain": row.domain,
        "redacted_preview": row.redacted_preview,
        "input_hash_sha256": row.input_hash_sha256,
        "user_reported_suspicious": bool(row.user_reported_suspicious),
        "technical_details": json.loads(row.technical_details_json or "{}"),
    }


def list_user_reports(
    db: Session,
    user_id: str,
    *,
    classification: Optional[str] = None,
    analysis_type: Optional[str] = None,
    limit: int = 30,
) -> List[Dict[str, Any]]:
    purge_expired_reports(db, user_id)
    query = db.query(FraudReport).filter(FraudReport.user_id == user_id)
    if classification and classification.upper() in {"SAFE", "SUSPICIOUS", "DANGEROUS", "UNKNOWN"}:
        query = query.filter(FraudReport.classification == classification.upper())
    if analysis_type and analysis_type.upper() in {"URL", "MESSAGE", "QR", "PAYMENT_GUARD", "USER_REPORT"}:
        query = query.filter(FraudReport.analysis_type == analysis_type.upper())

    rows = query.order_by(FraudReport.created_at.desc()).limit(max(1, min(limit, 100))).all()
    return [serialize_fraud_report(r) for r in rows]


def get_user_report_by_id(db: Session, user_id: str, report_id: str) -> Optional[Dict[str, Any]]:
    row = (
        db.query(FraudReport)
        .filter(FraudReport.id == report_id, FraudReport.user_id == user_id)
        .first()
    )
    return serialize_fraud_report(row) if row else None


def record_shield_feedback(
    db: Session,
    *,
    user_id: str,
    report_id: str,
    feedback_type: str,
    user_note: Optional[str] = None,
) -> Optional[ShieldFeedback]:
    report = (
        db.query(FraudReport)
        .filter(FraudReport.id == report_id, FraudReport.user_id == user_id)
        .first()
    )
    if report is None:
        return None

    redacted_note = None
    if user_note:
        redacted_note, _ = redact_sensitive_text(user_note, max_length=280)

    fb = ShieldFeedback(
        report_id=report.id,
        user_id=user_id,
        feedback_type=feedback_type,
        user_note_redacted=redacted_note,
    )
    db.add(fb)

    if feedback_type in {"REPORT_SUSPICIOUS", "CONFIRMED_SCAM"}:
        report.user_reported_suspicious = True
        if report.domain:
            now = _utc_now()
            dom_row = (
                db.query(SuspiciousDomain)
                .filter(SuspiciousDomain.domain == report.domain)
                .first()
            )
            if dom_row is None:
                db.add(
                    SuspiciousDomain(
                        domain=report.domain,
                        category="USER_REPORTED_SUSPICIOUS",
                        risk_weight=55,
                        source="USER_FEEDBACK",
                        report_count=1,
                        is_confirmed_malicious=False,
                        first_seen_at=now,
                        last_seen_at=now,
                    )
                )
            else:
                dom_row.report_count = int(dom_row.report_count or 0) + 1
                dom_row.last_seen_at = now

    db.commit()
    db.refresh(fb)
    return fb


def delete_user_reports(db: Session, user_id: str) -> int:
    """Allow users to clear their stored VoicePay Shield history cleanly."""
    rows = db.query(FraudReport).filter(FraudReport.user_id == user_id).all()
    count = len(rows)
    for row in rows:
        db.delete(row)
    db.commit()
    return count


def get_user_security_summary(db: Session, user_id: str) -> Dict[str, Any]:
    purge_expired_reports(db, user_id)
    rows = db.query(FraudReport).filter(FraudReport.user_id == user_id).all()
    settings = get_or_create_shield_settings(db, user_id)
    model_status = default_shield_classifier.get_model_status()

    counts = {"SAFE": 0, "SUSPICIOUS": 0, "DANGEROUS": 0, "UNKNOWN": 0}
    by_type = {"URL": 0, "MESSAGE": 0, "QR": 0, "PAYMENT_GUARD": 0}
    for r in rows:
        if r.classification in counts:
            counts[r.classification] += 1
        if r.analysis_type in by_type:
            by_type[r.analysis_type] += 1

    feedback_count = db.query(ShieldFeedback).filter(ShieldFeedback.user_id == user_id).count()

    return {
        "shield_enabled": bool(settings.shield_enabled),
        "payment_guard_enabled": bool(settings.payment_guard_enabled),
        "total_scans": len(rows),
        "safe_count": counts["SAFE"],
        "suspicious_count": counts["SUSPICIOUS"],
        "dangerous_count": counts["DANGEROUS"],
        "unknown_count": counts["UNKNOWN"],
        "url_scans": by_type["URL"],
        "message_scans": by_type["MESSAGE"],
        "qr_scans": by_type["QR"],
        "payment_guard_checks": by_type["PAYMENT_GUARD"],
        "feedback_submitted": feedback_count,
        "classifier_status": model_status,
        "privacy_notice": (
            "VoicePay Shield only analyzes links, messages, and QR codes you explicitly submit. "
            "It never reads other apps in the background and redacts OTPs, PINs, passwords, and "
            "card/account numbers before storing summaries."
        ),
    }
