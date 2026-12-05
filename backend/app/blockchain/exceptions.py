"""Typed exception hierarchy for VoicePay Stage 12 Blockchain operations."""

from __future__ import annotations


class BlockchainError(Exception):
    """Base exception for all VoicePay blockchain subsystem errors."""


class BlockchainConfigError(BlockchainError):
    """Raised when blockchain RPC, chain ID, contract, or signer configuration is missing or invalid."""


class BlockchainConnectionError(BlockchainError):
    """Raised when the configured EVM JSON-RPC endpoint is unreachable or returns an invalid chain ID."""


class BlockchainTimeoutError(BlockchainConnectionError):
    """Raised when an EVM RPC request or receipt wait exceeds the configured timeout."""


class BlockchainDuplicateError(BlockchainError):
    """Raised when a transaction or commitment hash has already been submitted or anchored on-chain."""


class BlockchainVerificationGateError(BlockchainError):
    """Raised when Stage 11 cryptographic/ownership verification fails prior to blockchain submission."""


class BlockchainSubmissionError(BlockchainError):
    """Raised when signing, gas estimation, or broadcasting an on-chain commitment fails."""
