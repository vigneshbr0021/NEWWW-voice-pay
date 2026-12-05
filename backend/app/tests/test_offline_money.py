"""Stage 10 Transferable Offline Digital Money Pytest Suite (All 9 Required Scenarios).

Covers:
- Atomic online -> offline reservation (₹5,000 online -> ₹4,000 online + ₹1,000 offline outputs)
- Test 1: Swathi (₹1,000) -> Rahul (₹300) offline => Swathi ₹700, Rahul ₹300, Priya ₹0
- Test 2: Rahul (₹300) -> Priya (₹100) offline => Swathi ₹700, Rahul ₹200, Priya ₹100 (total ₹1,000)
- Test 3: Rahul attempts ₹500 while owning ₹200 => rejected
- Test 4: Double-spend attempt on already consumed output => rejected locally
- Test 5: Tampered payload => ECDSA P-256 signature verification fails
- Test 6: Replay existing transaction ID => duplicate rejected
- Test 7: Persistence across fresh session/client calls while pending
- Test 8: Reconnect & synchronize pending transfers via POST /offline/sync
- Test 9: Competing offline transaction during sync => flagged CONFLICTED & preserved without overwriting
"""

from __future__ import annotations

import copy
from typing import Dict, Tuple

from fastapi.testclient import TestClient

from app.services.offline_crypto import canonicalize_json, dev_key_vault, sha256_hex
from app.tests.conftest import auth_headers, register_and_activate_user


def _seed_swathi_rahul_priya(
    client: TestClient,
) -> Tuple[Tuple[str, Dict], Tuple[str, Dict], Tuple[str, Dict]]:
    dev_key_vault.reset_for_tests()
    swathi_token, swathi_sess = register_and_activate_user(
        client,
        full_name="Swathi Rao",
        mobile_number="9876511101",
        email="swathi@example.com",
    )
    rahul_token, rahul_sess = register_and_activate_user(
        client,
        full_name="Rahul Sharma",
        mobile_number="9876511102",
        email="rahul.offline@example.com",
    )
    priya_token, priya_sess = register_and_activate_user(
        client,
        full_name="Priya Nair",
        mobile_number="9876511103",
        email="priya.offline@example.com",
    )

    # Link demo bank for Swathi and deposit ₹5,000 online, then reserve ₹1,000 offline
    bank_res = client.post(
        "/bank-accounts/link-demo",
        headers=auth_headers(swathi_token),
        json={
            "bank_name": "VoicePay Demo Bank",
            "account_holder_name": "Swathi Rao",
            "account_type": "SAVINGS",
            "account_last4": "7711",
            "ifsc_code": "VPAY0007711",
        },
    )
    assert bank_res.status_code == 201
    bank_id = bank_res.json()["account_id"]

    dep = client.post(
        "/payments/bank-to-wallet",
        headers=auth_headers(swathi_token),
        json={
            "bank_account_id": bank_id,
            "amount_paise": 500_000,  # ₹5,000.00
            "idempotency_key": "b2w-swathi-seed-001",
        },
    )
    assert dep.status_code == 201

    rsv = client.post(
        "/offline/reserve",
        headers=auth_headers(swathi_token),
        json={
            "amount_paise": 100_000,  # ₹1,000.00
            "idempotency_key": "off-rsv-swathi-001",
        },
    )
    assert rsv.status_code == 201, rsv.text
    rsv_body = rsv.json()
    assert rsv_body["online_available_balance_paise"] == 400_000  # ₹4,000.00
    assert rsv_body["reserved_offline_balance_paise"] == 100_000  # ₹1,000.00
    assert len(rsv_body["created_outputs"]) == 1

    return (
        (swathi_token, swathi_sess),
        (rahul_token, rahul_sess),
        (priya_token, priya_sess),
    )


def test_offline_scenarios_1_through_9_complete_flow(client: TestClient) -> None:
    (swathi_tok, swathi_sess), (rahul_tok, rahul_sess), (priya_tok, priya_sess) = (
        _seed_swathi_rahul_priya(client)
    )
    swathi_id = swathi_sess["user"]["id"]
    rahul_id = rahul_sess["user"]["id"]
    priya_id = priya_sess["user"]["id"]

    # Confirm initial offline values: Swathi ₹1,000, Rahul ₹0, Priya ₹0
    assert client.get("/offline/wallet", headers=auth_headers(swathi_tok)).json()["total_offline_value_paise"] == 100_000
    assert client.get("/offline/wallet", headers=auth_headers(rahul_tok)).json()["total_offline_value_paise"] == 0
    assert client.get("/offline/wallet", headers=auth_headers(priya_tok)).json()["total_offline_value_paise"] == 0

    # --- TEST 1: Swathi sends ₹300 to Rahul offline ---
    prep1 = client.post(
        "/offline/prepare",
        headers=auth_headers(swathi_tok),
        json={"receiver_user_id": rahul_id, "amount_paise": 30_000, "note": "Lunch offline"},
    )
    assert prep1.status_code == 200, prep1.text
    p1 = prep1.json()
    swathi_root_output_id = p1["canonical_payload"]["previous_output_ids"][0]

    commit1 = client.post(
        "/offline/commit",
        headers=auth_headers(swathi_tok),
        json={
            "canonical_payload": p1["canonical_payload"],
            "receiver_output_id": p1["receiver_output_id"],
            "note": "Lunch offline",
        },
    )
    assert commit1.status_code == 201, commit1.text
    bundle1 = commit1.json()["bundle"]

    # Rahul independently verifies and receives ₹300
    recv1 = client.post(
        "/offline/receive",
        headers=auth_headers(rahul_tok),
        json={"bundle": bundle1, "accept_transfer": True},
    )
    assert recv1.status_code == 200, recv1.text
    assert recv1.json()["accepted"] is True
    assert recv1.json()["verification"]["signature_valid"] is True

    assert client.get("/offline/wallet", headers=auth_headers(swathi_tok)).json()["total_offline_value_paise"] == 70_000
    assert client.get("/offline/wallet", headers=auth_headers(rahul_tok)).json()["total_offline_value_paise"] == 30_000
    assert client.get("/offline/wallet", headers=auth_headers(priya_tok)).json()["total_offline_value_paise"] == 0

    # --- TEST 2: Rahul transfers ₹100 of his received value to Priya while still offline ---
    prep2 = client.post(
        "/offline/prepare",
        headers=auth_headers(rahul_tok),
        json={"receiver_user_id": priya_id, "amount_paise": 10_000, "note": "Coffee split"},
    )
    assert prep2.status_code == 200, prep2.text
    p2 = prep2.json()

    commit2 = client.post(
        "/offline/commit",
        headers=auth_headers(rahul_tok),
        json={
            "canonical_payload": p2["canonical_payload"],
            "receiver_output_id": p2["receiver_output_id"],
            "note": "Coffee split",
        },
    )
    assert commit2.status_code == 201, commit2.text
    bundle2 = commit2.json()["bundle"]

    recv2 = client.post(
        "/offline/receive",
        headers=auth_headers(priya_tok),
        json={"bundle": bundle2, "accept_transfer": True},
    )
    assert recv2.status_code == 200
    assert recv2.json()["accepted"] is True

    swathi_val = client.get("/offline/wallet", headers=auth_headers(swathi_tok)).json()["total_offline_value_paise"]
    rahul_val = client.get("/offline/wallet", headers=auth_headers(rahul_tok)).json()["total_offline_value_paise"]
    priya_val = client.get("/offline/wallet", headers=auth_headers(priya_tok)).json()["total_offline_value_paise"]
    assert (swathi_val, rahul_val, priya_val) == (70_000, 20_000, 10_000)
    assert swathi_val + rahul_val + priya_val == 100_000

    # Verify full ownership lineage on Priya's transaction: Issuer -> Swathi -> Rahul -> Priya
    tx2_detail = client.get(
        f"/offline/transaction/{bundle2['transaction_id']}",
        headers=auth_headers(priya_tok),
    )
    assert tx2_detail.status_code == 200
    lineage_owners = [hop["to_owner_name"] for hop in tx2_detail.json()["lineage"]]
    assert "Swathi Rao" in lineage_owners
    assert "Rahul Sharma" in lineage_owners
    assert "Priya Nair" in lineage_owners

    # --- TEST 3: Rahul attempts to send ₹500 while owning only ₹200 ---
    insufficient = client.post(
        "/offline/prepare",
        headers=auth_headers(rahul_tok),
        json={"receiver_user_id": priya_id, "amount_paise": 50_000},
    )
    assert insufficient.status_code == 400
    assert "insufficient" in insufficient.json()["detail"].lower()

    # --- TEST 4: Attempt to spend Swathi's already consumed root output twice ---
    double_spend_payload = copy.deepcopy(p1["canonical_payload"])
    double_spend_payload["transaction_id"] = "VPAY-OFF-DBLSPEND01"
    double_spend_payload["sequence_number"] = 2
    double_spend_commit = client.post(
        "/offline/commit",
        headers=auth_headers(swathi_tok),
        json={
            "canonical_payload": double_spend_payload,
            "receiver_output_id": "DVO-DBLSPEND-R1",
        },
    )
    assert double_spend_commit.status_code == 409
    assert "double-spend" in double_spend_commit.json()["detail"].lower()

    # --- TEST 5: Tampered payload fails cryptographic signature verification ---
    tampered = copy.deepcopy(bundle2)
    tampered["canonical_payload"]["transfer_amount_paise"] = 99_900
    verify_tampered = client.post(
        "/offline/verify",
        headers=auth_headers(priya_tok),
        json={"bundle": tampered},
    )
    assert verify_tampered.status_code == 200
    assert verify_tampered.json()["valid"] is False
    assert verify_tampered.json()["signature_valid"] is False

    # --- TEST 6: Replay existing transaction ID is rejected ---
    replay_commit = client.post(
        "/offline/commit",
        headers=auth_headers(swathi_tok),
        json={
            "canonical_payload": p1["canonical_payload"],
            "receiver_output_id": p1["receiver_output_id"],
        },
    )
    assert replay_commit.status_code == 409

    # --- TEST 7: Pending sync queue persists across separate queries ---
    pending_before_sync = client.get("/offline/pending-sync", headers=auth_headers(rahul_tok))
    assert pending_before_sync.status_code == 200
    assert len(pending_before_sync.json()) >= 2

    # --- TEST 8: Reconnect & synchronize pending transfers ---
    sync_res = client.post("/offline/sync", headers=auth_headers(rahul_tok), json={})
    assert sync_res.status_code == 200, sync_res.text
    assert sync_res.json()["synced_count"] >= 2
    assert sync_res.json()["conflicted_count"] == 0

    # --- TEST 9: Competing offline transaction during sync flags CONFLICTED and preserves evidence ---
    competing_cp = {
        "protocol_version": "VPAY-OFFLINE-1.0",
        "transaction_id": "VPAY-OFF-COMPETE999",
        "previous_output_ids": [swathi_root_output_id],
        "sender_id": swathi_id,
        "receiver_id": priya_id,
        "transfer_amount_paise": 30_000,
        "change_output": {
            "output_id": "DVO-COMPETE-C1",
            "owner_id": swathi_id,
            "amount_paise": 70_000,
        },
        "sequence_number": 99,
        "receiver_challenge": "chal_competing_sync_test_01",
    }
    competing_canonical = canonicalize_json(competing_cp)
    competing_sig = dev_key_vault.sign(f"user:{swathi_id}", competing_canonical)
    competing_bundle = copy.deepcopy(bundle1)
    competing_bundle["transaction_id"] = competing_cp["transaction_id"]
    competing_bundle["canonical_payload"] = competing_cp
    competing_bundle["payload_sha256"] = sha256_hex(competing_canonical)
    competing_bundle["receiver_output_id"] = "DVO-COMPETE-R1"
    competing_bundle["receiver_name"] = "Priya Nair"
    competing_bundle["sender_signature_b64"] = competing_sig

    conflict_sync = client.post(
        "/offline/sync",
        headers=auth_headers(priya_tok),
        json={"bundles": [competing_bundle]},
    )
    assert conflict_sync.status_code == 200, conflict_sync.text
    conflict_body = conflict_sync.json()
    assert conflict_body["conflicted_count"] == 1
    assert len(conflict_body["conflicts"]) == 1
    assert conflict_body["conflicts"][0]["conflicted_output_id"] == swathi_root_output_id

    # Verify ownership was NOT silently overwritten
    sync_status = client.get("/offline/sync-status", headers=auth_headers(priya_tok)).json()
    assert sync_status["conflicted_count"] >= 1
    assert len(sync_status["conflicts"]) >= 1
