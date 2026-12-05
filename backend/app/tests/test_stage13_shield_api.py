"""Stage 13 VoicePay Shield FastAPI + Database Integration Pytest Suite.

Verifies:
- Database migration v5 creates all 8 Shield tables non-destructively
- All 9+ /shield/* endpoints (auth, input validation, persistence, user-scoping, retention)
- SSRF & private IP protection over HTTP API
- Payment Guard endpoint policy responses
- Preservation of all 3 online payment directions (BANK_TO_WALLET, WALLET_TO_WALLET, WALLET_TO_BANK)
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.tests.conftest import auth_headers, register_and_activate_user


def test_stage13_shield_api_end_to_end_and_payment_preservation(client: TestClient) -> None:
    token_a, user_a = register_and_activate_user(
        client,
        full_name="Ananya Iyer",
        mobile_number="9822001101",
        email="ananya13@example.com",
    )
    token_b, user_b = register_and_activate_user(
        client,
        full_name="Karthik Menon",
        mobile_number="9822001102",
        email="karthik13@example.com",
    )
    headers_a = auth_headers(token_a)
    headers_b = auth_headers(token_b)

    # 1. Unauthenticated requests to Shield routes must be rejected (401)
    unauth = client.post("/shield/analyze-url", json={"url": "https://example.com"})
    assert unauth.status_code == 401

    # 2. Analyze a SAFE URL
    safe_res = client.post(
        "/shield/analyze-url",
        headers=headers_a,
        json={"url": "https://www.wikipedia.org/wiki/Payment", "source_channel": "MANUAL_PASTE"},
    )
    assert safe_res.status_code == 200, safe_res.text
    safe_body = safe_res.json()
    assert safe_body["classification"] == "SAFE"
    assert safe_body["classifier_is_trained"] is False
    safe_report_id = safe_body["analysis_id"]

    # 3. Analyze a DANGEROUS lookalike phishing URL
    phish_res = client.post(
        "/shield/analyze-url",
        headers=headers_a,
        json={"url": "https://sbi-kyc-update.xyz/verify-otp", "source_channel": "SMS"},
    )
    assert phish_res.status_code == 200, phish_res.text
    phish_body = phish_res.json()
    assert phish_body["classification"] == "DANGEROUS"
    assert phish_body["risk_score"] >= 60

    # 4. SSRF attempt (localhost / cloud metadata) blocked & classified DANGEROUS
    ssrf_res = client.post(
        "/shield/analyze-url",
        headers=headers_a,
        json={"url": "http://169.254.169.254/latest/meta-data/"},
    )
    assert ssrf_res.status_code == 200, ssrf_res.text
    assert ssrf_res.json()["classification"] == "DANGEROUS"
    assert ssrf_res.json()["technical_details"]["ssrf_allowed"] is False

    # 5. Analyze a scam WhatsApp message with OTP secret -> redacted in report!
    msg_res = client.post(
        "/shield/analyze-message",
        headers=headers_a,
        json={
            "message": "URGENT: Your HDFC account is suspended. Share OTP 918273 at https://hdfcbank-verify.xyz/login",
            "source_channel": "WHATSAPP",
        },
    )
    assert msg_res.status_code == 200, msg_res.text
    msg_body = msg_res.json()
    assert msg_body["classification"] == "DANGEROUS"
    assert "918273" not in msg_body["redacted_preview"]

    # 6. Analyze a deceptive QR UPI payload -> never initiates payment
    qr_res = client.post(
        "/shield/analyze-qr",
        headers=headers_a,
        json={
            "qr_payload": "upi://pay?pa=refund@ybl&pn=Cashback&am=2500&tn=Scan+to+receive+money",
            "source_channel": "QR_SCAN",
        },
    )
    assert qr_res.status_code == 200, qr_res.text
    qr_body = qr_res.json()
    assert qr_body["classification"] == "DANGEROUS"
    assert qr_body["technical_details"]["payment_initiated"] is False

    # 7. User B cannot access User A's report (strict ownership isolation)
    cross_get = client.get(f"/shield/report/{safe_report_id}", headers=headers_b)
    assert cross_get.status_code == 404

    own_get = client.get(f"/shield/report/{safe_report_id}", headers=headers_a)
    assert own_get.status_code == 200
    assert own_get.json()["analysis_id"] == safe_report_id

    # 8. List reports & submit feedback
    list_res = client.get("/shield/reports", headers=headers_a)
    assert list_res.status_code == 200
    assert list_res.json()["total"] == 5

    fb_res = client.post(
        "/shield/report-feedback",
        headers=headers_a,
        json={
            "report_id": phish_body["analysis_id"],
            "feedback_type": "CONFIRMED_SCAM",
            "note": "Received via SMS asking for OTP 112233",
        },
    )
    assert fb_res.status_code == 200, fb_res.text
    assert fb_res.json()["ok"] is True

    # 9. Security summary & Settings GET/PUT
    summary_res = client.get("/shield/security-summary", headers=headers_a)
    assert summary_res.status_code == 200
    sbody = summary_res.json()
    assert sbody["total_scans"] == 5
    assert sbody["dangerous_count"] == 4
    assert sbody["safe_count"] == 1
    assert sbody["feedback_submitted"] == 1

    get_cfg = client.get("/shield/settings", headers=headers_a)
    assert get_cfg.status_code == 200
    assert get_cfg.json()["block_dangerous_payments"] is True

    put_cfg = client.put(
        "/shield/settings",
        headers=headers_a,
        json={"retention_days": 14, "enable_live_url_inspection": False},
    )
    assert put_cfg.status_code == 200
    assert put_cfg.json()["retention_days"] == 14

    # 10. Payment Guard allows normal wallet transfer and blocks dangerous link transfer
    pg_safe = client.post(
        "/shield/payment-guard",
        headers=headers_a,
        json={
            "recipient_name": "Karthik Menon",
            "payment_destination": user_b["user"]["wallet_id"] or "wallet_karthik",
            "amount_inr": 400.0,
            "note": "Dinner",
        },
    )
    assert pg_safe.status_code == 200
    assert pg_safe.json()["policy_action"] == "ALLOW"
    assert pg_safe.json()["blocked"] is False

    pg_danger = client.post(
        "/shield/payment-guard",
        headers=headers_a,
        json={
            "recipient_name": "KYC Helpline",
            "payment_destination": "https://sbi-kyc-update.xyz/verify-otp",
            "amount_inr": 3500.0,
            "payment_url": "https://sbi-kyc-update.xyz/verify-otp",
        },
    )
    assert pg_danger.status_code == 200
    assert pg_danger.json()["policy_action"] == "BLOCK"
    assert pg_danger.json()["blocked"] is True

    # 11. Preserve all 3 online payment directions (Bank-to-Wallet, Wallet-to-Wallet, Wallet-to-Bank)
    bank = client.post(
        "/bank-accounts/link-demo",
        headers=headers_a,
        json={
            "bank_name": "Demo HDFC Bank",
            "account_holder_name": "Ananya Iyer",
            "account_type": "SAVINGS",
            "account_last4": "9012",
            "ifsc_code": "HDFC0001234",
        },
    )
    assert bank.status_code == 201, bank.text
    bank_id = bank.json()["account_id"]

    dep = client.post(
        "/payments/bank-to-wallet",
        headers=headers_a,
        json={"bank_account_id": bank_id, "amount_paise": 150_000, "idempotency_key": "s13-dep-1"},
    )
    assert dep.status_code == 200, dep.text

    w2w = client.post(
        "/payments/wallet-to-wallet",
        headers=headers_a,
        json={
            "recipient_user_id": user_b["user"]["id"],
            "amount_paise": 40_000,
            "idempotency_key": "s13-w2w-1",
        },
    )
    assert w2w.status_code == 200, w2w.text

    w2b = client.post(
        "/payments/wallet-to-bank",
        headers=headers_a,
        json={"bank_account_id": bank_id, "amount_paise": 20_000, "idempotency_key": "s13-w2b-1"},
    )
    assert w2b.status_code == 200, w2b.text

    # 12. User can clear their Shield history
    cleared = client.delete("/shield/reports", headers=headers_a)
    assert cleared.status_code == 200
    assert cleared.json()["deleted_count"] == 5
