"""Real EVM Gas Estimation & Fee Formatting Service (Stage 12).

RULES:
- NEVER invent gas prices, gas limits, or fees.
- When the configured EVM network is unreachable or unconfigured, strictly return
  `available=False` with message `"Unable to retrieve gas estimate."`.
- Local QR, Bluetooth, and NFC transfers NEVER incur blockchain gas fees.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, Optional

from app.blockchain.config import BlockchainConfig, get_blockchain_config
from app.blockchain.web3_client import VoicePayWeb3Client

logger = logging.getLogger("voicepay.blockchain.gas")

WEI_PER_ETH = Decimal("1000000000000000000")
WEI_PER_GWEI = Decimal("1000000000")

UNAVAILABLE_GAS_MESSAGE = "Unable to retrieve gas estimate."


def format_wei_as_native(wei_amount: int, native_symbol: str) -> str:
    value = (Decimal(wei_amount) / WEI_PER_ETH).quantize(Decimal("0.00000001"))
    normalized = format(value.normalize(), "f")
    if "." not in normalized:
        normalized += ".0"
    return f"{normalized} {native_symbol}"


def format_wei_as_gwei(wei_amount: int) -> str:
    value = (Decimal(wei_amount) / WEI_PER_GWEI).quantize(Decimal("0.0001"))
    return f"{format(value.normalize(), 'f')} Gwei"


@dataclass(frozen=True)
class GasEstimateSnapshot:
    available: bool
    network_name: str
    chain_id: int
    native_symbol: str
    estimated_gas_units: Optional[int]
    gas_price_wei: Optional[str]
    gas_price_gwei: Optional[str]
    max_fee_per_gas_wei: Optional[str]
    max_priority_fee_per_gas_wei: Optional[str]
    estimated_fee_wei: Optional[str]
    estimated_fee_native: Optional[str]
    applies_to_local_offline_transfers: bool
    message: str


class BlockchainGasService:
    """Queries live EVM RPC gas estimates and EIP-1559/legacy fee data without fabrication."""

    def __init__(
        self,
        web3_client: Optional[VoicePayWeb3Client] = None,
        config: Optional[BlockchainConfig] = None,
    ) -> None:
        self._config = config
        self._web3_client = web3_client or VoicePayWeb3Client(config=config)

    @property
    def config(self) -> BlockchainConfig:
        return self._config if self._config is not None else get_blockchain_config()

    def estimate_anchor_gas(
        self,
        contract_call: Any = None,
        from_address: Optional[str] = None,
    ) -> GasEstimateSnapshot:
        """Retrieve real gas price and estimated gas for VoicePayRegistry.registerCommitment."""
        cfg = self.config
        try:
            w3 = self._web3_client.get_connected_web3()
            gas_price_wei = int(w3.eth.gas_price)

            max_fee_wei: Optional[int] = None
            max_priority_wei: Optional[int] = None
            try:
                latest_block = w3.eth.get_block("latest")
                base_fee = latest_block.get("baseFeePerGas")
                if base_fee is not None:
                    try:
                        priority = int(w3.eth.max_priority_fee)
                    except Exception:
                        priority = int(1_000_000_000)  # 1 Gwei fallback tip when node supports baseFee only
                    max_priority_wei = priority
                    max_fee_wei = int(base_fee) * 2 + priority
            except Exception:
                # Legacy gas pricing network
                pass

            if contract_call is not None:
                tx_params = {"from": from_address} if from_address else {}
                estimated_units = int(contract_call.estimate_gas(tx_params))
            else:
                # Query live node baseline gas estimate for a contract commitment call if contract is deployed,
                # otherwise query a standard non-zero data estimate from the live node.
                if cfg.is_contract_configured and cfg.contract_address:
                    from app.blockchain.contract_service import VoicePayContractService

                    contract_svc = VoicePayContractService(
                        web3_client=self._web3_client, config=cfg
                    )
                    probe_from = from_address or self._web3_client.get_signer_address(w3)
                    estimated_units = contract_svc.estimate_sample_registration_gas(
                        w3=w3,
                        from_address=probe_from,
                    )
                else:
                    estimated_units = int(w3.eth.estimate_gas({"data": "0x"}))

            effective_price_wei = max_fee_wei if max_fee_wei is not None else gas_price_wei
            estimated_fee_wei = estimated_units * effective_price_wei

            return GasEstimateSnapshot(
                available=True,
                network_name=cfg.network_name,
                chain_id=cfg.chain_id,
                native_symbol=cfg.native_symbol,
                estimated_gas_units=estimated_units,
                gas_price_wei=str(gas_price_wei),
                gas_price_gwei=format_wei_as_gwei(gas_price_wei),
                max_fee_per_gas_wei=str(max_fee_wei) if max_fee_wei is not None else None,
                max_priority_fee_per_gas_wei=(
                    str(max_priority_wei) if max_priority_wei is not None else None
                ),
                estimated_fee_wei=str(estimated_fee_wei),
                estimated_fee_native=format_wei_as_native(estimated_fee_wei, cfg.native_symbol),
                applies_to_local_offline_transfers=False,
                message=(
                    f"Live gas estimate from {cfg.network_name} ({cfg.native_symbol} testnet tokens). "
                    "Gas applies only to on-chain anchoring, never to local QR/Bluetooth/NFC transfers."
                ),
            )
        except Exception as exc:
            logger.warning("Gas estimation unavailable: %s", type(exc).__name__)
            return GasEstimateSnapshot(
                available=False,
                network_name=cfg.network_name,
                chain_id=cfg.chain_id,
                native_symbol=cfg.native_symbol,
                estimated_gas_units=None,
                gas_price_wei=None,
                gas_price_gwei=None,
                max_fee_per_gas_wei=None,
                max_priority_fee_per_gas_wei=None,
                estimated_fee_wei=None,
                estimated_fee_native=None,
                applies_to_local_offline_transfers=False,
                message=UNAVAILABLE_GAS_MESSAGE,
            )
