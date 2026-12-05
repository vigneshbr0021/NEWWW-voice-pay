"""Stage 11 Advanced Cryptography, Ownership Lineage & Double-Spending Protection Service.

Implements:
- Per-user / per-device Ed25519 key registration, rotation, and revocation verification
- Authorized server-side encrypted-dev-vault signing (never exposes private keys; blocks cross-user/revoked signing)
- Independent Ed25519 + backward-compatible ECDSA P-256 signature verification
- Deterministic canonical SHA-256 transaction hashing & hash-chaining
- 10-point offline transfer validation with explicit 9-state transfer state machine
- Atomic spent-output double-spend protection (`spent_outputs` UNIQUE(output_id)), replay nonce
  tracking, monotonic sequence validation, rollback detection, and risk-limited offline caps
- Full ownership lineage & value conservation auditing (Issuer -> Swathi -> Rahul -> Priya)
- Honest hardware security posture reporting and conflict evidence recording
"""

from __future__ import annotations

import base64
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.crypto_security import (
    CryptographicKey,
    DeviceSecurityRecord,
    ReplayProtectionRecord,
    SpentOutputRecord,
    TransactionHashRecord,
)
from app.models.device import UserDevice
from app.models.offline import (
    DeviceKeyReference,
    DigitalValueOutput,
    OfflineConflictRecord,
    OfflineSyncRecord,
    OfflineTransaction,
    OwnershipTransfer,
)
from app.models.user import User
from app.schemas.crypto_security import (
    CheckDoubleSpendRequest,
    CheckDoubleSpendResponse,
    CryptoSignRequest,
    CryptoSignResponse,
    CryptoVerifyRequest,
    CryptoVerifyResponse,
    DoubleSpendCheckItem,
    KeyRegisterRequest,
    KeyRotateRequest,
    LineageHopAudit,
    OfflineSecurityStatusResponse,
    OwnershipVerifyRequest,
    OwnershipVerifyResponse,
    PublicKeyResponse,
    ReportConflictRequest,
    ReportConflictResponse,
    TransactionHashRequest,
    TransactionHashResponse,
    ValidateTransferRequest,
    ValidateTransferResponse,
    VerifyLineageResponse,
)
from app.security import utc_now
from app.services.offline_crypto import OFFLINE_ISSUER_ID
from app.services.offline_service import (
    DEMO_OFFLINE_DISCLAIMER,
    _user_name_map,
    _verify_issuer_output_sig,
)
from app.services.stage11_crypto import (
    CLIENT_OR_HARDWARE_STORAGE_TIER,
    CRYPTO_FORMAT_VERSION,
    DEV_ENCRYPTED_STORAGE_TIER,
    PRIMARY_SIGNATURE_ALGORITHM,
    STAGE11_ISSUER_ID,
    canonicalize_payload,
    compute_canonical_transaction_hash,
    compute_public_key_fingerprint,
    generate_ed25519_keypair_encrypted,
    load_ed25519_public_key,
    sha256_hex,
    sign_with_encrypted_ed25519_envelope,
    stage11_issuer_keys,
    verify_signature_versioned,
)
from cryptography.hazmat.primitives import serialization

STAGE11_SECURITY_LIMITATION_NOTICE = (
    "Hardware Security Notice: Ordinary disconnected smartphones cannot guarantee absolute "
    "double-spending prevention if local storage or software keys are cloned or rolled back. "
    "Where hardware-backed keystores and monotonic hardware counters are unavailable, VoicePay "
    "operates in RISK_LIMITED_SOFTWARE_MODE with offline spend caps, expiry windows, rollback "
    "watermarks, and synchronization conflict detection."
)


def _ensure_aware(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _assert_device_belongs_to_user_and_active(
    db: Session,
    user: User,
    device_id: str,
) -> Optional[UserDevice]:
    """Verify device ownership & revocation status. Rejects cross-user or revoked devices."""
    sec = (
        db.query(DeviceSecurityRecord)
        .filter(
            DeviceSecurityRecord.device_id == device_id,
            DeviceSecurityRecord.user_id == user.id,
        )
        .first()
    )
    if sec and sec.is_revoked:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Device {device_id} has been revoked and cannot sign or authorize transfers.",
        )

    # Check if this device_id belongs to another user in cryptographic_keys or user_devices
    foreign_key = (
        db.query(CryptographicKey)
        .filter(
            CryptographicKey.device_id == device_id,
            CryptographicKey.user_id != user.id,
        )
        .first()
    )
    if foreign_key:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Unauthorized device access: device belongs to another VoicePay account.",
        )

    dev_row = db.query(UserDevice).filter(UserDevice.id == device_id).first()
    if dev_row:
        if dev_row.user_id != user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Unauthorized device access: device belongs to another VoicePay account.",
            )
        if not dev_row.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Device has been revoked and is no longer permitted for cryptographic operations.",
            )
    return dev_row


def ensure_device_security_record(
    db: Session,
    user_id: str,
    device_id: str,
) -> DeviceSecurityRecord:
    rec = (
        db.query(DeviceSecurityRecord)
        .filter(
            DeviceSecurityRecord.user_id == user_id,
            DeviceSecurityRecord.device_id == device_id,
        )
        .first()
    )
    if not rec:
        rec = DeviceSecurityRecord(
            user_id=user_id,
            device_id=device_id,
            hardware_backed_keystore=False,
            hardware_counter_available=False,
            protection_mode="RISK_LIMITED_SOFTWARE_MODE",
            last_known_sequence=0,
            highest_seen_sequence=0,
            rollback_detected_count=0,
            offline_spent_since_sync_paise=0,
            max_offline_spend_paise=500_000,
            offline_tx_since_sync=0,
            max_offline_tx_before_sync=10,
            offline_validity_hours=48,
            is_revoked=False,
        )
        db.add(rec)
        db.flush()
    return rec


def _serialize_public_key(key: CryptographicKey) -> PublicKeyResponse:
    notice = (
        "Hardware-backed key attestation declared by device."
        if key.hardware_backed
        else "Development encrypted software key vault (AES-256-GCM, non-production). Hardware protection unavailable."
    )
    return PublicKeyResponse(
        key_id=key.key_id,
        user_id=key.user_id,
        device_id=key.device_id,
        algorithm=key.algorithm,
        crypto_version=key.crypto_version,
        key_version=key.key_version,
        public_key_pem=key.public_key_pem,
        public_key_b64=key.public_key_b64,
        public_key_fingerprint=key.public_key_fingerprint,
        hardware_backed=key.hardware_backed,
        storage_tier=key.storage_tier,
        status=key.status,
        rotated_from_key_id=key.rotated_from_key_id,
        created_at=key.created_at,
        security_notice=notice,
    )


def register_device_key(
    db: Session,
    user: User,
    payload: KeyRegisterRequest,
) -> PublicKeyResponse:
    """Register or provision a per-user/per-device Ed25519 key pair (never exposes private keys)."""
    _assert_device_belongs_to_user_and_active(db, user, payload.device_id)
    ensure_device_security_record(db, user.id, payload.device_id)

    existing = (
        db.query(CryptographicKey)
        .filter(
            CryptographicKey.user_id == user.id,
            CryptographicKey.device_id == payload.device_id,
            CryptographicKey.status == "ACTIVE",
        )
        .first()
    )
    if existing and not payload.public_key_pem:
        db.commit()
        return _serialize_public_key(existing)

    now = utc_now()
    next_version = 1
    rotated_from: Optional[str] = None
    if existing:
        existing.status = "ROTATED"
        existing.rotated_at = now
        next_version = existing.key_version + 1
        rotated_from = existing.key_id

    if payload.public_key_pem:
        try:
            pub_obj = load_ed25519_public_key(payload.public_key_pem)
            pub_pem = pub_obj.public_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PublicFormat.SubjectPublicKeyInfo,
            ).decode("utf-8")
            pub_raw = pub_obj.public_bytes(
                encoding=serialization.Encoding.Raw,
                format=serialization.PublicFormat.Raw,
            )
            pub_b64 = base64.b64encode(pub_raw).decode("ascii")
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid Ed25519 public key supplied: {exc}",
            ) from exc

        fp = compute_public_key_fingerprint(pub_pem)
        key_row = CryptographicKey(
            key_id=f"ed25519_{fp[:16]}_v{next_version}_{secrets.token_hex(3)}",
            user_id=user.id,
            device_id=payload.device_id,
            algorithm="ED25519",
            crypto_version=CRYPTO_FORMAT_VERSION,
            key_version=next_version,
            public_key_pem=pub_pem,
            public_key_b64=pub_b64,
            public_key_fingerprint=fp,
            encrypted_private_key_b64=None,
            encryption_nonce_b64=None,
            hardware_backed=payload.hardware_backed,
            storage_tier=CLIENT_OR_HARDWARE_STORAGE_TIER,
            status="ACTIVE",
            rotated_from_key_id=rotated_from,
            created_at=now,
        )
    else:
        generated = generate_ed25519_keypair_encrypted(
            owner_scope=f"user:{user.id}:device:{payload.device_id}",
            key_version=next_version,
        )
        key_row = CryptographicKey(
            key_id=generated.key_id,
            user_id=user.id,
            device_id=payload.device_id,
            algorithm="ED25519",
            crypto_version=CRYPTO_FORMAT_VERSION,
            key_version=next_version,
            public_key_pem=generated.public_key_pem,
            public_key_b64=generated.public_key_b64,
            public_key_fingerprint=generated.public_key_fingerprint,
            encrypted_private_key_b64=generated.encrypted_private_key_b64,
            encryption_nonce_b64=generated.encryption_nonce_b64,
            hardware_backed=False,
            storage_tier=DEV_ENCRYPTED_STORAGE_TIER,
            status="ACTIVE",
            rotated_from_key_id=rotated_from,
            created_at=now,
        )

    db.add(key_row)
    # Mirror public key reference into Stage 10 `device_key_references` for unified lookup
    db.add(
        DeviceKeyReference(
            key_ref_id=key_row.key_id,
            user_id=user.id,
            device_id=None,
            algorithm=key_row.algorithm,
            public_key_pem_or_jwk=key_row.public_key_pem,
            public_key_fingerprint=key_row.public_key_fingerprint,
            hardware_backed=key_row.hardware_backed,
            key_storage_notice=key_row.storage_tier,
            is_active=True,
        )
    )
    db.commit()
    return _serialize_public_key(key_row)


def rotate_device_key(
    db: Session,
    user: User,
    payload: KeyRotateRequest,
) -> PublicKeyResponse:
    """Rotate an active device key, marking prior key ROTATED and issuing a new key_version."""
    _assert_device_belongs_to_user_and_active(db, user, payload.device_id)
    now = utc_now()
    active_keys = (
        db.query(CryptographicKey)
        .filter(
            CryptographicKey.user_id == user.id,
            CryptographicKey.device_id == payload.device_id,
            CryptographicKey.status == "ACTIVE",
        )
        .all()
    )
    prev_version = max((k.key_version for k in active_keys), default=0)
    prev_key_id = active_keys[0].key_id if active_keys else None
    for old in active_keys:
        old.status = "ROTATED"
        old.rotated_at = now

    next_version = prev_version + 1
    generated = generate_ed25519_keypair_encrypted(
        owner_scope=f"user:{user.id}:device:{payload.device_id}",
        key_version=next_version,
    )
    new_key = CryptographicKey(
        key_id=generated.key_id,
        user_id=user.id,
        device_id=payload.device_id,
        algorithm="ED25519",
        crypto_version=CRYPTO_FORMAT_VERSION,
        key_version=next_version,
        public_key_pem=generated.public_key_pem,
        public_key_b64=generated.public_key_b64,
        public_key_fingerprint=generated.public_key_fingerprint,
        encrypted_private_key_b64=generated.encrypted_private_key_b64,
        encryption_nonce_b64=generated.encryption_nonce_b64,
        hardware_backed=False,
        storage_tier=DEV_ENCRYPTED_STORAGE_TIER,
        status="ACTIVE",
        rotated_from_key_id=prev_key_id,
        created_at=now,
    )
    db.add(new_key)
    db.commit()
    return _serialize_public_key(new_key)


def revoke_device_security(
    db: Session,
    user: User,
    device_id: str,
    reason: str = "User revoked device",
) -> DeviceSecurityRecord:
    """Revoke a device and mark all its active cryptographic keys REVOKED."""
    _assert_device_belongs_to_user_and_active(db, user, device_id)
    now = utc_now()
    sec = ensure_device_security_record(db, user.id, device_id)
    sec.is_revoked = True
    sec.revoked_reason = reason
    sec.updated_at = now

    keys = (
        db.query(CryptographicKey)
        .filter(
            CryptographicKey.user_id == user.id,
            CryptographicKey.device_id == device_id,
            CryptographicKey.status == "ACTIVE",
        )
        .all()
    )
    for k in keys:
        k.status = "REVOKED"
        k.revoked_at = now
    db.commit()
    return sec


def get_device_public_key(
    db: Session,
    device_id: str,
) -> PublicKeyResponse:
    """Return ONLY the public key & metadata for a device (never private key material)."""
    key = (
        db.query(CryptographicKey)
        .filter(
            CryptographicKey.device_id == device_id,
            CryptographicKey.status == "ACTIVE",
        )
        .order_by(CryptographicKey.key_version.desc())
        .first()
    )
    if not key:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No active public key registered for device {device_id}.",
        )
    return _serialize_public_key(key)


def sign_authorized_payload(
    db: Session,
    user: User,
    payload: CryptoSignRequest,
) -> CryptoSignResponse:
    """Sign a canonical JSON payload strictly for the authenticated user's own active device."""
    _assert_device_belongs_to_user_and_active(db, user, payload.device_id)

    # Prevent signing transactions claiming another user as sender_id
    claimed_sender = payload.payload.get("sender_id")
    if claimed_sender is not None and str(claimed_sender) != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Authorization denied: cannot sign a payload on behalf of another user.",
        )

    key = (
        db.query(CryptographicKey)
        .filter(
            CryptographicKey.user_id == user.id,
            CryptographicKey.device_id == payload.device_id,
            CryptographicKey.status == "ACTIVE",
        )
        .order_by(CryptographicKey.key_version.desc())
        .first()
    )
    if not key:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No active cryptographic key found for this device. Register a device key first.",
        )
    if not key.encrypted_private_key_b64 or not key.encryption_nonce_b64:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Key is client/hardware-held; perform signing inside the device keystore rather than the server.",
        )

    canonical_str, digest = compute_canonical_transaction_hash(payload.payload)
    aad = f"user:{user.id}:device:{payload.device_id}:{key.key_id}:v{key.key_version}"
    sig_b64 = sign_with_encrypted_ed25519_envelope(
        key.encrypted_private_key_b64,
        key.encryption_nonce_b64,
        aad,
        canonical_str,
    )

    return CryptoSignResponse(
        key_id=key.key_id,
        device_id=key.device_id,
        algorithm=key.algorithm,
        crypto_version=key.crypto_version,
        canonical_payload=canonical_str,
        payload_sha256=digest,
        signature_b64=sig_b64,
        public_key_pem=key.public_key_pem,
        public_key_fingerprint=key.public_key_fingerprint,
        storage_tier=key.storage_tier,
    )


def verify_crypto_signature(payload: CryptoVerifyRequest) -> CryptoVerifyResponse:
    """Independently compute canonical SHA-256 hash and verify Ed25519 / ECDSA P-256 signature."""
    canonical_str, computed_hash = compute_canonical_transaction_hash(payload.payload)
    hash_ok = payload.expected_sha256 is None or (computed_hash == payload.expected_sha256)
    sig_ok = verify_signature_versioned(
        payload.algorithm,
        payload.public_key,
        canonical_str,
        payload.signature_b64,
    )
    valid = bool(hash_ok and sig_ok)
    detail = (
        f"{payload.algorithm} cryptographic signature and SHA-256 canonical digest verified."
        if valid
        else (
            "SHA-256 canonical digest mismatch (payload modified)."
            if not hash_ok
            else f"{payload.algorithm} signature verification failed (invalid key or altered payload)."
        )
    )
    return CryptoVerifyResponse(
        valid=valid,
        signature_valid=sig_ok,
        hash_matches=hash_ok,
        algorithm=payload.algorithm,
        canonical_payload=canonical_str,
        computed_sha256=computed_hash,
        detail=detail,
    )


def hash_canonical_transaction(payload: TransactionHashRequest) -> TransactionHashResponse:
    """Compute deterministic canonical JSON and SHA-256 hash over Stage 11 transaction schema."""
    canonical_str, tx_hash = compute_canonical_transaction_hash(payload.payload.model_dump())
    return TransactionHashResponse(
        crypto_version=payload.payload.crypto_version,
        canonical_payload=canonical_str,
        transaction_hash=tx_hash,
        previous_transaction_hash=payload.payload.previous_transaction_hash,
    )


def _verify_any_issuer_signature(output: DigitalValueOutput) -> bool:
    """Verify either Stage 11 Ed25519 issuer signature or Stage 10 ECDSA P-256 issuer signature."""
    if output.issuer_id == STAGE11_ISSUER_ID:
        canonical = canonicalize_payload(
            {
                "creation_transaction_id": output.creation_transaction_id,
                "currency": output.currency,
                "issuer_id": output.issuer_id,
                "output_id": output.output_id,
                "owner_id": output.current_owner_id,
                "protocol_version": CRYPTO_FORMAT_VERSION,
                "value_paise": output.value_paise,
            }
        )
        return stage11_issuer_keys.verify_canonical(canonical, output.issuer_signature)
    return _verify_issuer_output_sig(output)


def verify_output_lineage(db: Session, output_id: str) -> VerifyLineageResponse:
    """Trace and verify the complete ownership lineage chain and strict value conservation."""
    target = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.output_id == output_id)
        .first()
    )
    if not target:
        return VerifyLineageResponse(
            valid=False,
            output_id=output_id,
            value_conserved=False,
            issuer_verified=False,
            hop_count=0,
            hops=[],
            checks=[],
            errors=[f"Digital value output {output_id} was not found."],
        )

    chain_rows: List[OwnershipTransfer] = []
    visited = set()
    cursor: Optional[str] = output_id
    guard = 0
    while cursor and cursor not in visited and guard < 25:
        guard += 1
        visited.add(cursor)
        hop = (
            db.query(OwnershipTransfer)
            .filter(OwnershipTransfer.child_output_id == cursor)
            .first()
        )
        if not hop:
            break
        chain_rows.insert(0, hop)
        cursor = hop.parent_output_id

    checks: List[str] = []
    errors: List[str] = []

    if not chain_rows:
        errors.append("No ownership transfer lineage records exist for this output.")

    # Verify root issuance and each hop's value conservation
    root_issuer_id: Optional[str] = None
    root_amount = 0
    issuer_ok = _verify_any_issuer_signature(target)
    if issuer_ok:
        checks.append(f"Issuer cryptographic signature verified on output {output_id}.")
    else:
        errors.append(f"Issuer cryptographic signature verification FAILED on output {output_id}.")

    value_conserved = True
    if chain_rows:
        root_hop = chain_rows[0]
        root_issuer_id = root_hop.from_owner_id
        root_amount = root_hop.amount_paise
        if root_hop.transfer_role != "ISSUANCE":
            errors.append("Lineage does not trace back to an authorized ISSUANCE root.")
        else:
            checks.append(f"Root issuance verified ({root_hop.from_owner_id}, {root_amount} paise).")

        for hop in chain_rows:
            if hop.transfer_role != "ISSUANCE" and hop.parent_output_id:
                parent_out = (
                    db.query(DigitalValueOutput)
                    .filter(DigitalValueOutput.output_id == hop.parent_output_id)
                    .first()
                )
                if not parent_out:
                    value_conserved = False
                    errors.append(f"Missing parent output {hop.parent_output_id} in lineage.")
                    continue
                # Verify all children produced by this transaction conserve exact parent value
                tx_children = (
                    db.query(DigitalValueOutput)
                    .filter(DigitalValueOutput.creation_transaction_id == hop.transaction_id)
                    .all()
                )
                tx_inputs = (
                    db.query(DigitalValueOutput)
                    .filter(DigitalValueOutput.spent_by_transaction_id == hop.transaction_id)
                    .all()
                )
                if tx_inputs and tx_children:
                    in_sum = sum(i.value_paise for i in tx_inputs)
                    out_sum = sum(c.value_paise for c in tx_children)
                    if in_sum != out_sum:
                        value_conserved = False
                        errors.append(
                            f"Value conservation violation in tx {hop.transaction_id}: inputs={in_sum}, outputs={out_sum}."
                        )
            if not hop.signature_verified:
                errors.append(f"Hop {hop.transaction_id} lacks verified transfer signature.")

    if value_conserved and chain_rows:
        checks.append("Value conservation verified across every ownership transition (zero creation/destruction).")

    user_ids: List[str] = []
    for h in chain_rows:
        user_ids.extend([h.from_owner_id, h.to_owner_id])
    names = _user_name_map(db, user_ids)

    audit_hops = [
        LineageHopAudit(
            hop_index=idx + 1,
            transaction_id=h.transaction_id,
            parent_output_id=h.parent_output_id,
            child_output_id=h.child_output_id,
            from_owner_id=h.from_owner_id,
            from_owner_name=names.get(h.from_owner_id, h.from_owner_id),
            to_owner_id=h.to_owner_id,
            to_owner_name=names.get(h.to_owner_id, h.to_owner_id),
            transfer_role=h.transfer_role,
            amount_paise=h.amount_paise,
            signature_verified=h.signature_verified,
            sync_status=h.sync_status,
            created_at=h.created_at,
        )
        for idx, h in enumerate(chain_rows)
    ]

    valid = bool(len(errors) == 0 and issuer_ok and value_conserved and len(chain_rows) > 0)
    return VerifyLineageResponse(
        valid=valid,
        output_id=output_id,
        root_issuer_id=root_issuer_id,
        root_amount_paise=root_amount,
        current_amount_paise=target.value_paise,
        value_conserved=value_conserved,
        issuer_verified=issuer_ok,
        hop_count=len(audit_hops),
        hops=audit_hops,
        checks=checks,
        errors=errors,
    )


def verify_ownership(
    db: Session,
    payload: OwnershipVerifyRequest,
) -> OwnershipVerifyResponse:
    """Verify current owner, issuer authenticity, lineage, value conservation, and spent state."""
    out = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.output_id == payload.output_id)
        .first()
    )
    if not out:
        return OwnershipVerifyResponse(
            valid=False,
            output_id=payload.output_id,
            status="NOT_FOUND",
            issuer_verified=False,
            ownership_verified=False,
            lineage_verified=False,
            value_conserved=False,
            is_spent=False,
            checks=[],
            errors=[f"Digital value output {payload.output_id} does not exist."],
        )

    checks: List[str] = []
    errors: List[str] = []

    spent_row = (
        db.query(SpentOutputRecord)
        .filter(SpentOutputRecord.output_id == out.output_id)
        .first()
    )
    is_spent = bool(
        spent_row is not None or out.status == "SPENT" or out.spent_by_transaction_id is not None
    )
    if is_spent:
        checks.append(f"Output is already consumed by transaction {out.spent_by_transaction_id or spent_row.spent_by_transaction_id}.")
    else:
        checks.append(f"Output is unspent and currently {out.status}.")

    ownership_ok = (
        payload.expected_owner_id is None or out.current_owner_id == payload.expected_owner_id
    )
    if ownership_ok:
        checks.append("Current owner matches expected owner identity.")
    else:
        errors.append(
            f"Ownership mismatch: output belongs to {out.current_owner_id}, not {payload.expected_owner_id}."
        )

    lineage = verify_output_lineage(db, out.output_id)
    checks.extend(lineage.checks)
    errors.extend(lineage.errors)

    names = _user_name_map(db, [out.current_owner_id])
    valid = bool(ownership_ok and lineage.valid and not is_spent and out.status in ("AVAILABLE", "PENDING_SYNC"))
    return OwnershipVerifyResponse(
        valid=valid,
        output_id=out.output_id,
        current_owner_id=out.current_owner_id,
        current_owner_name=names.get(out.current_owner_id, out.current_owner_id),
        amount_paise=out.value_paise,
        status=out.status,
        issuer_verified=lineage.issuer_verified,
        ownership_verified=ownership_ok,
        lineage_verified=lineage.valid,
        value_conserved=lineage.value_conserved,
        is_spent=is_spent,
        checks=checks,
        errors=errors,
    )


def check_double_spend(
    db: Session,
    user: User,
    payload: CheckDoubleSpendRequest,
) -> CheckDoubleSpendResponse:
    """Inspect outputs against atomic `spent_outputs`, duplicate transactions, and sequence rollback."""
    items: List[DoubleSpendCheckItem] = []
    warnings: List[str] = []
    double_spend_detected = False
    dup_tx_detected = False
    rollback_detected = False

    if payload.transaction_id:
        existing_hash = (
            db.query(TransactionHashRecord)
            .filter(TransactionHashRecord.transaction_id == payload.transaction_id)
            .first()
        )
        existing_off = (
            db.query(OfflineTransaction)
            .filter(OfflineTransaction.transaction_id == payload.transaction_id)
            .first()
        )
        if existing_hash or existing_off:
            dup_tx_detected = True
            warnings.append(f"Duplicate transaction ID {payload.transaction_id} already exists.")

    if payload.sender_device_id and payload.sequence_number is not None:
        sec = (
            db.query(DeviceSecurityRecord)
            .filter(
                DeviceSecurityRecord.user_id == user.id,
                DeviceSecurityRecord.device_id == payload.sender_device_id,
            )
            .first()
        )
        if sec and payload.sequence_number <= sec.highest_seen_sequence:
            rollback_detected = True
            sec.rollback_detected_count += 1
            db.commit()
            warnings.append(
                f"Sequence rollback/replay detected on device {payload.sender_device_id}: "
                f"submitted seq {payload.sequence_number} <= highest watermark {sec.highest_seen_sequence}."
            )

    for oid in payload.output_ids:
        spent_row = db.query(SpentOutputRecord).filter(SpentOutputRecord.output_id == oid).first()
        out_row = db.query(DigitalValueOutput).filter(DigitalValueOutput.output_id == oid).first()

        spent_tx = (
            spent_row.spent_by_transaction_id
            if spent_row
            else (out_row.spent_by_transaction_id if out_row else None)
        )
        is_spent = bool(spent_row is not None or (out_row and out_row.status == "SPENT"))
        conflict = bool(is_spent and payload.transaction_id and spent_tx != payload.transaction_id)

        if is_spent:
            double_spend_detected = True
            warnings.append(
                f"Output {oid} was already consumed by transaction {spent_tx or 'UNKNOWN'}."
            )

        items.append(
            DoubleSpendCheckItem(
                output_id=oid,
                is_spent=is_spent,
                spent_by_transaction_id=spent_tx,
                conflict_detected=conflict or is_spent,
                status=out_row.status if out_row else "NOT_FOUND",
            )
        )

    safe = not (double_spend_detected or dup_tx_detected or rollback_detected)
    return CheckDoubleSpendResponse(
        safe_to_spend=safe,
        double_spend_detected=double_spend_detected,
        duplicate_transaction_detected=dup_tx_detected,
        rollback_detected=rollback_detected,
        items=items,
        warnings=warnings,
        security_limitation_notice=STAGE11_SECURITY_LIMITATION_NOTICE,
    )


def validate_offline_transfer_stage11(
    db: Session,
    payload: ValidateTransferRequest,
) -> ValidateTransferResponse:
    """Comprehensive 10-point cryptographic & double-spend validation before accepting a transfer."""
    cp = payload.canonical_payload
    canonical_str, tx_hash = compute_canonical_transaction_hash(cp.model_dump())

    checks: List[str] = []
    errors: List[str] = []

    # 1. Sender digital signature verification
    sig_ok = verify_signature_versioned(
        payload.algorithm,
        payload.sender_public_key,
        canonical_str,
        payload.sender_signature_b64,
    )
    if sig_ok:
        checks.append(f"Sender {payload.algorithm} signature verified over SHA-256 canonical payload.")
    else:
        errors.append(f"Sender {payload.algorithm} signature verification FAILED.")

    # 2. Device revocation check
    device_ok = True
    if payload.sender_device_id:
        sec = (
            db.query(DeviceSecurityRecord)
            .filter(DeviceSecurityRecord.device_id == payload.sender_device_id)
            .first()
        )
        if sec and sec.is_revoked:
            device_ok = False
            errors.append(f"Sender device {payload.sender_device_id} is REVOKED.")
        dev = db.query(UserDevice).filter(UserDevice.id == payload.sender_device_id).first()
        if dev and not dev.is_active:
            device_ok = False
            errors.append(f"Sender device {payload.sender_device_id} is inactive/revoked.")
    if device_ok:
        checks.append("Sender device identity authorized.")

    # 3. Expiry check
    now = utc_now()
    not_expired = payload.expires_at is None or _ensure_aware(payload.expires_at) >= now
    if not_expired:
        checks.append("Transfer is within its offline validity window.")
    else:
        errors.append("Offline transfer has EXPIRED.")

    # 4. Replay / duplicate transaction ID & challenge nonce check
    replay_ok = True
    dup_hash = (
        db.query(TransactionHashRecord)
        .filter(TransactionHashRecord.transaction_id == cp.transaction_id)
        .first()
    )
    dup_off = (
        db.query(OfflineTransaction)
        .filter(OfflineTransaction.transaction_id == cp.transaction_id)
        .first()
    )
    if dup_hash or dup_off:
        replay_ok = False
        errors.append(f"Replay rejected: transaction_id {cp.transaction_id} already recorded.")

    challenge_to_check = payload.receiver_challenge_nonce or cp.receiver_challenge
    if len(challenge_to_check.strip()) < 8:
        replay_ok = False
        errors.append("Invalid or empty receiver challenge nonce.")
    else:
        consumed_chal = (
            db.query(ReplayProtectionRecord)
            .filter(
                ReplayProtectionRecord.challenge_nonce == challenge_to_check,
                ReplayProtectionRecord.is_consumed.is_(True),
            )
            .first()
        )
        if consumed_chal:
            replay_ok = False
            errors.append(f"Challenge nonce {challenge_to_check} was already consumed (replay blocked).")
    if replay_ok:
        checks.append("Transaction ID uniqueness and receiver challenge replay checks passed.")

    # 5. Sequence monotonicity & rollback check
    seq_ok = True
    if payload.sender_device_id:
        sec = (
            db.query(DeviceSecurityRecord)
            .filter(
                DeviceSecurityRecord.user_id == cp.sender_id,
                DeviceSecurityRecord.device_id == payload.sender_device_id,
            )
            .first()
        )
        if sec and cp.sequence_number <= sec.highest_seen_sequence:
            seq_ok = False
            errors.append(
                f"Invalid/rolled-back sequence number {cp.sequence_number} <= {sec.highest_seen_sequence}."
            )
    if seq_ok:
        checks.append(f"Monotonic sequence number #{cp.sequence_number} validated.")

    # 6. Inputs, Ownership, Issuer Authenticity, Lineage, Double-Spend & Value Conservation
    issuer_ok = True
    ownership_ok = True
    lineage_ok = True
    no_double_spend = True
    value_conserved = True

    if cp.sender_id == cp.receiver_id:
        ownership_ok = False
        errors.append("Invalid receiver: sender and receiver cannot be identical.")

    receiver_exists = db.query(User).filter(User.id == cp.receiver_id).first()
    if not receiver_exists:
        ownership_ok = False
        errors.append(f"Invalid receiver: user {cp.receiver_id} is not registered.")

    unique_inputs = list(dict.fromkeys(cp.input_output_ids))
    if len(unique_inputs) != len(cp.input_output_ids):
        no_double_spend = False
        errors.append("Duplicate input output IDs within the same transaction.")

    inputs = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.output_id.in_(unique_inputs))
        .all()
    )
    if len(inputs) != len(unique_inputs):
        lineage_ok = False
        ownership_ok = False
        errors.append("One or more referenced parent digital value outputs do not exist.")
    else:
        for inp in inputs:
            if inp.current_owner_id != cp.sender_id:
                ownership_ok = False
                errors.append(f"Invalid sender: output {inp.output_id} is owned by {inp.current_owner_id}, not {cp.sender_id}.")
            if not _verify_any_issuer_signature(inp):
                issuer_ok = False
                errors.append(f"Issuer signature invalid on input output {inp.output_id}.")
            spent_row = (
                db.query(SpentOutputRecord)
                .filter(SpentOutputRecord.output_id == inp.output_id)
                .first()
            )
            if spent_row or inp.status == "SPENT" or inp.spent_by_transaction_id is not None:
                no_double_spend = False
                errors.append(
                    f"Double-spend detected: output {inp.output_id} was already spent by {inp.spent_by_transaction_id or (spent_row.spent_by_transaction_id if spent_row else 'UNKNOWN')}."
                )

        if any(v <= 0 for v in cp.output_values):
            value_conserved = False
            errors.append("All output values must be positive integer paise.")
        else:
            in_sum = sum(i.value_paise for i in inputs)
            out_sum = sum(cp.output_values)
            if in_sum != out_sum:
                value_conserved = False
                errors.append(f"Value conservation failed: input_sum={in_sum} paise != output_sum={out_sum} paise.")

    if issuer_ok and lineage_ok:
        checks.append("Issuer authenticity and parent output lineage verified.")
    if ownership_ok:
        checks.append("Sender ownership and receiver registration verified.")
    if value_conserved and inputs:
        checks.append("Exact integer-paise value conservation verified.")
    if no_double_spend:
        checks.append("Atomic spent-output registry confirmed zero prior consumption.")

    valid = bool(
        sig_ok
        and issuer_ok
        and ownership_ok
        and lineage_ok
        and value_conserved
        and seq_ok
        and replay_ok
        and not_expired
        and no_double_spend
        and device_ok
    )

    state = "CONFLICTED" if not no_double_spend else ("RECEIVER_VERIFIED" if valid else "REJECTED")
    return ValidateTransferResponse(
        valid=valid,
        state=state,  # type: ignore[arg-type]
        transaction_hash=tx_hash,
        signature_valid=sig_ok,
        issuer_valid=issuer_ok,
        ownership_valid=ownership_ok,
        lineage_valid=lineage_ok,
        value_conserved=value_conserved,
        sequence_valid=seq_ok,
        replay_protected=replay_ok,
        not_expired=not_expired,
        no_double_spend=no_double_spend,
        device_authorized=device_ok,
        checks=checks,
        errors=errors,
        security_limitation_notice=STAGE11_SECURITY_LIMITATION_NOTICE,
    )


def atomic_mark_outputs_spent(
    db: Session,
    *,
    outputs: List[DigitalValueOutput],
    transaction_id: str,
    spender_user_id: str,
    spender_device_id: Optional[str],
    sequence_number: int,
) -> None:
    """Atomically insert into `spent_outputs` (UNIQUE(output_id)) so concurrent spends fail immediately."""
    now = utc_now()
    for out in outputs:
        db.add(
            SpentOutputRecord(
                output_id=out.output_id,
                spent_by_transaction_id=transaction_id,
                spender_user_id=spender_user_id,
                spender_device_id=spender_device_id,
                amount_paise=out.value_paise,
                sequence_number=sequence_number,
                spent_at=now,
            )
        )
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Atomic double-spend protection triggered: one or more outputs were already spent concurrently.",
        ) from exc


def get_offline_security_status(
    db: Session,
    user: User,
    device_id: Optional[str] = None,
) -> OfflineSecurityStatusResponse:
    """Return full Stage 11 cryptographic & offline protection posture for the authenticated user."""
    effective_device = device_id or f"dev_{user.id[:12]}"
    sec = ensure_device_security_record(db, user.id, effective_device)

    active_key = (
        db.query(CryptographicKey)
        .filter(
            CryptographicKey.user_id == user.id,
            CryptographicKey.status == "ACTIVE",
        )
        .order_by(CryptographicKey.key_version.desc())
        .first()
    )
    if not active_key:
        # Lazily provision an encrypted-dev-vault Ed25519 key for the user's device
        registered = register_device_key(
            db,
            user,
            KeyRegisterRequest(device_id=effective_device, algorithm="ED25519"),
        )
        active_key_id: Optional[str] = registered.key_id
        active_key_version = registered.key_version
        pub_fp: Optional[str] = registered.public_key_fingerprint
        storage_tier = registered.storage_tier
    else:
        active_key_id = active_key.key_id
        active_key_version = active_key.key_version
        pub_fp = active_key.public_key_fingerprint
        storage_tier = active_key.storage_tier

    outputs = (
        db.query(DigitalValueOutput)
        .filter(DigitalValueOutput.current_owner_id == user.id)
        .all()
    )
    available_off = sum(o.value_paise for o in outputs if o.status == "AVAILABLE")
    reserved_off = sum(o.value_paise for o in outputs if o.status in ("AVAILABLE", "RESERVED"))
    pending_off = sum(o.value_paise for o in outputs if o.status == "PENDING_SYNC")

    verified_ownership_count = (
        db.query(OwnershipTransfer)
        .filter(
            or_(
                OwnershipTransfer.from_owner_id == user.id,
                OwnershipTransfer.to_owner_id == user.id,
            ),
            OwnershipTransfer.signature_verified.is_(True),
        )
        .count()
    )
    rejected_count = (
        db.query(OfflineTransaction)
        .filter(
            or_(
                OfflineTransaction.sender_id == user.id,
                OfflineTransaction.receiver_id == user.id,
            ),
            OfflineTransaction.sync_status == "REJECTED",
        )
        .count()
    )
    conflict_count = (
        db.query(OfflineConflictRecord)
        .filter(OfflineConflictRecord.reported_by_user_id == user.id)
        .count()
    )
    last_sync = (
        db.query(OfflineSyncRecord)
        .filter(OfflineSyncRecord.user_id == user.id)
        .order_by(OfflineSyncRecord.synced_at.desc())
        .first()
    )
    db.commit()

    return OfflineSecurityStatusResponse(
        crypto_version=CRYPTO_FORMAT_VERSION,
        primary_algorithm=PRIMARY_SIGNATURE_ALGORITHM,
        hardware_protection_available=sec.hardware_backed_keystore,
        protection_mode=sec.protection_mode,
        device_id=sec.device_id,
        device_revoked=sec.is_revoked,
        active_key_id=active_key_id,
        active_key_version=active_key_version,
        public_key_fingerprint=pub_fp,
        storage_tier=storage_tier,
        available_offline_balance_paise=available_off,
        reserved_offline_balance_paise=reserved_off,
        pending_sync_value_paise=pending_off,
        offline_spent_since_sync_paise=sec.offline_spent_since_sync_paise,
        max_offline_spend_paise=sec.max_offline_spend_paise,
        offline_tx_since_sync=sec.offline_tx_since_sync,
        max_offline_tx_before_sync=sec.max_offline_tx_before_sync,
        verified_ownership_records=verified_ownership_count,
        rejected_transactions=rejected_count,
        conflicting_transactions=conflict_count,
        rollback_detected_count=sec.rollback_detected_count,
        last_sync_at=last_sync.synced_at if last_sync else sec.last_sync_at,
        security_limitation_notice=STAGE11_SECURITY_LIMITATION_NOTICE,
        disclaimer=DEMO_OFFLINE_DISCLAIMER,
    )


def report_offline_conflict(
    db: Session,
    user: User,
    payload: ReportConflictRequest,
) -> ReportConflictResponse:
    """Explicitly record double-spend conflict evidence without silently overwriting ownership."""
    existing = (
        db.query(OfflineConflictRecord)
        .filter(
            OfflineConflictRecord.conflicted_output_id == payload.conflicted_output_id,
            OfflineConflictRecord.competing_transaction_id == payload.competing_transaction_id,
        )
        .first()
    )
    if existing:
        return ReportConflictResponse(
            conflict_id=existing.conflict_id,
            conflicted_output_id=existing.conflicted_output_id,
            first_transaction_id=existing.first_transaction_id,
            competing_transaction_id=existing.competing_transaction_id,
            resolution_status=existing.resolution_status,
            detected_at=existing.detected_at,
            message="Conflict evidence already recorded and preserved for investigation.",
        )

    now = utc_now()
    row = OfflineConflictRecord(
        conflict_id=f"CONF-{secrets.token_hex(6).upper()}",
        conflicted_output_id=payload.conflicted_output_id,
        first_transaction_id=payload.first_transaction_id,
        competing_transaction_id=payload.competing_transaction_id,
        reported_by_user_id=user.id,
        conflict_type=payload.conflict_type,
        evidence_json=json.dumps(payload.evidence),
        resolution_status="FLAGGED_FOR_INVESTIGATION",
        detected_at=now,
    )
    db.add(row)

    # Mark matching transaction hash record as CONFLICTED if present
    tx_hash_row = (
        db.query(TransactionHashRecord)
        .filter(TransactionHashRecord.transaction_id == payload.competing_transaction_id)
        .first()
    )
    if tx_hash_row:
        tx_hash_row.state = "CONFLICTED"
        tx_hash_row.verification_result = "CONFLICT_DETECTED"
        tx_hash_row.updated_at = now

    db.commit()
    return ReportConflictResponse(
        conflict_id=row.conflict_id,
        conflicted_output_id=row.conflicted_output_id,
        first_transaction_id=row.first_transaction_id,
        competing_transaction_id=row.competing_transaction_id,
        resolution_status=row.resolution_status,
        detected_at=row.detected_at,
        message="Conflict recorded and flagged for investigation; original ownership was NOT silently overwritten.",
    )
