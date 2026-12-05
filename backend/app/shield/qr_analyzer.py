"""QR-code payload classification and safe URL/UPI extraction for VoicePay Shield.

Safety guarantees:
- NEVER initiates a payment when a QR code is scanned or uploaded.
- Always returns decoded payload details for explicit user review before any action.
- Routes extracted web URLs through the same SSRF-hardened Shield URL engine.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional
from urllib.parse import parse_qs, urlsplit

from app.shield.models import IndicatorSignal, QrPayloadType
from app.shield.url_analyzer import UNSAFE_SCHEMES, normalize_url

_PAYMENT_URL_HINTS = (
    "pay",
    "upi",
    "checkout",
    "invoice",
    "payment",
    "rzp.io",
    "razorpay",
    "cashfree",
    "payu",
    "stripe.com",
    "paypal.me",
    "voicepay",
)

_UPI_VPA_RE = re.compile(r"^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,40}$")
_SUSPICIOUS_UPI_NOTE_RE = re.compile(
    r"(?i)\b(receive\s+money|claim\s+prize|refund|cashback|lottery|kyc|unlock|verify\s+pin|enter\s+pin)\b"
)
_SUSPICIOUS_VPA_KEYWORDS = (
    "refund-desk",
    "refunddesk",
    "refund",
    "kyc",
    "lottery",
    "prize",
    "support-desk",
    "supportdesk",
    "customercare",
    "helpline",
    "claim",
    "cashback",
    "verify-pin",
    "unlock",
    "rbi-officer",
    "rbihelp",
)
_PAYMENT_APP_SCHEMES = ("upi://", "phonepe://", "tez://", "paytmmp://", "bhim://")
_REDIRECT_QUERY_KEYS = (
    "url",
    "redirect",
    "redirect_uri",
    "redirect_url",
    "next",
    "callback",
    "return_url",
    "target",
)
_CREDENTIAL_QUERY_RE = re.compile(r"(?i)\b(upi[_-]?pin|mpin|atm[_-]?pin|cvv|otp|password|enter[_-]?pin)\b")
CAUTION_PAYMENT_BANNER = "CAUTION: This payment request contains suspicious indicators."


@dataclass
class QrInspectionResult:
    raw_length: int
    payload_type: QrPayloadType
    extracted_url: Optional[str] = None
    upi_details: Optional[Dict[str, Optional[str]]] = None
    payment_link_details: Optional[Dict[str, object]] = None
    decoded_summary: str = ""
    indicators: List[IndicatorSignal] = field(default_factory=list)
    payment_initiated: bool = False  # Strictly ALWAYS False
    requires_explicit_user_confirmation: bool = True


def _parse_upi_uri(raw_payload: str) -> Dict[str, Optional[str]]:
    parsed = urlsplit(raw_payload.strip())
    qs = parse_qs(parsed.query, keep_blank_values=False)

    def _first(key: str) -> Optional[str]:
        vals = qs.get(key)
        return vals[0].strip() if vals and vals[0].strip() else None

    redirect_urls: List[str] = []
    for k in _REDIRECT_QUERY_KEYS:
        val = _first(k)
        if val and val not in redirect_urls:
            redirect_urls.append(val)

    return {
        "payee_vpa": _first("pa"),
        "payee_name": _first("pn"),
        "amount": _first("am"),
        "currency": _first("cu") or "INR",
        "note": _first("tn"),
        "transaction_ref": _first("tr"),
        "merchant_code": _first("mc"),
        "mode": _first("mode"),
        "info_url": redirect_urls[0] if redirect_urls else None,
        "redirect_urls": ",".join(redirect_urls) if redirect_urls else None,
    }


def analyze_qr_payload(raw_payload: str) -> QrInspectionResult:
    """Decode and classify QR string content without triggering any payment or navigation."""
    cleaned = (raw_payload or "").strip()
    if not cleaned:
        return QrInspectionResult(
            raw_length=0,
            payload_type=QrPayloadType.SUSPICIOUS_OR_UNSUPPORTED,
            decoded_summary="Empty QR payload.",
            indicators=[],
        )

    if len(cleaned) > 4096:
        return QrInspectionResult(
            raw_length=len(cleaned),
            payload_type=QrPayloadType.SUSPICIOUS_OR_UNSUPPORTED,
            decoded_summary="Oversized QR payload rejected (>4096 characters).",
            indicators=[
                IndicatorSignal(
                    code="QR_OVERSIZED_PAYLOAD",
                    category="QR",
                    severity="HIGH",
                    weight=40,
                    title="Unusually large QR payload",
                    explanation="Oversized QR payloads can be used to obfuscate malicious redirects or crash parsers.",
                )
            ],
        )

    lower = cleaned.lower()
    indicators: List[IndicatorSignal] = []

    # 1. Explicit unsafe URI schemes inside QR codes (javascript:, file:, data:, intent:, etc.)
    scheme_match = re.match(r"^([a-zA-Z][a-zA-Z0-9+.-]*):", cleaned)
    if scheme_match and scheme_match.group(1).lower() in UNSAFE_SCHEMES:
        scheme = scheme_match.group(1).lower()
        indicators.append(
            IndicatorSignal(
                code="QR_UNSAFE_SCHEME",
                category="QR",
                severity="CRITICAL",
                weight=85,
                title=f"Dangerous QR payload scheme ({scheme}:)",
                explanation="This QR code contains a non-web execution or local-resource URI that VoicePay Shield blocks.",
                evidence=scheme,
            )
        )
        return QrInspectionResult(
            raw_length=len(cleaned),
            payload_type=QrPayloadType.SUSPICIOUS_OR_UNSUPPORTED,
            extracted_url=cleaned[:256],
            decoded_summary=f"Blocked unsafe '{scheme}:' QR payload.",
            indicators=indicators,
        )

    # 2. UPI or payment-app deep-link URI (`upi://pay?...`, `upi://mandate?...`, `phonepe://`, `tez://`, `paytmmp://`, `bhim://`)
    if any(lower.startswith(prefix) for prefix in _PAYMENT_APP_SCHEMES):
        scheme = scheme_match.group(1).lower() if scheme_match else "upi"
        upi = _parse_upi_uri(cleaned)
        payee_vpa = upi.get("payee_vpa") or ""
        payee_name = upi.get("payee_name") or "Unnamed payee"
        amount = upi.get("amount")
        note = upi.get("note") or ""
        info_url = upi.get("info_url")
        redirect_urls = [u for u in (upi.get("redirect_urls") or "").split(",") if u]
        suspicious_vpa_flags: List[str] = []
        suspicious_indicator_notes: List[str] = []

        if lower.startswith("upi://mandate"):
            indicators.append(
                IndicatorSignal(
                    code="UPI_MANDATE_AUTO_DEBIT_REQUEST",
                    category="PAYMENT_FRAUD",
                    severity="HIGH",
                    weight=35,
                    title="UPI AutoPay / Mandate creation link detected",
                    explanation="A upi://mandate link authorizes recurring automatic debits. Verify the merchant independently.",
                    evidence="upi://mandate",
                )
            )
            suspicious_indicator_notes.append("Requests recurring UPI Mandate authorization.")
        elif scheme != "upi":
            indicators.append(
                IndicatorSignal(
                    code="PAYMENT_APP_DEEP_LINK",
                    category="PAYMENT_FRAUD",
                    severity="MEDIUM",
                    weight=22,
                    title=f"Direct payment app deep link ({scheme}://)",
                    explanation="Payment app deep links launch external wallets with prefilled payee details. Inspect carefully.",
                    evidence=f"{scheme}://",
                )
            )
            suspicious_indicator_notes.append(f"Direct app deep-link scheme '{scheme}://'.")

        if scheme == "upi" and (not payee_vpa or not _UPI_VPA_RE.match(payee_vpa)):
            indicators.append(
                IndicatorSignal(
                    code="QR_MALFORMED_UPI_VPA",
                    category="QR",
                    severity="HIGH",
                    weight=40,
                    title="Malformed or missing UPI payee address (VPA)",
                    explanation="This UPI QR payload does not contain a standard payee VPA (name@bank).",
                    evidence=payee_vpa or "missing pa parameter",
                )
            )
            suspicious_vpa_flags.append("malformed_or_missing_vpa")
            suspicious_indicator_notes.append("Missing or malformed Payee VPA.")

        if payee_vpa:
            local_part = payee_vpa.split("@")[0].lower()
            vpa_hits = [kw for kw in _SUSPICIOUS_VPA_KEYWORDS if kw in local_part]
            if vpa_hits:
                indicators.append(
                    IndicatorSignal(
                        code="SUSPICIOUS_UPI_VPA",
                        category="IMPERSONATION",
                        severity="HIGH",
                        weight=45,
                        title=f"Suspicious payee UPI address ({payee_vpa})",
                        explanation="This VPA mimics a refund desk, KYC helpline, or prize desk and is commonly abused in scams.",
                        evidence=payee_vpa,
                    )
                )
                suspicious_vpa_flags.extend(vpa_hits)
                suspicious_indicator_notes.append(f"Suspicious VPA handle '{payee_vpa}'.")

        if note and _SUSPICIOUS_UPI_NOTE_RE.search(note):
            indicators.append(
                IndicatorSignal(
                    code="QR_DECEPTIVE_RECEIVE_CLAIM",
                    category="PAYMENT_FRAUD",
                    severity="CRITICAL",
                    weight=65,
                    title="Deceptive UPI QR note claiming refund, prize, or 'receive money'",
                    explanation=(
                        "Scanning a UPI payment QR ALWAYS sends money OUT of your account. "
                        "Scammers label pay QRs as 'Receive Refund' or 'Claim Cashback'."
                    ),
                    evidence=note[:80],
                )
            )
            suspicious_indicator_notes.append("Contains deceptive receive/refund/prize claim.")

        parsed_query = urlsplit(cleaned).query
        if parsed_query and _CREDENTIAL_QUERY_RE.search(parsed_query):
            indicators.append(
                IndicatorSignal(
                    code="PAYMENT_CREDENTIAL_PROMPT",
                    category="CREDENTIAL_THEFT",
                    severity="CRITICAL",
                    weight=60,
                    title="Payment link references PIN, OTP, or banking credentials",
                    explanation="Payment links should never request a UPI PIN, OTP, CVV, or password via URL parameters.",
                    evidence="credential query keyword",
                )
            )
            suspicious_indicator_notes.append("Contains PIN/OTP/credential query parameter.")

        if amount:
            try:
                amt_val = float(amount)
                if amt_val <= 0:
                    raise ValueError("non-positive")
                if amt_val >= 10_000:
                    indicators.append(
                        IndicatorSignal(
                            code="QR_HIGH_PRESET_AMOUNT",
                            category="PAYMENT_FRAUD",
                            severity="MEDIUM",
                            weight=22,
                            title=f"QR pre-fills a high payment amount (₹{amt_val:,.2f})",
                            explanation="Verify the exact recipient and amount carefully before ever authorizing a high-value QR payment.",
                            evidence=f"am={amount}",
                        )
                    )
                    suspicious_indicator_notes.append(f"High preset payment amount ({amount}).")
            except ValueError:
                indicators.append(
                    IndicatorSignal(
                        code="QR_INVALID_UPI_AMOUNT",
                        category="QR",
                        severity="MEDIUM",
                        weight=25,
                        title="Invalid amount field in UPI QR code",
                        explanation="The QR payload contains a malformed or non-positive amount parameter.",
                        evidence=amount[:32],
                    )
                )
                suspicious_indicator_notes.append("Invalid amount field.")

        for r_url in redirect_urls:
            indicators.append(
                IndicatorSignal(
                    code="PAYMENT_LINK_REDIRECT_PARAM",
                    category="PHISHING",
                    severity="HIGH",
                    weight=32,
                    title="Embedded redirect target inside payment link",
                    explanation="Attackers hide secondary phishing destinations inside redirect or callback query parameters.",
                    evidence=r_url[:100],
                )
            )
            suspicious_indicator_notes.append(f"Embeds redirect target '{r_url[:80]}'.")

        payment_link_details = {
            "is_payment_deep_link": True,
            "scheme": scheme,
            "link_kind": "UPI_MANDATE" if lower.startswith("upi://mandate") else ("UPI_PAY" if scheme == "upi" else "PAYMENT_APP_DEEP_LINK"),
            "payee_vpa": upi.get("payee_vpa"),
            "payee_name": upi.get("payee_name"),
            "amount": amount,
            "currency": upi.get("currency") or "INR",
            "note": upi.get("note"),
            "transaction_ref": upi.get("transaction_ref"),
            "merchant_code": upi.get("merchant_code"),
            "redirect_urls": redirect_urls,
            "suspicious_vpa_flags": list(dict.fromkeys(suspicious_vpa_flags)),
            "suspicious_indicators": suspicious_indicator_notes,
            "caution_banner": CAUTION_PAYMENT_BANNER if indicators else None,
            "payment_initiated": False,
        }

        summary_parts = [f"{scheme.upper()} Payment Request to {payee_name} ({payee_vpa or 'unknown VPA'})"]
        if amount:
            summary_parts.append(f"for ₹{amount}")
        if note:
            summary_parts.append(f"· Note: {note[:60]}")

        return QrInspectionResult(
            raw_length=len(cleaned),
            payload_type=QrPayloadType.UPI_PAYMENT_ADDRESS if scheme == "upi" else QrPayloadType.PAYMENT_URL,
            extracted_url=info_url if info_url and info_url.lower().startswith(("http://", "https://")) else None,
            upi_details={
                "payee_vpa": upi.get("payee_vpa"),
                "payee_name": upi.get("payee_name"),
                "amount": amount,
                "currency": upi.get("currency"),
                "note": upi.get("note"),
            },
            payment_link_details=payment_link_details,
            decoded_summary=" ".join(summary_parts),
            indicators=indicators,
        )

    # 3. Bare UPI VPA string (e.g., merchant@okaxis)
    if _UPI_VPA_RE.match(cleaned) and "://" not in cleaned and "/" not in cleaned:
        return QrInspectionResult(
            raw_length=len(cleaned),
            payload_type=QrPayloadType.UPI_PAYMENT_ADDRESS,
            upi_details={"payee_vpa": cleaned, "payee_name": None, "amount": None, "currency": "INR", "note": None},
            decoded_summary=f"UPI VPA address: {cleaned}",
            indicators=[],
        )

    # 4. Web URL (`http://`, `https://`, or domain-like URL)
    normalized, is_valid_url, _ = normalize_url(cleaned)
    if is_valid_url and (lower.startswith(("http://", "https://", "www.")) or ("." in cleaned and " " not in cleaned)):
        parsed = urlsplit(normalized)
        full_lower = normalized.lower()
        is_payment_url = any(hint in full_lower for hint in _PAYMENT_URL_HINTS)
        payload_type = QrPayloadType.PAYMENT_URL if is_payment_url else QrPayloadType.NORMAL_URL
        return QrInspectionResult(
            raw_length=len(cleaned),
            payload_type=payload_type,
            extracted_url=normalized,
            decoded_summary=f"{'Payment URL' if is_payment_url else 'Web URL'}: {parsed.hostname or normalized[:80]}",
            indicators=[],
        )

    # 5. Embedded URL inside plain text QR
    url_match = re.search(r"(?i)\bhttps?://[^\s<>\"']+", cleaned)
    if url_match:
        embedded = url_match.group(0).rstrip(".,;)")
        return QrInspectionResult(
            raw_length=len(cleaned),
            payload_type=QrPayloadType.NORMAL_URL,
            extracted_url=embedded,
            decoded_summary=f"QR text containing embedded URL ({embedded[:80]})",
            indicators=[],
        )

    # 6. Plain text (non-URL, non-UPI)
    if len(cleaned) >= 2 and all(ch.isprintable() or ch in "\n\r\t" for ch in cleaned):
        return QrInspectionResult(
            raw_length=len(cleaned),
            payload_type=QrPayloadType.PLAIN_TEXT,
            decoded_summary=f"Plain text QR content ({len(cleaned)} characters).",
            indicators=[],
        )

    return QrInspectionResult(
        raw_length=len(cleaned),
        payload_type=QrPayloadType.SUSPICIOUS_OR_UNSUPPORTED,
        decoded_summary="Unsupported or non-printable binary QR payload.",
        indicators=[
            IndicatorSignal(
                code="QR_UNSUPPORTED_BINARY",
                category="QR",
                severity="MEDIUM",
                weight=25,
                title="Unsupported or obfuscated QR payload format",
                explanation="This QR code contains characters that do not match a standard URL, UPI address, or text.",
            )
        ],
    )
