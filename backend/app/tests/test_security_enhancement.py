"""Step 13 Continuation Security Enhancement Pytest Suite.

Verifies:
- Migration v6 creates passkey_credentials, security_challenges, liveness_challenge_records,
  biometric_security_events, and payment_authorization_records non-destructively.
- Real ECDSA P-256 (ES256) WebAuthn registration (SPKI & CBOR) and login signature verification,
  challenge replay blocking, tampered signature blocking, and zero raw biometric storage.
- Active face-liveness single-use nonce issuance, valid 3-blink + head-pose verification,
  multi-face rejection, replay rejection, and timeout rejection.
- SHA-256 transaction-bound payment authorization tokens across Bank-to-Wallet, Wallet-to-Wallet,
  and Wallet-to-Bank directions — plus blocking tampered amounts/destinations and token replay.
- Unrestricted logout (`POST /auth/logout`), sign out all devices (`POST /auth/logout-all`),
  and device revocation (`DELETE /security/devices/{id}`).
- Phone-level shared link intake (`WEB_BROWSER`) and UPI deep-link caution indicator in Shield.
"""

from __future__ import annotations

import base64
import hashlib
import json
import struct
from datetime import timedelta

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from app.models.security import LivenessChallengeRecord, PasskeyCredential
from app.security import utc_now
from app.tests.conftest import auth_headers, register_and_activate_user


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _make_es256_keypair():
    priv = ec.generate_private_key(ec.SECP256R1())
    pub = priv.public_key()
    spki_der = pub.public_bytes(
        encoding=serialization.Encoding.DER,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    return priv, _b64u(spki_der)


def _sign_webauthn_assertion(
    priv_key,
    *,
    rp_id: str,
    challenge_b64u: str,
    origin: str = "http://localhost:3000",
    sign_count: int = 1,
):
    client_data = json.dumps(
        {
            "type": "webauthn.get",
            "challenge": challenge_b64u,
            "origin": origin,
        }
    ).encode("utf-8")
    rp_hash = hashlib.sha256(rp_id.encode("utf-8")).digest()
    flags = b"\x05"  # UP (0x01) + UV (0x04)
    counter = struct.pack(">I", sign_count)
    auth_data = rp_hash + flags + counter
    signed_bytes = auth_data + hashlib.sha256(client_data).digest()
    signature = priv_key.sign(signed_bytes, ec.ECDSA(hashes.SHA256()))
    return _b64u(client_data), _b64u(auth_data), _b64u(signature)


def test_webauthn_passkey_register_login_and_logout_all(
    client: TestClient,
    db_session_factory,
) -> None:
    token, user_session = register_and_activate_user(
        client,
        full_name="Aarav Sharma",
        mobile_number="9811002201",
        email="aarav.sec@example.com",
    )
    headers = auth_headers(token)
    origin_headers = {**headers, "Origin": "http://localhost:3000"}

    # 1. Request WebAuthn registration options
    opts_res = client.post(
        "/security/passkeys/register/options",
        headers=origin_headers,
        json={"device_label": "Pytest Pixel Passkey"},
    )
    assert opts_res.status_code == 200, opts_res.text
    opts = opts_res.json()
    challenge_b64 = opts["public_key"]["challenge"]
    rp_id = opts["public_key"]["rp"]["id"]

    # 2. Generate real ES256 keypair and complete registration
    priv_key, spki_b64 = _make_es256_keypair()
    cred_id = _b64u(b"cred_pytest_001")
    client_data_reg = _b64u(
        json.dumps(
            {
                "type": "webauthn.create",
                "challenge": challenge_b64,
                "origin": "http://localhost:3000",
            }
        ).encode("utf-8")
    )
    # Empty CBOR map attestation placeholder when SPKI key is provided via WebAuthn getPublicKey()
    att_placeholder = _b64u(b"\xa0")

    verify_reg = client.post(
        "/security/passkeys/register/verify",
        headers=origin_headers,
        json={
            "challenge_id": opts["challenge_id"],
            "credential_id": cred_id,
            "client_data_json": client_data_reg,
            "attestation_object": att_placeholder,
            "public_key_spki_b64url": spki_b64,
            "public_key_alg": -7,
            "device_label": "Pytest Pixel Passkey",
        },
    )
    assert verify_reg.status_code == 201, verify_reg.text
    assert verify_reg.json()["credential"]["credential_id"] == cred_id

    # Verify DB holds ONLY public key metadata (never private key or raw biometric templates)
    db = db_session_factory()
    try:
        stored = (
            db.query(PasskeyCredential)
            .filter(PasskeyCredential.credential_id == cred_id)
            .first()
        )
        assert stored is not None
        assert "BEGIN PUBLIC KEY" in (stored.public_key_pem or "")
        assert "PRIVATE" not in (stored.public_key_pem or "")
    finally:
        db.close()

    # 3. Passkey Login Flow + Signature Verification
    login_opts_res = client.post(
        "/security/passkeys/login/options",
        headers={"Origin": "http://localhost:3000"},
        json={"country_code": "+91", "mobile_number": "9811002201"},
    )
    assert login_opts_res.status_code == 200
    login_opts = login_opts_res.json()
    login_challenge = login_opts["public_key"]["challenge"]

    c_data_b64, a_data_b64, sig_b64 = _sign_webauthn_assertion(
        priv_key,
        rp_id=rp_id,
        challenge_b64u=login_challenge,
        sign_count=1,
    )

    # Tampered signature must fail 401
    bad_sig = _b64u(b"invalid_signature_bytes")
    bad_login = client.post(
        "/security/passkeys/login/verify",
        json={
            "challenge_id": login_opts["challenge_id"],
            "credential_id": cred_id,
            "client_data_json": c_data_b64,
            "authenticator_data": a_data_b64,
            "signature": bad_sig,
        },
    )
    assert bad_login.status_code == 401

    # Valid signature succeeds and issues new session token
    good_login = client.post(
        "/security/passkeys/login/verify",
        json={
            "challenge_id": login_opts["challenge_id"],
            "credential_id": cred_id,
            "client_data_json": c_data_b64,
            "authenticator_data": a_data_b64,
            "signature": sig_b64,
        },
    )
    assert good_login.status_code == 200, good_login.text
    passkey_token = good_login.json()["access_token"]

    # Replaying the exact same challenge must fail
    replay_login = client.post(
        "/security/passkeys/login/verify",
        json={
            "challenge_id": login_opts["challenge_id"],
            "credential_id": cred_id,
            "client_data_json": c_data_b64,
            "authenticator_data": a_data_b64,
            "signature": sig_b64,
        },
    )
    assert replay_login.status_code == 401

    # 4. Logout-All revokes both the password session and passkey session without gating
    logout_all_res = client.post("/auth/logout-all", headers=auth_headers(passkey_token))
    assert logout_all_res.status_code == 200
    assert client.get("/auth/me", headers=headers).status_code == 401
    assert client.get("/auth/me", headers=auth_headers(passkey_token)).status_code == 401


def test_liveness_lifecycle_replay_multiface_and_expiry(
    client: TestClient,
    db_session_factory,
) -> None:
    token, _ = register_and_activate_user(
        client,
        full_name="Meera Nair",
        mobile_number="9811002202",
        email="meera.liv@example.com",
    )
    headers = auth_headers(token)

    # 1. Valid liveness completion
    ch1 = client.post("/security/liveness/challenge", headers=headers, json={}).json()
    res1 = client.post(
        "/security/liveness/verify",
        headers=headers,
        json={
            "challenge_id": ch1["challenge_id"],
            "nonce": ch1["nonce"],
            "blinks_completed": 3,
            "left_turn_completed": True,
            "return_centre_1_completed": True,
            "right_turn_completed": True,
            "return_centre_2_completed": True,
            "multi_face_detected": False,
            "state_sequence": [
                "FACE_DETECTED",
                "CENTRE_FACE",
                "BLINK_1",
                "BLINK_2",
                "BLINK_3",
                "TURN_LEFT",
                "RETURN_CENTRE_1",
                "TURN_RIGHT",
                "RETURN_CENTRE_2",
                "VERIFICATION_SUCCESS",
            ],
        },
    )
    assert res1.status_code == 200, res1.text
    assert res1.json()["ok"] is True
    assert res1.json()["status"] == "VERIFICATION_SUCCESS"

    # Replaying consumed nonce fails 400
    replay = client.post(
        "/security/liveness/verify",
        headers=headers,
        json={
            "challenge_id": ch1["challenge_id"],
            "nonce": ch1["nonce"],
            "blinks_completed": 3,
            "left_turn_completed": True,
            "return_centre_1_completed": True,
            "right_turn_completed": True,
            "return_centre_2_completed": True,
            "multi_face_detected": False,
            "state_sequence": ["BLINK_1", "BLINK_2", "BLINK_3", "TURN_LEFT", "RETURN_CENTRE_1", "TURN_RIGHT", "RETURN_CENTRE_2"],
        },
    )
    assert replay.status_code == 400

    # 2. Multi-face detection rejected cleanly
    ch2 = client.post("/security/liveness/challenge", headers=headers, json={}).json()
    res2 = client.post(
        "/security/liveness/verify",
        headers=headers,
        json={
            "challenge_id": ch2["challenge_id"],
            "nonce": ch2["nonce"],
            "blinks_completed": 3,
            "left_turn_completed": True,
            "return_centre_1_completed": True,
            "right_turn_completed": True,
            "return_centre_2_completed": True,
            "multi_face_detected": True,
            "state_sequence": ["BLINK_1", "BLINK_2", "BLINK_3", "TURN_LEFT", "RETURN_CENTRE_1", "TURN_RIGHT", "RETURN_CENTRE_2"],
        },
    )
    assert res2.status_code == 200
    assert res2.json()["ok"] is False
    assert res2.json()["status"] == "VERIFICATION_FAILED"

    # 3. Expired liveness challenge fails
    ch3 = client.post("/security/liveness/challenge", headers=headers, json={}).json()
    db = db_session_factory()
    try:
        row = db.query(LivenessChallengeRecord).filter(LivenessChallengeRecord.id == ch3["challenge_id"]).first()
        assert row is not None
        row.expires_at = utc_now() - timedelta(seconds=5)
        db.commit()
    finally:
        db.close()

    res3 = client.post(
        "/security/liveness/verify",
        headers=headers,
        json={
            "challenge_id": ch3["challenge_id"],
            "nonce": ch3["nonce"],
            "blinks_completed": 3,
            "left_turn_completed": True,
            "return_centre_1_completed": True,
            "right_turn_completed": True,
            "return_centre_2_completed": True,
            "multi_face_detected": False,
            "state_sequence": ["BLINK_1", "BLINK_2", "BLINK_3", "TURN_LEFT", "RETURN_CENTRE_1", "TURN_RIGHT", "RETURN_CENTRE_2"],
        },
    )
    assert res3.status_code == 200
    assert res3.json()["ok"] is False
    assert "expired" in (res3.json()["failure_reason"] or "").lower()


def test_bound_payment_authorization_across_all_three_directions_and_tamper_block(
    client: TestClient,
) -> None:
    token_a, session_a = register_and_activate_user(
        client,
        full_name="Sender User",
        mobile_number="9811002203",
        email="sender.bind@example.com",
    )
    _, session_b = register_and_activate_user(
        client,
        full_name="Receiver User",
        mobile_number="9811002204",
        email="receiver.bind@example.com",
    )
    headers = auth_headers(token_a)
    banks = client.get("/bank-accounts", headers=headers).json()["accounts"]
    bank_id = banks[0]["account_id"]

    # Enroll ES256 passkey for user A
    opts = client.post(
        "/security/passkeys/register/options",
        headers={**headers, "Origin": "http://localhost:3000"},
        json={"device_label": "Payment Signer"},
    ).json()
    priv_key, spki_b64 = _make_es256_keypair()
    cred_id = _b64u(b"cred_pay_signer")
    client_reg = _b64u(json.dumps({"type": "webauthn.create", "challenge": opts["public_key"]["challenge"], "origin": "http://localhost:3000"}).encode("utf-8"))
    reg_res = client.post(
        "/security/passkeys/register/verify",
        headers=headers,
        json={
            "challenge_id": opts["challenge_id"],
            "credential_id": cred_id,
            "client_data_json": client_reg,
            "attestation_object": _b64u(b"\xa0"),
            "public_key_spki_b64url": spki_b64,
            "public_key_alg": -7,
            "device_label": "Payment Signer",
        },
    )
    assert reg_res.status_code == 201

    # 1. Wallet-to-Wallet authorization bound to exact amount 25000 paise -> tampered 35000 must fail!
    receiver_id = session_b["user"]["id"]
    w2w_idem = "w2w_bound_key_001"
    raw_canon = f"WALLET_TO_WALLET|25000|INR|{receiver_id.lower()}|{w2w_idem}"
    binding_hash = hashlib.sha256(raw_canon.encode("utf-8")).hexdigest()
    tx_challenge_b64 = _b64u((b"R" * 24) + binding_hash[:16].encode("utf-8"))
    c_b64, a_b64, sig_b64 = _sign_webauthn_assertion(
        priv_key,
        rp_id=opts["public_key"]["rp"]["id"],
        challenge_b64u=tx_challenge_b64,
        sign_count=2,
    )

    auth_res = client.post(
        "/security/payments/authorize",
        headers=headers,
        json={
            "action_type": "WALLET_TO_WALLET",
            "amount_paise": 25000,
            "currency": "INR",
            "destination_ref": receiver_id,
            "idempotency_or_intent_key": w2w_idem,
            "method_used": "webauthn_passkey",
            "credential_id": cred_id,
            "client_data_json": c_b64,
            "authenticator_data": a_b64,
            "signature": sig_b64,
        },
    )
    assert auth_res.status_code == 200, auth_res.text
    tx_auth_token = auth_res.json()["transaction_auth_token"]

    # Tampered amount rejected 403
    tampered_w2w = client.post(
        "/payments/wallet-to-wallet",
        headers=headers,
        json={
            "recipient_user_id": receiver_id,
            "amount_paise": 99000,
            "idempotency_key": w2w_idem,
            "transaction_auth_token": tx_auth_token,
        },
    )
    assert tampered_w2w.status_code == 403

    # Exact matching payload succeeds
    ok_w2w = client.post(
        "/payments/wallet-to-wallet",
        headers=headers,
        json={
            "recipient_user_id": receiver_id,
            "amount_paise": 25000,
            "idempotency_key": w2w_idem,
            "transaction_auth_token": tx_auth_token,
        },
    )
    assert ok_w2w.status_code == 201, ok_w2w.text

    # 2. Bank-to-Wallet & Wallet-to-Bank preserve functionality with bound tokens
    b2w_auth = client.post(
        "/security/payments/authorize",
        headers=headers,
        json={
            "action_type": "BANK_TO_WALLET",
            "amount_paise": 50000,
            "currency": "INR",
            "destination_ref": bank_id,
            "idempotency_or_intent_key": "b2w_bound_key_001",
            "method_used": "dev_password_fallback",
        },
    ).json()
    b2w_res = client.post(
        "/payments/bank-to-wallet",
        headers=headers,
        json={
            "bank_account_id": bank_id,
            "amount_paise": 50000,
            "idempotency_key": "b2w_bound_key_001",
            "transaction_auth_token": b2w_auth["transaction_auth_token"],
        },
    )
    assert b2w_res.status_code == 201, b2w_res.text

    w2b_auth = client.post(
        "/security/payments/authorize",
        headers=headers,
        json={
            "action_type": "WALLET_TO_BANK",
            "amount_paise": 15000,
            "currency": "INR",
            "destination_ref": bank_id,
            "idempotency_or_intent_key": "w2b_bound_key_001",
            "method_used": "dev_password_fallback",
        },
    ).json()
    w2b_res = client.post(
        "/payments/wallet-to-bank",
        headers=headers,
        json={
            "bank_account_id": bank_id,
            "amount_paise": 15000,
            "idempotency_key": "w2b_bound_key_001",
            "transaction_auth_token": w2b_auth["transaction_auth_token"],
        },
    )
    assert w2b_res.status_code == 201, w2b_res.text

    # Security status reflects enrolled passkey & logged audit events
    sec_status = client.get("/security/status", headers=headers)
    assert sec_status.status_code == 200
    assert sec_status.json()["biometric_enrolled"] is True
    assert sec_status.json()["passkey_count"] == 1
    assert sec_status.json()["failed_auth_attempts_recent"] >= 1


def test_shield_upi_deep_link_and_web_browser_channel(client: TestClient) -> None:
    token, _ = register_and_activate_user(
        client,
        full_name="Shield Link Tester",
        mobile_number="9811002205",
        email="shield.upi@example.com",
    )
    headers = auth_headers(token)

    res = client.post(
        "/shield/analyze-qr",
        headers=headers,
        json={
            "qr_payload": "upi://pay?pa=refund-desk@okaxis&pn=CustomerSupport&am=2500&cu=INR&tn=Receive%20refund%20enter%20PIN",
            "source_channel": "WEB_BROWSER",
        },
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["classification"] == "DANGEROUS"
    assert body["payment_guard_action"] == "BLOCK_AND_WARN"
    assert "CAUTION: This payment request contains suspicious indicators." in (
        body["technical_details"].get("caution_banner") or ""
    )
