"""VoicePayRegistry Smart Contract Interaction Service (Stage 12).

Handles:
- Loading the compiled VoicePayRegistry ABI JSON
- Computing deterministic, privacy-preserving bytes32 commitments (ZERO PII on-chain)
- Reading contract state (owner, totalCommitments, isRegistered, verifyCommitment, getCommitment)
- Building, gas-estimating, signing (server-side signer key), broadcasting, and waiting for receipts
"""

from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.blockchain.config import BlockchainConfig, get_blockchain_config
from app.blockchain.exceptions import (
    BlockchainConfigError,
    BlockchainConnectionError,
    BlockchainDuplicateError,
    BlockchainSubmissionError,
    BlockchainTimeoutError,
)
from app.blockchain.gas_service import format_wei_as_native
from app.blockchain.web3_client import TimeExhausted, VoicePayWeb3Client

logger = logging.getLogger("voicepay.blockchain.contract")

ABI_FILE_PATH = Path(__file__).resolve().parent / "abi" / "voicepay_registry_abi.json"

CATEGORY_ENUM_MAP: Dict[str, int] = {
    "OFFLINE_TRANSFER": 0,
    "BANK_TO_WALLET": 1,
    "WALLET_TO_WALLET": 2,
    "WALLET_TO_BANK": 3,
}

COMMITMENT_STATUS_LABELS: Dict[int, str] = {
    0: "NONE",
    1: "CONFIRMED",
    2: "DISPUTED",
    3: "REVOKED",
}


def load_registry_abi() -> List[Dict[str, Any]]:
    with ABI_FILE_PATH.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def sha256_bytes32(domain_prefix: str, value: str) -> bytes:
    """Compute a deterministic 32-byte privacy-preserving digest with domain separation."""
    normalized = f"{domain_prefix}:{value.strip()}".encode("utf-8")
    return hashlib.sha256(normalized).digest()


def hex_digest_to_bytes32(hex_str: str) -> bytes:
    clean = hex_str.strip().lower()
    if clean.startswith("0x"):
        clean = clean[2:]
    if len(clean) != 64:
        raise ValueError("Canonical transaction hash must be a 64-character SHA-256 hex digest.")
    raw = bytes.fromhex(clean)
    if raw == b"\x00" * 32:
        raise ValueError("Zero-byte cryptographic commitment hash is prohibited.")
    return raw


def bytes32_to_hex(raw: bytes) -> str:
    return "0x" + raw.hex()


@dataclass(frozen=True)
class PreparedCommitment:
    transaction_id: str
    canonical_transaction_hash: str
    tx_id_hash_bytes: bytes
    tx_id_hash_hex: str
    payload_commitment_bytes: bytes
    payload_commitment_hex: str
    sender_wallet_ref_bytes: bytes
    sender_wallet_ref_hex: str
    receiver_wallet_ref_bytes: bytes
    receiver_wallet_ref_hex: str
    category_name: str
    category_enum: int


@dataclass(frozen=True)
class OnChainReceiptResult:
    blockchain_tx_hash: str
    block_number: Optional[int]
    block_timestamp: Optional[datetime]
    confirmation_count: int
    gas_used: Optional[int]
    gas_price_wei: Optional[str]
    actual_fee_wei: Optional[str]
    actual_fee_native: Optional[str]
    tx_succeeded: bool


@dataclass(frozen=True)
class OnChainVerificationResult:
    on_chain_verified: bool
    is_registered: bool
    contract_status: str
    registered_at: Optional[datetime]
    contract_block_number: Optional[int]
    confirmation_count: int
    latest_block_number: int


class VoicePayContractService:
    """Typed Web3.py adapter for the deployed VoicePayRegistry Solidity smart contract."""

    def __init__(
        self,
        web3_client: Optional[VoicePayWeb3Client] = None,
        config: Optional[BlockchainConfig] = None,
    ) -> None:
        self._config = config
        self._web3_client = web3_client or VoicePayWeb3Client(config=config)
        self._abi = load_registry_abi()

    @property
    def config(self) -> BlockchainConfig:
        return self._config if self._config is not None else get_blockchain_config()

    def build_commitment(
        self,
        *,
        transaction_id: str,
        canonical_transaction_hash: str,
        sender_wallet_ref: str,
        receiver_wallet_ref: str,
        category_name: str = "OFFLINE_TRANSFER",
    ) -> PreparedCommitment:
        """Create deterministic, PII-free bytes32 commitments ready for VoicePayRegistry."""
        if not transaction_id or not transaction_id.strip():
            raise ValueError("Transaction ID is required to build an on-chain commitment.")
        if category_name not in CATEGORY_ENUM_MAP:
            raise ValueError(f"Unsupported transaction category: {category_name}")

        tx_id_b32 = sha256_bytes32("VPAY_TX_ID", transaction_id)
        payload_b32 = hex_digest_to_bytes32(canonical_transaction_hash)
        sender_b32 = sha256_bytes32("VPAY_WALLET_REF", sender_wallet_ref or "UNKNOWN_SENDER")
        receiver_b32 = sha256_bytes32("VPAY_WALLET_REF", receiver_wallet_ref or "UNKNOWN_RECEIVER")

        return PreparedCommitment(
            transaction_id=transaction_id.strip(),
            canonical_transaction_hash=canonical_transaction_hash.strip().lower().removeprefix("0x"),
            tx_id_hash_bytes=tx_id_b32,
            tx_id_hash_hex=bytes32_to_hex(tx_id_b32),
            payload_commitment_bytes=payload_b32,
            payload_commitment_hex=bytes32_to_hex(payload_b32),
            sender_wallet_ref_bytes=sender_b32,
            sender_wallet_ref_hex=bytes32_to_hex(sender_b32),
            receiver_wallet_ref_bytes=receiver_b32,
            receiver_wallet_ref_hex=bytes32_to_hex(receiver_b32),
            category_name=category_name,
            category_enum=CATEGORY_ENUM_MAP[category_name],
        )

    def _get_contract(self, w3: Any) -> Any:
        cfg = self.config
        if not cfg.is_contract_configured or not cfg.contract_address:
            raise BlockchainConfigError(
                "BLOCKCHAIN_CONTRACT_ADDRESS is not configured or is not a valid EVM address."
            )
        checksum = w3.to_checksum_address(cfg.contract_address)
        return w3.eth.contract(address=checksum, abi=self._abi)

    def get_contract_info(self) -> Dict[str, Any]:
        """Inspect deployed VoicePayRegistry metadata safely."""
        cfg = self.config
        base: Dict[str, Any] = {
            "contract_name": "VoicePayRegistry",
            "contract_address": cfg.contract_address,
            "network_name": cfg.network_name,
            "chain_id": cfg.chain_id,
            "explorer_address_url": cfg.build_explorer_address_url(cfg.contract_address),
            "abi_functions": [
                item["name"] for item in self._abi if item.get("type") == "function"
            ],
            "abi_events": [
                item["name"] for item in self._abi if item.get("type") == "event"
            ],
            "deployed": False,
            "owner_address": None,
            "total_commitments": None,
            "relayer_address": self._web3_client.get_signer_address(),
            "relayer_authorized": None,
            "status_message": "Blockchain contract not configured.",
        }
        if not cfg.is_fully_configured:
            return base

        try:
            w3 = self._web3_client.get_connected_web3()
            checksum = w3.to_checksum_address(cfg.contract_address)
            code = w3.eth.get_code(checksum)
            if not code or len(code) == 0:
                base["status_message"] = (
                    f"No contract bytecode found at {cfg.contract_address} on {cfg.network_name}."
                )
                return base

            contract = self._get_contract(w3)
            owner_addr = str(contract.functions.owner().call())
            total = int(contract.functions.totalCommitments().call())
            relayer_addr = self._web3_client.get_signer_address(w3)
            relayer_auth = (
                bool(contract.functions.authorizedRelayers(w3.to_checksum_address(relayer_addr)).call())
                if relayer_addr
                else None
            )

            base.update(
                {
                    "deployed": True,
                    "owner_address": owner_addr,
                    "total_commitments": total,
                    "relayer_address": relayer_addr,
                    "relayer_authorized": relayer_auth,
                    "status_message": (
                        f"VoicePayRegistry active on {cfg.network_name} with {total} anchored commitment(s)."
                    ),
                }
            )
            return base
        except Exception as exc:
            logger.warning("Contract info probe failed: %s", type(exc).__name__)
            base["status_message"] = "Unable to query contract state from configured RPC endpoint."
            return base

    def estimate_sample_registration_gas(
        self,
        *,
        w3: Any,
        from_address: Optional[str],
    ) -> int:
        contract = self._get_contract(w3)
        sample_tx = sha256_bytes32("VPAY_GAS_PROBE_TX", "gas-estimate-probe")
        sample_payload = sha256_bytes32("VPAY_GAS_PROBE_PAYLOAD", "gas-estimate-payload")
        sample_sender = sha256_bytes32("VPAY_GAS_PROBE_SENDER", "gas-estimate-sender")
        sample_receiver = sha256_bytes32("VPAY_GAS_PROBE_RECEIVER", "gas-estimate-receiver")
        fn = contract.functions.registerCommitment(
            sample_tx,
            sample_payload,
            sample_sender,
            sample_receiver,
            0,
        )
        tx_params: Dict[str, Any] = {}
        if from_address:
            tx_params["from"] = w3.to_checksum_address(from_address)
        return int(fn.estimate_gas(tx_params))

    def is_registered_on_chain(self, tx_id_hash_bytes: bytes) -> bool:
        w3 = self._web3_client.get_connected_web3()
        contract = self._get_contract(w3)
        return bool(contract.functions.isRegistered(tx_id_hash_bytes).call())

    def submit_commitment(
        self,
        commitment: PreparedCommitment,
        *,
        wait_for_receipt: bool = True,
    ) -> OnChainReceiptResult:
        """Sign and submit `registerCommitment` via configured server-side relayer key."""
        cfg = self.config
        if not cfg.is_signer_configured or not cfg.signer_private_key:
            raise BlockchainConfigError(
                "BLOCKCHAIN_SIGNER_PRIVATE_KEY is not configured in backend environment variables."
            )

        w3 = self._web3_client.get_connected_web3()
        contract = self._get_contract(w3)

        # Guard against duplicate on-chain commitment before spending gas
        if bool(contract.functions.isRegistered(commitment.tx_id_hash_bytes).call()):
            raise BlockchainDuplicateError(
                f"Transaction {commitment.transaction_id} is already registered on VoicePayRegistry."
            )

        signer_account = w3.eth.account.from_key(cfg.signer_private_key)
        sender_address = signer_account.address

        # Verify signer is authorized on contract before spending gas
        owner_addr = str(contract.functions.owner().call())
        is_relayer = bool(contract.functions.authorizedRelayers(sender_address).call())
        if sender_address.lower() != owner_addr.lower() and not is_relayer:
            raise BlockchainSubmissionError(
                f"Configured signer {sender_address} is not authorized on VoicePayRegistry."
            )

        fn_call = contract.functions.registerCommitment(
            commitment.tx_id_hash_bytes,
            commitment.payload_commitment_bytes,
            commitment.sender_wallet_ref_bytes,
            commitment.receiver_wallet_ref_bytes,
            commitment.category_enum,
        )

        try:
            estimated_gas = int(fn_call.estimate_gas({"from": sender_address}))
            gas_limit = int(estimated_gas * 1.2)
            nonce = int(w3.eth.get_transaction_count(sender_address, "pending"))

            tx_dict: Dict[str, Any] = {
                "from": sender_address,
                "nonce": nonce,
                "chainId": cfg.chain_id,
                "gas": gas_limit,
            }

            # Prefer EIP-1559 fee parameters when network supports baseFeePerGas
            latest_block = w3.eth.get_block("latest")
            base_fee = latest_block.get("baseFeePerGas")
            if base_fee is not None:
                try:
                    priority_fee = int(w3.eth.max_priority_fee)
                except Exception:
                    priority_fee = 1_000_000_000
                tx_dict["maxPriorityFeePerGas"] = priority_fee
                tx_dict["maxFeePerGas"] = int(base_fee) * 2 + priority_fee
            else:
                tx_dict["gasPrice"] = int(w3.eth.gas_price)

            built_tx = fn_call.build_transaction(tx_dict)
            signed_tx = w3.eth.account.sign_transaction(built_tx, private_key=cfg.signer_private_key)
            raw_tx = getattr(signed_tx, "raw_transaction", None) or getattr(
                signed_tx, "rawTransaction", None
            )
            tx_hash_bytes = w3.eth.send_raw_transaction(raw_tx)
            tx_hash_hex = (
                tx_hash_bytes.hex()
                if isinstance(tx_hash_bytes, (bytes, bytearray))
                else str(tx_hash_bytes)
            )
            if not tx_hash_hex.startswith("0x"):
                tx_hash_hex = "0x" + tx_hash_hex
        except BlockchainDuplicateError:
            raise
        except BlockchainSubmissionError:
            raise
        except TimeoutError as exc:
            raise BlockchainTimeoutError("RPC submission timed out.") from exc
        except Exception as exc:
            err_text = str(exc)
            if "DuplicateTransactionId" in err_text or "DuplicateCommitmentHash" in err_text:
                raise BlockchainDuplicateError(
                    "Smart contract rejected duplicate transaction commitment."
                ) from exc
            logger.warning("On-chain commitment submission failed: %s", type(exc).__name__)
            raise BlockchainSubmissionError(
                "Failed to submit transaction commitment to configured EVM network."
            ) from exc

        if not wait_for_receipt:
            return OnChainReceiptResult(
                blockchain_tx_hash=tx_hash_hex,
                block_number=None,
                block_timestamp=None,
                confirmation_count=0,
                gas_used=None,
                gas_price_wei=None,
                actual_fee_wei=None,
                actual_fee_native=None,
                tx_succeeded=True,
            )

        return self.fetch_or_wait_receipt(w3=w3, tx_hash_hex=tx_hash_hex, wait=True)

    def fetch_or_wait_receipt(
        self,
        *,
        w3: Optional[Any] = None,
        tx_hash_hex: str,
        wait: bool = False,
    ) -> OnChainReceiptResult:
        """Retrieve real on-chain receipt, block timestamp, gas used, actual fee, and confirmations."""
        cfg = self.config
        client = w3 if w3 is not None else self._web3_client.get_connected_web3()
        try:
            if wait:
                receipt = client.eth.wait_for_transaction_receipt(
                    tx_hash_hex,
                    timeout=cfg.rpc_timeout_seconds,
                )
            else:
                receipt = client.eth.get_transaction_receipt(tx_hash_hex)
        except TimeExhausted as exc:
            raise BlockchainTimeoutError(
                f"Transaction {tx_hash_hex} submitted, waiting for receipt timed out."
            ) from exc
        except Exception as exc:
            raise BlockchainConnectionError(
                "Unable to retrieve transaction receipt from EVM RPC node."
            ) from exc

        block_number = int(receipt["blockNumber"])
        latest_block = int(client.eth.block_number)
        confirmations = max(0, latest_block - block_number + 1)

        block_header = client.eth.get_block(block_number)
        block_ts_int = int(block_header["timestamp"])
        block_dt = datetime.fromtimestamp(block_ts_int, tz=timezone.utc)

        gas_used = int(receipt["gasUsed"])
        effective_gas_price = receipt.get("effectiveGasPrice")
        if effective_gas_price is None:
            tx_obj = client.eth.get_transaction(tx_hash_hex)
            effective_gas_price = tx_obj.get("gasPrice", 0)
        gas_price_int = int(effective_gas_price or 0)
        actual_fee_int = gas_used * gas_price_int

        tx_ok = int(receipt.get("status", 0)) == 1
        return OnChainReceiptResult(
            blockchain_tx_hash=tx_hash_hex,
            block_number=block_number,
            block_timestamp=block_dt,
            confirmation_count=confirmations,
            gas_used=gas_used,
            gas_price_wei=str(gas_price_int),
            actual_fee_wei=str(actual_fee_int),
            actual_fee_native=format_wei_as_native(actual_fee_int, cfg.native_symbol),
            tx_succeeded=tx_ok,
        )

    def verify_commitment_on_chain(
        self,
        *,
        tx_id_hash_bytes: bytes,
        payload_commitment_bytes: bytes,
    ) -> OnChainVerificationResult:
        """Independently verify a commitment against live VoicePayRegistry contract storage."""
        w3 = self._web3_client.get_connected_web3()
        contract = self._get_contract(w3)
        latest_block = int(w3.eth.block_number)
        registered = bool(contract.functions.isRegistered(tx_id_hash_bytes).call())
        if not registered:
            return OnChainVerificationResult(
                on_chain_verified=False,
                is_registered=False,
                contract_status="NONE",
                registered_at=None,
                contract_block_number=None,
                confirmation_count=0,
                latest_block_number=latest_block,
            )

        verified, status_code, registered_ts, contract_blk = contract.functions.verifyCommitment(
            tx_id_hash_bytes,
            payload_commitment_bytes,
        ).call()
        status_label = COMMITMENT_STATUS_LABELS.get(int(status_code), "UNKNOWN")
        blk_num = int(contract_blk) if int(contract_blk) > 0 else None
        confirmations = max(0, latest_block - blk_num + 1) if blk_num is not None else 0
        reg_dt = (
            datetime.fromtimestamp(int(registered_ts), tz=timezone.utc)
            if int(registered_ts) > 0
            else None
        )
        return OnChainVerificationResult(
            on_chain_verified=bool(verified),
            is_registered=True,
            contract_status=status_label,
            registered_at=reg_dt,
            contract_block_number=blk_num,
            confirmation_count=confirmations,
            latest_block_number=latest_block,
        )
