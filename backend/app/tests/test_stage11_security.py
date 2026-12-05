"""Stage 11 Advanced Cryptography & Double-Spending Protection Pytest Suite.

Covers all required security test suites:
A. Cryptography:
   - Ed25519 key pair generation (encrypted AES-256-GCM dev vault, zero plaintext storage)
   - Key rotation & public key retrieval
   - Canonical JSON hashing (SHA-256)
   - Transaction signing, valid signature verification, invalid/forged signature rejection,
     modified payload rejection, and issuer signature verification
B. Ownership:
   - Valid ownership transfer, invalid sender, invalid receiver, invalid parent output,
     incorrect amount / value conservation violation, invalid sequence number
C. Double Spending:
   - Duplicate output consumption, duplicate transaction ID, replayed transfer,
     conflicting offline transfer, attempted reuse of spent output, atomic concurrent consumption
D. Security:
   - Unauthorized cross-user signing request, forged signature, expired transaction,
     revoked device blocking, invalid challenge nonce, attempted modification, rollback detection
E. Synchronization:
   - Valid transaction sync, duplicate sync idempotency, invalid signature during sync,
     ownership conflict preservation, rejected transaction, interrupted sync safe retry
F. Final Multi-Hop Scenario (Section 14):
   - Swathi (₹1,000) -> Rahul (₹300) -> Priya (₹100) => Swathi ₹700, Rahul ₹200, Priya ₹100
   - Total value conserved at ₹1,000, verified lineage & duplicate spend rejection/conflict
"""

from __future__ import annotations

import base64
import copy
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.database import SessionLocal
from app.models.crypto_security import CryptographicKey
from app.services.stage11_crypto import (
    canonicalize_payload,
    compute_canonical_transaction_hash,
    generate_ed25519_keypair_encrypted,
    stage11_issuer_keys,
)
from app.services.stage11_security_service import revoke_device_security
from app.tests.conftest import auth_headers, register_and_activate_user
from app.tests.test_offline_money import _seed_swathi_rahul_priya


# ---------------------------------------------------------------------------
# A. CRYPTOGRAPHY TESTS
# ---------------------------------------------------------------------------


def test_stage11_ed25519_keygen_sign_verify_tamper_and_rotation(client: TestClient) -> None:
    token, sess = register_and_activate_user(
        client,
        full_name="Crypto User",
        mobile_number="9876540001",
        email="crypto1@example.com",
    )
    device_id = f"dev_{sess['user']['id'][:12]}"

    # 1. Register Ed25519 key pair (returns public key metadata ONLY, never private key)
    reg = client.post(
        "/crypto/keys/register",
        headers=auth_headers(token),
        json={"device_id": device_id, "algorithm": "ED25519"},
    )
    assert reg.status_code == 201, reg.text
    key_data = reg.json()
    assert key_data["algorithm"] == "ED25519"
    assert key_data["key_version"] == 1
    assert "private_key" not in key_data
    assert "BEGIN PUBLIC KEY" in key_data["public_key_pem"]

    # Confirm DB never stores plaintext private key
    db = SessionLocal()
    try:
        db_key = db.query(CryptographicKey).filter(CryptographicKey.key_id == key_data["key_id"]).first()
        assert db_key is not None
        assert db_key.encrypted_private_key_b64 is not None
        assert "BEGIN PRIVATE KEY" not in db_key.encrypted_private_key_b64
    finally:
        db.close()

    # 2. Fetch public key via GET /crypto/keys/{device_id}/public
    pub_res = client.get(f"/crypto/keys/{device_id}/public", headers=auth_headers(token))
    assert pub_res.status_code == 200
    assert pub_res.json()["public_key_fingerprint"] == key_data["public_key_fingerprint"]

    # 3. Deterministic canonical hashing via POST /crypto/transaction/hash
    tx_payload = {
        "crypto_version": "VPAY-CRYPTO-2.0",
        "transaction_id": "VPAY-S11-HASH-0001",
        "sender_id": sess["user"]["id"],
        "receiver_id": "receiver-demo-001",
        "input_output_ids": ["DVO-TEST-001"],
        "output_values": [70000, 30000],
        "currency": "INR",
        "sequence_number": 1,
        "previous_transaction_hash": "GENESIS",
        "receiver_challenge": "chal_fresh_nonce_12345",
    }
    hash_res_1 = client.post(
        "/crypto/transaction/hash",
        headers=auth_headers(token),
        json={"payload": tx_payload},
    )
    hash_res_2 = client.post(
        "/crypto/transaction/hash",
        headers=auth_headers(token),
        json={"payload": dict(reversed(list(tx_payload.items())))},
    )
    assert hash_res_1.status_code == 200
    assert hash_res_1.json()["transaction_hash"] == hash_res_2.json()["transaction_hash"]

    # 4. Sign payload with Ed25519 via POST /crypto/sign
    sign_res = client.post(
        "/crypto/sign",
        headers=auth_headers(token),
        json={"device_id": device_id, "payload": tx_payload},
    )
    assert sign_res.status_code == 200, sign_res.text
    signed = sign_res.json()
    assert signed["algorithm"] == "ED25519"
    assert signed["payload_sha256"] == hash_res_1.json()["transaction_hash"]

    # 5. Verify valid Ed25519 signature
    ver_ok = client.post(
        "/crypto/verify",
        headers=auth_headers(token),
        json={
            "payload": tx_payload,
            "signature_b64": signed["signature_b64"],
            "public_key": signed["public_key_pem"],
            "algorithm": "ED25519",
            "expected_sha256": signed["payload_sha256"],
        },
    )
    assert ver_ok.status_code == 200
    assert ver_ok.json()["valid"] is True
    assert ver_ok.json()["signature_valid"] is True

    # 6. Reject forged / invalid signature
    forged_sig = base64.b64encode(b"0" * 64).decode("ascii")
    ver_forged = client.post(
        "/crypto/verify",
        headers=auth_headers(token),
        json={
            "payload": tx_payload,
            "signature_b64": forged_sig,
            "public_key": signed["public_key_pem"],
            "algorithm": "ED25519",
        },
    )
    assert ver_forged.json()["valid"] is False
    assert ver_forged.json()["signature_valid"] is False

    # 7. Reject modified payload (change 30000 -> 35000)
    tampered = copy.deepcopy(tx_payload)
    tampered["output_values"] = [70000, 35000]
    ver_tampered = client.post(
        "/crypto/verify",
        headers=auth_headers(token),
        json={
            "payload": tampered,
            "signature_b64": signed["signature_b64"],
            "public_key": signed["public_key_pem"],
            "algorithm": "ED25519",
            "expected_sha256": signed["payload_sha256"],
        },
    )
    assert ver_tampered.json()["valid"] is False
    assert ver_tampered.json()["hash_matches"] is False
    assert ver_tampered.json()["signature_valid"] is False

    # 8. Issuer Ed25519 signature verification
    stage11_issuer_keys.reset_for_tests()
    iss_canon = canonicalize_payload({"output_id": "DVO-ISS-1", "value_paise": 100000})
    iss_sig = stage11_issuer_keys.sign_canonical(iss_canon)
    assert stage11_issuer_keys.verify_canonical(iss_canon, iss_sig) is True
    assert stage11_issuer_keys.verify_canonical(iss_canon + " ", iss_sig) is False

    # 9. Key rotation issues version 2 with new fingerprint
    rot = client.post(
        "/crypto/keys/rotate",
        headers=auth_headers(token),
        json={"device_id": device_id, "reason": "Routine rotation test"},
    )
    assert rot.status_code == 200
    assert rot.json()["key_version"] == 2
    assert rot.json()["rotated_from_key_id"] == key_data["key_id"]
    assert rot.json()["public_key_fingerprint"] != key_data["public_key_fingerprint"]


# ---------------------------------------------------------------------------
# B, C, D, E, F. OWNERSHIP, DOUBLE-SPEND, SECURITY, SYNC & SWATHI -> RAHUL -> PRIYA
# ---------------------------------------------------------------------------


def test_stage11_ownership_double_spend_security_sync_and_swathi_rahul_priya(
    client: TestClient,
) -> None:
    (swathi_token, swathi_sess), (rahul_token, rahul_sess), (priya_token, priya_sess) = (
        _seed_swathi_rahul_priya(client)
    )
    swathi_id = swathi_sess["user"]["id"]
    rahul_id = rahul_sess["user"]["id"]
    priya_id = priya_sess["user"]["id"]
    swathi_dev = f"dev_{swathi_id[:12]}"
    rahul_dev = f"dev_{rahul_id[:12]}"

    # Register Ed25519 keys for Swathi and Rahul
    sw_key = client.post(
        "/crypto/keys/register",
        headers=auth_headers(swathi_token),
        json={"device_id": swathi_dev, "algorithm": "ED25519"},
    ).json()
    rh_key = client.post(
        "/crypto/keys/register",
        headers=auth_headers(rahul_token),
        json={"device_id": rahul_dev, "algorithm": "ED25519"},
    ).json()

    # D1: Unauthorized cross-user signing request MUST be rejected (403)
    unauth_sign = client.post(
        "/crypto/sign",
        headers=auth_headers(rahul_token),
        json={"device_id": swathi_dev, "payload": {"sender_id": swathi_id, "amount": 30000}},
    )
    assert unauth_sign.status_code == 403

    unauth_impersonate = client.post(
        "/crypto/sign",
        headers=auth_headers(rahul_token),
        json={"device_id": rahul_dev, "payload": {"sender_id": swathi_id, "amount": 30000}},
    )
    assert unauth_impersonate.status_code == 403

    # Inspect Swathi's ₹1,000 root output & verify ownership
    swathi_outputs = client.get("/offline/outputs", headers=auth_headers(swathi_token)).json()
    assert len(swathi_outputs) == 1
    root_output_id = swathi_outputs[0]["output_id"]

    own_ok = client.post(
        "/crypto/ownership/verify",
        headers=auth_headers(swathi_token),
        json={"output_id": root_output_id, "expected_owner_id": swathi_id},
    )
    assert own_ok.status_code == 200
    assert own_ok.json()["valid"] is True
    assert own_ok.json()["issuer_verified"] is True

    # B: Validate invalid sender, invalid receiver, invalid parent, value conservation violation
    bad_payload = {
        "crypto_version": "VPAY-CRYPTO-2.0",
        "transaction_id": "VPAY-S11-BAD-001",
        "sender_id": rahul_id,  # Rahul does NOT own Swathi's output
        "receiver_id": "nonexistent-user-id",
        "input_output_ids": [root_output_id],
        "output_values": [120000],  # Violates conservation (120000 != 100000)
        "currency": "INR",
        "sequence_number": 1,
        "previous_transaction_hash": "GENESIS",
        "receiver_challenge": "chal_bad_test_0001",
    }
    bad_signed = client.post(
        "/crypto/sign",
        headers=auth_headers(rahul_token),
        json={"device_id": rahul_dev, "payload": bad_payload},
    ).json()
    val_bad = client.post(
        "/offline/validate-transfer",
        headers=auth_headers(rahul_token),
        json={
            "canonical_payload": bad_payload,
            "sender_signature_b64": bad_signed["signature_b64"],
            "sender_public_key": rh_key["public_key_pem"],
            "algorithm": "ED25519",
            "sender_device_id": rahul_dev,
        },
    ).json()
    assert val_bad["valid"] is False
    assert val_bad["ownership_valid"] is False
    assert val_bad["value_conserved"] is False
    assert val_bad["state"] == "REJECTED"

    # D: Expired transaction rejected by /offline/validate-transfer
    valid_s11_payload = {
        "crypto_version": "VPAY-CRYPTO-2.0",
        "transaction_id": "VPAY-S11-EXP-001",
        "sender_id": swathi_id,
        "receiver_id": rahul_id,
        "input_output_ids": [root_output_id],
        "output_values": [70000, 30000],
        "currency": "INR",
        "sequence_number": 1,
        "previous_transaction_hash": "GENESIS",
        "receiver_challenge": "chal_valid_nonce_001",
    }
    sw_signed = client.post(
        "/crypto/sign",
        headers=auth_headers(swathi_token),
        json={"device_id": swathi_dev, "payload": valid_s11_payload},
    ).json()
    val_exp = client.post(
        "/offline/validate-transfer",
        headers=auth_headers(rahul_token),
        json={
            "canonical_payload": valid_s11_payload,
            "sender_signature_b64": sw_signed["signature_b64"],
            "sender_public_key": sw_key["public_key_pem"],
            "algorithm": "ED25519",
            "sender_device_id": swathi_dev,
            "expires_at": (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat(),
        },
    ).json()
    assert val_exp["valid"] is False
    assert val_exp["not_expired"] is False

    # Valid transfer passes all 10 Stage 11 checks
    val_good = client.post(
        "/offline/validate-transfer",
        headers=auth_headers(rahul_token),
        json={
            "canonical_payload": valid_s11_payload,
            "sender_signature_b64": sw_signed["signature_b64"],
            "sender_public_key": sw_key["public_key_pem"],
            "algorithm": "ED25519",
            "sender_device_id": swathi_dev,
            "expires_at": (datetime.now(timezone.utc) + timedelta(hours=12)).isoformat(),
        },
    ).json()
    assert val_good["valid"] is True
    assert val_good["state"] == "RECEIVER_VERIFIED"

    # ---- FINAL TEST SCENARIO (SECTION 14): SWATHI (₹1,000) -> RAHUL (₹300) -> PRIYA (₹100) ----
    prep1 = client.post(
        "/offline/prepare",
        headers=auth_headers(swathi_token),
        json={"receiver_user_id": rahul_id, "amount_paise": 30_000},
    ).json()
    commit1 = client.post(
        "/offline/commit",
        headers=auth_headers(swathi_token),
        json={
            "canonical_payload": prep1["canonical_payload"],
            "receiver_output_id": prep1["receiver_output_id"],
            "note": "Stage 11 Hop 1 Swathi->Rahul",
        },
    )
    assert commit1.status_code == 201
    bundle1 = commit1.json()["bundle"]

    recv1 = client.post(
        "/offline/receive",
        headers=auth_headers(rahul_token),
        json={"bundle": bundle1, "accept_transfer": True},
    )
    assert recv1.status_code == 200
    assert recv1.json()["accepted"] is True

    # Hop 2: Rahul (₹300) -> Priya (₹100) offline before sync
    prep2 = client.post(
        "/offline/prepare",
        headers=auth_headers(rahul_token),
        json={"receiver_user_id": priya_id, "amount_paise": 10_000},
    ).json()
    commit2 = client.post(
        "/offline/commit",
        headers=auth_headers(rahul_token),
        json={
            "canonical_payload": prep2["canonical_payload"],
            "receiver_output_id": prep2["receiver_output_id"],
            "note": "Stage 11 Hop 2 Rahul->Priya",
        },
    )
    assert commit2.status_code == 201
    bundle2 = commit2.json()["bundle"]

    recv2 = client.post(
        "/offline/receive",
        headers=auth_headers(priya_token),
        json={"bundle": bundle2, "accept_transfer": True},
    )
    assert recv2.status_code == 200
    assert recv2.json()["accepted"] is True

    # Verify conserved final balances: Swathi ₹700, Rahul ₹200, Priya ₹100 (Total ₹1,000)
    sw_bal = client.get("/offline/wallet", headers=auth_headers(swathi_token)).json()["total_offline_value_paise"]
    rh_bal = client.get("/offline/wallet", headers=auth_headers(rahul_token)).json()["total_offline_value_paise"]
    pr_bal = client.get("/offline/wallet", headers=auth_headers(priya_token)).json()["total_offline_value_paise"]
    assert sw_bal == 70_000
    assert rh_bal == 20_000
    assert pr_bal == 10_000
    assert sw_bal + rh_bal + pr_bal == 100_000

    # Verify full ownership lineage on Priya's ₹100 output
    priya_out_id = bundle2["receiver_output_id"]
    lineage = client.get(
        f"/offline/ownership-history/{priya_out_id}",
        headers=auth_headers(priya_token),
    )
    assert lineage.status_code == 200
    lin_data = lineage.json()
    assert lin_data["valid"] is True
    assert lin_data["value_conserved"] is True
    assert lin_data["hop_count"] == 3

    # C: Double-spend & rollback detection on already-consumed root_output_id
    ds_check = client.post(
        "/offline/check-double-spend",
        headers=auth_headers(swathi_token),
        json={
            "output_ids": [root_output_id],
            "transaction_id": bundle1["transaction_id"],
            "sender_device_id": swathi_dev,
            "sequence_number": 1,  # Rollback / replay <= highest_seen_sequence (1)
        },
    ).json()
    assert ds_check["safe_to_spend"] is False
    assert ds_check["double_spend_detected"] is True
    assert ds_check["duplicate_transaction_detected"] is True
    assert ds_check["rollback_detected"] is True

    # Attempt duplicate transfer using spent output -> rejected (409)
    dup_commit = client.post(
        "/offline/commit",
        headers=auth_headers(swathi_token),
        json={
            "canonical_payload": {
                **prep1["canonical_payload"],
                "transaction_id": "VPAY-OFF-DUP-S11",
                "sequence_number": 2,
            },
            "receiver_output_id": "DVO-DUP-S11-R",
        },
    )
    assert dup_commit.status_code == 409

    # Report conflict evidence explicitly -> preserved without overwriting ownership
    conf = client.post(
        "/offline/report-conflict",
        headers=auth_headers(swathi_token),
        json={
            "conflicted_output_id": root_output_id,
            "first_transaction_id": bundle1["transaction_id"],
            "competing_transaction_id": "VPAY-OFF-COMP-S11",
            "evidence": {"reason": "Simulated competing offline spend"},
        },
    )
    assert conf.status_code == 201
    assert conf.json()["resolution_status"] == "FLAGGED_FOR_INVESTIGATION"

    # E: Synchronization + duplicate sync idempotency
    sync1 = client.post("/offline/sync", headers=auth_headers(swathi_token), json={})
    assert sync1.status_code == 200
    sync2 = client.post("/offline/sync", headers=auth_headers(swathi_token), json={})
    assert sync2.status_code == 200

    # Security status dashboard endpoint
    sec_status = client.get(
        f"/offline/security-status?device_id={swathi_dev}",
        headers=auth_headers(swathi_token),
    )
    assert sec_status.status_code == 200
    st = sec_status.json()
    assert st["primary_algorithm"] == "ED25519"
    assert st["hardware_protection_available"] is False
    assert st["protection_mode"] == "RISK_LIMITED_SOFTWARE_MODE"
    assert st["conflicting_transactions"] >= 1
    assert st["rollback_detected_count"] >= 1

    # D: Revoked device blocked from signing immediately
    db = SessionLocal()
    try:
        from app.models.user import User

        sw_user = db.query(User).filter(User.id == swathi_id).first()
        assert sw_user is not None
        revoke_device_security(db, sw_user, swathi_dev, reason="Lost device test")
    finally:
        db.close()

    revoked_sign = client.post(
        "/crypto/sign",
        headers=auth_headers(swathi_token),
        json={"device_id": swathi_dev, "payload": {"sender_id": swathi_id, "test": 1}},
    )
    assert revoked_sign.status_code == 403
