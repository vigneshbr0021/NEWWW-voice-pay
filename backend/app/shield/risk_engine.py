"""Central VoicePay Shield Risk Engine & Payment Guard policy evaluator.

Classifications:
- SAFE       : No significant warning indicators detected by available checks (NOT a guarantee).
- SUSPICIOUS : One or more warning indicators detected (heuristic score 20–59).
- DANGEROUS  : Strong phishing, impersonation, SSRF, or scam evidence (heuristic score >= 60 or CRITICAL).
- UNKNOWN    : Insufficient or unparseable evidence to assess reliably.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple

from app.shield.feature_extractor import extract_message_features
from app.shield.message_analyzer import analyze_message_text
from app.shield.ml_classifier import ShieldFraudClassifier, default_shield_classifier
from app.shield.models import (
    AnalysisType,
    IndicatorSignal,
    QrPayloadType,
    RiskClassification,
    ShieldAnalysisResult,
    new_analysis_id,
    redact_sensitive_text,
    sha256_text,
    utc_now,
)
from app.shield.phishing_detector import detect_url_phishing
from app.shield.qr_analyzer import analyze_qr_payload
from app.shield.reputation_service import ShieldReputationService, default_reputation_service

DANGEROUS_THRESHOLD = 60
SUSPICIOUS_THRESHOLD = 20


def _compute_score_and_classification(
    indicators: List[IndicatorSignal],
    *,
    insufficient_evidence: bool = False,
) -> Tuple[int, RiskClassification]:
    if insufficient_evidence and not indicators:
        return 0, RiskClassification.UNKNOWN

    # Deduplicate by indicator code keeping highest weight
    by_code: Dict[str, IndicatorSignal] = {}
    for ind in indicators:
        existing = by_code.get(ind.code)
        if existing is None or ind.weight > existing.weight:
            by_code[ind.code] = ind

    unique_inds = list(by_code.values())
    total_score = min(100, sum(max(0, ind.weight) for ind in unique_inds))
    has_critical = any(ind.severity == "CRITICAL" for ind in unique_inds)

    if has_critical and total_score < DANGEROUS_THRESHOLD:
        total_score = DANGEROUS_THRESHOLD

    if total_score >= DANGEROUS_THRESHOLD:
        return total_score, RiskClassification.DANGEROUS
    if total_score >= SUSPICIOUS_THRESHOLD:
        return total_score, RiskClassification.SUSPICIOUS
    if insufficient_evidence:
        return total_score, RiskClassification.UNKNOWN
    return total_score, RiskClassification.SAFE


def _recommended_action_for(classification: RiskClassification, analysis_type: str) -> str:
    if classification == RiskClassification.DANGEROUS:
        if analysis_type == AnalysisType.PAYMENT_GUARD.value:
            return (
                "Payment blocked by VoicePay Payment Guard. Do not transfer money, share OTPs/PINs, "
                "or open the linked destination. Verify the payee independently through an official channel."
            )
        return (
            "Do NOT open this link, install any app, or send money. Never share OTPs, UPI PINs, "
            "or passwords. Delete or report this item if it came from an unknown sender."
        )
    if classification == RiskClassification.SUSPICIOUS:
        if analysis_type == AnalysisType.PAYMENT_GUARD.value:
            return (
                "Proceed with caution only if you personally verified the recipient. "
                "Additional confirmation is required before continuing."
            )
        return (
            "Pause before clicking or paying. Verify the sender through an official app or phone "
            "number you already trust rather than using the link or number in this message."
        )
    if classification == RiskClassification.UNKNOWN:
        return (
            "Insufficient evidence for a reliable security check. Only proceed if you directly trust "
            "the source, and never share OTPs, PINs, or passwords."
        )
    return (
        "No significant warning indicators were detected by available checks. This is not a guarantee "
        "of safety—still verify the recipient and amount before completing any transaction."
    )


def _build_reasons(
    indicators: List[IndicatorSignal],
    classification: RiskClassification,
) -> List[str]:
    if indicators:
        seen = set()
        reasons: List[str] = []
        for ind in sorted(indicators, key=lambda x: x.weight, reverse=True):
            line = f"{ind.title}: {ind.explanation}"
            if line not in seen:
                seen.add(line)
                reasons.append(line)
        return reasons

    if classification == RiskClassification.UNKNOWN:
        return [
            "VoicePay Shield did not have enough valid domain, URL, or contextual evidence to classify this item reliably."
        ]
    return [
        "No significant phishing, lookalike, SSRF, or scam indicators were detected by the available checks."
    ]


class VoicePayRiskEngine:
    """Orchestrates URL, Message, QR, and Payment Guard assessments."""

    def __init__(
        self,
        *,
        reputation_service: Optional[ShieldReputationService] = None,
        classifier: Optional[ShieldFraudClassifier] = None,
    ) -> None:
        self.reputation_service = reputation_service or default_reputation_service
        self.classifier = classifier or default_shield_classifier

    def evaluate_url(
        self,
        raw_url: str,
        *,
        allow_live_fetch: bool = False,
        db: Optional[Any] = None,
        resolver: Optional[Callable[[str], List[str]]] = None,
        fetcher: Optional[Callable[[str, str, float], Tuple[int, Optional[str], bool]]] = None,
    ) -> ShieldAnalysisResult:
        cleaned_raw = (raw_url or "").strip()
        if cleaned_raw.lower().startswith(("upi://", "phonepe://", "tez://", "paytmmp://", "bhim://")):
            qr_res = self.evaluate_qr(
                cleaned_raw,
                allow_live_fetch=allow_live_fetch,
                db=db,
                resolver=resolver,
                fetcher=fetcher,
            )
            return ShieldAnalysisResult(
                analysis_id=qr_res.analysis_id,
                analysis_type=AnalysisType.URL.value,
                classification=qr_res.classification,
                risk_score=qr_res.risk_score,
                reasons=qr_res.reasons,
                indicators=qr_res.indicators,
                recommended_action=_recommended_action_for(qr_res.classification, AnalysisType.URL.value),
                analyzed_at=qr_res.analyzed_at,
                classifier_mode=qr_res.classifier_mode,
                classifier_is_trained=qr_res.classifier_is_trained,
                normalized_url=cleaned_raw,
                domain=qr_res.domain,
                redacted_preview=qr_res.redacted_preview,
                input_hash_sha256=sha256_text(cleaned_raw),
                technical_details={
                    **qr_res.technical_details,
                    "scheme": cleaned_raw.split("://", 1)[0].lower(),
                    "ssrf_allowed": True,
                    "payment_initiated": False,
                },
            )

        bundle = detect_url_phishing(
            raw_url,
            allow_live_fetch=allow_live_fetch,
            db=db,
            reputation_service=self.reputation_service,
            classifier=self.classifier,
            resolver=resolver,
            fetcher=fetcher,
        )
        url_insp = bundle.url_inspection
        insufficient = not url_insp.is_valid_url
        indicators = [ind for ind in bundle.combined_indicators if ind.code != "INVALID_URL_FORMAT"]

        score, classification = _compute_score_and_classification(
            indicators,
            insufficient_evidence=insufficient,
        )
        # Inspect http(s) checkout/redirect links for embedded UPI/payment parameters
        payment_link_details: Optional[Dict[str, Any]] = None
        if url_insp.is_valid_url and url_insp.query:
            from app.shield.qr_analyzer import CAUTION_PAYMENT_BANNER, _parse_upi_uri, _SUSPICIOUS_UPI_NOTE_RE, _SUSPICIOUS_VPA_KEYWORDS, _CREDENTIAL_QUERY_RE
            upi_qs = _parse_upi_uri(url_insp.normalized_url)
            r_urls = [u for u in (upi_qs.get("redirect_urls") or "").split(",") if u]
            pa = upi_qs.get("payee_vpa") or ""
            tn = upi_qs.get("note") or ""
            am = upi_qs.get("amount")
            has_pay_hint = bool(pa or am or tn or r_urls or any(k in (url_insp.normalized_url or "").lower() for k in ("pay", "upi", "checkout", "refund", "invoice", "mandate")))
            if has_pay_hint:
                extra_ind: List[IndicatorSignal] = []
                vpa_flags: List[str] = []
                ind_notes: List[str] = []
                if pa:
                    hits = [kw for kw in _SUSPICIOUS_VPA_KEYWORDS if kw in pa.split("@")[0].lower()]
                    if hits:
                        extra_ind.append(IndicatorSignal(
                            code="SUSPICIOUS_UPI_VPA",
                            category="IMPERSONATION",
                            severity="HIGH",
                            weight=45,
                            title=f"Suspicious payee UPI address ({pa})",
                            explanation="This VPA mimics a refund desk, KYC helpline, or prize desk.",
                            evidence=pa,
                        ))
                        vpa_flags.extend(hits)
                        ind_notes.append(f"Suspicious VPA handle '{pa}'.")
                if tn and _SUSPICIOUS_UPI_NOTE_RE.search(tn):
                    extra_ind.append(IndicatorSignal(
                        code="QR_DECEPTIVE_RECEIVE_CLAIM",
                        category="PAYMENT_FRAUD",
                        severity="CRITICAL",
                        weight=65,
                        title="Deceptive payment claim ('refund', 'prize', or 'receive money')",
                        explanation="Never approve a payment link or QR to receive refunds or cashback.",
                        evidence=tn[:80],
                    ))
                    ind_notes.append("Deceptive receive/refund claim in note.")
                if _CREDENTIAL_QUERY_RE.search(url_insp.query):
                    extra_ind.append(IndicatorSignal(
                        code="PAYMENT_CREDENTIAL_PROMPT",
                        category="CREDENTIAL_THEFT",
                        severity="CRITICAL",
                        weight=60,
                        title="Link query references PIN, OTP, or banking credentials",
                        explanation="Payment links should never request a PIN, OTP, or password via URL parameters.",
                        evidence="credential query keyword",
                    ))
                    ind_notes.append("Contains PIN/OTP/credential query parameter.")
                for ru in r_urls:
                    extra_ind.append(IndicatorSignal(
                        code="PAYMENT_LINK_REDIRECT_PARAM",
                        category="PHISHING",
                        severity="HIGH",
                        weight=32,
                        title="Embedded redirect target inside payment link",
                        explanation="Attackers hide secondary phishing destinations inside redirect/callback parameters.",
                        evidence=ru[:100],
                    ))
                    ind_notes.append(f"Embeds redirect target '{ru[:80]}'.")
                if extra_ind:
                    indicators.extend(extra_ind)
                    score, classification = _compute_score_and_classification(indicators, insufficient_evidence=insufficient)
                payment_link_details = {
                    "is_payment_deep_link": True,
                    "scheme": url_insp.scheme,
                    "link_kind": "PAYMENT_WEB_URL",
                    "payee_vpa": upi_qs.get("payee_vpa"),
                    "payee_name": upi_qs.get("payee_name"),
                    "amount": am,
                    "currency": upi_qs.get("currency") or "INR",
                    "note": upi_qs.get("note"),
                    "transaction_ref": upi_qs.get("transaction_ref"),
                    "merchant_code": upi_qs.get("merchant_code"),
                    "redirect_urls": r_urls,
                    "suspicious_vpa_flags": list(dict.fromkeys(vpa_flags)),
                    "suspicious_indicators": ind_notes,
                    "caution_banner": CAUTION_PAYMENT_BANNER if (indicators or classification.value in {"SUSPICIOUS", "DANGEROUS"}) else None,
                    "payment_initiated": False,
                }

        reasons = _build_reasons(bundle.combined_indicators if insufficient else indicators, classification)
        redacted_preview, _ = redact_sensitive_text(url_insp.normalized_url or raw_url, max_length=220)

        return ShieldAnalysisResult(
            analysis_id=new_analysis_id(),
            analysis_type=AnalysisType.URL.value,
            classification=classification,
            risk_score=score,
            reasons=reasons,
            indicators=indicators if not insufficient else bundle.combined_indicators,
            recommended_action=_recommended_action_for(classification, AnalysisType.URL.value),
            analyzed_at=utc_now(),
            classifier_mode=bundle.classifier_prediction.classifier_mode,
            classifier_is_trained=bundle.classifier_prediction.is_trained,
            normalized_url=url_insp.normalized_url if url_insp.is_valid_url else None,
            domain=url_insp.hostname or None,
            redacted_preview=redacted_preview,
            input_hash_sha256=sha256_text(url_insp.normalized_url or raw_url),
            technical_details={
                "scheme": url_insp.scheme,
                "port": url_insp.port,
                "has_userinfo": url_insp.has_userinfo,
                "ssrf_allowed": url_insp.ssrf_check.allowed,
                "ssrf_reason": url_insp.ssrf_check.reason,
                "live_inspection_performed": url_insp.live_inspection_performed,
                "live_inspection_error": url_insp.live_inspection_error,
                "redirect_chain": [h.to_dict() for h in url_insp.redirect_chain],
                "final_url": url_insp.final_url,
                "tls_verified": url_insp.tls_verified,
                "payment_link_details": payment_link_details,
                "payment_initiated": False,
                "reputation": bundle.reputation.to_dict() if bundle.reputation else None,
                "lexical_features": bundle.lexical_features,
                "classifier": bundle.classifier_prediction.to_dict(),
                "domain_summary": (
                    {
                        "registrable_domain": url_insp.domain_summary.registrable_domain,
                        "tld": url_insp.domain_summary.tld,
                        "is_shortener": url_insp.domain_summary.is_shortener,
                        "is_ip_literal": url_insp.domain_summary.is_ip_literal,
                        "has_homograph": url_insp.domain_summary.has_homograph,
                        "lookalike_brand": url_insp.domain_summary.lookalike_brand,
                        "lookalike_official_domain": url_insp.domain_summary.lookalike_official_domain,
                        "levenshtein_distance": url_insp.domain_summary.levenshtein_distance,
                        "domain_entropy": url_insp.domain_summary.domain_entropy,
                        "subdomain_depth": url_insp.domain_summary.subdomain_depth,
                    }
                    if url_insp.domain_summary
                    else None
                ),
            },
        )

    def evaluate_message(
        self,
        message_text: str,
        *,
        source_channel: str = "MANUAL_PASTE",
        allow_live_fetch: bool = False,
        db: Optional[Any] = None,
        resolver: Optional[Callable[[str], List[str]]] = None,
        fetcher: Optional[Callable[[str, str, float], Tuple[int, Optional[str], bool]]] = None,
    ) -> ShieldAnalysisResult:
        msg_summary = analyze_message_text(message_text)
        msg_features = extract_message_features(message_text)
        combined_indicators: List[IndicatorSignal] = list(msg_summary.indicators)
        embedded_url_results: List[Dict[str, Any]] = []
        primary_url: Optional[str] = None
        primary_domain: Optional[str] = None

        for extracted_url in msg_summary.extracted_urls[:5]:
            if extracted_url.lower().startswith(("upi://", "phonepe://", "tez://", "paytmmp://", "bhim://")):
                qr_res = self.evaluate_qr(extracted_url, allow_live_fetch=allow_live_fetch, db=db)
                combined_indicators.extend(qr_res.indicators)
                if primary_url is None:
                    primary_url = extracted_url
                embedded_url_results.append(
                    {
                        "url": extracted_url[:140],
                        "classification": qr_res.classification.value,
                        "risk_score": qr_res.risk_score,
                    }
                )
            else:
                url_res = self.evaluate_url(
                    extracted_url,
                    allow_live_fetch=allow_live_fetch,
                    db=db,
                    resolver=resolver,
                    fetcher=fetcher,
                )
                if primary_url is None:
                    primary_url = url_res.normalized_url
                    primary_domain = url_res.domain
                combined_indicators.extend(url_res.indicators)
                embedded_url_results.append(
                    {
                        "url": url_res.normalized_url or extracted_url[:140],
                        "domain": url_res.domain,
                        "classification": url_res.classification.value,
                        "risk_score": url_res.risk_score,
                    }
                )

        score, classification = _compute_score_and_classification(
            combined_indicators,
            insufficient_evidence=msg_summary.insufficient_evidence,
        )
        reasons = _build_reasons(combined_indicators, classification)
        redacted_preview, redaction_count = redact_sensitive_text(message_text, max_length=240)

        return ShieldAnalysisResult(
            analysis_id=new_analysis_id(),
            analysis_type=AnalysisType.MESSAGE.value,
            classification=classification,
            risk_score=score,
            reasons=reasons,
            indicators=combined_indicators,
            recommended_action=_recommended_action_for(classification, AnalysisType.MESSAGE.value),
            analyzed_at=utc_now(),
            classifier_mode=self.classifier.model_family,
            classifier_is_trained=self.classifier.is_trained,
            normalized_url=primary_url,
            domain=primary_domain,
            redacted_preview=redacted_preview,
            input_hash_sha256=sha256_text(message_text.strip()),
            technical_details={
                "source_channel": source_channel,
                "char_length": msg_summary.char_length,
                "word_count": msg_summary.word_count,
                "detected_categories": msg_summary.detected_categories,
                "extracted_urls": embedded_url_results,
                "redactions_applied": redaction_count,
                "message_features": msg_features,
                "classifier": self.classifier.get_model_status(),
            },
        )

    def evaluate_qr(
        self,
        raw_qr_payload: str,
        *,
        allow_live_fetch: bool = False,
        db: Optional[Any] = None,
        resolver: Optional[Callable[[str], List[str]]] = None,
        fetcher: Optional[Callable[[str, str, float], Tuple[int, Optional[str], bool]]] = None,
    ) -> ShieldAnalysisResult:
        qr_insp = analyze_qr_payload(raw_qr_payload)
        combined_indicators: List[IndicatorSignal] = list(qr_insp.indicators)
        url_subresult: Optional[ShieldAnalysisResult] = None

        if qr_insp.extracted_url and qr_insp.payload_type in {
            QrPayloadType.NORMAL_URL,
            QrPayloadType.PAYMENT_URL,
            QrPayloadType.UPI_PAYMENT_ADDRESS,
        }:
            url_subresult = self.evaluate_url(
                qr_insp.extracted_url,
                allow_live_fetch=allow_live_fetch,
                db=db,
                resolver=resolver,
                fetcher=fetcher,
            )
            combined_indicators.extend(url_subresult.indicators)
        elif qr_insp.payload_type == QrPayloadType.PLAIN_TEXT:
            msg_sub = analyze_message_text(raw_qr_payload)
            combined_indicators.extend(msg_sub.indicators)

        insufficient = (
            qr_insp.raw_length == 0
            or (
                qr_insp.payload_type == QrPayloadType.SUSPICIOUS_OR_UNSUPPORTED
                and not combined_indicators
            )
        )
        score, classification = _compute_score_and_classification(
            combined_indicators,
            insufficient_evidence=insufficient,
        )
        payment_link_details = qr_insp.payment_link_details
        if payment_link_details is not None and (
            combined_indicators or classification in {RiskClassification.SUSPICIOUS, RiskClassification.DANGEROUS}
        ):
            payment_link_details = {
                **payment_link_details,
                "caution_banner": "CAUTION: This payment request contains suspicious indicators.",
            }
        reasons = _build_reasons(combined_indicators, classification)
        redacted_preview, _ = redact_sensitive_text(qr_insp.decoded_summary or raw_qr_payload, max_length=220)

        return ShieldAnalysisResult(
            analysis_id=new_analysis_id(),
            analysis_type=AnalysisType.QR.value,
            classification=classification,
            risk_score=score,
            reasons=reasons,
            indicators=combined_indicators,
            recommended_action=_recommended_action_for(classification, AnalysisType.QR.value),
            analyzed_at=utc_now(),
            classifier_mode=self.classifier.model_family,
            classifier_is_trained=self.classifier.is_trained,
            normalized_url=url_subresult.normalized_url if url_subresult else qr_insp.extracted_url,
            domain=url_subresult.domain if url_subresult else None,
            redacted_preview=redacted_preview,
            input_hash_sha256=sha256_text(raw_qr_payload.strip()),
            technical_details={
                "qr_payload_type": qr_insp.payload_type.value,
                "decoded_summary": qr_insp.decoded_summary,
                "extracted_url": qr_insp.extracted_url,
                "upi_details": qr_insp.upi_details,
                "payment_link_details": payment_link_details,
                "payment_initiated": False,
                "requires_explicit_user_confirmation": True,
                "url_analysis": url_subresult.technical_details if url_subresult else None,
            },
        )

    def evaluate_payment_guard(
        self,
        *,
        recipient_name: str,
        payment_destination: str,
        amount_inr: float,
        note: str = "",
        payment_url: Optional[str] = None,
        source_message: Optional[str] = None,
        block_dangerous: bool = True,
        warn_on_suspicious: bool = True,
        allow_unknown_with_caution: bool = True,
        allow_live_fetch: bool = False,
        db: Optional[Any] = None,
    ) -> Dict[str, Any]:
        """Evaluate risk before payment confirmation without blocking normal clean wallet transfers."""
        indicators: List[IndicatorSignal] = []
        url_result: Optional[ShieldAnalysisResult] = None
        msg_result: Optional[ShieldAnalysisResult] = None

        if payment_url and payment_url.strip():
            url_result = self.evaluate_url(
                payment_url.strip(),
                allow_live_fetch=allow_live_fetch,
                db=db,
            )
            indicators.extend(url_result.indicators)

        if source_message and source_message.strip():
            msg_result = self.evaluate_message(
                source_message.strip(),
                source_channel="PAYMENT_REQUEST",
                allow_live_fetch=allow_live_fetch,
                db=db,
            )
            indicators.extend(msg_result.indicators)

        # Check payment note for social-engineering scam context (e.g. "lottery processing fee", "KYC unlock")
        if note and note.strip():
            note_summary = analyze_message_text(note.strip())
            indicators.extend(note_summary.indicators)

        # Check destination string if it looks like a URL or UPI URI
        dest_clean = (payment_destination or "").strip()
        if dest_clean.lower().startswith(("http://", "https://", "upi://")):
            dest_qr = self.evaluate_qr(dest_clean, allow_live_fetch=allow_live_fetch, db=db)
            indicators.extend(dest_qr.indicators)

        # Check recipient name for fake customer support / prize impersonation when paired with high amount
        recipient_lower = (recipient_name or "").strip().lower()
        if any(
            term in recipient_lower
            for term in ("kyc helpline", "lottery claim", "prize desk", "refund agent", "rbi officer")
        ):
            indicators.append(
                IndicatorSignal(
                    code="SUSPICIOUS_RECIPIENT_IMPERSONATION",
                    category="IMPERSONATION",
                    severity="HIGH",
                    weight=40,
                    title="Recipient name resembles a common impersonation scam",
                    explanation="Official banks, RBI, and customer support teams never collect personal wallet transfers.",
                    evidence=recipient_name[:60],
                )
            )

        # Missing recipient & destination -> UNKNOWN
        insufficient = not (recipient_name or "").strip() and not dest_clean and not payment_url
        score, classification = _compute_score_and_classification(
            indicators,
            insufficient_evidence=insufficient,
        )

        # Map classification + policy into concrete Payment Guard action
        if classification == RiskClassification.DANGEROUS:
            policy_action = "BLOCK" if block_dangerous else "WARN_AND_CONFIRM"
        elif classification == RiskClassification.SUSPICIOUS:
            policy_action = "WARN_AND_CONFIRM" if warn_on_suspicious else "ALLOW"
        elif classification == RiskClassification.UNKNOWN:
            policy_action = "CAUTION_ALLOW" if allow_unknown_with_caution else "BLOCK"
        else:
            policy_action = "ALLOW"

        reasons = _build_reasons(indicators, classification)
        result = ShieldAnalysisResult(
            analysis_id=new_analysis_id(),
            analysis_type=AnalysisType.PAYMENT_GUARD.value,
            classification=classification,
            risk_score=score,
            reasons=reasons,
            indicators=indicators,
            recommended_action=_recommended_action_for(classification, AnalysisType.PAYMENT_GUARD.value),
            analyzed_at=utc_now(),
            classifier_mode=self.classifier.model_family,
            classifier_is_trained=self.classifier.is_trained,
            normalized_url=url_result.normalized_url if url_result else None,
            domain=url_result.domain if url_result else None,
            redacted_preview=redact_sensitive_text(
                f"Payment to {recipient_name or 'unknown'} (₹{amount_inr:,.2f})", max_length=180
            )[0],
            input_hash_sha256=sha256_text(f"{recipient_name}|{dest_clean}|{amount_inr}|{payment_url or ''}"),
            technical_details={
                "amount_inr": amount_inr,
                "has_payment_url": bool(payment_url and payment_url.strip()),
                "has_source_message": bool(source_message and source_message.strip()),
                "url_classification": url_result.classification.value if url_result else None,
                "message_classification": msg_result.classification.value if msg_result else None,
            },
        )

        return {
            "policy_action": policy_action,  # ALLOW | WARN_AND_CONFIRM | BLOCK | CAUTION_ALLOW
            "blocked": policy_action == "BLOCK",
            "requires_additional_confirmation": policy_action in {"WARN_AND_CONFIRM", "CAUTION_ALLOW"},
            "analysis": result.to_dict(),
        }


default_risk_engine = VoicePayRiskEngine()
