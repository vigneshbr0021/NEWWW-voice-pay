"""Application configuration loaded exclusively from environment variables."""

from __future__ import annotations

import os
import secrets
from functools import lru_cache
from typing import List

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed runtime settings with safe SQLite development defaults and PostgreSQL compatibility."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    voicepay_env: str = Field(default="development", alias="VOICEPAY_ENV")
    app_name: str = Field(default="VoicePay API", alias="VOICEPAY_APP_NAME")
    api_version: str = Field(default="0.9.0-dev", alias="VOICEPAY_API_VERSION")

    # SQLite default for local development; PostgreSQL URL works seamlessly via SQLAlchemy 2.
    database_url: str = Field(
        default="sqlite:///./voicepay_dev.db",
        alias="DATABASE_URL",
    )

    # JWT / session signing key (must be provided in production; ephemeral fallback in dev only)
    secret_key: str = Field(default="", alias="VOICEPAY_SECRET_KEY")
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = Field(
        default=60,
        alias="VOICEPAY_ACCESS_TOKEN_EXPIRE_MINUTES",
        ge=5,
        le=1440,
    )

    cors_origins_raw: str = Field(
        default="http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173",
        alias="VOICEPAY_CORS_ORIGINS",
    )

    # Development-only fixed OTP settings (strictly disabled outside development)
    enable_dev_mock_otp: bool = Field(default=True, alias="ENABLE_DEV_MOCK_OTP")
    dev_fixed_otp: str = Field(default="123456", alias="DEV_FIXED_OTP")
    otp_expire_seconds: int = Field(default=300, alias="OTP_EXPIRE_SECONDS", ge=30, le=900)
    otp_max_attempts: int = Field(default=5, alias="OTP_MAX_ATTEMPTS", ge=1, le=10)

    # Rate limits
    rate_limit_auth_per_minute: int = Field(
        default=20, alias="RATE_LIMIT_AUTH_PER_MINUTE", ge=1, le=500
    )
    rate_limit_otp_per_minute: int = Field(
        default=8, alias="RATE_LIMIT_OTP_PER_MINUTE", ge=1, le=200
    )
    rate_limit_payment_per_minute: int = Field(
        default=30, alias="RATE_LIMIT_PAYMENT_PER_MINUTE", ge=1, le=500
    )

    log_level: str = Field(default="INFO", alias="VOICEPAY_LOG_LEVEL")

    # Wallet business policy defaults (stored strictly as integer paise: ₹1 = 100 paise)
    initial_demo_wallet_paise: int = 500_000  # ₹5,000.00 DEMO credits
    max_wallet_balance_paise: int = 10_000_000  # ₹1,00,000.00 DEMO cap
    daily_deposit_limit_paise: int = 2_500_000  # ₹25,000.00 / day
    daily_transfer_limit_paise: int = 2_000_000  # ₹20,000.00 / day
    daily_withdrawal_limit_paise: int = 2_000_000  # ₹20,000.00 / day
    single_tx_limit_paise: int = 1_000_000  # ₹10,000.00 / tx
    max_devices_per_account: int = 2

    @field_validator("voicepay_env")
    @classmethod
    def normalize_env(cls, value: str) -> str:
        return value.strip().lower() or "development"

    @property
    def is_development(self) -> bool:
        return self.voicepay_env in {"development", "dev", "test"}

    @property
    def allow_dev_mock_otp(self) -> bool:
        """Never allow a fixed OTP in production or staging."""
        return self.is_development and self.enable_dev_mock_otp

    @property
    def cors_origins(self) -> List[str]:
        origins = [
            origin.strip().rstrip("/")
            for origin in self.cors_origins_raw.split(",")
            if origin.strip() and origin.strip() != "*"
        ]
        return origins or ["http://localhost:3000"]

    def resolved_secret_key(self) -> str:
        """Return configured secret key, failing closed in non-development environments."""
        candidate = (self.secret_key or "").strip()
        if candidate and not candidate.startswith("REPLACE_WITH"):
            return candidate
        if not self.is_development:
            raise RuntimeError(
                "VOICEPAY_SECRET_KEY must be configured with a strong secret outside development."
            )
        # Ephemeral per-process fallback for local development / pytest only
        ephemeral = os.environ.get("_VOICEPAY_DEV_EPHEMERAL_SECRET")
        if not ephemeral:
            ephemeral = secrets.token_urlsafe(48)
            os.environ["_VOICEPAY_DEV_EPHEMERAL_SECRET"] = ephemeral
        return ephemeral


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
