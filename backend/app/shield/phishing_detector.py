"""Composite phishing detector combining URL inspection, reputation, and lexical ML signals."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple

from app.shield.feature_extractor import extract_url_features
from app.shield.ml_classifier import (
    ClassifierPrediction,
    ShieldFraudClassifier,
    default_shield_classifier,
)
from app.shield.models import IndicatorSignal
from app.shield.reputation_service import (
    ReputationLookupResult,
    ShieldReputationService,
    default_reputation_service,
)
from app.shield.url_analyzer import UrlInspectionResult, analyze_url


@dataclass
class PhishingDetectionBundle:
    url_inspection: UrlInspectionResult
    reputation: Optional[ReputationLookupResult]
    lexical_features: Dict[str, float]
    classifier_prediction: ClassifierPrediction
    combined_indicators: List[IndicatorSignal] = field(default_factory=list)


def detect_url_phishing(
    raw_url: str,
    *,
    allow_live_fetch: bool = False,
    db: Optional[Any] = None,
    reputation_service: Optional[ShieldReputationService] = None,
    classifier: Optional[ShieldFraudClassifier] = None,
    resolver: Optional[Callable[[str], List[str]]] = None,
    fetcher: Optional[Callable[[str, str, float], Tuple[int, Optional[str], bool]]] = None,
) -> PhishingDetectionBundle:
    """Run layered phishing inspection on a URL without executing remote content."""
    url_result = analyze_url(
        raw_url,
        allow_live_fetch=allow_live_fetch,
        resolver=resolver,
        fetcher=fetcher,
    )
    indicators = list(url_result.indicators)
    lexical_features = extract_url_features(url_result.normalized_url) if url_result.is_valid_url else {}

    rep_service = reputation_service or default_reputation_service
    reputation: Optional[ReputationLookupResult] = None
    if url_result.is_valid_url and url_result.hostname:
        reputation = rep_service.lookup_domain(url_result.hostname, db=db)
        if reputation.verdict == "LOCAL_CONFIRMED_MALICIOUS":
            indicators.append(
                IndicatorSignal(
                    code="REPUTATION_CONFIRMED_MALICIOUS",
                    category="REPUTATION",
                    severity="CRITICAL",
                    weight=75,
                    title="Domain previously confirmed as malicious",
                    explanation=reputation.note,
                    evidence=reputation.domain,
                )
            )
        elif reputation.verdict == "LOCAL_SUSPICIOUS":
            indicators.append(
                IndicatorSignal(
                    code="REPUTATION_FLAGGED_SUSPICIOUS",
                    category="REPUTATION",
                    severity="HIGH",
                    weight=35,
                    title="Domain flagged as suspicious in VoicePay Shield records",
                    explanation=reputation.note,
                    evidence=reputation.domain,
                )
            )

    active_classifier = classifier or default_shield_classifier
    prediction = active_classifier.predict_url(lexical_features)
    if prediction.is_trained and prediction.ml_positive_score is not None and prediction.ml_positive_score >= 0.7:
        indicators.append(
            IndicatorSignal(
                code="TRAINED_ML_HIGH_PHISHING_SCORE",
                category="ML_CLASSIFIER",
                severity="HIGH",
                weight=max(20, prediction.heuristic_score_adjustment),
                title="Trained ML classifier flagged high phishing similarity",
                explanation=prediction.honesty_notice,
                evidence=f"model={prediction.model_version}",
            )
        )

    return PhishingDetectionBundle(
        url_inspection=url_result,
        reputation=reputation,
        lexical_features=lexical_features,
        classifier_prediction=prediction,
        combined_indicators=indicators,
    )
