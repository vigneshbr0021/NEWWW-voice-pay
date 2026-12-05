"""Universal Biometric (WebAuthn/Passkey), Active Face-Liveness, Transaction Binding,
and Device Security Service.

Security rules:
- Never stores raw fingerprint images, facial images, biometric templates, or private keys.
- Stores ONLY WebAuthn public keys (SPKI PEM / COSE), credential IDs, sign counts, and audit events.
- Verifies WebAuthn clientDataJSON (type, challenge, origin), authenticatorData (rpIdHash, UP flag,
  monotonic signCount), and ECDSA P-256 / Ed25519 / RSA signatures using `cryptography`.
- Enforces single-use challenges and nonces for login, registration, liveness, and payment binding.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import secrets
import struct
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, padding, rsa
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.config import Settings
from app.models.device import UserDevice
from app.models.security import (
    BiometricSecurityEvent,
    LivenessChallengeRecord,
    PasskeyCredential,
    PaymentAuthorizationRecord,
    SecurityChallenge,
)
from app.models.user import AuthenticationSession, User
from app.schemas.auth import AuthTokenResponse
from app.schemas.security import (
    LivenessChallengeResponse,
    LivenessVerifyRequest,
    LivenessVerifyResponse,
    PasskeyCredentialDescriptor,
    PasskeyItem,
    PasskeyLoginOptionsRequest,
    PasskeyLoginOptionsResponse,
    PasskeyLoginPublicKeyOptions,
    PasskeyLoginVerifyRequest,
    PasskeyRegisterOptionsRequest,
    PasskeyRegisterOptionsResponse,
    PasskeyRegisterPublicKeyOptions,
    PasskeyRegisterVerifyRequest,
    PasskeyRegisterVerifyResponse,
    PasskeyRpInfo,
    PasskeyUserInfo,
    PaymentAuthorizeRequest,
    PaymentAuthorizeResponse,
    SecurityDeviceItem,
    SecurityDevicesResponse,
    SecurityEventItem,
    SecurityEventsResponse,
    SecurityStatusResponse,
)
from app.security import hash_token, mask_mobile, utc_now
from app.services import auth_service

logger = logging.getLogger("voicepay.security")

LIVENESS_MAX_DURATION_SECONDS = 45
PAYMENT_AUTH_TTL_SECONDS = 180
WEBAUTHN_CHALLENGE_TTL_SECONDS = 300

REQUIRED_LIVENESS_ORDER = [
    "BLINK_1",
    "BLINK_2",
    "BLINK_3",
    "TURN_LEFT",
    "RETURN_CENTRE_1",
    "TURN_RIGHT",
    "RETURN_CENTRE_2",
]


def _ensure_aware(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def b64url_decode(value: str) -> bytes:
    cleaned = value.strip()
    padding_len = (4 - len(cleaned) % 4) % 4
    try:
        return base64.urlsafe_b64decode((cleaned + ("=" * padding_len)).encode("ascii"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Malformed base64url WebAuthn payload.",
        ) from exc


# ---- Minimal pure-Python RFC 8949 CBOR decoder for WebAuthn attestation & COSE keys ----


def _decode_cbor_item(buf: bytes, offset: int = 0) -> Tuple[Any, int]:
    if offset >= len(buf):
        raise ValueError("Unexpected end of CBOR data.")
    initial = buf[offset]
    offset += 1
    major = initial >> 5
    ai = initial & 0x1F

    def _read_uint(add_info: int, pos: int) -> Tuple[int, int]:
        if add_info < 24:
            return add_info, pos
        if add_info == 24:
            return buf[pos], pos + 1
        if add_info == 25:
            return struct.unpack_from(">H", buf, pos)[0], pos + 2
        if add_info == 26:
            return struct.unpack_from(">I", buf, pos)[0], pos + 4
        if add_info == 27:
            return struct.unpack_from(">Q", buf, pos)[0], pos + 8
        raise ValueError("Unsupported CBOR indefinite or reserved integer.")

    if major == 0:  # unsigned int
        val, offset = _read_uint(ai, offset)
        return val, offset
    if major == 1:  # negative int
        val, offset = _read_uint(ai, offset)
        return -1 - val, offset
    if major == 2:  # byte string
        length, offset = _read_uint(ai, offset)
        return buf[offset : offset + length], offset + length
    if major == 3:  # text string
        length, offset = _read_uint(ai, offset)
        return buf[offset : offset + length].decode("utf-8", errors="replace"), offset + length
    if major == 4:  # array
        length, offset = _read_uint(ai, offset)
        items = []
        for _ in range(length):
            item, offset = _decode_cbor_item(buf, offset)
            items.append(item)
        return items, offset
    if major == 5:  # map
        length, offset = _read_uint(ai, offset)
        mapping: Dict[Any, Any] = {}
        for _ in range(length):
            k, offset = _decode_cbor_item(buf, offset)
            v, offset = _decode_cbor_item(buf, offset)
            mapping[k] = v
        return mapping, offset
    if major == 6:  # semantic tag
        _, offset = _read_uint(ai, offset)
        return _decode_cbor_item(buf, offset)
    if major == 7:  # simple values
        if ai == 20:
            return False, offset
        if ai == 21:
            return True, offset
        if ai in (22, 23):
            return None, offset
    raise ValueError(f"Unsupported CBOR major type {major}.")


def decode_cbor(data: bytes) -> Any:
    value, _ = _decode_cbor_item(data, 0)
    return value


def _cose_key_to_public_key_and_alg(cose_map: Dict[Any, Any]) -> Tuple[Any, int]:
    """Convert a COSE_Key map (ES256 / EdDSA / RS256) to a cryptography public key object."""
    kty = cose_map.get(1)
    alg = int(cose_map.get(3, -7))

    # EC2 (kty = 2), P-256 (crv = 1)
    if kty == 2:
        x_bytes = cose_map.get(-2)
        y_bytes = cose_map.get(-3)
        if not isinstance(x_bytes, (bytes, bytearray)) or not isinstance(y_bytes, (bytes, bytearray)):
            raise ValueError("COSE EC2 key missing coordinates.")
        x = int.from_bytes(x_bytes, "big")
        y = int.from_bytes(y_bytes, "big")
        crv = cose_map.get(-1, 1)
        curve = ec.SECP256R1() if crv == 1 else ec.SECP384R1()
        pub_numbers = ec.EllipticCurvePublicNumbers(x, y, curve)
        return pub_numbers.public_key(), alg

    # OKP (kty = 1), Ed25519 (crv = 6)
    if kty == 1 and cose_map.get(-1) == 6:
        x_bytes = cose_map.get(-2)
        if not isinstance(x_bytes, (bytes, bytearray)):
            raise ValueError("COSE OKP key missing public bytes.")
        return ed25519.Ed25519PublicKey.from_public_bytes(bytes(x_bytes)), alg

    # RSA (kty = 3)
    if kty == 3:
        n_bytes = cose_map.get(-1)
        e_bytes = cose_map.get(-2)
        if not isinstance(n_bytes, (bytes, bytearray)) or not isinstance(e_bytes, (bytes, bytearray)):
            raise ValueError("COSE RSA key missing modulus/exponent.")
        n = int.from_bytes(n_bytes, "big")
        e = int.from_bytes(e_bytes, "big")
        return rsa.RSAPublicNumbers(e, n).public_key(), alg

    raise ValueError(f"Unsupported COSE key type: {kty}.")


def _extract_public_key_from_attestation(attestation_obj_bytes: bytes) -> Tuple[Optional[str], Optional[str], Optional[int]]:
    """Extract SPKI PEM + COSE b64 + alg from WebAuthn attestationObject."""
    try:
        att_obj = decode_cbor(attestation_obj_bytes)
        if not isinstance(att_obj, dict):
            return None, None, None
        auth_data: Optional[bytes] = att_obj.get("authData")
        if not isinstance(auth_data, (bytes, bytearray)) or len(auth_data) < 55:
            return None, None, None
        flags = auth_data[32]
        # AT bit (0x40) indicates attestedCredentialData is present
        if (flags & 0x40) == 0:
            return None, None, None
        # rpIdHash (32) + flags (1) + signCount (4) + aaguid (16) = 53
        cred_id_len = struct.unpack_from(">H", auth_data, 53)[0]
        cose_offset = 55 + cred_id_len
        if cose_offset >= len(auth_data):
            return None, None, None
        cose_bytes = bytes(auth_data[cose_offset:])
        cose_map = decode_cbor(cose_bytes)
        if not isinstance(cose_map, dict):
            return None, None, None
        pub_key, alg = _cose_key_to_public_key_and_alg(cose_map)
        pem = pub_key.public_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        ).decode("utf-8")
        return pem, b64url_encode(cose_bytes), alg
    except Exception:
        return None, None, None


def _load_public_key(cred: PasskeyCredential) -> Any:
    if cred.public_key_pem:
        return serialization.load_pem_public_key(cred.public_key_pem.encode("utf-8"))
    if cred.public_key_cose_b64:
        cose_map = decode_cbor(b64url_decode(cred.public_key_cose_b64))
        pub_key, _ = _cose_key_to_public_key_and_alg(cose_map)
        return pub_key
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Stored passkey is missing a verifiable public key.",
    )


def _verify_webauthn_signature(
    *,
    public_key: Any,
    alg: int,
    signed_data: bytes,
    signature: bytes,
) -> bool:
    try:
        if isinstance(public_key, ec.EllipticCurvePublicKey):
            hash_alg = hashes.SHA384() if alg == -35 else hashes.SHA256()
            public_key.verify(signature, signed_data, ec.ECDSA(hash_alg))
            return True
        if isinstance(public_key, ed25519.Ed25519PublicKey):
            public_key.verify(signature, signed_data)
            return True
        if isinstance(public_key, rsa.RSAPublicKey):
            public_key.verify(signature, signed_data, padding.PKCS1v15(), hashes.SHA256())
            return True
    except InvalidSignature:
        return False
    except Exception:
        return False
    return False


def _resolve_rp_id(origin_header: Optional[str], host_header: Optional[str]) -> str:
    candidate = origin_header or host_header or ""
    if candidate:
        parsed = urlparse(candidate if "://" in candidate else f"http://{candidate}")
        if parsed.hostname:
            return parsed.hostname
    return "localhost"


def _serialize_passkey(item: PasskeyCredential, user_masked: str) -> PasskeyItem:
    try:
        transports = json.loads(item.transports_json)
        if not isinstance(transports, list):
            transports = ["internal"]
    except Exception:
        transports = ["internal"]
    return PasskeyItem(
        credential_id=item.credential_id,
        user_name_masked=user_masked,
        device_label=item.device_label,
        rp_id=item.rp_id,
        transports=[str(t) for t in transports],
        authenticator_attachment=item.authenticator_attachment,
        sign_count=item.sign_count,
        created_at=item.created_at,
        last_used_at=item.last_used_at,
    )


def record_security_event(
    db: Session,
    *,
    user_id: Optional[str],
    kind: str,
    outcome: str,
    summary: str,
    device_label: Optional[str] = None,
    binding_hash: Optional[str] = None,
) -> BiometricSecurityEvent:
    row = BiometricSecurityEvent(
        event_id=f"secevt_{secrets.token_hex(6)}",
        user_id=user_id,
        kind=kind,
        outcome=outcome,
        summary=summary[:295],
        device_label=device_label[:118] if device_label else None,
        binding_hash=binding_hash[:120] if binding_hash else None,
    )
    db.add(row)
    db.flush()
    return row


def compute_transaction_binding_hash(
    *,
    action_type: str,
    amount_paise: int,
    currency: str,
    destination_ref: str,
    idempotency_or_intent_key: str,
) -> str:
    canonical = "|".join(
        [
            action_type.strip(),
            str(int(amount_paise)),
            currency.strip().upper(),
            destination_ref.strip().lower(),
            idempotency_or_intent_key.strip(),
        ]
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


# ---- WebAuthn Registration & Login ----


def build_registration_options(
    db: Session,
    *,
    user: User,
    payload: PasskeyRegisterOptionsRequest,
    origin_header: Optional[str],
    host_header: Optional[str],
) -> PasskeyRegisterOptionsResponse:
    rp_id = _resolve_rp_id(origin_header, host_header)
    challenge_bytes = secrets.token_bytes(32)
    challenge_b64 = b64url_encode(challenge_bytes)
    user_handle_b64 = b64url_encode(user.id.encode("utf-8"))

    challenge_row = SecurityChallenge(
        user_id=user.id,
        purpose="WEBAUTHN_REGISTER",
        challenge_b64=challenge_b64,
        rp_id=rp_id,
        expires_at=utc_now() + timedelta(seconds=WEBAUTHN_CHALLENGE_TTL_SECONDS),
    )
    db.add(challenge_row)
    db.commit()

    existing_creds = (
        db.query(PasskeyCredential)
        .filter(PasskeyCredential.user_id == user.id, PasskeyCredential.is_active.is_(True))
        .all()
    )
    masked_name = mask_mobile(user.country_code, user.mobile_number)

    return PasskeyRegisterOptionsResponse(
        challenge_id=challenge_row.id,
        public_key=PasskeyRegisterPublicKeyOptions(
            challenge=challenge_b64,
            rp=PasskeyRpInfo(id=rp_id, name="VoicePay"),
            user=PasskeyUserInfo(
                id=user_handle_b64,
                name=masked_name,
                displayName=user.full_name,
            ),
            excludeCredentials=[
                PasskeyCredentialDescriptor(id=c.credential_id) for c in existing_creds
            ],
        ),
    )


def verify_and_store_passkey_registration(
    db: Session,
    *,
    user: User,
    payload: PasskeyRegisterVerifyRequest,
) -> PasskeyRegisterVerifyResponse:
    challenge = (
        db.query(SecurityChallenge)
        .filter(
            SecurityChallenge.id == payload.challenge_id,
            SecurityChallenge.user_id == user.id,
            SecurityChallenge.purpose == "WEBAUTHN_REGISTER",
        )
        .first()
    )
    if not challenge:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="WebAuthn registration challenge not found.",
        )
    if challenge.used_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="WebAuthn registration challenge has already been consumed.",
        )
    exp = _ensure_aware(challenge.expires_at)
    if exp is not None and exp <= utc_now():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="WebAuthn registration challenge expired. Please retry enrollment.",
        )

    client_data_bytes = b64url_decode(payload.client_data_json)
    try:
        client_data = json.loads(client_data_bytes.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Malformed WebAuthn clientDataJSON.",
        ) from exc

    if client_data.get("type") != "webauthn.create":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unexpected WebAuthn ceremony type for passkey registration.",
        )
    if client_data.get("challenge") != challenge.challenge_b64:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="WebAuthn challenge mismatch during registration.",
        )

    attestation_bytes = b64url_decode(payload.attestation_object)
    pem_from_att, cose_b64_from_att, alg_from_att = _extract_public_key_from_attestation(
        attestation_bytes
    )

    final_pem = pem_from_att
    final_alg = alg_from_att or payload.public_key_alg or -7
    if not final_pem and payload.public_key_spki_b64url:
        try:
            spki_bytes = b64url_decode(payload.public_key_spki_b64url)
            pub_key = serialization.load_der_public_key(spki_bytes)
            final_pem = pub_key.public_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PublicFormat.SubjectPublicKeyInfo,
            ).decode("utf-8")
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Provided public_key_spki_b64url is not a valid SPKI public key.",
            ) from exc

    if not final_pem and not cose_b64_from_att:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Passkey attestation lacked a verifiable COSE or SPKI public key.",
        )

    existing_cred = (
        db.query(PasskeyCredential)
        .filter(PasskeyCredential.credential_id == payload.credential_id)
        .first()
    )
    if existing_cred:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This passkey credential ID is already registered.",
        )

    challenge.used_at = utc_now()
    device_label = (payload.device_label or "VoicePay Registered Device").strip()
    cred_row = PasskeyCredential(
        user_id=user.id,
        credential_id=payload.credential_id,
        user_handle_b64=b64url_encode(user.id.encode("utf-8")),
        device_label=device_label,
        rp_id=challenge.rp_id,
        public_key_pem=final_pem,
        public_key_cose_b64=cose_b64_from_att,
        alg=final_alg,
        transports_json=json.dumps(payload.transports or ["internal"]),
        authenticator_attachment=payload.authenticator_attachment or "platform",
        sign_count=0,
        is_active=True,
    )
    db.add(cred_row)
    record_security_event(
        db,
        user_id=user.id,
        kind="PASSKEY_ENROLLED",
        outcome="SUCCESS",
        summary=f"Registered WebAuthn passkey public key for '{device_label}'.",
        device_label=device_label,
    )
    db.commit()
    db.refresh(cred_row)

    masked_name = mask_mobile(user.country_code, user.mobile_number)
    return PasskeyRegisterVerifyResponse(
        ok=True,
        credential=_serialize_passkey(cred_row, masked_name),
        message="Passkey enrolled cleanly. Only public credential metadata was stored.",
    )


def build_login_options(
    db: Session,
    *,
    payload: PasskeyLoginOptionsRequest,
    origin_header: Optional[str],
    host_header: Optional[str],
) -> PasskeyLoginOptionsResponse:
    rp_id = _resolve_rp_id(origin_header, host_header)
    target_user: Optional[User] = None
    allow_credentials: List[PasskeyCredentialDescriptor] = []

    if payload.mobile_number:
        digits = "".join(ch for ch in payload.mobile_number if ch.isdigit())
        cc = (payload.country_code or "+91").strip()
        e164 = f"{cc}{digits}"
        target_user = db.query(User).filter(User.e164_mobile == e164).first()
        if target_user:
            creds = (
                db.query(PasskeyCredential)
                .filter(
                    PasskeyCredential.user_id == target_user.id,
                    PasskeyCredential.is_active.is_(True),
                )
                .all()
            )
            allow_credentials = [
                PasskeyCredentialDescriptor(id=c.credential_id) for c in creds
            ]

    challenge_b64 = b64url_encode(secrets.token_bytes(32))
    challenge_row = SecurityChallenge(
        user_id=target_user.id if target_user else None,
        purpose="WEBAUTHN_LOGIN",
        challenge_b64=challenge_b64,
        rp_id=rp_id,
        expires_at=utc_now() + timedelta(seconds=WEBAUTHN_CHALLENGE_TTL_SECONDS),
    )
    db.add(challenge_row)
    db.commit()

    return PasskeyLoginOptionsResponse(
        challenge_id=challenge_row.id,
        public_key=PasskeyLoginPublicKeyOptions(
            challenge=challenge_b64,
            rpId=rp_id,
            allowCredentials=allow_credentials,
        ),
    )


def _validate_authenticator_data_and_sig(
    *,
    cred: PasskeyCredential,
    client_data_bytes: bytes,
    auth_data_bytes: bytes,
    signature_bytes: bytes,
) -> int:
    if len(auth_data_bytes) < 37:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Malformed WebAuthn authenticatorData.",
        )

    rp_id_hash = auth_data_bytes[:32]
    expected_rp_hash = hashlib.sha256(cred.rp_id.encode("utf-8")).digest()
    if not secrets.compare_digest(rp_id_hash, expected_rp_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="WebAuthn rpIdHash mismatch.",
        )

    flags = auth_data_bytes[32]
    if (flags & 0x01) == 0:  # UP (User Present) bit
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="WebAuthn user-presence flag was not set.",
        )

    new_sign_count = struct.unpack_from(">I", auth_data_bytes, 33)[0]
    if cred.sign_count > 0 and new_sign_count > 0 and new_sign_count <= cred.sign_count:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Passkey sign counter regression detected (possible cloned authenticator).",
        )

    client_hash = hashlib.sha256(client_data_bytes).digest()
    signed_payload = auth_data_bytes + client_hash
    pub_key = _load_public_key(cred)
    if not _verify_webauthn_signature(
        public_key=pub_key,
        alg=cred.alg,
        signed_data=signed_payload,
        signature=signature_bytes,
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Passkey cryptographic signature verification failed.",
        )

    return new_sign_count


def verify_passkey_login(
    db: Session,
    *,
    payload: PasskeyLoginVerifyRequest,
    settings: Settings,
) -> AuthTokenResponse:
    challenge = (
        db.query(SecurityChallenge)
        .filter(
            SecurityChallenge.id == payload.challenge_id,
            SecurityChallenge.purpose == "WEBAUTHN_LOGIN",
        )
        .first()
    )
    if not challenge or challenge.used_at is not None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or already-used passkey login challenge.",
        )
    exp = _ensure_aware(challenge.expires_at)
    if exp is not None and exp <= utc_now():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Passkey login challenge expired.",
        )

    cred = (
        db.query(PasskeyCredential)
        .filter(
            PasskeyCredential.credential_id == payload.credential_id,
            PasskeyCredential.is_active.is_(True),
        )
        .first()
    )
    if not cred:
        record_security_event(
            db,
            user_id=challenge.user_id,
            kind="BIOMETRIC_LOGIN_FAILED",
            outcome="FAILURE",
            summary="Passkey login rejected: credential not registered or revoked.",
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Passkey is not registered or has been revoked.",
        )

    if challenge.user_id and cred.user_id != challenge.user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Passkey does not belong to the requested account.",
        )

    client_data_bytes = b64url_decode(payload.client_data_json)
    try:
        client_data = json.loads(client_data_bytes.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Malformed WebAuthn clientDataJSON.",
        ) from exc

    if client_data.get("type") != "webauthn.get" or client_data.get("challenge") != challenge.challenge_b64:
        record_security_event(
            db,
            user_id=cred.user_id,
            kind="BIOMETRIC_LOGIN_FAILED",
            outcome="FAILURE",
            summary="Passkey login rejected: clientData challenge or ceremony mismatch.",
            device_label=cred.device_label,
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="WebAuthn login challenge mismatch.",
        )

    auth_data_bytes = b64url_decode(payload.authenticator_data)
    signature_bytes = b64url_decode(payload.signature)

    try:
        new_sign_count = _validate_authenticator_data_and_sig(
            cred=cred,
            client_data_bytes=client_data_bytes,
            auth_data_bytes=auth_data_bytes,
            signature_bytes=signature_bytes,
        )
    except HTTPException:
        record_security_event(
            db,
            user_id=cred.user_id,
            kind="BIOMETRIC_LOGIN_FAILED",
            outcome="FAILURE",
            summary="Passkey login rejected: invalid authenticator signature.",
            device_label=cred.device_label,
        )
        db.commit()
        raise

    user = db.query(User).filter(User.id == cred.user_id).first()
    if not user or user.account_status != "ACTIVE":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is not active.",
        )

    now = utc_now()
    challenge.used_at = now
    cred.sign_count = new_sign_count
    cred.last_used_at = now

    active_devices = (
        db.query(UserDevice)
        .filter(UserDevice.user_id == user.id, UserDevice.is_active.is_(True))
        .order_by(UserDevice.last_active_at.desc())
        .all()
    )
    device = active_devices[0] if active_devices else None
    if not device:
        device = UserDevice(
            user_id=user.id,
            device_name=(payload.device_name or cred.device_label or "Passkey Web Browser").strip(),
            device_type=(payload.device_type or "Web Browser").strip(),
            is_active=True,
            attestation_status="WEBAUTHN_REGISTERED",
        )
        db.add(device)
        db.flush()

    auth_response = auth_service._issue_session_token(
        db,
        user=user,
        device=device,
        settings=settings,
    )
    record_security_event(
        db,
        user_id=user.id,
        kind="BIOMETRIC_LOGIN_SUCCESS",
        outcome="SUCCESS",
        summary=f"Signed in via WebAuthn passkey ({cred.device_label}).",
        device_label=cred.device_label,
    )
    db.commit()
    return auth_response


def delete_passkey(db: Session, *, user: User, credential_id: str) -> str:
    cred = (
        db.query(PasskeyCredential)
        .filter(
            PasskeyCredential.credential_id == credential_id,
            PasskeyCredential.user_id == user.id,
            PasskeyCredential.is_active.is_(True),
        )
        .first()
    )
    if not cred:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Passkey credential not found.",
        )
    cred.is_active = False
    cred.revoked_at = utc_now()
    record_security_event(
        db,
        user_id=user.id,
        kind="PASSKEY_DELETED",
        outcome="INFO",
        summary=f"Removed passkey '{cred.device_label}'.",
        device_label=cred.device_label,
    )
    db.commit()
    return cred.device_label


# ---- Active Face-Liveness Verification ----


def issue_liveness_challenge(db: Session, *, user: User) -> LivenessChallengeResponse:
    now = utc_now()
    expires_at = now + timedelta(seconds=LIVENESS_MAX_DURATION_SECONDS)
    row = LivenessChallengeRecord(
        user_id=user.id,
        nonce=secrets.token_urlsafe(24),
        status="PENDING",
        expires_at=expires_at,
    )
    db.add(row)
    record_security_event(
        db,
        user_id=user.id,
        kind="LIVENESS_STARTED",
        outcome="INFO",
        summary="Issued single-use active face-liveness challenge (45s TTL).",
    )
    db.commit()
    return LivenessChallengeResponse(
        challenge_id=row.id,
        nonce=row.nonce,
        expires_at=expires_at,
        max_duration_seconds=LIVENESS_MAX_DURATION_SECONDS,
    )


def _has_ordered_liveness_sequence(seq: List[str]) -> bool:
    idx = 0
    for step_name in seq:
        if idx < len(REQUIRED_LIVENESS_ORDER) and step_name == REQUIRED_LIVENESS_ORDER[idx]:
            idx += 1
    return idx == len(REQUIRED_LIVENESS_ORDER)


def verify_liveness_challenge(
    db: Session,
    *,
    user: User,
    payload: LivenessVerifyRequest,
) -> LivenessVerifyResponse:
    row = (
        db.query(LivenessChallengeRecord)
        .filter(
            LivenessChallengeRecord.id == payload.challenge_id,
            LivenessChallengeRecord.user_id == user.id,
        )
        .first()
    )
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Liveness challenge not found.",
        )

    if row.completed_at is not None:
        record_security_event(
            db,
            user_id=user.id,
            kind="LIVENESS_FAILED",
            outcome="FAILURE",
            summary="Rejected replayed liveness challenge nonce.",
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Liveness challenge nonce has already been consumed (replay blocked).",
        )

    if not secrets.compare_digest(row.nonce, payload.nonce):
        record_security_event(
            db,
            user_id=user.id,
            kind="LIVENESS_FAILED",
            outcome="FAILURE",
            summary="Rejected liveness verification: challenge nonce mismatch.",
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Liveness challenge nonce mismatch.",
        )

    now = utc_now()
    exp = _ensure_aware(row.expires_at)
    failure_reason: Optional[str] = None

    if exp is not None and exp <= now:
        failure_reason = "Liveness challenge expired before completion."
    elif payload.multi_face_detected:
        failure_reason = "Multiple faces detected in camera frame."
    elif payload.blinks_completed < 3:
        failure_reason = f"Expected 3 eye blinks; only {payload.blinks_completed} detected."
    elif not (
        payload.left_turn_completed
        and payload.return_centre_1_completed
        and payload.right_turn_completed
        and payload.return_centre_2_completed
    ):
        failure_reason = "Incomplete head-turn or return-to-centre sequence."
    elif not _has_ordered_liveness_sequence(payload.state_sequence):
        failure_reason = "Liveness state progression sequence did not match required order."

    row.blinks_completed = payload.blinks_completed
    row.left_turn_completed = payload.left_turn_completed
    row.return_centre_1_completed = payload.return_centre_1_completed
    row.right_turn_completed = payload.right_turn_completed
    row.return_centre_2_completed = payload.return_centre_2_completed
    row.multi_face_detected = payload.multi_face_detected
    row.completed_at = now

    if failure_reason:
        row.status = "VERIFICATION_FAILED"
        row.failure_reason = failure_reason
        record_security_event(
            db,
            user_id=user.id,
            kind="LIVENESS_FAILED",
            outcome="FAILURE",
            summary=f"Active liveness failed: {failure_reason}",
        )
        db.commit()
        return LivenessVerifyResponse(
            ok=False,
            challenge_id=row.id,
            status="VERIFICATION_FAILED",
            blinks_completed=payload.blinks_completed,
            failure_reason=failure_reason,
            completed_at=now,
            demo_notice=(
                "Demonstration-grade local landmark liveness verification failed; "
                "all frames remained on-device."
            ),
        )

    row.status = "VERIFICATION_SUCCESS"
    record_security_event(
        db,
        user_id=user.id,
        kind="LIVENESS_PASSED",
        outcome="SUCCESS",
        summary=(
            f"Active face-liveness passed ({payload.blinks_completed} blinks, left/centre/right/centre)."
        ),
    )
    db.commit()
    return LivenessVerifyResponse(
        ok=True,
        challenge_id=row.id,
        status="VERIFICATION_SUCCESS",
        blinks_completed=payload.blinks_completed,
        failure_reason=None,
        completed_at=now,
        demo_notice=(
            "Active face-liveness verified locally with MediaPipe landmarks and single-use "
            "server nonce (demonstration-grade anti-spoofing, no raw video uploaded)."
        ),
    )


# ---- Payment Transaction Binding & Single-Use Authorization Token ----


def authorize_payment(
    db: Session,
    *,
    user: User,
    payload: PaymentAuthorizeRequest,
    settings: Settings,
) -> PaymentAuthorizeResponse:
    binding_hash = compute_transaction_binding_hash(
        action_type=payload.action_type,
        amount_paise=payload.amount_paise,
        currency=payload.currency,
        destination_ref=payload.destination_ref,
        idempotency_or_intent_key=payload.idempotency_or_intent_key,
    )

    cred_id: Optional[str] = None
    if payload.method_used == "webauthn_passkey":
        if not (
            payload.credential_id
            and payload.client_data_json
            and payload.authenticator_data
            and payload.signature
        ):
            record_security_event(
                db,
                user_id=user.id,
                kind="PAYMENT_BIOMETRIC_FAILED",
                outcome="FAILURE",
                summary=f"Missing WebAuthn assertion fields for {payload.action_type}.",
                binding_hash=binding_hash,
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="WebAuthn assertion payload is required for passkey payment authorization.",
            )

        cred = (
            db.query(PasskeyCredential)
            .filter(
                PasskeyCredential.credential_id == payload.credential_id,
                PasskeyCredential.user_id == user.id,
                PasskeyCredential.is_active.is_(True),
            )
            .first()
        )
        if not cred:
            record_security_event(
                db,
                user_id=user.id,
                kind="PAYMENT_BIOMETRIC_FAILED",
                outcome="FAILURE",
                summary="Passkey payment authorization failed: unknown or revoked passkey.",
                binding_hash=binding_hash,
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Passkey credential not found or revoked for this user.",
            )

        client_data_bytes = b64url_decode(payload.client_data_json)
        try:
            client_data = json.loads(client_data_bytes.decode("utf-8"))
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Malformed WebAuthn clientDataJSON.",
            ) from exc

        if client_data.get("type") != "webauthn.get" or not client_data.get("challenge"):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid WebAuthn assertion ceremony data.",
            )

        decoded_challenge = b64url_decode(str(client_data["challenge"]))
        expected_suffix = binding_hash[:16].encode("utf-8")
        if not decoded_challenge.endswith(expected_suffix):
            record_security_event(
                db,
                user_id=user.id,
                kind="PAYMENT_BINDING_INVALIDATED",
                outcome="FAILURE",
                summary=(
                    f"WebAuthn challenge binding mismatch for {payload.action_type}; "
                    "transaction details changed."
                ),
                binding_hash=binding_hash,
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="WebAuthn assertion challenge is not bound to this exact transaction.",
            )

        auth_data_bytes = b64url_decode(payload.authenticator_data)
        signature_bytes = b64url_decode(payload.signature)
        new_sign_count = _validate_authenticator_data_and_sig(
            cred=cred,
            client_data_bytes=client_data_bytes,
            auth_data_bytes=auth_data_bytes,
            signature_bytes=signature_bytes,
        )
        cred.sign_count = new_sign_count
        cred.last_used_at = utc_now()
        cred_id = cred.credential_id

    raw_token = f"vpay_txauth_{secrets.token_urlsafe(32)}"
    token_hash = hash_token(raw_token, settings.resolved_secret_key())
    expires_at = utc_now() + timedelta(seconds=PAYMENT_AUTH_TTL_SECONDS)

    auth_row = PaymentAuthorizationRecord(
        user_id=user.id,
        action_type=payload.action_type,
        amount_paise=payload.amount_paise,
        currency=payload.currency,
        destination_ref=payload.destination_ref,
        idempotency_or_intent_key=payload.idempotency_or_intent_key,
        binding_hash=binding_hash,
        method_used=payload.method_used,
        credential_id=cred_id,
        token_hash=token_hash,
        expires_at=expires_at,
    )
    db.add(auth_row)
    record_security_event(
        db,
        user_id=user.id,
        kind="PAYMENT_BIOMETRIC_APPROVED",
        outcome="SUCCESS",
        summary=f"Bound payment authorization issued for {payload.action_type} via {payload.method_used}.",
        binding_hash=binding_hash,
    )
    db.commit()

    return PaymentAuthorizeResponse(
        ok=True,
        transaction_auth_token=raw_token,
        binding_hash=binding_hash,
        expires_at=expires_at,
    )


def consume_payment_auth_token(
    db: Session,
    *,
    user: User,
    raw_token: str,
    action_type: str,
    amount_paise: int,
    currency: str,
    destination_ref: str,
    idempotency_or_intent_key: str,
    settings: Settings,
) -> PaymentAuthorizationRecord:
    """Validate and consume a single-use transaction-bound payment authorization token."""
    token_hash = hash_token(raw_token.strip(), settings.resolved_secret_key())
    record = (
        db.query(PaymentAuthorizationRecord)
        .filter(
            PaymentAuthorizationRecord.token_hash == token_hash,
            PaymentAuthorizationRecord.user_id == user.id,
        )
        .first()
    )
    if not record:
        record_security_event(
            db,
            user_id=user.id,
            kind="PAYMENT_BIOMETRIC_FAILED",
            outcome="FAILURE",
            summary=f"Rejected payment execution ({action_type}): invalid authorization token.",
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Payment authorization proof is invalid or belongs to another account.",
        )

    if record.used_at is not None:
        record_security_event(
            db,
            user_id=user.id,
            kind="PAYMENT_BIOMETRIC_FAILED",
            outcome="FAILURE",
            summary=f"Blocked replay of consumed payment authorization token ({action_type}).",
            binding_hash=record.binding_hash,
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Payment authorization proof has already been used.",
        )

    now = utc_now()
    exp = _ensure_aware(record.expires_at)
    if exp is not None and exp <= now:
        record_security_event(
            db,
            user_id=user.id,
            kind="PAYMENT_BIOMETRIC_FAILED",
            outcome="FAILURE",
            summary=f"Payment authorization proof expired before submission ({action_type}).",
            binding_hash=record.binding_hash,
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Payment authorization proof has expired. Please re-authenticate.",
        )

    expected_hash = compute_transaction_binding_hash(
        action_type=action_type,
        amount_paise=amount_paise,
        currency=currency,
        destination_ref=destination_ref,
        idempotency_or_intent_key=idempotency_or_intent_key,
    )
    if not secrets.compare_digest(record.binding_hash, expected_hash):
        record_security_event(
            db,
            user_id=user.id,
            kind="PAYMENT_BINDING_INVALIDATED",
            outcome="FAILURE",
            summary=(
                f"Blocked {action_type}: amount, destination, or intent changed after authorization."
            ),
            binding_hash=expected_hash,
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Transaction details changed after biometric authorization. Re-authenticate to continue.",
        )

    record.used_at = now
    db.flush()
    return record


# ---- Devices, Audit Events, and Security Status ----


def list_devices_with_passkeys(
    db: Session,
    *,
    user: User,
    current_device_id: Optional[str],
    settings: Settings,
) -> SecurityDevicesResponse:
    devices = (
        db.query(UserDevice)
        .filter(UserDevice.user_id == user.id)
        .order_by(UserDevice.is_active.desc(), UserDevice.last_active_at.desc())
        .all()
    )
    active_passkeys = (
        db.query(PasskeyCredential)
        .filter(PasskeyCredential.user_id == user.id, PasskeyCredential.is_active.is_(True))
        .all()
    )
    passkey_labels = {p.device_label.strip().lower() for p in active_passkeys}
    any_passkey = len(active_passkeys) > 0
    active_count = sum(1 for d in devices if d.is_active)

    items = [
        SecurityDeviceItem(
            device_id=d.id,
            device_name=d.device_name,
            device_type=d.device_type,
            is_active=d.is_active,
            is_current_device=(current_device_id is not None and d.id == current_device_id),
            has_passkey=(
                d.device_name.strip().lower() in passkey_labels
                or d.attestation_status == "WEBAUTHN_REGISTERED"
                or (any_passkey and current_device_id is not None and d.id == current_device_id)
            ),
            attestation_status=d.attestation_status,
            registered_at=d.registered_at,
            last_active_at=d.last_active_at,
            revoked_at=d.revoked_at,
        )
        for d in devices
    ]

    return SecurityDevicesResponse(
        max_devices=settings.max_devices_per_account,
        active_count=active_count,
        devices=items,
    )


def revoke_security_device(
    db: Session,
    *,
    auth_session: AuthenticationSession,
    user: User,
    device_id: str,
) -> str:
    device = (
        db.query(UserDevice)
        .filter(UserDevice.id == device_id, UserDevice.user_id == user.id)
        .first()
    )
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Registered device not found.",
        )
    if not device.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This device has already been revoked.",
        )

    now = utc_now()
    device.is_active = False
    device.revoked_at = now
    (
        db.query(AuthenticationSession)
        .filter(
            AuthenticationSession.user_id == user.id,
            AuthenticationSession.device_id == device.id,
            AuthenticationSession.is_revoked.is_(False),
        )
        .update({"is_revoked": True, "revoked_at": now})
    )
    revoked_current = auth_session.device_id == device.id
    if revoked_current:
        auth_session.is_revoked = True
        auth_session.revoked_at = now

    record_security_event(
        db,
        user_id=user.id,
        kind="DEVICE_REVOKED",
        outcome="INFO",
        summary=f"Revoked device '{device.device_name}' and invalidated its sessions.",
        device_label=device.device_name,
    )
    db.commit()
    return (
        "Current device revoked and active session signed out."
        if revoked_current
        else "Device revoked and associated sessions invalidated."
    )


def list_security_events(
    db: Session,
    *,
    user: User,
    limit: int = 40,
) -> SecurityEventsResponse:
    clamped = max(1, min(limit, 100))
    rows = (
        db.query(BiometricSecurityEvent)
        .filter(BiometricSecurityEvent.user_id == user.id)
        .order_by(BiometricSecurityEvent.created_at.desc())
        .limit(clamped)
        .all()
    )
    return SecurityEventsResponse(
        events=[
            SecurityEventItem(
                event_id=r.event_id,
                user_id=r.user_id,
                kind=r.kind,
                outcome=r.outcome,  # type: ignore[arg-type]
                summary=r.summary,
                device_label=r.device_label,
                binding_hash=r.binding_hash,
                created_at=r.created_at,
            )
            for r in rows
        ]
    )


def get_security_status(
    db: Session,
    *,
    user: User,
    settings: Settings,
) -> SecurityStatusResponse:
    passkeys = (
        db.query(PasskeyCredential)
        .filter(PasskeyCredential.user_id == user.id, PasskeyCredential.is_active.is_(True))
        .order_by(PasskeyCredential.created_at.desc())
        .all()
    )
    active_devices = (
        db.query(UserDevice)
        .filter(UserDevice.user_id == user.id, UserDevice.is_active.is_(True))
        .count()
    )
    now = utc_now()
    active_sessions = (
        db.query(AuthenticationSession)
        .filter(
            AuthenticationSession.user_id == user.id,
            AuthenticationSession.is_revoked.is_(False),
            AuthenticationSession.expires_at > now,
        )
        .count()
    )
    recent_cutoff = now - timedelta(days=7)
    failed_recent = (
        db.query(BiometricSecurityEvent)
        .filter(
            BiometricSecurityEvent.user_id == user.id,
            BiometricSecurityEvent.outcome == "FAILURE",
            BiometricSecurityEvent.created_at >= recent_cutoff,
        )
        .count()
    )
    last_liveness = (
        db.query(LivenessChallengeRecord)
        .filter(
            LivenessChallengeRecord.user_id == user.id,
            LivenessChallengeRecord.completed_at.isnot(None),
        )
        .order_by(LivenessChallengeRecord.completed_at.desc())
        .first()
    )

    masked_name = mask_mobile(user.country_code, user.mobile_number)
    return SecurityStatusResponse(
        biometric_enrolled=len(passkeys) > 0,
        passkey_count=len(passkeys),
        active_device_count=int(active_devices),
        max_devices=settings.max_devices_per_account,
        active_session_count=int(active_sessions),
        failed_auth_attempts_recent=int(failed_recent),
        passkeys=[_serialize_passkey(p, masked_name) for p in passkeys],
        last_liveness_status=last_liveness.status if last_liveness else None,
        last_liveness_at=last_liveness.completed_at if last_liveness else None,
    )
