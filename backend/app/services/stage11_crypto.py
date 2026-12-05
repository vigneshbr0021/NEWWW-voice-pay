"""Stage 11 Advanced Cryptographic Primitives (Python `cryptography`).

Implements:
- Ed25519 asymmetric key pair generation, signing, and verification (RFC 8032)
- Backward-compatible ECDSA P-256 (SECP256R1) + SHA-256 verification for Stage 10 records
- Deterministic Canonical JSON serialization (`sort_keys=True`, compact separators, ASCII)
- SHA-256 transaction hashing & hash-linked ownership/transaction chains
- AES-256-GCM encrypted development key envelope (`HKDF-SHA256` derived wrapping key)
  for environments where OS/hardware-backed key storage (HSM / Android Keystore / Secure Enclave)
  is unavailable — explicitly labelled `DEV_ENCRYPTED_SOFTWARE_VAULT_NON_PRODUCTION`.

SECURITY GUARANTEES:
- Never invents custom cryptographic algorithms.
- Never stores plaintext private keys in SQLite/PostgreSQL or returns private keys over HTTP.
- Never shares a single private key across users or devices (unique per-user/per-device keys).
- Supports versioned cryptographic format (`VPAY-CRYPTO-2.0`) for safe future algorithm migration.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
from dataclasses import dataclass
from typing import Any, Dict, Optional, Tuple

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.services.offline_crypto import verify_ecdsa_p256_b64

CRYPTO_FORMAT_VERSION = "VPAY-CRYPTO-2.0"
PRIMARY_SIGNATURE_ALGORITHM = "ED25519"
DEV_ENCRYPTED_STORAGE_TIER = "DEV_ENCRYPTED_SOFTWARE_VAULT_NON_PRODUCTION"
CLIENT_OR_HARDWARE_STORAGE_TIER = "CLIENT_PROVIDED_PUBLIC_KEY_ONLY"
STAGE11_ISSUER_ID = "VPAY-DEMO-ISSUER-STAGE11"

# Ephemeral process-only fallback wrapping secret when env var is unset (never hardcoded!)
_EPHEMERAL_DEV_MASTER_SECRET: bytes = os.urandom(32)


def canonicalize_payload(data: Dict[str, Any]) -> str:
    """Serialize transaction payload deterministically before hashing or signing."""
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def sha256_hex(data: str | bytes) -> str:
    raw = data.encode("utf-8") if isinstance(data, str) else data
    return hashlib.sha256(raw).hexdigest()


def compute_public_key_fingerprint(public_key_pem: str) -> str:
    """Compute a stable SHA-256 hex fingerprint over the canonical PEM public key."""
    return sha256_hex(public_key_pem.strip())


def compute_canonical_transaction_hash(payload: Dict[str, Any]) -> Tuple[str, str]:
    """Return (canonical_json_str, sha256_hex_digest) for a transaction payload."""
    canonical = canonicalize_payload(payload)
    return canonical, sha256_hex(canonical)


def _derive_dev_wrapping_key() -> bytes:
    """Derive a 256-bit AES-GCM wrapping key from server env secret (or ephemeral CSPRNG fallback)."""
    env_secret = os.environ.get("VOICEPAY_DEV_KEY_ENCRYPTION_SECRET", "").strip()
    ikm = env_secret.encode("utf-8") if env_secret else _EPHEMERAL_DEV_MASTER_SECRET
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=b"voicepay-stage11-dev-keystore-v1",
        info=b"aes-256-gcm-ed25519-key-envelope",
    )
    return hkdf.derive(ikm)


def encrypt_private_key_bytes_for_dev_storage(
    raw_private_bytes: bytes,
    associated_data: str,
) -> Tuple[str, str]:
    """Encrypt raw Ed25519 private key bytes with AES-256-GCM (returns ciphertext_b64, nonce_b64)."""
    wrapping_key = _derive_dev_wrapping_key()
    nonce = os.urandom(12)
    aesgcm = AESGCM(wrapping_key)
    ciphertext = aesgcm.encrypt(nonce, raw_private_bytes, associated_data.encode("utf-8"))
    return (
        base64.b64encode(ciphertext).decode("ascii"),
        base64.b64encode(nonce).decode("ascii"),
    )


def decrypt_private_key_bytes_from_dev_storage(
    encrypted_b64: str,
    nonce_b64: str,
    associated_data: str,
) -> bytes:
    """Decrypt an AES-256-GCM private key envelope inside the authorized backend security layer."""
    wrapping_key = _derive_dev_wrapping_key()
    ciphertext = base64.b64decode(encrypted_b64.encode("ascii"), validate=True)
    nonce = base64.b64decode(nonce_b64.encode("ascii"), validate=True)
    aesgcm = AESGCM(wrapping_key)
    return aesgcm.decrypt(nonce, ciphertext, associated_data.encode("utf-8"))


@dataclass(frozen=True)
class GeneratedEd25519KeyMaterial:
    key_id: str
    public_key_pem: str
    public_key_b64: str
    public_key_fingerprint: str
    encrypted_private_key_b64: str
    encryption_nonce_b64: str
    storage_tier: str


def generate_ed25519_keypair_encrypted(
    owner_scope: str,
    key_version: int = 1,
) -> GeneratedEd25519KeyMaterial:
    """Generate a fresh Ed25519 key pair and immediately wrap its private key with AES-256-GCM."""
    private_key = Ed25519PrivateKey.generate()
    public_key = private_key.public_key()

    public_pem = public_key.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")

    public_raw = public_key.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    public_b64 = base64.b64encode(public_raw).decode("ascii")
    fingerprint = compute_public_key_fingerprint(public_pem)
    key_id = f"ed25519_{fingerprint[:16]}_v{key_version}_{secrets.token_hex(3)}"

    raw_priv = private_key.private_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PrivateFormat.Raw,
        encryption_algorithm=serialization.NoEncryption(),
    )
    aad = f"{owner_scope}:{key_id}:v{key_version}"
    enc_b64, nonce_b64 = encrypt_private_key_bytes_for_dev_storage(raw_priv, aad)

    return GeneratedEd25519KeyMaterial(
        key_id=key_id,
        public_key_pem=public_pem,
        public_key_b64=public_b64,
        public_key_fingerprint=fingerprint,
        encrypted_private_key_b64=enc_b64,
        encryption_nonce_b64=nonce_b64,
        storage_tier=DEV_ENCRYPTED_STORAGE_TIER,
    )


def load_ed25519_public_key(public_key_pem_or_b64: str) -> Ed25519PublicKey:
    """Load an Ed25519 public key from PEM, raw 32-byte base64, or OKP JWK JSON."""
    trimmed = public_key_pem_or_b64.strip()
    if trimmed.startswith("-----BEGIN"):
        loaded = serialization.load_pem_public_key(trimmed.encode("utf-8"))
        if not isinstance(loaded, Ed25519PublicKey):
            raise ValueError("PEM key is not an Ed25519 public key.")
        return loaded

    if trimmed.startswith("{"):
        jwk = json.loads(trimmed)
        if jwk.get("kty") != "OKP" or jwk.get("crv") != "Ed25519" or "d" in jwk:
            raise ValueError("Invalid or unsafe Ed25519 JWK.")
        x_val = str(jwk["x"])
        padded = x_val + "=" * (-len(x_val) % 4)
        raw = base64.urlsafe_b64decode(padded.encode("ascii"))
        return Ed25519PublicKey.from_public_bytes(raw)

    raw = base64.b64decode(trimmed.encode("ascii"), validate=True)
    if len(raw) != 32:
        raise ValueError("Expected 32-byte raw Ed25519 public key.")
    return Ed25519PublicKey.from_public_bytes(raw)


def sign_with_encrypted_ed25519_envelope(
    encrypted_private_key_b64: str,
    encryption_nonce_b64: str,
    associated_data: str,
    canonical_payload: str,
) -> str:
    """Decrypt private key ephemerally in RAM, sign canonical UTF-8 payload, and return base64 signature."""
    raw_priv = decrypt_private_key_bytes_from_dev_storage(
        encrypted_private_key_b64,
        encryption_nonce_b64,
        associated_data,
    )
    priv = Ed25519PrivateKey.from_private_bytes(raw_priv)
    sig_bytes = priv.sign(canonical_payload.encode("utf-8"))
    return base64.b64encode(sig_bytes).decode("ascii")


def verify_ed25519_signature_b64(
    public_key_pem_or_b64: str,
    canonical_payload: str,
    signature_b64: str,
) -> bool:
    """Verify an Ed25519 signature over canonical UTF-8 payload bytes."""
    try:
        pub = load_ed25519_public_key(public_key_pem_or_b64)
        sig_bytes = base64.b64decode(signature_b64.encode("ascii"), validate=True)
        pub.verify(sig_bytes, canonical_payload.encode("utf-8"))
        return True
    except (InvalidSignature, ValueError, KeyError, TypeError, json.JSONDecodeError):
        return False


def verify_signature_versioned(
    algorithm: str,
    public_key_str: str,
    canonical_payload: str,
    signature_b64: str,
) -> bool:
    """Dispatch signature verification cleanly across Stage 11 Ed25519 and Stage 10 ECDSA P-256."""
    algo = algorithm.upper().strip()
    if algo == "ED25519":
        return verify_ed25519_signature_b64(public_key_str, canonical_payload, signature_b64)
    if algo == "ECDSA_P256_SHA256":
        return verify_ecdsa_p256_b64(public_key_str, canonical_payload, signature_b64)
    return False


class Stage11IssuerKeyManager:
    """Authoritative simulated demo issuer Ed25519 key pair (encrypted in-memory envelope, never exported)."""

    def __init__(self) -> None:
        self._material: Optional[GeneratedEd25519KeyMaterial] = None

    def _ensure_issuer(self) -> GeneratedEd25519KeyMaterial:
        if self._material is None:
            self._material = generate_ed25519_keypair_encrypted(
                owner_scope=f"issuer:{STAGE11_ISSUER_ID}",
                key_version=1,
            )
        return self._material

    def get_public_info(self) -> Tuple[str, str, str, str]:
        mat = self._ensure_issuer()
        return mat.key_id, mat.public_key_pem, mat.public_key_b64, mat.public_key_fingerprint

    def sign_canonical(self, canonical_payload: str) -> str:
        mat = self._ensure_issuer()
        aad = f"issuer:{STAGE11_ISSUER_ID}:{mat.key_id}:v1"
        return sign_with_encrypted_ed25519_envelope(
            mat.encrypted_private_key_b64,
            mat.encryption_nonce_b64,
            aad,
            canonical_payload,
        )

    def verify_canonical(self, canonical_payload: str, signature_b64: str) -> bool:
        mat = self._ensure_issuer()
        return verify_ed25519_signature_b64(mat.public_key_pem, canonical_payload, signature_b64)

    def reset_for_tests(self) -> None:
        self._material = None


stage11_issuer_keys = Stage11IssuerKeyManager()
