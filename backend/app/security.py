"""Cryptographic password hashing, JWT token management, OTP hashing, and rate limiting."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Tuple

import jwt
from passlib.context import CryptContext

from app.config import Settings

# PBKDF2-SHA256 (OWASP 600,000 iterations in passlib) is pure-Python portable across Windows/Linux
# without C-extension breakage, and remains compatible with bcrypt hashes if enabled later.
_PWD_CONTEXT = CryptContext(
    schemes=["pbkdf2_sha256"],
    default="pbkdf2_sha256",
    pbkdf2_sha256__rounds=260_000,
    deprecated="auto",
)


def utc_now() -> datetime:
    """Return timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


def hash_password(plain_password: str) -> str:
    """Hash a user password using a strong salted KDF. Never store plaintext passwords."""
    return _PWD_CONTEXT.hash(plain_password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a plaintext password against a stored salted hash in constant time."""
    if not plain_password or not password_hash:
        return False
    try:
        return _PWD_CONTEXT.verify(plain_password, password_hash)
    except Exception:
        return False


def hash_token(raw_value: str, secret_key: str) -> str:
    """Compute keyed HMAC-SHA256 digest for storing session JTIs or OTP codes safely."""
    return hmac.new(
        secret_key.encode("utf-8"),
        raw_value.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def verify_hmac_digest(raw_value: str, expected_hex: str, secret_key: str) -> bool:
    computed = hash_token(raw_value, secret_key)
    return hmac.compare_digest(computed, expected_hex)


def generate_secure_otp_code(settings: Settings) -> Tuple[str, bool]:
    """Generate a 6-digit OTP using CSPRNG, or the configured dev mock OTP in development only."""
    if settings.allow_dev_mock_otp:
        return settings.dev_fixed_otp, True
    code = f"{secrets.randbelow(900_000) + 100_000:06d}"
    return code, False


def create_access_token(
    *,
    user_id: str,
    session_id: str,
    jti: str,
    settings: Settings,
) -> Tuple[str, datetime]:
    """Issue a signed JWT bound to a persisted server-side authentication session."""
    issued_at = utc_now()
    expires_at = issued_at + timedelta(minutes=settings.access_token_expire_minutes)
    payload: Dict[str, Any] = {
        "sub": user_id,
        "sid": session_id,
        "jti": jti,
        "iat": int(issued_at.timestamp()),
        "exp": int(expires_at.timestamp()),
        "type": "access",
    }
    token = jwt.encode(
        payload,
        settings.resolved_secret_key(),
        algorithm=settings.jwt_algorithm,
    )
    return token, expires_at


def decode_access_token(token: str, settings: Settings) -> Dict[str, Any]:
    """Validate JWT signature, expiration, and required claims."""
    return jwt.decode(
        token,
        settings.resolved_secret_key(),
        algorithms=[settings.jwt_algorithm],
        options={"require": ["sub", "sid", "jti", "exp"]},
    )


def mask_mobile(country_code: str, mobile_number: str) -> str:
    digits = "".join(ch for ch in mobile_number if ch.isdigit())
    if len(digits) <= 4:
        return f"{country_code} {'*' * len(digits)}"
    return f"{country_code} {'*' * (len(digits) - 4)}{digits[-4:]}"


def mask_email(email: str) -> str:
    parts = email.split("@", 1)
    if len(parts) != 2:
        return "***"
    local, domain = parts
    visible = local[:2] if len(local) >= 2 else local[:1]
    return f"{visible}***@{domain}"


def mask_account_number(last4: str) -> str:
    clean = "".join(ch for ch in last4 if ch.isdigit())[-4:]
    return f"•••• •••• {clean.zfill(4)}"


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter for sensitive endpoints."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check_and_record(
        self,
        bucket_key: str,
        *,
        limit: int,
        window_seconds: int = 60,
    ) -> Tuple[bool, int]:
        """Return (allowed, retry_after_seconds)."""
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            queue = self._buckets[bucket_key]
            while queue and queue[0] <= cutoff:
                queue.popleft()
            if len(queue) >= limit:
                retry_after = max(1, int(queue[0] + window_seconds - now) + 1)
                return False, retry_after
            queue.append(now)
            return True, 0

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


rate_limiter = SlidingWindowRateLimiter()
