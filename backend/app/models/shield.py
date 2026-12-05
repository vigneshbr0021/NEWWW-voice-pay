"""Stage 13 SQLAlchemy ORM models for VoicePay Shield.

Creates 8 non-destructive tables (all 7 explicitly required Stage 13 tables plus per-user
shield_settings):
1. fraud_reports
2. suspicious_domains
3. url_analysis_records
4. message_analysis_records
5. shield_feedback
6. shield_model_versions
7. threat_intelligence_cache
8. shield_user_settings

Privacy rules enforced at persistence layer:
- Never store OTPs, passwords, PINs, private keys, or full bank credentials.
- Never store full private conversations by default — store redacted previews & SHA-256 hashes.
- Support retention periods and user-initiated deletion.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)

from app.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class FraudReport(Base):
    """Unified VoicePay Shield analysis & user-submitted fraud report record."""

    __tablename__ = "fraud_reports"

    id = Column(String(64), primary_key=True, default=lambda: f"shd_{uuid.uuid4().hex[:16]}")
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    analysis_type = Column(String(24), nullable=False)  # URL | MESSAGE | QR | PAYMENT_GUARD | USER_REPORT
    source_channel = Column(String(32), nullable=False, default="MANUAL_PASTE")
    input_hash_sha256 = Column(String(64), nullable=False, index=True)
    redacted_preview = Column(String(260), nullable=False)
    normalized_url = Column(String(1024), nullable=True)
    domain = Column(String(255), nullable=True, index=True)
    risk_score = Column(Integer, nullable=False, default=0)
    classification = Column(String(16), nullable=False, default="UNKNOWN")  # SAFE | SUSPICIOUS | DANGEROUS | UNKNOWN
    classifier_mode = Column(String(32), nullable=False, default="RULE_BASED_HEURISTIC")
    reasons_json = Column(Text, nullable=False, default="[]")
    indicators_json = Column(Text, nullable=False, default="[]")
    recommended_action = Column(Text, nullable=False)
    technical_details_json = Column(Text, nullable=False, default="{}")
    user_reported_suspicious = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utc_now, index=True)
    expires_at = Column(DateTime(timezone=True), nullable=True, index=True)

    __table_args__ = (
        CheckConstraint(
            "classification IN ('SAFE', 'SUSPICIOUS', 'DANGEROUS', 'UNKNOWN')",
            name="ck_fraud_reports_classification",
        ),
        CheckConstraint(
            "risk_score >= 0 AND risk_score <= 100",
            name="ck_fraud_reports_risk_score",
        ),
        Index("ix_fraud_reports_user_created", "user_id", "created_at"),
    )


class SuspiciousDomain(Base):
    """Tracked suspicious, lookalike, or community-flagged domains."""

    __tablename__ = "suspicious_domains"

    id = Column(String(36), primary_key=True, default=_uuid)
    domain = Column(String(255), nullable=False, unique=True, index=True)
    category = Column(String(48), nullable=False, default="PHISHING_SUSPECT")
    impersonated_brand = Column(String(120), nullable=True)
    risk_weight = Column(Integer, nullable=False, default=50)
    source = Column(String(48), nullable=False, default="LOCAL_HEURISTIC")
    report_count = Column(Integer, nullable=False, default=1)
    is_confirmed_malicious = Column(Boolean, nullable=False, default=False)
    first_seen_at = Column(DateTime(timezone=True), nullable=False, default=_utc_now)
    last_seen_at = Column(DateTime(timezone=True), nullable=False, default=_utc_now)


class UrlAnalysisRecord(Base):
    """Detailed URL & redirect inspection record linked to a FraudReport."""

    __tablename__ = "url_analysis_records"

    id = Column(String(36), primary_key=True, default=_uuid)
    report_id = Column(
        String(64),
        ForeignKey("fraud_reports.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    normalized_url = Column(String(1024), nullable=False)
    domain = Column(String(255), nullable=True, index=True)
    scheme = Column(String(24), nullable=False)
    is_shortened = Column(Boolean, nullable=False, default=False)
    is_ip_literal = Column(Boolean, nullable=False, default=False)
    has_homograph = Column(Boolean, nullable=False, default=False)
    lookalike_target = Column(String(120), nullable=True)
    levenshtein_distance = Column(Integer, nullable=True)
    unusual_port = Column(Integer, nullable=True)
    redirect_count = Column(Integer, nullable=False, default=0)
    redirect_chain_json = Column(Text, nullable=False, default="[]")
    ssrf_blocked = Column(Boolean, nullable=False, default=False)
    ssrf_reason = Column(String(255), nullable=True)
    tls_https = Column(Boolean, nullable=False, default=False)
    lexical_features_json = Column(Text, nullable=False, default="{}")
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utc_now)


class MessageAnalysisRecord(Base):
    """Redacted message fraud analysis record (never stores raw conversations or secrets)."""

    __tablename__ = "message_analysis_records"

    id = Column(String(36), primary_key=True, default=_uuid)
    report_id = Column(
        String(64),
        ForeignKey("fraud_reports.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    source_channel = Column(String(32), nullable=False, default="MANUAL_PASTE")
    message_sha256 = Column(String(64), nullable=False, index=True)
    redacted_snippet = Column(String(240), nullable=False)
    char_length = Column(Integer, nullable=False, default=0)
    extracted_urls_count = Column(Integer, nullable=False, default=0)
    extracted_urls_json = Column(Text, nullable=False, default="[]")
    detected_categories_json = Column(Text, nullable=False, default="[]")
    redactions_applied = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utc_now)


class ShieldFeedback(Base):
    """User false-positive / confirmed-scam / suspicious-link feedback for future retraining."""

    __tablename__ = "shield_feedback"

    id = Column(String(36), primary_key=True, default=_uuid)
    report_id = Column(
        String(64),
        ForeignKey("fraud_reports.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    feedback_type = Column(String(32), nullable=False)  # FALSE_POSITIVE | CONFIRMED_SCAM | REPORT_SUSPICIOUS
    user_note_redacted = Column(String(300), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utc_now)

    __table_args__ = (
        CheckConstraint(
            "feedback_type IN ('FALSE_POSITIVE', 'CONFIRMED_SCAM', 'REPORT_SUSPICIOUS')",
            name="ck_shield_feedback_type",
        ),
    )


class ShieldModelVersion(Base):
    """Tracks rule-based & trained ML classifier versions with honest evaluation metrics."""

    __tablename__ = "shield_model_versions"

    id = Column(String(36), primary_key=True, default=_uuid)
    version_tag = Column(String(64), nullable=False, unique=True)
    model_family = Column(String(64), nullable=False)  # RULE_BASED_HEURISTIC | RANDOM_FOREST | XGBOOST | DISTILBERT
    is_trained = Column(Boolean, nullable=False, default=False)
    is_active = Column(Boolean, nullable=False, default=True)
    dataset_name = Column(String(120), nullable=True)
    training_samples = Column(Integer, nullable=True)
    test_samples = Column(Integer, nullable=True)
    precision_score = Column(Float, nullable=True)
    recall_score = Column(Float, nullable=True)
    f1_score = Column(Float, nullable=True)
    confusion_matrix_json = Column(Text, nullable=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utc_now)


class ThreatIntelligenceCache(Base):
    """Cached local/provider domain & URL reputation lookups with TTL expiry."""

    __tablename__ = "threat_intelligence_cache"

    id = Column(String(36), primary_key=True, default=_uuid)
    indicator_key = Column(String(255), nullable=False, unique=True, index=True)
    indicator_type = Column(String(24), nullable=False, default="DOMAIN")  # DOMAIN | URL_HASH
    provider_name = Column(String(64), nullable=False, default="LOCAL_REPUTATION_PROVIDER")
    verdict = Column(String(24), nullable=False, default="UNKNOWN")  # CLEAN | SUSPICIOUS | MALICIOUS | UNKNOWN
    confidence_note = Column(String(255), nullable=True)
    metadata_json = Column(Text, nullable=False, default="{}")
    cached_at = Column(DateTime(timezone=True), nullable=False, default=_utc_now)
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)


class ShieldUserSettings(Base):
    """Per-user VoicePay Shield protection policy & data retention controls."""

    __tablename__ = "shield_user_settings"

    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    shield_enabled = Column(Boolean, nullable=False, default=True)
    payment_guard_enabled = Column(Boolean, nullable=False, default=True)
    block_dangerous_payments = Column(Boolean, nullable=False, default=True)
    warn_on_suspicious_payments = Column(Boolean, nullable=False, default=True)
    allow_unknown_with_caution = Column(Boolean, nullable=False, default=True)
    enable_live_url_inspection = Column(Boolean, nullable=False, default=False)
    store_analysis_history = Column(Boolean, nullable=False, default=True)
    retention_days = Column(Integer, nullable=False, default=30)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=_utc_now, onupdate=_utc_now)

    __table_args__ = (
        CheckConstraint(
            "retention_days >= 1 AND retention_days <= 365",
            name="ck_shield_settings_retention_days",
        ),
    )
