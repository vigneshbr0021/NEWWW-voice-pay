"""VoicePay Stage 9 Comprehensive Backend API Test Suite (18+ core scenarios).

Run from `backend/`:
    pytest -v
"""

from __future__ import annotations

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.logging_config import redact_sensitive_text
from app.models.transaction import TransactionRecord
from app.models.user import OtpVerification, User
from app.models.wallet import Wallet, WalletBalance
from app.security import utc_now, verify_password
from app.tests.conftest import auth_headers, register_and_activate_user


# ---------------------------------------------------------------------------
# Health, OpenAPI Docs, and Sensitive-Data Log Redaction
# ---------------------------------------------------------------------------

def test_health_and_openapi_docs(client: TestClient) -> None:
    health = client.get("/health")
    assert health.status_code == 200
    body = health.json()
    assert body["status"] == "ok"
    assert body["database_connected"] is True
    assert body["database_dialect"] == "sqlite"
    assert "SIMULATED_INR_WALLET_CREDITS" in body["simulated_integrations"]

    assert client.get("/docs").status_code == 200
    assert client.get("/redoc").status_code == 200
    assert client.get("/openapi.json").status_code == 200


def test_logging_sensitive_data_redaction() -> None:
    raw = (
        "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig "
        'password="MySecret@99" otp_code=123456 email=rahul@example.com phone=+919876543210'
    )
    redacted = redact_sensitive_text(raw)
    assert "eyJhbGciOiJIUzI1NiJ9" not in redacted
    assert "MySecret@99" not in redacted
    assert "123456" not in redacted
    assert "rahul@example.com" not in redacted
    assert "9876543210" not in redacted


# ---------------------------------------------------------------------------
# 1. Successful registration
# ---------------------------------------------------------------------------

def test_01_successful_registration_and_me(client: TestClient) -> None:
    token, session_data = register_and_activate_user(
        client,
        full_name="Rahul Sharma",
        mobile_number="9876543210",
        email="rahul@example.com",
    )
    assert session_data["user"]["full_name"] == "Rahul Sharma"
    assert session_data["user"]["mobile_verified"] is True
    assert session_data["user"]["email_verified"] is True
    assert session_data["user"]["wallet_id"].startswith("VPAY-")

    me = client.get("/auth/me", headers=auth_headers(token))
    assert me.status_code == 200
    assert me.json()["full_name"] == "Rahul Sharma"
    assert me.json()["account_status"] == "ACTIVE"


# ---------------------------------------------------------------------------
# 2. Duplicate registration rejection
# ---------------------------------------------------------------------------

def test_02_duplicate_registration_rejected(client: TestClient) -> None:
    register_and_activate_user(
        client,
        full_name="Rahul Sharma",
        mobile_number="9876543210",
        email="rahul@example.com",
    )

    dup_mobile = client.post(
        "/auth/signup",
        json={
            "full_name": "Duplicate Mobile",
            "country_code": "+91",
            "mobile_number": "9876543210",
            "email": "other@example.com",
            "password": "VoicePay@2026",
            "confirm_password": "VoicePay@2026",
        },
    )
    assert dup_mobile.status_code == 409

    dup_email = client.post(
        "/auth/signup",
        json={
            "full_name": "Duplicate Email",
            "country_code": "+91",
            "mobile_number": "9876543211",
            "email": "rahul@example.com",
            "password": "VoicePay@2026",
            "confirm_password": "VoicePay@2026",
        },
    )
    assert dup_email.status_code == 409


# ---------------------------------------------------------------------------
# 3. Password hashing (never plaintext in DB)
# ---------------------------------------------------------------------------

def test_03_password_is_hashed_not_plaintext(
    client: TestClient,
    db_session: Session,
) -> None:
    plain_password = "VoicePay@Strong99"
    register_and_activate_user(
        client,
        full_name="Priya Nair",
        mobile_number="9876500001",
        email="priya@example.com",
        password=plain_password,
    )
    user = db_session.query(User).filter(User.email == "priya@example.com").one()
    assert user.password_hash != plain_password
    assert plain_password not in user.password_hash
    assert user.password_hash.startswith("$pbkdf2-sha256$")
    assert verify_password(plain_password, user.password_hash) is True
    assert verify_password("WrongPassword@1", user.password_hash) is False


# ---------------------------------------------------------------------------
# 4. Invalid login
# ---------------------------------------------------------------------------

def test_04_invalid_login_returns_generic_401(client: TestClient) -> None:
    register_and_activate_user(
        client,
        full_name="Vikram Rao",
        mobile_number="9876500002",
        email="vikram@example.com",
    )

    wrong_pw = client.post(
        "/auth/signin",
        json={
            "country_code": "+91",
            "mobile_number": "9876500002",
            "password": "WrongPassword@2026",
        },
    )
    assert wrong_pw.status_code == 401

    unknown_user = client.post(
        "/auth/signin",
        json={
            "country_code": "+91",
            "mobile_number": "9999999999",
            "password": "VoicePay@2026",
        },
    )
    assert unknown_user.status_code == 401
    assert wrong_pw.json()["detail"] == unknown_user.json()["detail"]


# ---------------------------------------------------------------------------
# 5. OTP expiry and invalid OTP
# ---------------------------------------------------------------------------

def test_05_otp_expiry_and_invalid_otp_rejected(
    client: TestClient,
    db_session: Session,
) -> None:
    signup = client.post(
        "/auth/signup",
        json={
            "full_name": "Ananya Iyer",
            "country_code": "+91",
            "mobile_number": "9876500003",
            "email": "ananya@example.com",
            "password": "VoicePay@2026",
            "confirm_password": "VoicePay@2026",
        },
    )
    assert signup.status_code == 201
    challenge_id = signup.json()["otp_challenge"]["challenge_id"]

    # Wrong OTP code
    wrong_otp = client.post(
        "/auth/verify-otp",
        json={"challenge_id": challenge_id, "otp_code": "000000"},
    )
    assert wrong_otp.status_code == 400

    # Expire OTP in DB and ensure even the right code is rejected
    otp_row = db_session.query(OtpVerification).filter(OtpVerification.id == challenge_id).one()
    otp_row.expires_at = utc_now() - timedelta(minutes=1)
    db_session.commit()

    expired_otp = client.post(
        "/auth/verify-otp",
        json={"challenge_id": challenge_id, "otp_code": "123456"},
    )
    assert expired_otp.status_code == 400
    assert "expired" in expired_otp.json()["detail"].lower()


# ---------------------------------------------------------------------------
# 6. Unauthorized API access & logout invalidation
# ---------------------------------------------------------------------------

def test_06_unauthorized_api_access_and_logout(client: TestClient) -> None:
    # Missing token on protected routes
    for path in ("/auth/me", "/profile", "/wallet", "/devices", "/payments/history", "/settings"):
        res = client.get(path)
        assert res.status_code == 401, f"Expected 401 on {path}, got {res.status_code}"

    # Invalid token
    bad = client.get("/wallet", headers=auth_headers("invalid.jwt.token"))
    assert bad.status_code == 401

    # Valid token invalidated after logout
    token, _ = register_and_activate_user(
        client,
        full_name="Karthik Menon",
        mobile_number="9876500004",
        email="karthik@example.com",
    )
    logout_res = client.post("/auth/logout", headers=auth_headers(token))
    assert logout_res.status_code == 200

    after_logout = client.get("/auth/me", headers=auth_headers(token))
    assert after_logout.status_code == 401


# ---------------------------------------------------------------------------
# 7. Profile retrieval and update
# ---------------------------------------------------------------------------

def test_07_profile_retrieval_and_update(client: TestClient) -> None:
    token, _ = register_and_activate_user(
        client,
        full_name="Meera Deshmukh",
        mobile_number="9876500005",
        email="meera@example.com",
    )

    get_res = client.get("/profile", headers=auth_headers(token))
    assert get_res.status_code == 200
    assert get_res.json()["full_name"] == "Meera Deshmukh"
    assert get_res.json()["kyc_status"] == "NOT_STARTED"

    put_res = client.put(
        "/profile",
        headers=auth_headers(token),
        json={
            "full_name": "Meera K. Deshmukh",
            "display_note": "VoicePay primary demo wallet",
            "profile_picture_ref": "avatar://meera-01",
        },
    )
    assert put_res.status_code == 200
    updated = put_res.json()
    assert updated["full_name"] == "Meera K. Deshmukh"
    assert updated["display_note"] == "VoicePay primary demo wallet"
    assert updated["profile_picture_ref"] == "avatar://meera-01"

    # Mobile change without verified OTP must be rejected
    no_otp_mobile = client.put(
        "/profile",
        headers=auth_headers(token),
        json={"country_code": "+91", "mobile_number": "9876509999"},
    )
    assert no_otp_mobile.status_code == 400


# ---------------------------------------------------------------------------
# 8. Third-device registration rejection (max 2 active devices)
# ---------------------------------------------------------------------------

def test_08_third_device_registration_rejected_and_revoke_allows_new(client: TestClient) -> None:
    token, _ = register_and_activate_user(
        client,
        full_name="Arjun Verma",
        mobile_number="9876500006",
        email="arjun@example.com",
    )

    # Initial signup created device #1
    initial = client.get("/devices", headers=auth_headers(token))
    assert initial.status_code == 200
    assert initial.json()["active_count"] == 1
    assert initial.json()["max_devices"] == 2

    # Register device #2 -> allowed
    dev2 = client.post(
        "/devices/register",
        headers=auth_headers(token),
        json={"device_name": "Pixel 9 Chrome", "device_type": "Mobile Browser"},
    )
    assert dev2.status_code == 201
    dev2_id = dev2.json()["device_id"]

    # Register device #3 -> rejected with 400
    dev3 = client.post(
        "/devices/register",
        headers=auth_headers(token),
        json={"device_name": "iPad Safari", "device_type": "Tablet Browser"},
    )
    assert dev3.status_code == 400
    assert "maximum of 2" in dev3.json()["detail"].lower()

    # Revoke device #2 -> now device #3 succeeds
    revoked = client.delete(f"/devices/{dev2_id}", headers=auth_headers(token))
    assert revoked.status_code == 200
    assert revoked.json()["revoked_current_device"] is False

    dev3_retry = client.post(
        "/devices/register",
        headers=auth_headers(token),
        json={"device_name": "iPad Safari", "device_type": "Tablet Browser"},
    )
    assert dev3_retry.status_code == 201


# ---------------------------------------------------------------------------
# 9. Wallet balance retrieval
# ---------------------------------------------------------------------------

def test_09_wallet_balance_limits_and_outputs(client: TestClient) -> None:
    token, _ = register_and_activate_user(
        client,
        full_name="Sneha Kulkarni",
        mobile_number="9876500007",
        email="sneha@example.com",
    )

    wallet_res = client.get("/wallet", headers=auth_headers(token))
    assert wallet_res.status_code == 200
    w = wallet_res.json()
    assert w["currency"] == "INR"
    assert w["is_demo_wallet"] is True
    assert w["available_balance_paise"] == 0
    assert w["reserved_offline_paise"] == 0
    assert w["pending_sync_paise"] == 0
    assert w["total_balance_paise"] == 0

    bal_res = client.get("/wallet/balance", headers=auth_headers(token))
    assert bal_res.status_code == 200
    assert bal_res.json()["wallet_id"] == w["wallet_id"]

    limits_res = client.get("/wallet/limits", headers=auth_headers(token))
    assert limits_res.status_code == 200
    assert limits_res.json()["daily_deposit_limit_paise"] > 0

    outputs_res = client.get("/wallet/outputs", headers=auth_headers(token))
    assert outputs_res.status_code == 200
    assert len(outputs_res.json()["outputs"]) == 3


# ---------------------------------------------------------------------------
# 10. Bank-to-wallet deposit
# ---------------------------------------------------------------------------

def _link_demo_bank(client: TestClient, token: str, holder: str = "Demo Holder") -> str:
    res = client.post(
        "/bank-accounts/link-demo",
        headers=auth_headers(token),
        json={
            "bank_name": "VoicePay Demo State Bank",
            "account_holder_name": holder,
            "account_type": "SAVINGS",
            "account_last4": "4821",
            "ifsc_code": "VPAY0001042",
        },
    )
    assert res.status_code == 201, res.text
    data = res.json()
    assert data["masked_account_number"] == "•••• •••• 4821"
    assert data["is_demo_account"] is True
    return data["account_id"]


def test_10_bank_to_wallet_deposit(client: TestClient) -> None:
    token, _ = register_and_activate_user(
        client,
        full_name="Rohan Joshi",
        mobile_number="9876500008",
        email="rohan@example.com",
    )
    bank_id = _link_demo_bank(client, token, "Rohan Joshi")

    deposit = client.post(
        "/payments/bank-to-wallet",
        headers=auth_headers(token),
        json={
            "bank_account_id": bank_id,
            "amount_paise": 250000,  # ₹2,500.00
            "idempotency_key": "b2w-rohan-0001",
            "note": "Initial demo top-up",
        },
    )
    assert deposit.status_code == 201, deposit.text
    payload = deposit.json()
    assert payload["idempotent_replay"] is False
    assert payload["updated_available_balance_paise"] == 250000
    assert payload["transaction"]["transaction_type"] == "BANK_TO_WALLET"
    assert payload["transaction"]["direction"] == "INCOMING"
    assert payload["transaction"]["status"] == "SUCCESSFUL"
    assert payload["transaction"]["is_demo_transaction"] is True


# ---------------------------------------------------------------------------
# 11. Wallet-to-wallet transfer
# ---------------------------------------------------------------------------

def test_11_wallet_to_wallet_transfer_atomic_and_shared_id(client: TestClient) -> None:
    token_a, session_a = register_and_activate_user(
        client,
        full_name="Sender Alice",
        mobile_number="9876500010",
        email="alice@example.com",
    )
    token_b, session_b = register_and_activate_user(
        client,
        full_name="Receiver Bob",
        mobile_number="9876500011",
        email="bob@example.com",
    )
    bank_a = _link_demo_bank(client, token_a, "Sender Alice")

    # Deposit ₹1,500 into Alice's wallet
    dep = client.post(
        "/payments/bank-to-wallet",
        headers=auth_headers(token_a),
        json={
            "bank_account_id": bank_a,
            "amount_paise": 150000,
            "idempotency_key": "b2w-alice-0001",
        },
    )
    assert dep.status_code == 201

    # Transfer ₹450 from Alice to Bob
    w2w = client.post(
        "/payments/wallet-to-wallet",
        headers=auth_headers(token_a),
        json={
            "recipient_user_id": session_b["user"]["id"],
            "amount_paise": 45000,
            "idempotency_key": "w2w-alice-bob-0001",
            "note": "Lunch split",
        },
    )
    assert w2w.status_code == 201, w2w.text
    tx = w2w.json()["transaction"]
    tx_id = tx["transaction_id"]
    assert w2w.json()["updated_available_balance_paise"] == 105000
    assert tx["transaction_type"] == "WALLET_TO_WALLET"
    assert tx["direction"] == "OUTGOING"
    assert tx["status"] == "SUCCESSFUL"

    # Verify Bob's wallet balance increased and Bob sees the SAME transaction_id as INCOMING
    bob_bal = client.get("/wallet/balance", headers=auth_headers(token_b))
    assert bob_bal.status_code == 200
    assert bob_bal.json()["available_balance_paise"] == 45000

    bob_tx = client.get(f"/payments/{tx_id}", headers=auth_headers(token_b))
    assert bob_tx.status_code == 200
    assert bob_tx.json()["transaction_id"] == tx_id
    assert bob_tx.json()["direction"] == "INCOMING"
    assert bob_tx.json()["amount_paise"] == 45000

    # Ensure Alice's user_id matches sender record and self-transfer is blocked
    self_tx = client.post(
        "/payments/wallet-to-wallet",
        headers=auth_headers(token_a),
        json={
            "recipient_user_id": session_a["user"]["id"],
            "amount_paise": 1000,
            "idempotency_key": "w2w-alice-self-0001",
        },
    )
    assert self_tx.status_code == 400


# ---------------------------------------------------------------------------
# 12. Wallet-to-bank withdrawal
# ---------------------------------------------------------------------------

def test_12_wallet_to_bank_withdrawal(client: TestClient) -> None:
    token, _ = register_and_activate_user(
        client,
        full_name="Devika Menon",
        mobile_number="9876500012",
        email="devika@example.com",
    )
    bank_id = _link_demo_bank(client, token, "Devika Menon")

    # Deposit ₹1,000 then withdraw ₹350
    client.post(
        "/payments/bank-to-wallet",
        headers=auth_headers(token),
        json={
            "bank_account_id": bank_id,
            "amount_paise": 100000,
            "idempotency_key": "b2w-devika-0001",
        },
    )
    withdraw = client.post(
        "/payments/wallet-to-bank",
        headers=auth_headers(token),
        json={
            "bank_account_id": bank_id,
            "amount_paise": 35000,
            "idempotency_key": "w2b-devika-0001",
            "note": "Withdraw to savings",
        },
    )
    assert withdraw.status_code == 201, withdraw.text
    data = withdraw.json()
    assert data["updated_available_balance_paise"] == 65000
    assert data["transaction"]["transaction_type"] == "WALLET_TO_BANK"
    assert data["transaction"]["direction"] == "OUTGOING"
    assert data["transaction"]["status"] == "SUCCESSFUL"


# ---------------------------------------------------------------------------
# 13. Insufficient balance
# ---------------------------------------------------------------------------

def test_13_insufficient_balance_blocks_transfer_and_withdrawal(client: TestClient) -> None:
    token_a, _ = register_and_activate_user(
        client,
        full_name="Low Balance User",
        mobile_number="9876500013",
        email="lowbal@example.com",
    )
    _, session_b = register_and_activate_user(
        client,
        full_name="Target User",
        mobile_number="9876500014",
        email="target@example.com",
    )
    bank_a = _link_demo_bank(client, token_a, "Low Balance User")

    # Deposit ₹100
    client.post(
        "/payments/bank-to-wallet",
        headers=auth_headers(token_a),
        json={
            "bank_account_id": bank_a,
            "amount_paise": 10000,
            "idempotency_key": "b2w-lowbal-0001",
        },
    )

    # Try sending ₹500 (wallet-to-wallet) -> rejected
    over_w2w = client.post(
        "/payments/wallet-to-wallet",
        headers=auth_headers(token_a),
        json={
            "recipient_user_id": session_b["user"]["id"],
            "amount_paise": 50000,
            "idempotency_key": "w2w-lowbal-over-0001",
        },
    )
    assert over_w2w.status_code == 400
    assert "insufficient" in over_w2w.json()["detail"].lower()

    # Try withdrawing ₹200 (wallet-to-bank) -> rejected
    over_w2b = client.post(
        "/payments/wallet-to-bank",
        headers=auth_headers(token_a),
        json={
            "bank_account_id": bank_a,
            "amount_paise": 20000,
            "idempotency_key": "w2b-lowbal-over-0001",
        },
    )
    assert over_w2b.status_code == 400

    # Balance remains untouched at ₹100 (never negative)
    bal = client.get("/wallet/balance", headers=auth_headers(token_a)).json()
    assert bal["available_balance_paise"] == 10000


# ---------------------------------------------------------------------------
# 14. Duplicate idempotency request
# ---------------------------------------------------------------------------

def test_14_duplicate_idempotency_prevents_double_processing(client: TestClient) -> None:
    token, _ = register_and_activate_user(
        client,
        full_name="Idempotent User",
        mobile_number="9876500015",
        email="idem@example.com",
    )
    bank_id = _link_demo_bank(client, token, "Idempotent User")

    body = {
        "bank_account_id": bank_id,
        "amount_paise": 80000,
        "idempotency_key": "b2w-idem-unique-key-999",
        "note": "Retry-safe deposit",
    }
    first = client.post("/payments/bank-to-wallet", headers=auth_headers(token), json=body)
    second = client.post("/payments/bank-to-wallet", headers=auth_headers(token), json=body)

    assert first.status_code == 201
    assert second.status_code == 201
    assert first.json()["idempotent_replay"] is False
    assert second.json()["idempotent_replay"] is True
    assert first.json()["transaction"]["transaction_id"] == second.json()["transaction"]["transaction_id"]
    assert second.json()["updated_available_balance_paise"] == 80000

    # Confirm wallet was credited only once
    bal = client.get("/wallet/balance", headers=auth_headers(token)).json()
    assert bal["available_balance_paise"] == 80000


# ---------------------------------------------------------------------------
# 15. Transaction history access restrictions & filtering
# ---------------------------------------------------------------------------

def test_15_transaction_history_access_restrictions_and_filters(client: TestClient) -> None:
    token_a, _ = register_and_activate_user(
        client,
        full_name="User Alpha",
        mobile_number="9876500016",
        email="alpha@example.com",
    )
    token_b, session_b = register_and_activate_user(
        client,
        full_name="User Beta",
        mobile_number="9876500017",
        email="beta@example.com",
    )
    token_c, _ = register_and_activate_user(
        client,
        full_name="User Gamma",
        mobile_number="9876500018",
        email="gamma@example.com",
    )

    bank_a = _link_demo_bank(client, token_a, "User Alpha")
    client.post(
        "/payments/bank-to-wallet",
        headers=auth_headers(token_a),
        json={
            "bank_account_id": bank_a,
            "amount_paise": 200000,
            "idempotency_key": "b2w-alpha-0001",
        },
    )
    w2w = client.post(
        "/payments/wallet-to-wallet",
        headers=auth_headers(token_a),
        json={
            "recipient_user_id": session_b["user"]["id"],
            "amount_paise": 50000,
            "idempotency_key": "w2w-alpha-beta-0001",
            "note": "Project supplies",
        },
    )
    tx_id = w2w.json()["transaction"]["transaction_id"]

    # User Gamma MUST NOT see Alpha<->Beta transaction in history or by ID
    gamma_history = client.get("/payments/history", headers=auth_headers(token_c)).json()
    assert gamma_history["summary"]["total_count"] == 0
    assert gamma_history["transactions"] == []

    gamma_lookup = client.get(f"/payments/{tx_id}", headers=auth_headers(token_c))
    assert gamma_lookup.status_code == 404

    # Alpha can filter by transaction_type and search note
    alpha_filtered = client.get(
        "/payments/history",
        headers=auth_headers(token_a),
        params={"transaction_type": "WALLET_TO_WALLET", "direction": "OUTGOING", "search": "supplies"},
    )
    assert alpha_filtered.status_code == 200
    assert alpha_filtered.json()["summary"]["total_count"] == 1
    assert alpha_filtered.json()["transactions"][0]["transaction_id"] == tx_id


# ---------------------------------------------------------------------------
# 16. Settings and notification preferences persistence
# ---------------------------------------------------------------------------

def test_16_settings_and_notification_preferences_persist(client: TestClient) -> None:
    token, _ = register_and_activate_user(
        client,
        full_name="Settings Tester",
        mobile_number="9876500019",
        email="settings@example.com",
    )

    put_settings = client.put(
        "/settings",
        headers=auth_headers(token),
        json={
            "language": "kn",
            "theme": "dark",
            "session_timeout_minutes": 10,
            "show_wallet_balance": False,
        },
    )
    assert put_settings.status_code == 200
    assert put_settings.json()["language"] == "kn"
    assert put_settings.json()["theme"] == "dark"

    get_settings = client.get("/settings", headers=auth_headers(token))
    assert get_settings.status_code == 200
    assert get_settings.json()["language"] == "kn"
    assert get_settings.json()["session_timeout_minutes"] == 10
    assert get_settings.json()["show_wallet_balance"] is False

    put_notif = client.put(
        "/notifications/preferences",
        headers=auth_headers(token),
        json={
            "promotional_notifications": True,
            "email_notifications": True,
            "payment_sent_alerts": False,
        },
    )
    assert put_notif.status_code == 200
    assert put_notif.json()["promotional_notifications"] is True
    assert put_notif.json()["payment_sent_alerts"] is False

    get_notif = client.get("/notifications/preferences", headers=auth_headers(token))
    assert get_notif.status_code == 200
    assert get_notif.json()["email_notifications"] is True


# ---------------------------------------------------------------------------
# 17. Support ticket ownership
# ---------------------------------------------------------------------------

def test_17_support_tickets_scoped_to_owner(client: TestClient) -> None:
    token_a, _ = register_and_activate_user(
        client,
        full_name="Ticket Owner",
        mobile_number="9876500020",
        email="owner@example.com",
    )
    token_b, _ = register_and_activate_user(
        client,
        full_name="Other User",
        mobile_number="9876500021",
        email="otheruser@example.com",
    )

    created = client.post(
        "/support/tickets",
        headers=auth_headers(token_a),
        json={
            "category": "PAYMENT_ISSUE",
            "description": "Verifying demo receipt timestamp alignment in Stage 9.",
            "related_transaction_id": "VPAY-W2W-1234ABCD",
        },
    )
    assert created.status_code == 201
    ticket_id = created.json()["ticket_id"]

    owner_list = client.get("/support/tickets", headers=auth_headers(token_a)).json()
    assert len(owner_list["tickets"]) == 1
    assert owner_list["tickets"][0]["ticket_id"] == ticket_id

    other_list = client.get("/support/tickets", headers=auth_headers(token_b)).json()
    assert other_list["tickets"] == []


# ---------------------------------------------------------------------------
# 18. Database failure handling & atomic rollback consistency
# ---------------------------------------------------------------------------

def test_18_database_failure_rolls_back_atomically(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    token_a, _ = register_and_activate_user(
        client,
        full_name="Rollback Sender",
        mobile_number="9876500022",
        email="rbsender@example.com",
    )
    token_b, session_b = register_and_activate_user(
        client,
        full_name="Rollback Receiver",
        mobile_number="9876500023",
        email="rbreceiver@example.com",
    )
    bank_a = _link_demo_bank(client, token_a, "Rollback Sender")

    # Seed ₹1,000 in Sender's wallet
    seed = client.post(
        "/payments/bank-to-wallet",
        headers=auth_headers(token_a),
        json={
            "bank_account_id": bank_a,
            "amount_paise": 100000,
            "idempotency_key": "b2w-rollback-seed-0001",
        },
    )
    assert seed.status_code == 201

    # Simulate a database commit failure during Wallet-to-Wallet transfer
    original_commit = Session.commit
    fail_once = {"armed": True}

    def _failing_commit(self: Session) -> None:
        if fail_once["armed"]:
            fail_once["armed"] = False
            raise SQLAlchemyError("Simulated disk/commit I/O failure")
        return original_commit(self)

    monkeypatch.setattr(Session, "commit", _failing_commit)

    failed_transfer = client.post(
        "/payments/wallet-to-wallet",
        headers=auth_headers(token_a),
        json={
            "recipient_user_id": session_b["user"]["id"],
            "amount_paise": 40000,
            "idempotency_key": "w2w-rollback-test-0001",
        },
    )
    assert failed_transfer.status_code == 500

    # Verify rollback preserved BOTH balances and did not leave a partial transaction record
    bal_a = client.get("/wallet/balance", headers=auth_headers(token_a)).json()
    bal_b = client.get("/wallet/balance", headers=auth_headers(token_b)).json()
    assert bal_a["available_balance_paise"] == 100000
    assert bal_b["available_balance_paise"] == 0

    w2w_count = (
        db_session.query(TransactionRecord)
        .filter(TransactionRecord.idempotency_key == "w2w-rollback-test-0001")
        .count()
    )
    assert w2w_count == 0

    # Sanity-check direct wallet balance row stayed intact in DB
    wallet_b = db_session.query(Wallet).filter(Wallet.user_id == session_b["user"]["id"]).one()
    bal_row_b = db_session.query(WalletBalance).filter(WalletBalance.wallet_id == wallet_b.id).one()
    assert bal_row_b.available_balance_paise == 0
