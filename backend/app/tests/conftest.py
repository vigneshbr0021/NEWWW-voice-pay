"""Pytest fixtures providing an isolated SQLite database and FastAPI TestClient per test."""

from __future__ import annotations

from pathlib import Path
from typing import Dict, Generator, Tuple

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings, get_settings
from app.database import create_db_engine, get_db
from app.main import create_app
from app.migrations import run_migrations
from app.security import rate_limiter


@pytest.fixture()
def test_settings(tmp_path: Path) -> Settings:
    db_file = tmp_path / "voicepay_test.db"
    return Settings(
        VOICEPAY_ENV="development",
        VOICEPAY_SECRET_KEY="stage9-pytest-ephemeral-signing-key-32-bytes-minimum",
        DATABASE_URL=f"sqlite:///{db_file.as_posix()}",
        ENABLE_DEV_MOCK_OTP=True,
        DEV_MOCK_OTP_CODE="123456",
        OTP_EXPIRY_SECONDS=300,
        CORS_ALLOW_ORIGINS="http://localhost:3000,http://127.0.0.1:3000",
        RATE_LIMIT_AUTH_PER_MINUTE=100,
        RATE_LIMIT_OTP_PER_MINUTE=100,
        RATE_LIMIT_PAYMENT_PER_MINUTE=100,
    )


@pytest.fixture()
def db_session_factory(test_settings: Settings):
    engine = create_db_engine(test_settings.database_url)
    run_migrations(engine)
    factory = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)
    yield factory
    engine.dispose()


@pytest.fixture()
def db_session(db_session_factory) -> Generator[Session, None, None]:
    session = db_session_factory()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def client(test_settings: Settings, db_session_factory) -> Generator[TestClient, None, None]:
    rate_limiter.reset()
    application = create_app()

    def _override_get_db() -> Generator[Session, None, None]:
        session = db_session_factory()
        try:
            yield session
        finally:
            session.close()

    def _override_get_settings() -> Settings:
        return test_settings

    application.dependency_overrides[get_db] = _override_get_db
    application.dependency_overrides[get_settings] = _override_get_settings

    with TestClient(application) as test_client:
        yield test_client

    application.dependency_overrides.clear()
    rate_limiter.reset()


def register_and_activate_user(
    client: TestClient,
    *,
    full_name: str,
    mobile_number: str,
    email: str,
    password: str = "VoicePay@2026",
    country_code: str = "+91",
) -> Tuple[str, Dict]:
    """Helper: sign up, verify mobile OTP + email OTP, and return (access_token, auth_session_dict)."""
    signup_res = client.post(
        "/auth/signup",
        json={
            "full_name": full_name,
            "country_code": country_code,
            "mobile_number": mobile_number,
            "email": email,
            "password": password,
            "confirm_password": password,
            "device_name": "Pytest Browser",
            "device_type": "Desktop Browser",
        },
    )
    assert signup_res.status_code == 201, signup_res.text
    signup_data = signup_res.json()

    mobile_challenge_id = signup_data["otp_challenge"]["challenge_id"]
    verify_mobile = client.post(
        "/auth/verify-otp",
        json={"challenge_id": mobile_challenge_id, "otp_code": "123456"},
    )
    assert verify_mobile.status_code == 200, verify_mobile.text
    verify_mobile_data = verify_mobile.json()
    assert verify_mobile_data["verified"] is True
    assert verify_mobile_data["next_otp_challenge"]["channel"] == "EMAIL"

    email_challenge_id = verify_mobile_data["next_otp_challenge"]["challenge_id"]
    verify_email = client.post(
        "/auth/verify-otp",
        json={"challenge_id": email_challenge_id, "otp_code": "123456"},
    )
    assert verify_email.status_code == 200, verify_email.text
    verify_email_data = verify_email.json()
    assert verify_email_data["account_activated"] is True
    auth_session = verify_email_data["auth_session"]
    assert auth_session is not None
    return auth_session["access_token"], auth_session


def auth_headers(token: str) -> Dict[str, str]:
    return {"Authorization": f"Bearer {token}"}
