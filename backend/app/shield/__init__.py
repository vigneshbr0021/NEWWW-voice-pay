"""VoicePay Shield — Stage 13 AI-Powered Fraud & Malicious Link Detection Engine.

Pure-Python modular analysis engine with optional ML training/inference hooks
(scikit-learn RandomForest, optional XGBoost, optional DistilBERT) and strict
SSRF/privacy protections.
"""

from app.shield.models import (
    IndicatorSignal,
    RiskClassification,
    ShieldAnalysisResult,
    redact_sensitive_text,
)

__all__ = [
    "IndicatorSignal",
    "RiskClassification",
    "ShieldAnalysisResult",
    "redact_sensitive_text",
]
