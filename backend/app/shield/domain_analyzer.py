"""Domain, lookalike/typosquatting, homograph, and Levenshtein analysis for VoicePay Shield."""

from __future__ import annotations

import ipaddress
import math
import re
import unicodedata
from dataclasses import dataclass
from typing import Dict, List, Optional, Set, Tuple

# Known legitimate financial, UPI, banking, and platform domains protected against lookalikes.
# Used ONLY for similarity/brand-impersonation comparison; never treated as 'guaranteed safe'.
PROTECTED_BRAND_DOMAINS: Dict[str, str] = {
    "voicepay.in": "VoicePay",
    "voicepay.app": "VoicePay",
    "sbi.co.in": "State Bank of India (SBI)",
    "onlinesbi.sbi": "State Bank of India (SBI)",
    "hdfcbank.com": "HDFC Bank",
    "icicibank.com": "ICICI Bank",
    "axisbank.com": "Axis Bank",
    "kotak.com": "Kotak Mahindra Bank",
    "npci.org.in": "NPCI / UPI",
    "rbi.org.in": "Reserve Bank of India (RBI)",
    "paytm.com": "Paytm",
    "phonepe.com": "PhonePe",
    "gpay.app.goo.gl": "Google Pay",
    "pay.google.com": "Google Pay",
    "paypal.com": "PayPal",
    "amazon.in": "Amazon",
    "amazon.com": "Amazon",
    "flipkart.com": "Flipkart",
    "whatsapp.com": "WhatsApp",
    "telegram.org": "Telegram",
    "linkedin.com": "LinkedIn",
    "uidai.gov.in": "UIDAI / Aadhaar",
    "incometax.gov.in": "Income Tax India",
}

# Brand root keywords commonly abused in subdomains/domains (e.g., sbi-kyc-update.xyz)
PROTECTED_BRAND_TOKENS: Dict[str, Set[str]] = {
    "VoicePay": {"voicepay"},
    "SBI": {"onlinesbi", "sbibank", "yono", "sbi"},
    "HDFC Bank": {"hdfcbank", "hdfc"},
    "ICICI Bank": {"icicibank", "icici"},
    "Axis Bank": {"axisbank"},
    "Kotak Bank": {"kotakbank", "kotak"},
    "NPCI / UPI": {"npci", "bhimupi"},
    "RBI": {"rbigov", "rbiindia"},
    "Paytm": {"paytm"},
    "PhonePe": {"phonepe"},
    "Google Pay": {"googlepay", "gpay"},
    "PayPal": {"paypal"},
    "Amazon": {"amazon"},
    "UIDAI / Aadhaar": {"uidai", "aadhaar"},
}

# Well-known URL shortener domains (hides final destination)
SHORTENER_DOMAINS: Set[str] = {
    "bit.ly",
    "tinyurl.com",
    "t.co",
    "goo.gl",
    "ow.ly",
    "is.gd",
    "buff.ly",
    "cutt.ly",
    "rb.gy",
    "rebrand.ly",
    "shorturl.at",
    "tiny.cc",
    "bl.ink",
    "lnkd.in",
    "s.id",
    "clck.ru",
    "v.gd",
    "short.io",
    "bitly.com",
}

# High-abuse / free or frequently abused TLDs in phishing campaigns
SUSPICIOUS_TLDS: Set[str] = {
    "xyz",
    "top",
    "click",
    "gq",
    "tk",
    "ml",
    "cf",
    "ga",
    "buzz",
    "work",
    "loan",
    "icu",
    "cfd",
    "sbs",
    "rest",
    "quest",
    "zip",
    "mov",
    "support",
    "vip",
}

# Common homoglyph / confusable replacements for normalization checks
_CONFUSABLE_CHAR_MAP: Dict[str, str] = {
    "0": "o",
    "1": "l",
    "3": "e",
    "4": "a",
    "5": "s",
    "7": "t",
    "8": "b",
    # Cyrillic lookalikes
    "\u0430": "a",  # а
    "\u0435": "e",  # е
    "\u043e": "o",  # о
    "\u0440": "p",  # р
    "\u0441": "c",  # с
    "\u0443": "y",  # у
    "\u0445": "x",  # х
    "\u0456": "i",  # і
    # Greek lookalikes
    "\u03b1": "a",  # α
    "\u03bf": "o",  # ο
    "\u03c1": "p",  # ρ
}

# Multi-part public suffixes common in India and global domains
_MULTI_PART_SUFFIXES: Set[str] = {
    "co.in",
    "org.in",
    "gov.in",
    "ac.in",
    "net.in",
    "co.uk",
    "org.uk",
    "gov.uk",
    "com.au",
    "com.br",
    "co.jp",
}


def levenshtein_distance(a: str, b: str) -> int:
    """Compute exact Levenshtein edit distance between two strings."""
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    if len(a) < len(b):
        a, b = b, a

    previous_row = list(range(len(b) + 1))
    for i, ch_a in enumerate(a, start=1):
        current_row = [i]
        for j, ch_b in enumerate(b, start=1):
            insertions = previous_row[j] + 1
            deletions = current_row[j - 1] + 1
            substitutions = previous_row[j - 1] + (ch_a != ch_b)
            current_row.append(min(insertions, deletions, substitutions))
        previous_row = current_row
    return previous_row[-1]


def shannon_entropy(text: str) -> float:
    """Calculate Shannon entropy in bits per character (helps detect DGA/random domains)."""
    if not text:
        return 0.0
    counts: Dict[str, int] = {}
    for ch in text:
        counts[ch] = counts.get(ch, 0) + 1
    length = len(text)
    return -sum((c / length) * math.log2(c / length) for c in counts.values())


def extract_registrable_domain(hostname: str) -> Tuple[str, str, List[str]]:
    """Split hostname into (registrable_domain, tld, subdomain_labels)."""
    clean = hostname.strip().lower().rstrip(".")
    if not clean:
        return "", "", []
    parts = [p for p in clean.split(".") if p]
    if len(parts) <= 1:
        return clean, "", []

    last_two = ".".join(parts[-2:])
    if last_two in _MULTI_PART_SUFFIXES and len(parts) >= 3:
        registrable = ".".join(parts[-3:])
        tld = last_two
        subdomains = parts[:-3]
    else:
        registrable = last_two
        tld = parts[-1]
        subdomains = parts[:-2]
    return registrable, tld, subdomains


def is_ip_address(hostname: str) -> bool:
    clean = hostname.strip().strip("[]")
    try:
        ipaddress.ip_address(clean)
        return True
    except ValueError:
        return False


def _normalize_confusables(text: str) -> str:
    nfkc = unicodedata.normalize("NFKC", text.lower())
    out = []
    for ch in nfkc:
        out.append(_CONFUSABLE_CHAR_MAP.get(ch, ch))
    return "".join(out)


def detect_homograph_and_unicode(hostname: str) -> Tuple[bool, Optional[str], Optional[str]]:
    """Detect punycode (xn--) or non-ASCII / mixed-script Unicode homograph tricks.

    Returns (has_homograph, ascii_punycode, detail_reason).
    """
    if not hostname:
        return False, None, None

    lower_host = hostname.lower()
    has_non_ascii = any(ord(ch) > 127 for ch in lower_host)
    has_punycode = "xn--" in lower_host

    ascii_host: Optional[str] = None
    unicode_host: str = lower_host
    try:
        if has_non_ascii:
            ascii_host = lower_host.encode("idna").decode("ascii")
        elif has_punycode:
            unicode_host = lower_host.encode("ascii").decode("idna")
            ascii_host = lower_host
    except UnicodeError:
        return True, lower_host, "Malformed IDN/punycode hostname detected."

    if not has_non_ascii and not has_punycode:
        return False, lower_host, None

    scripts: Set[str] = set()
    for ch in unicode_host:
        if ch.isalpha():
            name = unicodedata.name(ch, "")
            if name:
                scripts.add(name.split(" ")[0])

    if len(scripts) > 1:
        return (
            True,
            ascii_host,
            f"Mixed Unicode scripts detected in domain ({', '.join(sorted(scripts))}), common in homograph attacks.",
        )

    if has_punycode or has_non_ascii:
        return (
            True,
            ascii_host,
            f"Internationalized / Punycode domain detected ({ascii_host or lower_host}); verify authenticity carefully.",
        )

    return False, ascii_host, None


def detect_lookalike_domain(
    hostname: str,
) -> Tuple[Optional[str], Optional[str], Optional[int], Optional[str]]:
    """Detect typosquatting, leetspeak, or brand-impersonating domains/subdomains.

    Returns (matched_brand, official_domain, levenshtein_dist, explanation).
    """
    clean = hostname.strip().lower().rstrip(".")
    if not clean or is_ip_address(clean):
        return None, None, None, None

    registrable, _, subdomains = extract_registrable_domain(clean)
    if registrable in PROTECTED_BRAND_DOMAINS or clean in PROTECTED_BRAND_DOMAINS:
        return None, None, 0, None

    # Decode punycode if present so Cyrillic lookalikes like pаypal.com match paypal.com
    decoded = clean
    if "xn--" in clean:
        try:
            decoded = clean.encode("ascii").decode("idna")
        except UnicodeError:
            decoded = clean

    reg_decoded, _, _ = extract_registrable_domain(decoded)
    reg_label = reg_decoded.split(".")[0] if reg_decoded else ""
    reg_confusable = _normalize_confusables(reg_label)

    best_match: Optional[Tuple[str, str, int, str]] = None

    for official_domain, brand_name in PROTECTED_BRAND_DOMAINS.items():
        official_label = official_domain.split(".")[0]
        if len(official_label) < 4:
            continue

        # 1. Exact match after confusable normalization (e.g., paypa1.com, hdfcbank with Cyrillic 'a')
        if reg_confusable == official_label and reg_decoded != official_domain:
            return (
                brand_name,
                official_domain,
                levenshtein_distance(reg_label, official_label),
                f"Domain '{clean}' visually imitates {brand_name} ({official_domain}) using character substitution.",
            )

        # 2. Close Levenshtein edit distance on registrable label (1–2 edits for >=5 char brand)
        dist = levenshtein_distance(reg_confusable, official_label)
        max_allowed = 1 if len(official_label) <= 5 else 2
        if 1 <= dist <= max_allowed:
            candidate = (
                brand_name,
                official_domain,
                dist,
                f"Domain '{registrable}' closely resembles {brand_name} ({official_domain}, edit distance {dist}).",
            )
            if best_match is None or dist < best_match[2]:
                best_match = candidate

    if best_match is not None:
        return best_match

    # 3. Brand keyword embedded inside an unrelated domain or deceptive subdomain
    # e.g., sbi-kyc-verify.xyz or hdfcbank.login-alert.top
    sub_text = ".".join(subdomains)
    full_confusable = _normalize_confusables(f"{sub_text}.{reg_label}")
    for brand_name, tokens in PROTECTED_BRAND_TOKENS.items():
        for token in tokens:
            if len(token) < 4 and token not in {"sbi", "rbi"}:
                continue
            token_regex = rf"(^|[-_.]){re.escape(token)}($|[-_.])"
            if re.search(token_regex, full_confusable):
                # Ensure the registrable domain is NOT one of the official brand domains
                official_for_brand = [
                    d for d, b in PROTECTED_BRAND_DOMAINS.items() if brand_name.split(" ")[0].lower() in b.lower()
                ]
                if registrable not in official_for_brand:
                    return (
                        brand_name,
                        official_for_brand[0] if official_for_brand else None,
                        None,
                        f"Domain '{clean}' references '{brand_name}' outside its official domain.",
                    )

    return None, None, None, None


@dataclass
class DomainAnalysisSummary:
    hostname: str
    registrable_domain: str
    tld: str
    subdomains: List[str]
    is_ip_literal: bool
    is_shortener: bool
    is_suspicious_tld: bool
    has_homograph: bool
    homograph_reason: Optional[str]
    ascii_punycode: Optional[str]
    lookalike_brand: Optional[str]
    lookalike_official_domain: Optional[str]
    levenshtein_distance: Optional[int]
    lookalike_reason: Optional[str]
    domain_entropy: float
    hyphen_count: int
    subdomain_depth: int


def analyze_domain(hostname: str) -> DomainAnalysisSummary:
    clean = hostname.strip().lower().rstrip(".")
    ip_flag = is_ip_address(clean)
    registrable, tld, subdomains = ("", "", []) if ip_flag else extract_registrable_domain(clean)
    is_shortener = (clean in SHORTENER_DOMAINS) or (registrable in SHORTENER_DOMAINS)
    is_suspicious_tld = tld in SUSPICIOUS_TLDS

    has_homograph, ascii_punycode, homograph_reason = detect_homograph_and_unicode(clean)
    brand, official, lev_dist, lookalike_reason = detect_lookalike_domain(clean)

    reg_label = registrable.split(".")[0] if registrable else clean
    return DomainAnalysisSummary(
        hostname=clean,
        registrable_domain=registrable or clean,
        tld=tld,
        subdomains=subdomains,
        is_ip_literal=ip_flag,
        is_shortener=is_shortener,
        is_suspicious_tld=is_suspicious_tld,
        has_homograph=has_homograph,
        homograph_reason=homograph_reason,
        ascii_punycode=ascii_punycode,
        lookalike_brand=brand,
        lookalike_official_domain=official,
        levenshtein_distance=lev_dist,
        lookalike_reason=lookalike_reason,
        domain_entropy=round(shannon_entropy(reg_label), 3),
        hyphen_count=clean.count("-"),
        subdomain_depth=len(subdomains),
    )
