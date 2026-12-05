"""Web3.py EVM RPC Client Wrapper with Strict Timeout & Chain Validation (Stage 12)."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Optional

from app.blockchain.config import BlockchainConfig, get_blockchain_config
from app.blockchain.exceptions import (
    BlockchainConfigError,
    BlockchainConnectionError,
    BlockchainTimeoutError,
)

logger = logging.getLogger("voicepay.blockchain.web3")

try:
    from web3 import Web3
    from web3.exceptions import TimeExhausted

    WEB3_AVAILABLE = True
except ImportError:  # pragma: no cover - handled gracefully when web3 is not installed
    Web3 = None  # type: ignore[assignment]
    TimeExhausted = TimeoutError  # type: ignore[assignment,misc]
    WEB3_AVAILABLE = False


@dataclass(frozen=True)
class NetworkStatusSnapshot:
    connected: bool
    configured: bool
    web3_installed: bool
    network_name: str
    configured_chain_id: int
    live_chain_id: Optional[int]
    chain_id_matches: bool
    latest_block_number: Optional[int]
    contract_address: Optional[str]
    contract_deployed: bool
    signer_address: Optional[str]
    signer_configured: bool
    native_symbol: str
    status_label: str
    message: str


class VoicePayWeb3Client:
    """Thin, timeout-enforced Web3.py client wrapper. Never fabricates network connectivity."""

    def __init__(self, config: Optional[BlockchainConfig] = None) -> None:
        self._config = config

    @property
    def config(self) -> BlockchainConfig:
        return self._config if self._config is not None else get_blockchain_config()

    def build_web3(self) -> Any:
        cfg = self.config
        if not WEB3_AVAILABLE or Web3 is None:
            raise BlockchainConfigError(
                "Python package 'web3' is not installed in the backend virtual environment. "
                "Install requirements.txt (`pip install -r backend/requirements.txt`)."
            )
        if not cfg.is_rpc_configured or not cfg.rpc_url:
            raise BlockchainConfigError(
                "Blockchain RPC is not configured. Set BLOCKCHAIN_ENABLED=true and "
                "BLOCKCHAIN_RPC_URL in backend/.env."
            )

        provider = Web3.HTTPProvider(
            cfg.rpc_url,
            request_kwargs={"timeout": cfg.rpc_timeout_seconds},
        )
        return Web3(provider)

    def get_signer_address(self, w3: Any = None) -> Optional[str]:
        cfg = self.config
        if not cfg.is_signer_configured or not cfg.signer_private_key:
            return None
        if not WEB3_AVAILABLE or Web3 is None:
            return None
        client = w3 if w3 is not None else Web3()
        try:
            acct = client.eth.account.from_key(cfg.signer_private_key)
            return str(acct.address)
        except Exception:
            return None

    def get_connected_web3(self) -> Any:
        """Return a live Web3 instance verified for connectivity and configured chain ID."""
        cfg = self.config
        w3 = self.build_web3()
        try:
            if not w3.is_connected():
                raise BlockchainConnectionError(
                    f"Unable to connect to EVM RPC endpoint for {cfg.network_name}."
                )
            live_chain_id = int(w3.eth.chain_id)
        except BlockchainConnectionError:
            raise
        except TimeoutError as exc:
            raise BlockchainTimeoutError(
                f"RPC connection timed out after {cfg.rpc_timeout_seconds}s."
            ) from exc
        except Exception as exc:
            msg = str(exc)
            if "timed out" in msg.lower() or "timeout" in msg.lower():
                raise BlockchainTimeoutError(
                    f"RPC request timed out after {cfg.rpc_timeout_seconds}s."
                ) from exc
            raise BlockchainConnectionError(
                f"Failed to communicate with EVM RPC node for {cfg.network_name}."
            ) from exc

        if live_chain_id != cfg.chain_id:
            raise BlockchainConnectionError(
                f"Chain ID mismatch: expected {cfg.chain_id} ({cfg.network_name}), "
                f"but RPC node reported chain ID {live_chain_id}."
            )
        return w3

    def check_network_status(self) -> NetworkStatusSnapshot:
        """Probe live network status safely without leaking RPC credentials or throwing 500s."""
        cfg = self.config
        signer_addr = self.get_signer_address()

        if not cfg.enabled or not cfg.rpc_url:
            return NetworkStatusSnapshot(
                connected=False,
                configured=False,
                web3_installed=WEB3_AVAILABLE,
                network_name=cfg.network_name,
                configured_chain_id=cfg.chain_id,
                live_chain_id=None,
                chain_id_matches=False,
                latest_block_number=None,
                contract_address=cfg.contract_address,
                contract_deployed=False,
                signer_address=signer_addr,
                signer_configured=cfg.is_signer_configured,
                native_symbol=cfg.native_symbol,
                status_label="NOT_CONFIGURED",
                message=(
                    "Blockchain anchoring is not configured yet. Start a local Hardhat node or "
                    "configure an EVM testnet in backend/.env to connect."
                ),
            )

        if not WEB3_AVAILABLE or Web3 is None:
            return NetworkStatusSnapshot(
                connected=False,
                configured=True,
                web3_installed=False,
                network_name=cfg.network_name,
                configured_chain_id=cfg.chain_id,
                live_chain_id=None,
                chain_id_matches=False,
                latest_block_number=None,
                contract_address=cfg.contract_address,
                contract_deployed=False,
                signer_address=None,
                signer_configured=cfg.is_signer_configured,
                native_symbol=cfg.native_symbol,
                status_label="DEPENDENCY_MISSING",
                message="Install web3.py in backend/.venv (`pip install -r backend/requirements.txt`).",
            )

        try:
            w3 = self.build_web3()
            if not w3.is_connected():
                return NetworkStatusSnapshot(
                    connected=False,
                    configured=True,
                    web3_installed=True,
                    network_name=cfg.network_name,
                    configured_chain_id=cfg.chain_id,
                    live_chain_id=None,
                    chain_id_matches=False,
                    latest_block_number=None,
                    contract_address=cfg.contract_address,
                    contract_deployed=False,
                    signer_address=signer_addr,
                    signer_configured=cfg.is_signer_configured,
                    native_symbol=cfg.native_symbol,
                    status_label="DISCONNECTED",
                    message=f"Configured RPC for {cfg.network_name} is currently unreachable.",
                )

            live_chain_id = int(w3.eth.chain_id)
            latest_block = int(w3.eth.block_number)
            chain_matches = live_chain_id == cfg.chain_id

            contract_deployed = False
            if cfg.is_contract_configured and cfg.contract_address:
                checksum_addr = w3.to_checksum_address(cfg.contract_address)
                code = w3.eth.get_code(checksum_addr)
                contract_deployed = bool(code and len(code) > 0)

            if not chain_matches:
                status_label = "CHAIN_MISMATCH"
                message = (
                    f"Connected to RPC node (chain ID {live_chain_id}), but VoicePay expects "
                    f"chain ID {cfg.chain_id} ({cfg.network_name})."
                )
            elif not cfg.is_contract_configured:
                status_label = "CONTRACT_NOT_CONFIGURED"
                message = (
                    f"Connected to {cfg.network_name} (block #{latest_block}), "
                    "but BLOCKCHAIN_CONTRACT_ADDRESS is not set."
                )
            elif not contract_deployed:
                status_label = "CONTRACT_NOT_DEPLOYED"
                message = (
                    f"Connected to {cfg.network_name}, but no bytecode was found at "
                    f"{cfg.contract_address}. Run `npx hardhat run scripts/deploy.js`."
                )
            else:
                status_label = "CONNECTED"
                message = (
                    f"Connected to {cfg.network_name} (chain ID {live_chain_id}, "
                    f"block #{latest_block}). VoicePayRegistry bytecode verified."
                )

            return NetworkStatusSnapshot(
                connected=True,
                configured=True,
                web3_installed=True,
                network_name=cfg.network_name,
                configured_chain_id=cfg.chain_id,
                live_chain_id=live_chain_id,
                chain_id_matches=chain_matches,
                latest_block_number=latest_block,
                contract_address=cfg.contract_address,
                contract_deployed=contract_deployed,
                signer_address=signer_addr,
                signer_configured=cfg.is_signer_configured,
                native_symbol=cfg.native_symbol,
                status_label=status_label,
                message=message,
            )
        except Exception as exc:
            logger.warning("Blockchain RPC probe failed: %s", type(exc).__name__)
            return NetworkStatusSnapshot(
                connected=False,
                configured=True,
                web3_installed=True,
                network_name=cfg.network_name,
                configured_chain_id=cfg.chain_id,
                live_chain_id=None,
                chain_id_matches=False,
                latest_block_number=None,
                contract_address=cfg.contract_address,
                contract_deployed=False,
                signer_address=signer_addr,
                signer_configured=cfg.is_signer_configured,
                native_symbol=cfg.native_symbol,
                status_label="RPC_ERROR",
                message="Unable to reach configured blockchain RPC node (timeout or network error).",
            )
