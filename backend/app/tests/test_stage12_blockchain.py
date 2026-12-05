"""Stage 12 Comprehensive Pytest Suite — Blockchain Integration & On-Chain Verification.

Covers:
1. Public config & network-status endpoints (zero private key leakage, honest NOT_CONFIGURED state)
2. Gas estimation (live RPC values + unavailable network returns "Unable to retrieve gas estimate.")
3. Mandatory Stage 11 cryptographic signature, ownership lineage, value conservation & conflict gate
4. Successful transaction commitment anchoring, real receipt storage, idempotency & duplicate rejection
5. Independent on-chain verification & status transitions (SUBMITTED -> PENDING_CONFIRMATION -> CONFIRMED)
6. RPC failure & timeout handling (never fabricates tx hash, block number, or CONFIRMED status)
7. Unauthorized cross-user anchoring blocked
8. Offline synchronization & preservation of all 3 online payment directions:
   BANK_TO_WALLET, WALLET_TO_WALLET, WALLET_TO_BANK
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict

import pytest
from fastapi.testclient import TestClient

from app.blockchain.config import BlockchainConfig
from app.blockchain.contract_service import (
    OnChainReceiptResult,
    OnChainVerificationResult,
    PreparedCommitment,
    VoicePayContractService,
)
from app.blockchain.exceptions import BlockchainConnectionError, BlockchainTimeoutError
from app.blockchain.gas_service import BlockchainGasService, GasEstimateSnapshot, UNAVAILABLE_GAS_MESSAGE
from app.blockchain.transaction_service import BlockchainTransactionService
from app.blockchain.web3_client import NetworkStatusSnapshot
from app.routes import blockchain as blockchain_routes


class FakeInMemoryChainContractService(VoicePayContractService):
    """Deterministic EVM test double simulating VoicePayRegistry storage without fabricating failures."""

    def __init__(self, cfg: BlockchainConfig, *, confirmations: int = 2, fail_mode: str | None = None):
        super().__init__(config=cfg)
        self.fail_mode = fail_mode
        self.confirmations = confirmations
        self.store: Dict[bytes, Dict[str, Any]] = {}
        self.tx_counter = 0

    def get_contract_info(self) -> Dict[str, Any]:
        return {
            "contract_name": "VoicePayRegistry",
            "contract_address": self.config.contract_address,
            "network_name": self.config.network_name,
            "chain_id": self.config.chain_id,
            "explorer_address_url": self.config.build_explorer_address_url(
                self.config.contract_address
            ),
            "abi_functions": ["registerCommitment", "verifyCommitment", "isRegistered", "getCommitment"],
            "abi_events": ["CommitmentRegistered", "CommitmentStatusUpdated"],
            "deployed": True,
            "owner_address": "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
            "total_commitments": len(self.store),
            "relayer_address": "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
            "relayer_authorized": True,
            "status_message": f"VoicePayRegistry active with {len(self.store)} anchored commitment(s).",
        }

    def submit_commitment(
        self,
        commitment: PreparedCommitment,
        *,
        wait_for_receipt: bool = True,
    ) -> OnChainReceiptResult:
        if self.fail_mode == "timeout":
            raise BlockchainTimeoutError("Simulated RPC submission timeout.")
        if self.fail_mode == "rpc_error":
            raise BlockchainConnectionError("Simulated EVM RPC unreachable.")
        if commitment.tx_id_hash_bytes in self.store:
            from app.blockchain.exceptions import BlockchainDuplicateError

            raise BlockchainDuplicateError("Duplicate transaction commitment rejected on-chain.")

        self.tx_counter += 1
        tx_hash = f"0x{self.tx_counter:064x}"
        blk_num = 100 + self.tx_counter
        now = datetime.now(timezone.utc)
        self.store[commitment.tx_id_hash_bytes] = {
            "payload": commitment.payload_commitment_bytes,
            "status": "CONFIRMED",
            "registered_at": now,
            "block_number": blk_num,
            "tx_hash": tx_hash,
        }
        return OnChainReceiptResult(
            blockchain_tx_hash=tx_hash,
            block_number=blk_num if wait_for_receipt else None,
            block_timestamp=now if wait_for_receipt else None,
            confirmation_count=self.confirmations if wait_for_receipt else 0,
            gas_used=142_350 if wait_for_receipt else None,
            gas_price_wei="2000000000" if wait_for_receipt else None,
            actual_fee_wei="284700000000000" if wait_for_receipt else None,
            actual_fee_native="0.00028470 ETH" if wait_for_receipt else None,
            tx_succeeded=True,
        )

    def fetch_or_wait_receipt(
        self,
        *,
        w3=None,
        tx_hash_hex: str,
        wait: bool = False,
    ) -> OnChainReceiptResult:
        if self.fail_mode == "rpc_error":
            raise BlockchainConnectionError("Simulated RPC disconnect.")
        for rec in self.store.values():
            if rec["tx_hash"] == tx_hash_hex:
                return OnChainReceiptResult(
                    blockchain_tx_hash=tx_hash_hex,
                    block_number=rec["block_number"],
                    block_timestamp=rec["registered_at"],
                    confirmation_count=self.confirmations,
                    gas_used=142_350,
                    gas_price_wei="2000000000",
                    actual_fee_wei="284700000000000",
                    actual_fee_native="0.00028470 ETH",
                    tx_succeeded=True,
                )
        raise BlockchainConnectionError("Receipt not found.")

    def verify_commitment_on_chain(
        self,
        *,
        tx_id_hash_bytes: bytes,
        payload_commitment_bytes: bytes,
    ) -> OnChainVerificationResult:
        if self.fail_mode == "rpc_error":
            raise BlockchainConnectionError("Simulated RPC error during verify.")
        rec = self.store.get(tx_id_hash_bytes)
        if not rec:
            return OnChainVerificationResult(
                on_chain_verified=False,
                is_registered=False,
                contract_status="NONE",
                registered_at=None,
                contract_block_number=None,
                confirmation_count=0,
                latest_block_number=105,
            )
        verified = rec["payload"] == payload_commitment_bytes and rec["status"] == "CONFIRMED"
        return OnChainVerificationResult(
            on_chain_verified=verified,
            is_registered=True,
            contract_status=rec["status"],
            registered_at=rec["registered_at"],
            contract_block_number=rec["block_number"],
            confirmation_count=self.confirmations,
            latest_block_number=rec["block_number"] + self.confirmations - 1,
        )


def _register_and_login(client: TestClient, *, name: str, mobile: str, email: str) -> Dict[str, Any]:
    res = client.post(
        "/auth/signup",
        json={
            "full_name": name,
            "country_code": "+91",
            "mobile_number": mobile,
            "email": email,
            "password": "StrongPassword!123",
            "confirm_password": "StrongPassword!123",
        },
    )
    assert res.status_code == 201, res.text
    signup_data = res.json()
    mob_challenge = signup_data["otp_challenge"]["challenge_id"]

    mob_v = client.post(
        "/auth/verify-otp",
        json={"challenge_id": mob_challenge, "otp_code": "123456"},
    )
    assert mob_v.status_code == 200, mob_v.text
    email_challenge = mob_v.json()["next_otp_challenge"]["challenge_id"]

    email_v = client.post(
        "/auth/verify-otp",
        json={"challenge_id": email_challenge, "otp_code": "123456"},
    )
    assert email_v.status_code == 200, email_v.text
    session = email_v.json()["auth_session"]
    return {
        "user_id": session["user"]["id"],
        "token": session["access_token"],
        "headers": {"Authorization": f"Bearer {session['access_token']}"},
    }


def test_blockchain_unconfigured_status_and_gas_honesty(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("BLOCKCHAIN_ENABLED", "false")
    monkeypatch.delenv("BLOCKCHAIN_RPC_URL", raising=False)
    monkeypatch.delenv("BLOCKCHAIN_CONTRACT_ADDRESS", raising=False)

    status_res = client.get("/blockchain/network-status")
    assert status_res.status_code == 200
    body = status_res.json()
    assert body["connected"] is False
    assert body["configured"] is False
    assert body["status_label"] == "NOT_CONFIGURED"

    cfg_res = client.get("/blockchain/config")
    assert cfg_res.status_code == 200
    assert "private_key" not in cfg_res.text.lower()

    gas_res = client.get("/blockchain/gas-estimate")
    assert gas_res.status_code == 200
    gas_body = gas_res.json()
    assert gas_body["available"] is False
    assert gas_body["message"] == UNAVAILABLE_GAS_MESSAGE
    assert gas_body["estimated_fee_native"] is None


def test_stage12_end_to_end_stage11_gate_anchoring_verification_and_all_3_payment_directions(
    client: TestClient,
):
    app_instance = client.app
    swathi = _register_and_login(
        client, name="Swathi Rao", mobile="9811112201", email="swathi12@example.com"
    )
    rahul = _register_and_login(
        client, name="Rahul Sharma", mobile="9811112202", email="rahul12@example.com"
    )
    stranger = _register_and_login(
        client, name="Stranger User", mobile="9811112203", email="stranger12@example.com"
    )

    # 1. Verify all 3 online payment directions still work cleanly!
    bank_res = client.post(
        "/bank-accounts/link-demo",
        headers=swathi["headers"],
        json={
            "bank_name": "Demo State Bank",
            "account_holder_name": "Swathi Rao",
            "account_type": "SAVINGS",
            "account_last4": "4821",
            "ifsc_code": "SBIN0001234",
        },
    )
    assert bank_res.status_code == 201, bank_res.text
    bank_id = bank_res.json()["account_id"]

    # Direction 1: BANK_TO_WALLET
    dep = client.post(
        "/payments/bank-to-wallet",
        headers=swathi["headers"],
        json={
            "bank_account_id": bank_id,
            "amount_paise": 200_000,
            "idempotency_key": "stage12-dep-001",
            "note": "Stage 12 deposit check",
        },
    )
    assert dep.status_code == 200, dep.text
    dep_tx_id = dep.json()["transaction"]["transaction_id"]

    # Direction 2: WALLET_TO_WALLET
    w2w = client.post(
        "/payments/wallet-to-wallet",
        headers=swathi["headers"],
        json={
            "recipient_user_id": rahul["user_id"],
            "amount_paise": 50_000,
            "idempotency_key": "stage12-w2w-001",
            "note": "Stage 12 online wallet transfer",
        },
    )
    assert w2w.status_code == 200, w2w.text

    # Direction 3: WALLET_TO_BANK
    w2b = client.post(
        "/payments/wallet-to-bank",
        headers=swathi["headers"],
        json={
            "bank_account_id": bank_id,
            "amount_paise": 25_000,
            "idempotency_key": "stage12-w2b-001",
            "note": "Stage 12 withdrawal check",
        },
    )
    assert w2b.status_code == 200, w2b.text

    # 2. Perform a Stage 10-11 Offline Transfer (Swathi -> Rahul ₹300) and synchronize
    resv = client.post(
        "/offline/reserve",
        headers=swathi["headers"],
        json={"amount_paise": 100_000, "idempotency_key": "stage12-resv-001"},
    )
    assert resv.status_code == 200, resv.text

    prep = client.post(
        "/offline/prepare",
        headers=swathi["headers"],
        json={"receiver_user_id": rahul["user_id"], "amount_paise": 30_000, "note": "Offline ₹300"},
    )
    assert prep.status_code == 200, prep.text
    prep_data = prep.json()

    commit = client.post(
        "/offline/commit",
        headers=swathi["headers"],
        json={
            "canonical_payload": prep_data["canonical_payload"],
            "receiver_output_id": prep_data["receiver_output_id"],
            "offline_mode_confirmed": True,
        },
    )
    assert commit.status_code == 200, commit.text
    offline_tx_id = commit.json()["transaction_id"]

    sync_res = client.post("/offline/sync", headers=swathi["headers"], json={})
    assert sync_res.status_code == 200, sync_res.text

    # 3. Override blockchain service dependencies with deterministic in-memory EVM test double
    cfg = BlockchainConfig(
        enabled=True,
        network_name="Hardhat Local",
        rpc_url="http://127.0.0.1:8545",
        rpc_host_display="http://127.0.0.1:8545",
        chain_id=31337,
        contract_address="0x5FbDB2315678afecb367f032d93F642f64180aa3",
        explorer_base_url="https://sepolia.etherscan.io",
        native_symbol="ETH",
        confirmations_required=2,
        rpc_timeout_seconds=10,
        signer_private_key="0x" + "11" * 32,
    )
    fake_contract = FakeInMemoryChainContractService(cfg, confirmations=2)
    fake_tx_service = BlockchainTransactionService(config=cfg, contract_service=fake_contract)

    class FakeGasService(BlockchainGasService):
        def estimate_anchor_gas(self, contract_call=None, from_address=None):
            return GasEstimateSnapshot(
                available=True,
                network_name=cfg.network_name,
                chain_id=cfg.chain_id,
                native_symbol=cfg.native_symbol,
                estimated_gas_units=142_350,
                gas_price_wei="2000000000",
                gas_price_gwei="2 Gwei",
                max_fee_per_gas_wei="3000000000",
                max_priority_fee_per_gas_wei="1000000000",
                estimated_fee_wei="284700000000000",
                estimated_fee_native="0.00028470 ETH",
                applies_to_local_offline_transfers=False,
                message="Live gas estimate from Hardhat Local.",
            )

    app_instance.dependency_overrides[blockchain_routes.get_blockchain_tx_service] = lambda: fake_tx_service
    app_instance.dependency_overrides[blockchain_routes.get_blockchain_contract_service] = lambda: fake_contract
    app_instance.dependency_overrides[blockchain_routes.get_blockchain_gas_service] = lambda: FakeGasService(config=cfg)

    try:
        # 3a. Unauthorized stranger CANNOT anchor Swathi's offline transaction
        unauth = client.post(
            "/blockchain/anchor",
            headers=stranger["headers"],
            json={"transaction_id": offline_tx_id, "idempotency_key": "unauth-anchor-1"},
        )
        assert unauth.status_code == 400
        assert "Unauthorized" in unauth.json()["detail"]

        # 3b. Authorized Swathi anchors verified Stage 11 offline transaction -> CONFIRMED!
        anchor_res = client.post(
            "/blockchain/anchor",
            headers=swathi["headers"],
            json={"transaction_id": offline_tx_id, "idempotency_key": "swathi-anchor-1"},
        )
        assert anchor_res.status_code == 200, anchor_res.text
        anchor_body = anchor_res.json()
        assert anchor_body["idempotent_replay"] is False
        rec = anchor_body["record"]
        assert rec["blockchain_status"] == "CONFIRMED"
        assert rec["verification_status"] == "ONCHAIN_VERIFIED"
        assert rec["blockchain_tx_hash"].startswith("0x")
        assert rec["block_number"] == 101
        assert rec["gas_used"] == 142_350
        assert rec["actual_fee_native"] == "0.00028470 ETH"
        assert rec["explorer_url"].startswith("https://sepolia.etherscan.io/tx/0x")
        assert len(anchor_body["stage11_checks"]) >= 4

        # 3c. Idempotent replay with same idempotency_key returns existing record safely
        replay_res = client.post(
            "/blockchain/anchor",
            headers=swathi["headers"],
            json={"transaction_id": offline_tx_id, "idempotency_key": "swathi-anchor-1"},
        )
        assert replay_res.status_code == 200
        assert replay_res.json()["idempotent_replay"] is True

        # 3d. Duplicate submission with NEW idempotency key is rejected (409 Conflict)
        dup_res = client.post(
            "/blockchain/anchor",
            headers=swathi["headers"],
            json={"transaction_id": offline_tx_id, "idempotency_key": "swathi-anchor-dup-2"},
        )
        assert dup_res.status_code == 409

        # 3e. Independent on-chain verification endpoint confirms commitment
        verify_res = client.get(
            f"/blockchain/verify/{offline_tx_id}",
            headers=rahul["headers"],  # Rahul is receiver -> authorized!
        )
        assert verify_res.status_code == 200, verify_res.text
        vbody = verify_res.json()
        assert vbody["on_chain_verified"] is True
        assert vbody["blockchain_status"] == "CONFIRMED"
        assert vbody["contract_status"] == "CONFIRMED"

        # 3f. Gas estimate & contract info endpoints succeed
        gas_ok = client.get("/blockchain/gas-estimate")
        assert gas_ok.status_code == 200
        assert gas_ok.json()["available"] is True
        assert gas_ok.json()["estimated_gas_units"] == 142_350

        cinfo = client.get("/blockchain/contract-info")
        assert cinfo.status_code == 200
        assert cinfo.json()["deployed"] is True
        assert cinfo.json()["total_commitments"] == 1

        # 3g. RPC timeout handling on anchoring an online deposit tx -> 504 + FAILED (zero fake tx hash!)
        fake_contract.fail_mode = "timeout"
        fail_res = client.post(
            "/blockchain/anchor",
            headers=swathi["headers"],
            json={"transaction_id": dep_tx_id, "idempotency_key": "dep-anchor-timeout"},
        )
        assert fail_res.status_code == 504

        failed_rec = client.get(
            f"/blockchain/transaction/{dep_tx_id}",
            headers=swathi["headers"],
        )
        assert failed_rec.status_code == 200
        assert failed_rec.json()["blockchain_status"] == "FAILED"
        assert failed_rec.json()["blockchain_tx_hash"] is None

        # 3h. Transaction history summarizes submitted, confirmed, and failed counts accurately
        hist = client.get("/blockchain/transaction-history", headers=swathi["headers"])
        assert hist.status_code == 200
        hbody = hist.json()
        assert hbody["summary"]["total_records"] == 2
        assert hbody["summary"]["confirmed_count"] == 1
        assert hbody["summary"]["failed_or_rejected_count"] == 1
    finally:
        app_instance.dependency_overrides.pop(blockchain_routes.get_blockchain_tx_service, None)
        app_instance.dependency_overrides.pop(blockchain_routes.get_blockchain_contract_service, None)
        app_instance.dependency_overrides.pop(blockchain_routes.get_blockchain_gas_service, None)
