"""Stage 13 VoicePay Shield Pure-Python Unit Test Suite (unittest — zero third-party deps).

Can be executed directly anywhere Python 3.11+ is installed:
    PYTHONPATH=backend python3 -m unittest backend/app/tests/test_stage13_shield_engine.py -v

Covers:
1. URL normalization
2. Suspicious domain & TLD detection
3. Lookalike domain & Levenshtein distance detection + homograph/punycode detection
4. Shortened URL identification
5. Multi-signal message classification (and single-keyword non-false-positive guardrail)
6. OTP and PIN request detection
7. Fake urgency & account suspension detection
8. QR URL & UPI extraction (never initiates payment)
9. SAFE, SUSPICIOUS, and DANGEROUS classification
10. UNKNOWN classification when evidence is insufficient
11. SSRF protection (localhost, cloud metadata, unsafe schemes)
12. Private IP blocking (IPv4/IPv6/CGNAT/integer-encoded IP)
13. Redirect-chain validation blocking redirect-to-localhost/private IP
14. Secret/OTP/PIN/key redaction before storage
15. Honest ML classifier status (never claims untrained model is trained)
16. Payment Guard normal wallet transfer allowance vs dangerous blocking
"""

from __future__ import annotations

import unittest

from app.shield.domain_analyzer import analyze_domain, levenshtein_distance
from app.shield.feature_extractor import extract_url_features
from app.shield.message_analyzer import analyze_message_text
from app.shield.ml_classifier import ShieldFraudClassifier
from app.shield.models import QrPayloadType, RiskClassification, redact_sensitive_text
from app.shield.qr_analyzer import analyze_qr_payload
from app.shield.risk_engine import VoicePayRiskEngine
from app.shield.url_analyzer import (
    inspect_redirect_chain_safely,
    is_ip_blocked_for_ssrf,
    normalize_url,
    validate_url_ssrf,
)


class TestStage13ShieldEngine(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = VoicePayRiskEngine()

    def test_01_url_normalization(self) -> None:
        norm, valid, err = normalize_url("  HTTPS://SBI.CO.IN:443//portal/home  ")
        self.assertTrue(valid, err)
        self.assertEqual(norm, "https://sbi.co.in/portal/home")

        norm_bare, valid_bare, _ = normalize_url("example.org/docs")
        self.assertTrue(valid_bare)
        self.assertEqual(norm_bare, "https://example.org/docs")

        _, invalid_empty, _ = normalize_url("   ")
        self.assertFalse(invalid_empty)

    def test_02_suspicious_domain_and_tld_detection(self) -> None:
        dom = analyze_domain("secure.login.account.bank-verify-now.xyz")
        self.assertTrue(dom.is_suspicious_tld)
        self.assertGreaterEqual(dom.subdomain_depth, 3)

        res = self.engine.evaluate_url("http://secure.login.account.verify-kyc-now.xyz:8080/otp-login")
        self.assertEqual(res.classification, RiskClassification.DANGEROUS)
        self.assertGreaterEqual(res.risk_score, 60)

    def test_03_lookalike_domain_and_homograph_detection(self) -> None:
        self.assertEqual(levenshtein_distance("paypa1", "paypal"), 1)
        dom = analyze_domain("paypa1.com")
        self.assertEqual(dom.lookalike_brand, "PayPal")
        self.assertEqual(dom.levenshtein_distance, 1)

        # Lookalike SBI domain with phishing path
        res = self.engine.evaluate_url("https://sbi-kyc-update.xyz/verify-otp")
        self.assertEqual(res.classification, RiskClassification.DANGEROUS)
        codes = {i.code for i in res.indicators}
        self.assertIn("LOOKALIKE_BRAND_DOMAIN", codes)

        # Cyrillic homograph domain (`pаypal.com` with Cyrillic а U+0430)
        homograph = analyze_domain("p\u0430ypal.com")
        self.assertTrue(homograph.has_homograph)
        self.assertEqual(homograph.lookalike_brand, "PayPal")

    def test_04_shortened_url_identification(self) -> None:
        res = self.engine.evaluate_url("https://bit.ly/3xFakeOffer")
        codes = {i.code for i in res.indicators}
        self.assertIn("SHORTENED_URL", codes)
        self.assertEqual(res.classification, RiskClassification.SUSPICIOUS)

    def test_05_message_classification_no_single_keyword_false_positive(self) -> None:
        # Benign message mentioning a single keyword like "bank" or "urgent" must NOT be flagged as fraudulent
        benign = self.engine.evaluate_message(
            "Hey, I am going to the bank after lunch to pick up my passbook."
        )
        self.assertEqual(benign.classification, RiskClassification.SAFE)
        self.assertEqual(benign.risk_score, 0)

        benign_urgent = self.engine.evaluate_message(
            "Nothing urgent, let us meet for dinner at 8 PM tonight."
        )
        self.assertEqual(benign_urgent.classification, RiskClassification.SAFE)

    def test_06_otp_and_pin_request_detection(self) -> None:
        msg = "Dear customer, share your OTP 482910 and UPI PIN immediately to receive ₹5,000 refund."
        res = self.engine.evaluate_message(msg, source_channel="WHATSAPP")
        self.assertEqual(res.classification, RiskClassification.DANGEROUS)
        codes = {i.code for i in res.indicators}
        self.assertIn("OTP_OR_PIN_REQUEST", codes)
        # Ensure OTP digits were redacted in preview
        self.assertNotIn("482910", res.redacted_preview)

    def test_07_fake_urgency_and_suspension_detection(self) -> None:
        msg = (
            "FINAL NOTICE: Your SBI bank account will be suspended within 15 minutes. "
            "Update KYC immediately at https://sbi-kyc-alert.xyz/login"
        )
        res = self.engine.evaluate_message(msg, source_channel="SMS")
        self.assertEqual(res.classification, RiskClassification.DANGEROUS)
        codes = {i.code for i in res.indicators}
        self.assertIn("ACCOUNT_SUSPENSION_THREAT", codes)
        self.assertIn("LOOKALIKE_BRAND_DOMAIN", codes)

    def test_08_qr_url_and_upi_extraction_never_initiates_payment(self) -> None:
        # Legitimate UPI QR
        upi_clean = self.engine.evaluate_qr("upi://pay?pa=merchant@okaxis&pn=FreshMart&am=250&cu=INR")
        self.assertEqual(upi_clean.technical_details["qr_payload_type"], QrPayloadType.UPI_PAYMENT_ADDRESS.value)
        self.assertFalse(upi_clean.technical_details["payment_initiated"])
        self.assertTrue(upi_clean.technical_details["requires_explicit_user_confirmation"])
        self.assertEqual(upi_clean.classification, RiskClassification.SAFE)

        # Scam UPI QR claiming "Receive Refund"
        upi_scam = self.engine.evaluate_qr(
            "upi://pay?pa=scammer@ybl&pn=RefundDesk&am=4999&tn=Scan+to+receive+money+refund"
        )
        self.assertEqual(upi_scam.classification, RiskClassification.DANGEROUS)
        self.assertFalse(upi_scam.technical_details["payment_initiated"])

        # Malicious URL QR
        qr_url = self.engine.evaluate_qr("https://hdfcbank-kyc-verify.top/claim-reward")
        self.assertEqual(qr_url.classification, RiskClassification.DANGEROUS)
        self.assertEqual(qr_url.technical_details["qr_payload_type"], QrPayloadType.NORMAL_URL.value)

    def test_09_safe_and_dangerous_classification(self) -> None:
        safe_url = self.engine.evaluate_url("https://www.wikipedia.org/wiki/India")
        self.assertEqual(safe_url.classification, RiskClassification.SAFE)
        self.assertLess(safe_url.risk_score, 20)
        self.assertNotIn("guaranteed safe", safe_url.recommended_action.lower())

        dangerous_scheme = self.engine.evaluate_url("javascript:alert(1)")
        self.assertEqual(dangerous_scheme.classification, RiskClassification.DANGEROUS)

    def test_10_unknown_classification_when_evidence_insufficient(self) -> None:
        invalid_url = self.engine.evaluate_url("not a valid url")
        self.assertEqual(invalid_url.classification, RiskClassification.UNKNOWN)

        short_msg = self.engine.evaluate_message("ok")
        self.assertEqual(short_msg.classification, RiskClassification.UNKNOWN)

    def test_11_ssrf_protection_and_private_ip_blocking(self) -> None:
        blocked_targets = [
            "http://127.0.0.1:8000/admin",
            "http://localhost/secret",
            "http://169.254.169.254/latest/meta-data/",
            "http://metadata.google.internal/computeMetadata/v1/",
            "http://10.0.0.15/internal",
            "http://172.16.4.10/db",
            "http://192.168.1.1/router",
            "http://[::1]/",
            "http://2130706433/",  # 127.0.0.1 as integer
            "file:///etc/passwd",
        ]
        for target in blocked_targets:
            ssrf = validate_url_ssrf(target, resolve_dns=False)
            self.assertFalse(ssrf.allowed, f"Expected SSRF block for {target}")

        # Verify IPv4-mapped IPv6 loopback & CGNAT blocked directly
        self.assertTrue(is_ip_blocked_for_ssrf("::ffff:127.0.0.1")[0])
        self.assertTrue(is_ip_blocked_for_ssrf("100.64.0.1")[0])
        # Public IP is allowed by IP range check
        self.assertFalse(is_ip_blocked_for_ssrf("93.184.216.34")[0])

    def test_12_redirect_chain_blocks_redirect_to_localhost(self) -> None:
        def fake_resolver(host: str):
            if host == "public.example":
                return ["93.184.216.34"]
            return ["127.0.0.1"]

        def fake_fetcher(url: str, ip: str, timeout: float):
            return 302, "http://169.254.169.254/latest/meta-data/", True

        hops, final_url, _, err = inspect_redirect_chain_safely(
            "https://public.example/start",
            resolver=fake_resolver,
            fetcher=fake_fetcher,
        )
        self.assertTrue(any(h.blocked for h in hops))
        self.assertIn("169.254.169.254", final_url or "")
        self.assertIsNotNone(err)

        res = self.engine.evaluate_url(
            "https://public.example/start",
            allow_live_fetch=True,
            resolver=fake_resolver,
            fetcher=fake_fetcher,
        )
        self.assertEqual(res.classification, RiskClassification.DANGEROUS)
        self.assertIn("REDIRECT_TO_BLOCKED_TARGET", {i.code for i in res.indicators})

    def test_13_secret_redaction_and_honest_classifier(self) -> None:
        raw = "My OTP is 654321 and password: MySecret@99 and card 4111 2222 3333 4444"
        redacted, count = redact_sensitive_text(raw)
        self.assertGreaterEqual(count, 3)
        self.assertNotIn("654321", redacted)
        self.assertNotIn("MySecret@99", redacted)
        self.assertNotIn("4111 2222 3333 4444", redacted)

        clf = ShieldFraudClassifier()
        self.assertFalse(clf.is_trained)
        pred = clf.predict_url(extract_url_features("https://example.com"))
        self.assertFalse(pred.is_trained)
        self.assertEqual(pred.classifier_mode, "RULE_BASED_HEURISTIC")
        self.assertIsNone(pred.ml_positive_score)

    def test_14_payment_guard_allows_normal_transfer_and_blocks_dangerous(self) -> None:
        # Normal wallet transfer with no external URL must NOT be blocked
        clean_guard = self.engine.evaluate_payment_guard(
            recipient_name="Rahul Sharma",
            payment_destination="vp_wallet_rahul",
            amount_inr=500.0,
            note="Lunch split",
        )
        self.assertEqual(clean_guard["policy_action"], "ALLOW")
        self.assertFalse(clean_guard["blocked"])
        self.assertEqual(clean_guard["analysis"]["classification"], "SAFE")

        # Dangerous payment request with phishing URL & OTP scam message is blocked by default
        risky_guard = self.engine.evaluate_payment_guard(
            recipient_name="KYC Helpline",
            payment_destination="https://sbi-kyc-update.xyz/verify-otp",
            amount_inr=4500.0,
            note="Urgent KYC unblock",
            payment_url="https://sbi-kyc-update.xyz/verify-otp",
            source_message="Share your OTP and pay immediately to avoid account suspension.",
        )
        self.assertEqual(risky_guard["policy_action"], "BLOCK")
        self.assertTrue(risky_guard["blocked"])
        self.assertEqual(risky_guard["analysis"]["classification"], "DANGEROUS")


if __name__ == "__main__":
    unittest.main()
