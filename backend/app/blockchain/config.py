"""Environment-driven EVM Blockchain Configuration (Stage 12).

SECURITY INVARIANTS:
- All RPC URLs, contract addresses, and server-side signer private keys come strictly
  from environment variables (never hardcoded, never sent to the frontend, never logged).
- Explorer URLs are strictly validated to http(s) schemes to prevent unsafe link injection.
- Testnet tokens ONLY — never claims testnet tokens represent real INR.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from typing import Optional
from urllib.parse import urlparse

_EVM_ADDRESS_RE = re.compile(r"^0x[a-fA-F0-9]{40}$")
_PRIVATE_KEY_RE = re.compile(r"^(0x)?[a-fA-F0-9]{64}$")


def _parse_bool(raw: Optional[str], default: bool = False) -> bool:
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _parse_int(raw: Optional[str], default: int, minimum: int = 1) -> int:
    try:
        parsed = int((raw or "").strip())
        return parsed if parsed >= minimum else default
    except (ValueError, TypeError):
        return default


def _sanitize_http_url(raw: Optional[str]) -> Optional[str]:
    candidate = (raw or "").strip().rstrip("/")
    if not candidate:
        return None
    parsed = urlparse(candidate)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    return candidate


def _mask_rpc_url(raw: Optional[str]) -> Optional[str]:
    """Return host-only safe display of RPC URL so embedded API keys in paths are never leaked."""
    candidate = _sanitize_http_url(raw)
    if not candidate:
        return None
    parsed = urlparse(candidate)
    return f"{parsed.scheme}://{parsed.netloc}"


@dataclass(frozen=True)
class BlockchainConfig:
    enabled: bool
    network_name: str
    rpc_url: Optional[str]
    rpc_host_display: Optional[str]
    chain_id: int
    contract_address: Optional[str]
    explorer_base_url: Optional[str]
    native_symbol: str
    confirmations_required: int
    rpc_timeout_seconds: int
    signer_private_key: Optional[str]

    @property
    def is_rpc_configured(self) -> bool:
        return bool(self.enabled and self.rpc_url)

    @property
    def is_contract_configured(self) -> bool:
        return bool(self.contract_address and _EVM_ADDRESS_RE.match(self.contract_address))

    @property
    def is_signer_configured(self) -> bool:
        return bool(self.signer_private_key and _PRIVATE_KEY_RE.match(self.signer_private_key))

    @property
    def is_fully_configured(self) -> bool:
        return self.is_rpc_configured and self.is_contract_configured

    def build_explorer_tx_url(self, tx_hash: Optional[str]) -> Optional[str]:
        if not self.explorer_base_url or not tx_hash:
            return None
        clean_hash = tx_hash.strip()
        if not re.match(r"^0x[a-fA-F0-9]{64}$", clean_hash):
            return None
        return f"{self.explorer_base_url}/tx/{clean_hash}"

    def build_explorer_address_url(self, address: Optional[str]) -> Optional[str]:
        if not self.explorer_base_url or not address:
            return None
        clean_addr = address.strip()
        if not _EVM_ADDRESS_RE.match(clean_addr):
            return None
        return f"{self.explorer_base_url}/address/{clean_addr}"


def get_blockchain_config() -> BlockchainConfig:
    """Load current Stage 12 blockchain configuration dynamically from environment variables."""
    rpc_url = _sanitize_http_url(os.environ.get("BLOCKCHAIN_RPC_URL"))
    contract_raw = (os.environ.get("BLOCKCHAIN_CONTRACT_ADDRESS") or "").strip()
    contract_address = contract_raw if _EVM_ADDRESS_RE.match(contract_raw) else None
    signer_raw = (os.environ.get("BLOCKCHAIN_SIGNER_PRIVATE_KEY") or "").strip()
    signer_key = signer_raw if _PRIVATE_KEY_RE.match(signer_raw) else None

    return BlockchainConfig(
        enabled=_parse_bool(os.environ.get("BLOCKCHAIN_ENABLED"), default=False),
        network_name=(os.environ.get("BLOCKCHAIN_NETWORK_NAME") or "Hardhat Local").strip()
        or "Hardhat Local",
        rpc_url=rpc_url,
        rpc_host_display=_mask_rpc_url(rpc_url),
        chain_id=_parse_int(os.environ.get("BLOCKCHAIN_CHAIN_ID"), default=31337, minimum=1),
        contract_address=contract_address,
        explorer_base_url=_sanitize_http_url(os.environ.get("BLOCKCHAIN_EXPLORER_BASE_URL")),
        native_symbol=(os.environ.get("BLOCKCHAIN_NATIVE_SYMBOL") or "ETH").strip().upper()
        or "ETH",
        confirmations_required=_parse_int(
            os.environ.get("BLOCKCHAIN_CONFIRMATIONS_REQUIRED"), default=1, minimum=1
        ),
        rpc_timeout_seconds=_parse_int(
            os.environ.get("BLOCKCHAIN_RPC_TIMEOUT_SECONDS"), default=10, minimum=2
        ),
        signer_private_key=signer_key,
    )
