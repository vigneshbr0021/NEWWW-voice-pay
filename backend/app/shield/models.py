"""Core domain dataclasses, enums, and privacy-preserving secret redaction for VoicePay Shield."""

from __future__ import annotations

import hashlib
import re
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, List, Optional, Tuple


class RiskClassification(str, Enum):
    """Four-tier honest risk classification.

    SAFE never implies 'guaranteed safe' — only that no significant warning indicators
    were detected by the checks available to VoicePay Shield.
    """

    SAFE = "SAFE"
    SUSPICIOUS = "SUSPICIOUS"
    DANGEROUS = "DANGEROUS"
    UNKNOWN = "UNKNOWN"


class AnalysisType(str, Enum):
    URL = "URL"
    MESSAGE = "MESSAGE"
    QR = "QR"
    PAYMENT_GUARD = "PAYMENT_GUARD"
    USER_REPORT = "USER_REPORT"


class QrPayloadType(str, Enum):
    NORMAL_URL = "NORMAL_URL"
    PAYMENT_URL = "PAYMENT_URL"
    UPI_PAYMENT_ADDRESS = "UPI_PAYMENT_ADDRESS"
    PLAIN_TEXT = "PLAIN_TEXT"
    SUSPICIOUS_OR_UNSUPPORTED = "SUSPICIOUS_OR_UNSUPPORTED"


@dataclass
class IndicatorSignal:
    """Single explainable detection signal contributing to a Shield risk assessment."""

    code: str
    category: str
    severity: str  # LOW | MEDIUM | HIGH | CRITICAL
    weight: int  # Contribution toward 0–100 heuristic risk score
    title: str
    explanation: str
    evidence: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "code": self.code,
            "category": self.category,
            "severity": self.severity,
            "weight": self.weight,
            "title": self.title,
            "explanation": self.explanation,
            "evidence": self.evidence,
        }


@dataclass
class ShieldAnalysisResult:
    """Unified output returned across URL, message, QR, and Payment Guard analyses."""

    analysis_id: str
    analysis_type: str
    classification: RiskClassification
    risk_score: int  # 0–100 heuristic risk score (NOT a statistically calibrated probability)
    reasons: List[str]
    indicators: List[IndicatorSignal]
    recommended_action: str
    analyzed_at: datetime
    classifier_mode: str = "RULE_BASED_HEURISTIC"
    classifier_is_trained: bool = False
    score_disclaimer: str = (
        "Risk score (0–100) reflects weighted heuristic indicators, not a statistically "
        "calibrated probability. SAFE means no significant warning indicators were detected "
        "by available checks — it is not a guarantee."
    )
    normalized_url: Optional[str] = None
    domain: Optional[str] = None
    redacted_preview: str = ""
    input_hash_sha256: str = ""
    technical_details: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "analysis_id": self.analysis_id,
            "analysis_type": self.analysis_type,
            "classification": self.classification.value,
            "risk_score": self.risk_score,
            "reasons": self.reasons,
            "indicators": [ind.to_dict() for ind in self.indicators],
            "recommended_action": self.recommended_action,
            "analyzed_at": self.analyzed_at.isoformat(),
            "classifier_mode": self.classifier_mode,
            "classifier_is_trained": self.classifier_is_trained,
            "score_disclaimer": self.score_disclaimer,
            "normalized_url": self.normalized_url,
            "domain": self.domain,
            "redacted_preview": self.redacted_preview,
            "input_hash_sha256": self.input_hash_sha256,
            "technical_details": self.technical_details,
        }


def new_analysis_id() -> str:
    return f"shd_{uuid.uuid4().hex[:16]}"


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# Privacy-preserving secret & credential redaction patterns.
# Never persist OTPs, passwords, PINs, private keys, or full card/bank numbers.
_REDACTION_PATTERNS: List[Tuple[re.Pattern[str], str]] = [
    # PEM private keys
    (
        re.compile(
            r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----",
            re.IGNORECASE,
        ),
        "[REDACTED_PRIVATE_KEY]",
    ),
    # 64-hex EVM private keys
    (re.compile(r"\b0x[a-fA-F0-9]{64}\b"), "[REDACTED_HEX_KEY]"),
    # Password / passcode / MPIN / PIN assignments
    (
        re.compile(
            r"(?i)\b(password|passwd|pwd|passcode|mpin|upi\s*pin|atm\s*pin|pin)\s*[:=\-is ]+\s*([^\s,;]{3,40})"
        ),
        r"\1: [REDACTED_SECRET]",
    ),
    # OTP / verification codes near OTP keyword
    (
        re.compile(
            r"(?i)\b(otp|one[\s-]*time[\s-]*password|verification\s*code|security\s*code|cvv|cvc)\b([^\d]{0,18})(\d{3,8})\b"
        ),
        r"\1\2[REDACTED_CODE]",
    ),
    # 12–19 digit card or full bank account numbers
    (re.compile(r"\b(?:\d[ -]?){12,19}\b"), "[REDACTED_ACCOUNT_OR_CARD]"),
]


def redact_sensitive_text(raw_text: str, *, max_length: int = 240) -> Tuple[str, int]:
    """Strip OTPs, PINs, passwords, private keys, and bank/card numbers before storage.

    Returns (redacted_preview, number_of_redactions).
    """
    if not raw_text:
        return "", 0
    cleaned = raw_text.strip()
    total_redactions = 0
    for pattern, replacement in _REDACTION_PATTERNS:
        cleaned, count = pattern.subn(replacement, cleaned)
        total_redactions += count

    # Collapse whitespace and truncate so full private conversations are never stored
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) > max_length:
        cleaned = f"{cleaned[: max_length - 1].rstrip()}…"
    return cleaned, total_redactions
