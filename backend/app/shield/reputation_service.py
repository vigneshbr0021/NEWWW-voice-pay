"""Pluggable domain reputation & threat-intelligence cache service for VoicePay Shield.

Strict honesty:
- Uses local DB `suspicious_domains` and `threat_intelligence_cache` when a DB session is provided.
- Never invents fake domain ages, WHOIS dates, or fabricated external reputation verdicts.
- Supports dependency injection / mocking for tests and future external threat-intel adapters.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from app.shield.domain_analyzer import PROTECTED_BRAND_DOMAINS, extract_registrable_domain


@dataclass
class ReputationLookupResult:
    domain: str
    verdict: str  # KNOWN_OFFICIAL_BRAND | LOCAL_SUSPICIOUS | LOCAL_CONFIRMED_MALICIOUS | UNKNOWN
    provider: str
    domain_age_days: Optional[int]  # None unless a real reliable provider supplied it
    report_count: int
    note: str
    cached: bool = False

    def to_dict(self) -> Dict[str, Any]:
        return {
            "domain": self.domain,
            "verdict": self.verdict,
            "provider": self.provider,
            "domain_age_days": self.domain_age_days,
            "report_count": self.report_count,
            "note": self.note,
            "cached": self.cached,
        }


class ShieldReputationService:
    """Checks local database threat records & cache; cleanly extensible for external feeds."""

    def __init__(self, *, external_provider_name: Optional[str] = None) -> None:
        self.external_provider_name = external_provider_name

    def lookup_domain(
        self,
        hostname: str,
        *,
        db: Optional[Any] = None,
    ) -> ReputationLookupResult:
        clean = (hostname or "").strip().lower().rstrip(".")
        if not clean:
            return ReputationLookupResult(
                domain="",
                verdict="UNKNOWN",
                provider="LOCAL_REPUTATION_ENGINE",
                domain_age_days=None,
                report_count=0,
                note="No domain supplied for reputation lookup.",
            )

        registrable, _, _ = extract_registrable_domain(clean)
        lookup_key = registrable or clean

        # 1. Check local database threat intelligence cache & suspicious_domains if DB available
        if db is not None:
            from app.models.shield import SuspiciousDomain, ThreatIntelligenceCache

            now = datetime.now(timezone.utc)
            suspicious_row = (
                db.query(SuspiciousDomain)
                .filter(SuspiciousDomain.domain.in_([clean, lookup_key]))
                .first()
            )
            if suspicious_row is not None:
                verdict = (
                    "LOCAL_CONFIRMED_MALICIOUS"
                    if suspicious_row.is_confirmed_malicious
                    else "LOCAL_SUSPICIOUS"
                )
                return ReputationLookupResult(
                    domain=lookup_key,
                    verdict=verdict,
                    provider="VOICEPAY_LOCAL_THREAT_DB",
                    domain_age_days=None,
                    report_count=int(suspicious_row.report_count or 1),
                    note=(
                        f"Domain '{suspicious_row.domain}' is flagged in VoicePay Shield records "
                        f"({suspicious_row.category}, {suspicious_row.report_count} report(s))."
                    ),
                    cached=False,
                )

            cached_row = (
                db.query(ThreatIntelligenceCache)
                .filter(ThreatIntelligenceCache.indicator_key == lookup_key)
                .first()
            )
            if cached_row is not None:
                exp = cached_row.expires_at
                if exp is not None and exp.tzinfo is None:
                    exp = exp.replace(tzinfo=timezone.utc)
                if exp is None or exp > now:
                    return ReputationLookupResult(
                        domain=lookup_key,
                        verdict=cached_row.verdict,
                        provider=cached_row.provider_name,
                        domain_age_days=None,
                        report_count=0,
                        note=cached_row.confidence_note or "Cached reputation verdict.",
                        cached=True,
                    )

        # 2. Check exact match against curated reference brand domains (not a guarantee of safety)
        if clean in PROTECTED_BRAND_DOMAINS or lookup_key in PROTECTED_BRAND_DOMAINS:
            brand = PROTECTED_BRAND_DOMAINS.get(clean) or PROTECTED_BRAND_DOMAINS.get(lookup_key)
            return ReputationLookupResult(
                domain=lookup_key,
                verdict="KNOWN_OFFICIAL_BRAND",
                provider="VOICEPAY_BRAND_ALLOWLIST",
                domain_age_days=None,
                report_count=0,
                note=(
                    f"Domain matches reference domain for {brand}. External WHOIS/threat-intel "
                    "age lookup is not connected locally; still verify the full path."
                ),
                cached=False,
            )

        # 3. Honest UNKNOWN when no external threat-intel API is configured
        result = ReputationLookupResult(
            domain=lookup_key,
            verdict="UNKNOWN",
            provider=self.external_provider_name or "UNCONFIGURED_EXTERNAL_INTEL",
            domain_age_days=None,
            report_count=0,
            note=(
                "No external domain-age or third-party threat intelligence feed is configured. "
                "Assessment relies on VoicePay Shield lexical, domain-similarity, and local checks."
            ),
            cached=False,
        )

        # Cache honest UNKNOWN briefly when DB is present so cache table stays active
        if db is not None and lookup_key:
            try:
                from app.models.shield import ThreatIntelligenceCache

                now = datetime.now(timezone.utc)
                existing = (
                    db.query(ThreatIntelligenceCache)
                    .filter(ThreatIntelligenceCache.indicator_key == lookup_key)
                    .first()
                )
                if existing is None:
                    db.add(
                        ThreatIntelligenceCache(
                            indicator_key=lookup_key,
                            indicator_type="DOMAIN",
                            provider_name=result.provider,
                            verdict="UNKNOWN",
                            confidence_note=result.note[:255],
                            metadata_json=json.dumps({"domain_age_available": False}),
                            cached_at=now,
                            expires_at=now + timedelta(hours=6),
                        )
                    )
                    db.flush()
            except Exception:
                pass

        return result


default_reputation_service = ShieldReputationService()
