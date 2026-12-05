"""Stage 10 Cryptographic Primitives using the maintained Python `cryptography` library.

Implements:
- Deterministic canonical JSON serialization (`sort_keys=True`, compact separators)
- SHA-256 digest computation
- ECDSA P-256 (SECP256R1) + SHA-256 signing & verification (supports both PEM and Web Crypto JWK public keys)
- Modular `IOfflineKeyStorage` boundary prepared for Stage 11 hardware-backed key storage (HSM / Keystore / Secure Enclave)

SECURITY DISCLOSURE:
- Never implements custom cryptographic algorithms.
- Never persists plaintext private keys in SQLite/PostgreSQL or frontend localStorage.
- Development user/issuer software keys are held strictly in process memory for Stage 10 prototyping.
"""

from __future__ import annotations

import base64
import hashlib
import json
from typing import Any, Dict, Protocol, Tuple

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import (
    decode_dss_signature,
    encode_dss_signature,
)


OFFLINE_PROTOCOL_VERSION = "VPAY-OFFLINE-1.0"
OFFLINE_SIGNATURE_ALGORITHM = "ECDSA_P256_SHA256"
OFFLINE_ISSUER_ID = "VPAY-DEMO-ISSUER-STAGE10"


def canonicalize_json(data: Dict[str, Any]) -> str:
    """Produce canonical deterministic JSON bytes so any field mutation alters the digest."""
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def sha256_hex(data: str | bytes) -> str:
    raw = data.encode("utf-8") if isinstance(data, str) else data
    return hashlib.sha256(raw).hexdigest()


def _b64url_decode_int(val: str) -> int:
    padded = val + "=" * (-len(val) % 4)
    raw = base64.urlsafe_b64decode(padded.encode("ascii"))
    return int.from_bytes(raw, byteorder="big")


def load_ec_public_key(public_key_pem_or_jwk: str) -> ec.EllipticCurvePublicKey:
    """Load an ECDSA P-256 public key from either PEM or Web Crypto JWK JSON."""
    trimmed = public_key_pem_or_jwk.strip()
    if trimmed.startswith("{"):
        jwk = json.loads(trimmed)
        if jwk.get("kty") != "EC" or jwk.get("crv") != "P-256":
            raise ValueError("Unsupported JWK curve; expected EC P-256.")
        x = _b64url_decode_int(jwk["x"])
        y = _b64url_decode_int(jwk["y"])
        pub_numbers = ec.EllipticCurvePublicNumbers(x, y, ec.SECP256R1())
        return pub_numbers.public_key()

    key = serialization.load_pem_public_key(trimmed.encode("utf-8"))
    if not isinstance(key, ec.EllipticCurvePublicKey):
        raise ValueError("Unsupported public key type; expected EC P-256.")
    return key


def sign_ecdsa_p256_ieee_p1363_b64(
    private_key: ec.EllipticCurvePrivateKey,
    canonical_payload: str,
) -> str:
    """Sign canonical UTF-8 payload using ECDSA P-256 + SHA-256 and encode as standard 64-byte IEEE P1363 base64."""
    der_sig = private_key.sign(canonical_payload.encode("utf-8"), ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der_sig)
    raw_sig = r.to_bytes(32, byteorder="big") + s.to_bytes(32, byteorder="big")
    return base64.b64encode(raw_sig).decode("ascii")


def verify_ecdsa_p256_b64(
    public_key_pem_or_jwk: str,
    canonical_payload: str,
    signature_b64: str,
) -> bool:
    """Verify ECDSA P-256 + SHA-256 signature (accepts both IEEE P1363 64-byte raw and ASN.1 DER signatures)."""
    try:
        public_key = load_ec_public_key(public_key_pem_or_jwk)
        sig_bytes = base64.b64decode(signature_b64.encode("ascii"), validate=True)
        payload_bytes = canonical_payload.encode("utf-8")

        if len(sig_bytes) == 64:
            r = int.from_bytes(sig_bytes[:32], byteorder="big")
            s = int.from_bytes(sig_bytes[32:], byteorder="big")
            der_sig = encode_dss_signature(r, s)
        else:
            der_sig = sig_bytes

        public_key.verify(der_sig, payload_bytes, ec.ECDSA(hashes.SHA256()))
        return True
    except (InvalidSignature, ValueError, KeyError, TypeError, json.JSONDecodeError):
        return False


class IOfflineKeyStorage(Protocol):
    """Interface prepared for Stage 11 hardware-backed key storage (HSM / Android Keystore / Secure Enclave)."""

    def get_or_create_keypair(self, owner_key_id: str) -> Tuple[str, str, str]:
        """Return (key_ref_id, public_key_pem, public_key_fingerprint)."""
        ...

    def sign(self, owner_key_id: str, canonical_payload: str) -> str:
        """Sign canonical payload with the key held in vault memory (never exported)."""
        ...

    def get_public_key_pem(self, owner_key_id: str) -> str:
        ...


class InMemoryDevKeyVault:
    """Development-only software key vault (keeps private keys strictly in RAM, never in DB or localStorage)."""

    def __init__(self) -> None:
        self._keys: Dict[str, Tuple[str, ec.EllipticCurvePrivateKey, str, str]] = {}

    def get_or_create_keypair(self, owner_key_id: str) -> Tuple[str, str, str]:
        if owner_key_id in self._keys:
            key_ref, _priv, pub_pem, fp = self._keys[owner_key_id]
            return key_ref, pub_pem, fp

        priv = ec.generate_private_key(ec.SECP256R1())
        pub_pem = (
            priv.public_key()
            .public_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PublicFormat.SubjectPublicKeyInfo,
            )
            .decode("utf-8")
        )
        fp = sha256_hex(pub_pem)
        key_ref = f"keyref_{fp[:16]}"
        self._keys[owner_key_id] = (key_ref, priv, pub_pem, fp)
        return key_ref, pub_pem, fp

    def sign(self, owner_key_id: str, canonical_payload: str) -> str:
        if owner_key_id not in self._keys:
            self.get_or_create_keypair(owner_key_id)
        _key_ref, priv, _pub_pem, _fp = self._keys[owner_key_id]
        return sign_ecdsa_p256_ieee_p1363_b64(priv, canonical_payload)

    def get_public_key_pem(self, owner_key_id: str) -> str:
        _key_ref, pub_pem, _fp = self.get_or_create_keypair(owner_key_id)
        return pub_pem

    def reset_for_tests(self) -> None:
        self._keys.clear()


dev_key_vault = InMemoryDevKeyVault()
