"""Multi-signal message fraud analyzer for SMS, WhatsApp, Telegram, LinkedIn, and Email text.

Design principles:
- Explicit user-shared input only (never claims background access to other apps).
- NEVER classifies a message as fraudulent based on a single isolated keyword alone;
  requires contextual patterns or corroborating risk signals.
- Extracts embedded URLs and UPI payment strings so the Risk Engine can evaluate them.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Dict, List, Pattern, Tuple

from app.shield.models import IndicatorSignal

# Extract http(s), upi, payment deep links, or www links from pasted/shared messages
_URL_EXTRACT_RE = re.compile(
    r"(?i)\b((?:https?|upi|phonepe|tez|paytmmp|bhim)://[^\s<>\"'()]+|www\.[a-z0-9.-]+\.[a-z]{2,}(?:/[^\s<>\"'()]*)?)"
)

# Contextual pattern rules grouped by fraud tactic.
# Each rule uses multi-word contextual phrases rather than isolated single words.
_MESSAGE_RULE_GROUPS: List[Tuple[str, str, str, int, str, str, List[Pattern[str]]]] = [
    (
        "OTP_OR_PIN_REQUEST",
        "CREDENTIAL_THEFT",
        "CRITICAL",
        48,
        "Requests your OTP, UPI PIN, or MPIN",
        "Legitimate banks, UPI apps, and VoicePay support never ask you to share an OTP, PIN, or password.",
        [
            re.compile(r"(?i)\b(share|send|tell|give|enter|verify|forward|confirm)\b.{0,30}\b(otp|one[\s-]*time[\s-]*password|upi\s*pin|mpin|atm\s*pin|cvv)\b"),
            re.compile(r"(?i)\b(otp|upi\s*pin|mpin|cvv)\b.{0,25}\b(to\s+receive|to\s+claim|for\s+refund|immediately|now|here)\b"),
        ],
    ),
    (
        "CREDENTIAL_SHARING_REQUEST",
        "CREDENTIAL_THEFT",
        "HIGH",
        40,
        "Requests banking password or sensitive credentials",
        "Asking for passwords, card numbers, or net-banking credentials in a message is a strong phishing indicator.",
        [
            re.compile(r"(?i)\b(share|send|provide|enter|update)\b.{0,30}\b(password|net\s*banking|debit\s*card|credit\s*card|card\s*number|aadhaar\s*otp|bank\s*login)\b"),
        ],
    ),
    (
        "ACCOUNT_SUSPENSION_THREAT",
        "SOCIAL_ENGINEERING",
        "HIGH",
        30,
        "Threatens account suspension, KYC block, or freeze",
        "Scammers create fear of account suspension or KYC expiry to rush victims into clicking malicious links.",
        [
            re.compile(r"(?i)\b(account|wallet|kyc|pan|card|sim|upi)\b.{0,35}\b(suspended|blocked|frozen|deactivated|closed|expire|expired|locked)\b"),
            re.compile(r"(?i)\b(avoid\s+suspension|prevent\s+blocking|reactivate\s+your\s+account|complete\s+kyc\s+immediately)\b"),
        ],
    ),
    (
        "URGENT_PAYMENT_PRESSURE",
        "SOCIAL_ENGINEERING",
        "MEDIUM",
        24,
        "Creates urgent pressure to pay or transfer money",
        "Artificial deadlines combined with transfer instructions are a hallmark of social-engineering payment scams.",
        [
            re.compile(r"(?i)\b(urgent|immediately|within\s+\d+\s*(?:min|mins|minutes|hour|hours)|act\s+now|last\s+warning|final\s+notice)\b.{0,45}\b(pay|transfer|send\s+money|deposit|upi|link|click|verify)\b"),
            re.compile(r"(?i)\b(pay|transfer|send)\b.{0,30}\b(right\s+now|immediately|urgently|within\s+\d+\s*(?:min|minutes|hours))\b"),
        ],
    ),
    (
        "FAKE_BANK_NOTIFICATION",
        "IMPERSONATION",
        "MEDIUM",
        22,
        "Mimics an official bank or government alert with an action demand",
        "Verify bank, RBI, or KYC notices directly inside your official banking app rather than via message links.",
        [
            re.compile(r"(?i)\b(dear\s+customer|dear\s+user|sbi|hdfc|icici|axis|rbi|npci|income\s+tax)\b.{0,50}\b(click\s+here|update\s+kyc|verify\s+link|claim\s+refund|blocked|suspended)\b"),
        ],
    ),
    (
        "LOTTERY_OR_PRIZE_SCAM",
        "SCAM",
        "HIGH",
        35,
        "Unsolicited lottery, cashback, or prize claim offer",
        "Messages claiming you won a prize or refund that requires clicking a link or paying a fee are classic scams.",
        [
            re.compile(r"(?i)\b(congratulations|you\s+have\s+won|winner|lucky\s+draw|lottery|jackpot|unclaimed\s+prize)\b.{0,50}\b(claim|rs\.?|inr|₹|lakh|crore|click|fee|upi|transfer)\b"),
            re.compile(r"(?i)\b(claim\s+your\s+(?:prize|reward|cashback|bonus|refund))\b"),
        ],
    ),
    (
        "FAKE_CUSTOMER_SUPPORT",
        "IMPERSONATION",
        "MEDIUM",
        25,
        "Possible fake customer support or refund agent",
        "Fraudsters impersonate customer care to extract remote access, OTPs, or 'verification' transfers.",
        [
            re.compile(r"(?i)\b(customer\s*(?:care|support)|helpline|support\s*team|refund\s*department)\b.{0,45}\b(call\s+now|whatsapp|download|install|otp|pin|refund\s+link|remote)\b"),
        ],
    ),
    (
        "UNKNOWN_APP_INSTALL_REQUEST",
        "MALWARE",
        "CRITICAL",
        45,
        "Asks you to install an APK or remote-control app",
        "Installing unknown APK files or screen-sharing apps (AnyDesk, TeamViewer, QuickSupport) lets attackers steal funds.",
        [
            re.compile(r"(?i)\b(install|download|open)\b.{0,35}\b(\.apk|apk\s*file|anydesk|teamviewer|quicksupport|rustdesk|screen\s*share|remote\s*support\s*app)\b"),
            re.compile(r"(?i)\b(anydesk|teamviewer|quicksupport)\b.{0,30}\b(code|id|install|download|refund|kyc|support)\b"),
        ],
    ),
    (
        "SUSPICIOUS_PAYMENT_INSTRUCTION",
        "PAYMENT_FRAUD",
        "HIGH",
        30,
        "Deceptive payment instruction (e.g., pay/enter PIN to receive money)",
        "You never need to enter a UPI PIN, scan a pay QR, or send a verification fee to receive money.",
        [
            re.compile(r"(?i)\b(enter\s+(?:your\s+)?(?:upi\s*)?pin|scan\s+(?:this\s+)?qr|pay\s+(?:rs\.?|₹|inr)?\s*\d+)\b.{0,35}\b(to\s+receive|to\s+get\s+(?:refund|money|cashback|prize)|unlock\s+payment)\b"),
            re.compile(r"(?i)\b(processing\s+fee|registration\s+fee|advance\s+fee|release\s+fee)\b.{0,35}\b(transfer|pay|upi|receive|prize|loan|job)\b"),
        ],
    ),
]


@dataclass
class MessageAnalysisSummary:
    char_length: int
    word_count: int
    extracted_urls: List[str] = field(default_factory=list)
    detected_categories: List[str] = field(default_factory=list)
    indicators: List[IndicatorSignal] = field(default_factory=list)
    insufficient_evidence: bool = False


def extract_urls_from_message(text: str) -> List[str]:
    if not text:
        return []
    found: List[str] = []
    seen = set()
    for match in _URL_EXTRACT_RE.findall(text):
        cleaned = match.rstrip(".,;:!?)]}\"'")
        if cleaned.lower().startswith("www."):
            cleaned = f"https://{cleaned}"
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            found.append(cleaned)
    return found[:10]


def analyze_message_text(text: str) -> MessageAnalysisSummary:
    """Analyze user-shared message text using contextual multi-signal rules.

    Important guardrail:
    - Very short ambiguous strings without URLs or clear fraud patterns return
      `insufficient_evidence=True` so the Risk Engine classifies them honestly as UNKNOWN.
    - Isolated single keywords (e.g. 'urgent' or 'bank' or 'OTP' alone in benign prose)
      do NOT match these contextual rules.
    """
    cleaned = (text or "").strip()
    words = [w for w in re.split(r"\s+", cleaned) if w]
    extracted_urls = extract_urls_from_message(cleaned)

    if len(cleaned) < 6 and not extracted_urls:
        return MessageAnalysisSummary(
            char_length=len(cleaned),
            word_count=len(words),
            extracted_urls=[],
            detected_categories=[],
            indicators=[],
            insufficient_evidence=True,
        )

    indicators: List[IndicatorSignal] = []
    categories: List[str] = []

    for code, category, severity, weight, title, explanation, patterns in _MESSAGE_RULE_GROUPS:
        matched_snippet: str | None = None
        for pat in patterns:
            m = pat.search(cleaned)
            if m:
                matched_snippet = m.group(0)[:90]
                break
        if matched_snippet is not None:
            indicators.append(
                IndicatorSignal(
                    code=code,
                    category=category,
                    severity=severity,
                    weight=weight,
                    title=title,
                    explanation=explanation,
                    evidence=matched_snippet,
                )
            )
            if category not in categories:
                categories.append(category)

    # Compounding risk bonus when multiple distinct fraud tactics appear together
    # (e.g., urgency + OTP request, or suspension threat + embedded link)
    if len(indicators) >= 2:
        indicators.append(
            IndicatorSignal(
                code="MULTI_TACTIC_FRAUD_COMBINATION",
                category="SOCIAL_ENGINEERING",
                severity="HIGH",
                weight=18,
                title="Multiple fraud tactics combined in one message",
                explanation="Combining urgency, threats, credential requests, or links strongly increases scam likelihood.",
                evidence=f"{len(indicators)} distinct tactics detected",
            )
        )
    elif len(indicators) == 1 and extracted_urls:
        indicators.append(
            IndicatorSignal(
                code="SCAM_TACTIC_WITH_EMBEDDED_LINK",
                category="PHISHING",
                severity="MEDIUM",
                weight=15,
                title="Suspicious message paired with an external link",
                explanation="Messages that combine pressure or account claims with a clickable link require extra caution.",
                evidence=extracted_urls[0][:80],
            )
        )

    # If text is very short/cryptic (1–2 words) with no URL and no signals, mark insufficient evidence
    insufficient = (len(words) <= 2 and len(cleaned) < 18 and not extracted_urls and not indicators)

    return MessageAnalysisSummary(
        char_length=len(cleaned),
        word_count=len(words),
        extracted_urls=extracted_urls,
        detected_categories=categories,
        indicators=indicators,
        insufficient_evidence=insufficient,
    )
