"""Consistent feature extraction pipeline shared between training and inference."""

from __future__ import annotations

import re
from typing import Dict, List
from urllib.parse import urlsplit

from app.shield.domain_analyzer import analyze_domain
from app.shield.url_analyzer import SUSPICIOUS_URL_PATH_KEYWORDS, STANDARD_PORTS, normalize_url

URL_FEATURE_NAMES: List[str] = [
    "url_length",
    "hostname_length",
    "path_length",
    "query_length",
    "dot_count",
    "hyphen_count",
    "digit_ratio",
    "subdomain_depth",
    "domain_entropy",
    "is_https",
    "is_ip_literal",
    "is_shortener",
    "is_suspicious_tld",
    "has_homograph",
    "has_lookalike_brand",
    "has_userinfo_at",
    "has_unusual_port",
    "suspicious_path_keyword_count",
]


def extract_url_features(raw_url: str) -> Dict[str, float]:
    """Extract deterministic numerical lexical & domain features from a URL."""
    normalized, is_valid, _ = normalize_url(raw_url)
    if not is_valid:
        return {name: 0.0 for name in URL_FEATURE_NAMES}

    parsed = urlsplit(normalized)
    scheme = (parsed.scheme or "").lower()
    hostname = (parsed.hostname or "").lower().rstrip(".")
    path = parsed.path or ""
    query = parsed.query or ""

    domain = analyze_domain(hostname) if hostname else None
    digits = sum(1 for ch in normalized if ch.isdigit())
    digit_ratio = round(digits / max(len(normalized), 1), 4)

    try:
        port = parsed.port
    except ValueError:
        port = None

    path_query_lower = f"{path} {query}".lower()
    kw_hits = sum(1 for kw in SUSPICIOUS_URL_PATH_KEYWORDS if kw in path_query_lower)

    return {
        "url_length": float(len(normalized)),
        "hostname_length": float(len(hostname)),
        "path_length": float(len(path)),
        "query_length": float(len(query)),
        "dot_count": float(hostname.count(".")),
        "hyphen_count": float(hostname.count("-")),
        "digit_ratio": float(digit_ratio),
        "subdomain_depth": float(domain.subdomain_depth if domain else 0),
        "domain_entropy": float(domain.domain_entropy if domain else 0.0),
        "is_https": 1.0 if scheme == "https" else 0.0,
        "is_ip_literal": 1.0 if (domain and domain.is_ip_literal) else 0.0,
        "is_shortener": 1.0 if (domain and domain.is_shortener) else 0.0,
        "is_suspicious_tld": 1.0 if (domain and domain.is_suspicious_tld) else 0.0,
        "has_homograph": 1.0 if (domain and domain.has_homograph) else 0.0,
        "has_lookalike_brand": 1.0 if (domain and domain.lookalike_brand) else 0.0,
        "has_userinfo_at": 1.0 if "@" in parsed.netloc else 0.0,
        "has_unusual_port": 1.0 if (port is not None and port not in STANDARD_PORTS) else 0.0,
        "suspicious_path_keyword_count": float(kw_hits),
    }


def url_features_to_vector(features: Dict[str, float]) -> List[float]:
    """Convert feature dict to fixed-order float vector matching URL_FEATURE_NAMES."""
    return [float(features.get(name, 0.0)) for name in URL_FEATURE_NAMES]


def extract_message_features(text: str) -> Dict[str, float]:
    """Extract numerical lexical signals from a message for consistent ML/rule scoring."""
    cleaned = (text or "").strip()
    length = len(cleaned)
    words = [w for w in re.split(r"\s+", cleaned) if w]
    upper_chars = sum(1 for ch in cleaned if ch.isupper())
    digit_chars = sum(1 for ch in cleaned if ch.isdigit())
    exclamations = cleaned.count("!")
    currency_mentions = len(re.findall(r"(?:₹|\brs\.?|\binr\b|\blakh\b|\bcrore\b)", cleaned, re.IGNORECASE))
    url_count = len(re.findall(r"(?i)\b(?:https?|upi)://|www\.", cleaned))
    return {
        "char_length": float(length),
        "word_count": float(len(words)),
        "uppercase_ratio": round(upper_chars / max(length, 1), 4),
        "digit_ratio": round(digit_chars / max(length, 1), 4),
        "exclamation_count": float(exclamations),
        "currency_mention_count": float(currency_mentions),
        "embedded_url_count": float(url_count),
    }
