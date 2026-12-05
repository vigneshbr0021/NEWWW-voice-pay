"""Safe URL normalization, SSRF protection, redirect-chain inspection, and URL risk analysis.

Security Guarantees:
- Strict scheme allowlist (`http`, `https`) for any network fetch.
- Blocks localhost, private IPv4/IPv6 ranges, link-local / cloud metadata endpoints
  (`169.254.169.254`, `metadata.google.internal`), CGNAT, multicast, and reserved ranges.
- Resolves DNS before connecting and validates EVERY resolved IP address.
- Follows redirects manually (`max_redirects=5`) and re-validates EVERY redirect hop
  against SSRF rules (prevents open-redirect-to-localhost and DNS rebinding attacks).
- Enforces strict timeout (5s) and max response cap (64 KB); never executes scripts,
  forms, downloads, or external code.
"""

from __future__ import annotations

import http.client
import ipaddress
import re
import socket
import ssl
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple
from urllib.parse import urljoin, urlsplit, urlunsplit

from app.shield.domain_analyzer import DomainAnalysisSummary, analyze_domain
from app.shield.models import IndicatorSignal

ALLOWED_NETWORK_SCHEMES = {"http", "https"}
UNSAFE_SCHEMES = {
    "javascript",
    "data",
    "file",
    "vbscript",
    "gopher",
    "ftp",
    "blob",
    "chrome",
    "about",
    "intent",
}

BLOCKED_HOSTNAMES = {
    "localhost",
    "localhost.localdomain",
    "ip6-localhost",
    "ip6-loopback",
    "metadata.google.internal",
    "metadata.goog",
    "metadata",
    "instance-data",
    "169.254.169.254",
    "0.0.0.0",
}

STANDARD_PORTS = {80, 443}
MAX_REDIRECTS = 5
MAX_RESPONSE_BYTES = 65_536  # 64 KB cap — never read large responses
DEFAULT_TIMEOUT_SECONDS = 5.0

SUSPICIOUS_URL_PATH_KEYWORDS = (
    "login",
    "signin",
    "verify",
    "kyc",
    "update-kyc",
    "otp",
    "mpin",
    "pin",
    "refund",
    "claim",
    "reward",
    "prize",
    "lottery",
    "unlock",
    "suspend",
    "blocked",
    "bank-verify",
    "upi-verify",
    "cashback",
    "free-money",
    "apk",
    "download-app",
    "anydesk",
    "quicksupport",
)

# CGNAT 100.64.0.0/10 (RFC 6598)
_CGNAT_NET = ipaddress.ip_network("100.64.0.0/10")


@dataclass
class SsrfCheckResult:
    allowed: bool
    reason: Optional[str] = None
    resolved_ips: List[str] = field(default_factory=list)
    dns_failed: bool = False


@dataclass
class RedirectHop:
    url: str
    status_code: int
    location: Optional[str] = None
    blocked: bool = False
    block_reason: Optional[str] = None

    def to_dict(self) -> Dict[str, object]:
        return {
            "url": self.url,
            "status_code": self.status_code,
            "location": self.location,
            "blocked": self.blocked,
            "block_reason": self.block_reason,
        }


@dataclass
class UrlInspectionResult:
    raw_input: str
    normalized_url: str
    scheme: str
    hostname: str
    port: Optional[int]
    path: str
    query: str
    has_userinfo: bool
    domain_summary: Optional[DomainAnalysisSummary]
    ssrf_check: SsrfCheckResult
    redirect_chain: List[RedirectHop] = field(default_factory=list)
    final_url: Optional[str] = None
    tls_verified: Optional[bool] = None
    live_inspection_performed: bool = False
    live_inspection_error: Optional[str] = None
    indicators: List[IndicatorSignal] = field(default_factory=list)
    is_valid_url: bool = True


def normalize_url(raw_url: str) -> Tuple[str, bool, Optional[str]]:
    """Normalize a user-submitted URL safely without altering semantic meaning.

    Returns (normalized_url, is_valid, error_message).
    """
    if not raw_url or not isinstance(raw_url, str):
        return "", False, "Empty URL input."

    candidate = raw_url.strip()
    if len(candidate) > 2048:
        return candidate[:2048], False, "URL exceeds maximum allowed length (2048 characters)."

    # Reject embedded control characters or whitespace tricks
    if re.search(r"[\x00-\x1f\x7f]", candidate):
        return candidate, False, "URL contains illegal control characters."

    # Check if an explicit scheme is present
    scheme_match = re.match(r"^([a-zA-Z][a-zA-Z0-9+.-]*):", candidate)
    if not scheme_match:
        # Only prepend https:// when it looks like a domain/host (contains a dot and no spaces)
        if " " in candidate or "." not in candidate:
            return candidate, False, "Input does not appear to be a valid URL."
        candidate = f"https://{candidate}"

    parsed = urlsplit(candidate)
    scheme = (parsed.scheme or "").lower()

    if scheme in UNSAFE_SCHEMES:
        return candidate, True, None

    if scheme == "upi":
        return candidate, True, None

    if scheme not in ALLOWED_NETWORK_SCHEMES:
        return candidate, False, f"Unsupported URL scheme '{scheme}'."

    if not parsed.hostname:
        return candidate, False, "URL is missing a hostname."

    hostname = parsed.hostname.lower().rstrip(".")
    try:
        port = parsed.port
    except ValueError:
        return candidate, False, "URL contains an invalid port number."

    # Rebuild netloc omitting default ports (80 for http, 443 for https)
    host_display = f"[{hostname}]" if ":" in hostname else hostname
    netloc_parts = []
    if parsed.username:
        userinfo = parsed.username
        if parsed.password:
            userinfo = f"{userinfo}:[REDACTED]"
        netloc_parts.append(f"{userinfo}@")
    netloc_parts.append(host_display)
    if port is not None and not ((scheme == "http" and port == 80) or (scheme == "https" and port == 443)):
        netloc_parts.append(f":{port}")

    normalized_path = re.sub(r"/{2,}", "/", parsed.path or "/")
    normalized = urlunsplit((scheme, "".join(netloc_parts), normalized_path, parsed.query, ""))
    return normalized, True, None


def is_ip_blocked_for_ssrf(ip_str: str) -> Tuple[bool, Optional[str]]:
    """Return (blocked, reason) if an IP address is unsafe for outbound server requests."""
    try:
        ip_obj = ipaddress.ip_address(ip_str.strip("[]"))
    except ValueError:
        return True, f"Invalid IP address '{ip_str}'."

    # Unwrap IPv4-mapped IPv6 addresses (e.g., ::ffff:127.0.0.1)
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped

    if ip_obj.is_loopback:
        return True, f"Loopback address ({ip_obj}) is blocked for SSRF protection."
    if ip_obj.is_link_local:
        return True, f"Link-local / cloud metadata address ({ip_obj}) is blocked for SSRF protection."
    if ip_obj.is_private:
        return True, f"Private network address ({ip_obj}) is blocked for SSRF protection."
    if ip_obj.is_unspecified:
        return True, f"Unspecified address ({ip_obj}) is blocked for SSRF protection."
    if ip_obj.is_multicast:
        return True, f"Multicast address ({ip_obj}) is blocked for SSRF protection."
    if ip_obj.is_reserved:
        return True, f"Reserved IP range ({ip_obj}) is blocked for SSRF protection."
    if isinstance(ip_obj, ipaddress.IPv4Address) and ip_obj in _CGNAT_NET:
        return True, f"Carrier-grade NAT address ({ip_obj}) is blocked for SSRF protection."
    return False, None


def validate_url_ssrf(
    url: str,
    *,
    resolve_dns: bool = True,
    resolver: Optional[Callable[[str], List[str]]] = None,
) -> SsrfCheckResult:
    """Validate URL scheme, hostname, literal IP, and DNS-resolved IPs against SSRF rules."""
    parsed = urlsplit(url)
    scheme = (parsed.scheme or "").lower()
    if scheme not in ALLOWED_NETWORK_SCHEMES:
        return SsrfCheckResult(
            allowed=False,
            reason=f"Unsafe or non-HTTP URL scheme '{scheme or 'none'}' is blocked.",
        )

    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
    if not hostname:
        return SsrfCheckResult(allowed=False, reason="URL has no hostname.")

    if hostname in BLOCKED_HOSTNAMES or hostname.endswith(".local") or hostname.endswith(".internal"):
        return SsrfCheckResult(
            allowed=False,
            reason=f"Localhost or internal metadata host '{hostname}' is blocked for SSRF protection.",
        )

    # Check numeric/IP literal hostnames immediately (including decimal/hex IP tricks if parsed)
    try:
        ipaddress.ip_address(hostname.strip("[]"))
        blocked, reason = is_ip_blocked_for_ssrf(hostname)
        if blocked:
            return SsrfCheckResult(allowed=False, reason=reason, resolved_ips=[hostname])
        return SsrfCheckResult(allowed=True, resolved_ips=[hostname])
    except ValueError:
        pass

    # Block obfuscated integer IPv4 (e.g., http://2130706433/)
    if hostname.isdigit():
        try:
            as_ip = str(ipaddress.IPv4Address(int(hostname)))
            blocked, reason = is_ip_blocked_for_ssrf(as_ip)
            if blocked:
                return SsrfCheckResult(
                    allowed=False,
                    reason=f"Integer-encoded IP ({as_ip}): {reason}",
                    resolved_ips=[as_ip],
                )
        except ValueError:
            return SsrfCheckResult(allowed=False, reason="Malformed numeric hostname blocked.")

    if not resolve_dns:
        return SsrfCheckResult(allowed=True, resolved_ips=[])

    # Resolve DNS and check EVERY returned IP (mitigates DNS rebinding to private IPs)
    resolved_ips: List[str] = []
    try:
        if resolver is not None:
            resolved_ips = list(resolver(hostname))
        else:
            addr_infos = socket.getaddrinfo(hostname, parsed.port or (443 if scheme == "https" else 80))
            seen = set()
            for info in addr_infos:
                ip_val = info[4][0]
                if ip_val not in seen:
                    seen.add(ip_val)
                    resolved_ips.append(ip_val)
    except OSError:
        return SsrfCheckResult(
            allowed=False,
            reason="DNS resolution unavailable or domain could not be resolved.",
            resolved_ips=[],
            dns_failed=True,
        )

    if not resolved_ips:
        return SsrfCheckResult(
            allowed=False,
            reason="Domain resolved to zero IP addresses.",
            resolved_ips=[],
            dns_failed=True,
        )

    for ip_val in resolved_ips:
        blocked, reason = is_ip_blocked_for_ssrf(ip_val)
        if blocked:
            return SsrfCheckResult(
                allowed=False,
                reason=f"Hostname '{hostname}' resolved to blocked address: {reason}",
                resolved_ips=resolved_ips,
            )

    return SsrfCheckResult(allowed=True, resolved_ips=resolved_ips)


def _safe_head_request(
    url: str,
    *,
    resolved_ip: str,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> Tuple[int, Optional[str], bool]:
    """Send a bounded, script-free HEAD request directly to a pre-validated IP address.

    Pinning the TCP connection to the validated IP prevents TOCTOU DNS rebinding.
    Returns (status_code, location_header, tls_verified).
    """
    parsed = urlsplit(url)
    scheme = parsed.scheme.lower()
    host = parsed.hostname or ""
    port = parsed.port or (443 if scheme == "https" else 80)
    path_and_query = (parsed.path or "/") + (f"?{parsed.query}" if parsed.query else "")

    tls_verified = False
    conn: http.client.HTTPConnection
    if scheme == "https":
        ctx = ssl.create_default_context()
        conn = http.client.HTTPSConnection(resolved_ip, port=port, timeout=timeout, context=ctx)
        # Ensure SNI & TLS certificate hostname verification match the original hostname
        conn._tunnel_host = None  # noqa: SLF001
        raw_sock = socket.create_connection((resolved_ip, port), timeout=timeout)
        conn.sock = ctx.wrap_socket(raw_sock, server_hostname=host)
        tls_verified = True
    else:
        conn = http.client.HTTPConnection(resolved_ip, port=port, timeout=timeout)

    try:
        conn.request(
            "HEAD",
            path_and_query,
            headers={
                "Host": host if port in STANDARD_PORTS else f"{host}:{port}",
                "User-Agent": "VoicePayShield/1.0 (SafeLinkInspector)",
                "Accept": "*/*",
                "Connection": "close",
            },
        )
        response = conn.getresponse()
        # Drain at most MAX_RESPONSE_BYTES and never execute or parse scripts
        _ = response.read(MAX_RESPONSE_BYTES)
        location = response.getheader("Location")
        return int(response.status), location, tls_verified
    finally:
        conn.close()


def inspect_redirect_chain_safely(
    start_url: str,
    *,
    max_redirects: int = MAX_REDIRECTS,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    resolver: Optional[Callable[[str], List[str]]] = None,
    fetcher: Optional[Callable[[str, str, float], Tuple[int, Optional[str], bool]]] = None,
) -> Tuple[List[RedirectHop], Optional[str], Optional[bool], Optional[str]]:
    """Safely inspect HTTP redirects hop-by-hop with SSRF re-validation on every hop."""
    hops: List[RedirectHop] = []
    current_url = start_url
    visited = {start_url}
    last_tls: Optional[bool] = None
    fetch_fn = fetcher or (lambda u, ip, t: _safe_head_request(u, resolved_ip=ip, timeout=t))

    for _ in range(max_redirects + 1):
        ssrf = validate_url_ssrf(current_url, resolve_dns=True, resolver=resolver)
        if not ssrf.allowed:
            hops.append(
                RedirectHop(
                    url=current_url,
                    status_code=0,
                    blocked=True,
                    block_reason=ssrf.reason,
                )
            )
            return hops, current_url, last_tls, ssrf.reason

        target_ip = ssrf.resolved_ips[0]
        try:
            status_code, location, tls_ok = fetch_fn(current_url, target_ip, timeout)
            last_tls = tls_ok if current_url.startswith("https://") else False
        except (OSError, ssl.SSLError, http.client.HTTPException) as exc:
            return hops, current_url, last_tls, f"Safe live inspection unavailable: {type(exc).__name__}"

        hops.append(RedirectHop(url=current_url, status_code=status_code, location=location))

        if status_code in {301, 302, 303, 307, 308} and location:
            next_url = urljoin(current_url, location.strip())
            next_norm, valid, err = normalize_url(next_url)
            if not valid:
                hops.append(
                    RedirectHop(
                        url=next_url,
                        status_code=0,
                        blocked=True,
                        block_reason=err or "Invalid redirect target.",
                    )
                )
                return hops, next_url, last_tls, err or "Invalid redirect target."

            # Re-validate redirect target against SSRF immediately!
            next_ssrf = validate_url_ssrf(next_norm, resolve_dns=True, resolver=resolver)
            if not next_ssrf.allowed:
                hops.append(
                    RedirectHop(
                        url=next_norm,
                        status_code=0,
                        blocked=True,
                        block_reason=next_ssrf.reason,
                    )
                )
                return hops, next_norm, last_tls, next_ssrf.reason

            if next_norm in visited:
                return hops, next_norm, last_tls, "Redirect loop detected."
            visited.add(next_norm)
            current_url = next_norm
            continue

        return hops, current_url, last_tls, None

    return hops, current_url, last_tls, f"Excessive redirect chain exceeded maximum ({max_redirects} hops)."


def analyze_url(
    raw_url: str,
    *,
    allow_live_fetch: bool = False,
    resolver: Optional[Callable[[str], List[str]]] = None,
    fetcher: Optional[Callable[[str, str, float], Tuple[int, Optional[str], bool]]] = None,
) -> UrlInspectionResult:
    """Run full static + SSRF-safe URL analysis and optional live redirect/TLS inspection."""
    normalized, is_valid, norm_error = normalize_url(raw_url)
    indicators: List[IndicatorSignal] = []

    if not is_valid:
        return UrlInspectionResult(
            raw_input=raw_url,
            normalized_url=normalized,
            scheme="",
            hostname="",
            port=None,
            path="",
            query="",
            has_userinfo=False,
            domain_summary=None,
            ssrf_check=SsrfCheckResult(allowed=False, reason=norm_error),
            indicators=[
                IndicatorSignal(
                    code="INVALID_URL_FORMAT",
                    category="URL",
                    severity="LOW",
                    weight=0,
                    title="Invalid or incomplete URL",
                    explanation=norm_error or "The input could not be parsed as a valid web link.",
                )
            ],
            is_valid_url=False,
        )

    parsed = urlsplit(normalized)
    scheme = (parsed.scheme or "").lower()
    hostname = (parsed.hostname or "").lower().rstrip(".")
    port: Optional[int] = None
    try:
        port = parsed.port
    except ValueError:
        port = None
    has_userinfo = "@" in parsed.netloc

    # 1. Unsafe scheme check (javascript:, data:, file:, intent:, etc.)
    if scheme in UNSAFE_SCHEMES:
        indicators.append(
            IndicatorSignal(
                code="UNSAFE_URL_SCHEME",
                category="SECURITY",
                severity="CRITICAL",
                weight=85,
                title=f"Dangerous URL scheme ({scheme}:)",
                explanation=(
                    f"Links using the '{scheme}:' scheme can execute scripts or access local "
                    "resources and are blocked by VoicePay Shield."
                ),
                evidence=scheme,
            )
        )
        return UrlInspectionResult(
            raw_input=raw_url,
            normalized_url=normalized,
            scheme=scheme,
            hostname=hostname,
            port=port,
            path=parsed.path or "",
            query=parsed.query or "",
            has_userinfo=has_userinfo,
            domain_summary=None,
            ssrf_check=SsrfCheckResult(allowed=False, reason=f"Unsafe scheme '{scheme}' blocked."),
            indicators=indicators,
            is_valid_url=True,
        )

    # 2. SSRF static check (localhost, private IP, cloud metadata, integer IP)
    ssrf_check = validate_url_ssrf(normalized, resolve_dns=allow_live_fetch, resolver=resolver)
    if not ssrf_check.allowed and not ssrf_check.dns_failed:
        indicators.append(
            IndicatorSignal(
                code="SSRF_INTERNAL_ADDRESS_BLOCKED",
                category="SECURITY",
                severity="CRITICAL",
                weight=80,
                title="Local, private, or internal network address blocked",
                explanation=ssrf_check.reason or "Internal network URLs are blocked to protect against SSRF.",
                evidence=hostname,
            )
        )

    domain_summary = analyze_domain(hostname)

    # 3. IP-address-based URL
    if domain_summary.is_ip_literal:
        indicators.append(
            IndicatorSignal(
                code="IP_ADDRESS_URL",
                category="DOMAIN",
                severity="HIGH",
                weight=35,
                title="Direct IP address link instead of a domain name",
                explanation="Legitimate banks and payment providers rarely ask users to open raw IP addresses.",
                evidence=hostname,
            )
        )

    # 4. Homograph / Unicode / Punycode spoofing
    if domain_summary.has_homograph:
        indicators.append(
            IndicatorSignal(
                code="HOMOGRAPH_OR_PUNYCODE",
                category="DOMAIN",
                severity="HIGH",
                weight=45,
                title="Internationalized or lookalike Unicode characters in domain",
                explanation=domain_summary.homograph_reason or "Domain uses non-ASCII or punycode encoding.",
                evidence=domain_summary.ascii_punycode or hostname,
            )
        )

    # 5. Lookalike / Typosquatting domain
    if domain_summary.lookalike_brand:
        indicators.append(
            IndicatorSignal(
                code="LOOKALIKE_BRAND_DOMAIN",
                category="PHISHING",
                severity="CRITICAL",
                weight=55,
                title=f"Possible impersonation of {domain_summary.lookalike_brand}",
                explanation=domain_summary.lookalike_reason
                or f"Domain resembles {domain_summary.lookalike_brand}.",
                evidence=hostname,
            )
        )

    # 6. Shortened URL
    if domain_summary.is_shortener:
        indicators.append(
            IndicatorSignal(
                code="SHORTENED_URL",
                category="URL",
                severity="MEDIUM",
                weight=25,
                title="Shortened link hides the true destination",
                explanation="URL shorteners mask where a link leads and are commonly used in payment scams.",
                evidence=domain_summary.registrable_domain,
            )
        )

    # 7. Suspicious TLD
    if domain_summary.is_suspicious_tld:
        indicators.append(
            IndicatorSignal(
                code="SUSPICIOUS_TLD",
                category="DOMAIN",
                severity="MEDIUM",
                weight=20,
                title=f"Frequently abused top-level domain (.{domain_summary.tld})",
                explanation="This domain extension is frequently associated with temporary phishing sites.",
                evidence=f".{domain_summary.tld}",
            )
        )

    # 8. Excessive subdomains
    if domain_summary.subdomain_depth >= 3:
        indicators.append(
            IndicatorSignal(
                code="EXCESSIVE_SUBDOMAINS",
                category="DOMAIN",
                severity="MEDIUM",
                weight=18,
                title="Unusually deep subdomain chain",
                explanation="Attackers often nest many subdomains to disguise the true destination domain.",
                evidence=hostname,
            )
        )

    # 9. @ userinfo trick (e.g., https://sbi.co.in@evil.xyz/login)
    if has_userinfo:
        indicators.append(
            IndicatorSignal(
                code="URL_USERINFO_OBFUSCATION",
                category="PHISHING",
                severity="HIGH",
                weight=45,
                title="Deceptive '@' symbol in web address",
                explanation="Text before '@' in a URL is ignored as credentials while the browser opens the host after '@'.",
                evidence=hostname,
            )
        )

    # 10. Unusual port
    if port is not None and port not in STANDARD_PORTS:
        indicators.append(
            IndicatorSignal(
                code="UNUSUAL_PORT",
                category="URL",
                severity="MEDIUM",
                weight=20,
                title=f"Non-standard network port (:{port})",
                explanation="Standard payment websites operate on default ports (443/80), not custom ports.",
                evidence=str(port),
            )
        )

    # 11. Insecure HTTP (no TLS)
    if scheme == "http":
        indicators.append(
            IndicatorSignal(
                code="INSECURE_HTTP_NO_TLS",
                category="TRANSPORT",
                severity="MEDIUM",
                weight=18,
                title="Unencrypted HTTP link (no HTTPS/TLS)",
                explanation="This link does not use HTTPS encryption; never enter credentials or payment details on HTTP pages.",
                evidence="http://",
            )
        )

    # 12. Suspicious URL path/query keywords (only strong when paired or multiple hits)
    path_and_query = f"{parsed.path or ''} {parsed.query or ''}".lower()
    matched_url_keywords = [kw for kw in SUSPICIOUS_URL_PATH_KEYWORDS if kw in path_and_query]
    if len(matched_url_keywords) >= 2:
        indicators.append(
            IndicatorSignal(
                code="SUSPICIOUS_URL_PATH_KEYWORDS",
                category="PHISHING",
                severity="HIGH",
                weight=30,
                title="Multiple sensitive banking or verification terms in link path",
                explanation="The link path combines sensitive terms often used on credential-harvesting pages.",
                evidence=", ".join(matched_url_keywords[:4]),
            )
        )
    elif len(matched_url_keywords) == 1 and (
        domain_summary.is_suspicious_tld
        or domain_summary.lookalike_brand is not None
        or domain_summary.subdomain_depth >= 2
        or scheme == "http"
    ):
        indicators.append(
            IndicatorSignal(
                code="SUSPICIOUS_URL_PATH_COMBINED",
                category="PHISHING",
                severity="MEDIUM",
                weight=18,
                title="Sensitive action keyword on an untrusted or unverified domain",
                explanation=f"Path contains '{matched_url_keywords[0]}' paired with suspicious domain traits.",
                evidence=matched_url_keywords[0],
            )
        )

    # 13. High-entropy / excessive hyphenation domain
    if domain_summary.hyphen_count >= 3:
        indicators.append(
            IndicatorSignal(
                code="EXCESSIVE_HYPHENS",
                category="DOMAIN",
                severity="MEDIUM",
                weight=15,
                title="Heavily hyphenated domain name",
                explanation="Domains with many hyphens (e.g., bank-kyc-verify-now) are frequently used in phishing.",
                evidence=hostname,
            )
        )
    if domain_summary.domain_entropy >= 4.0 and len(domain_summary.registrable_domain) >= 14:
        indicators.append(
            IndicatorSignal(
                code="HIGH_DOMAIN_ENTROPY",
                category="DOMAIN",
                severity="LOW",
                weight=12,
                title="Random-looking domain characters",
                explanation="High character randomness can indicate auto-generated phishing domains.",
                evidence=f"entropy={domain_summary.domain_entropy}",
            )
        )

    # 14. Optional live redirect-chain & TLS inspection (strictly SSRF-validated per hop)
    redirect_chain: List[RedirectHop] = []
    final_url: Optional[str] = None
    tls_verified: Optional[bool] = None
    live_error: Optional[str] = None
    live_performed = False

    if allow_live_fetch and ssrf_check.allowed:
        live_performed = True
        redirect_chain, final_url, tls_verified, live_error = inspect_redirect_chain_safely(
            normalized,
            resolver=resolver,
            fetcher=fetcher,
        )
        if any(hop.blocked for hop in redirect_chain):
            blocked_hop = next(hop for hop in redirect_chain if hop.blocked)
            indicators.append(
                IndicatorSignal(
                    code="REDIRECT_TO_BLOCKED_TARGET",
                    category="SECURITY",
                    severity="CRITICAL",
                    weight=75,
                    title="Redirect leads to a blocked or internal address",
                    explanation=blocked_hop.block_reason
                    or "A redirect hop attempted to reach a restricted address and was blocked.",
                    evidence=blocked_hop.url,
                )
            )
        elif len(redirect_chain) >= 4:
            indicators.append(
                IndicatorSignal(
                    code="EXCESSIVE_REDIRECT_CHAIN",
                    category="URL",
                    severity="MEDIUM",
                    weight=22,
                    title=f"Long redirect chain ({len(redirect_chain)} hops)",
                    explanation="Multiple chained redirects are commonly used to evade link inspection.",
                    evidence=final_url,
                )
            )

    return UrlInspectionResult(
        raw_input=raw_url,
        normalized_url=normalized,
        scheme=scheme,
        hostname=hostname,
        port=port,
        path=parsed.path or "",
        query=parsed.query or "",
        has_userinfo=has_userinfo,
        domain_summary=domain_summary,
        ssrf_check=ssrf_check,
        redirect_chain=redirect_chain,
        final_url=final_url,
        tls_verified=tls_verified,
        live_inspection_performed=live_performed,
        live_inspection_error=live_error,
        indicators=indicators,
        is_valid_url=True,
    )
