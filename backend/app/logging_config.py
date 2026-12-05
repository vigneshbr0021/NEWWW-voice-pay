"""Structured Python logging with automatic sensitive-data redaction."""

from __future__ import annotations

import logging
import re
from typing import Any

# Patterns redacted from every log message and formatted argument
_REDACTION_RULES: list[tuple[re.Pattern[str], str]] = [
    # Bearer JWT / opaque tokens
    (re.compile(r"(?i)(authorization['\"]?\s*[:=]\s*['\"]?bearer\s+)[A-Za-z0-9._\-]+"), r"\1[REDACTED]"),
    (re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._\-]{12,}"), r"\1[REDACTED]"),
    # Passwords, secrets, OTP codes, PINs, tokens in key=value or JSON format
    (
        re.compile(
            r"(?i)(password|confirm_password|new_password|secret_key|access_token|refresh_token|otp_code|otp|upi_pin|private_key)(['\"]?\s*[:=]\s*['\"]?)([^,'\"\s\}]+)"
        ),
        r"\1\2[REDACTED]",
    ),
    # 10-digit Indian mobile numbers (mask middle digits)
    (re.compile(r"(?<!\d)(\+?91[-\s]?)?([6-9]\d)\d{5}(\d{3})(?!\d)"), r"\1\2***** \3"),
    # Email addresses (mask local part beyond first 2 characters)
    (re.compile(r"([A-Za-z0-9._%+-]{1,2})[A-Za-z0-9._%+-]*(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})"), r"\1***\2"),
]


def redact_sensitive_text(text: str) -> str:
    """Redact credentials, tokens, OTP codes, and PII patterns from log strings."""
    cleaned = text
    for pattern, replacement in _REDACTION_RULES:
        cleaned = pattern.sub(replacement, cleaned)
    return cleaned


class SensitiveDataRedactionFilter(logging.Filter):
    """Logging filter that sanitizes log records before emission."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact_sensitive_text(record.msg)
        if record.args:
            if isinstance(record.args, dict):
                record.args = {
                    key: redact_sensitive_text(str(val)) if isinstance(val, str) else val
                    for key, val in record.args.items()
                }
            elif isinstance(record.args, tuple):
                sanitized_args: list[Any] = []
                for arg in record.args:
                    sanitized_args.append(
                        redact_sensitive_text(arg) if isinstance(arg, str) else arg
                    )
                record.args = tuple(sanitized_args)
        return True


def configure_logging(level_name: str = "INFO") -> logging.Logger:
    """Configure application logger with sensitive-data redaction enabled."""
    level = getattr(logging, level_name.upper(), logging.INFO)
    logger = logging.getLogger("voicepay")
    logger.setLevel(level)

    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setLevel(level)
        formatter = logging.Formatter(
            fmt="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
            datefmt="%Y-%m-%dT%H:%M:%SZ",
        )
        handler.setFormatter(formatter)
        handler.addFilter(SensitiveDataRedactionFilter())
        logger.addHandler(handler)

    logger.propagate = False
    return logger
