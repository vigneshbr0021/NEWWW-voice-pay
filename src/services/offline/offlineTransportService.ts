/**
 * Stage 10 Offline QR Transport & Future Transport Interfaces
 * -----------------------------------------------------------
 * - Generates real scannable QR codes 100% locally via `qrcode` (zero external APIs).
 * - Strictly blocks passwords, private keys, PINs, or auth tokens inside QR payloads.
 * - Includes version information (`VPAY-OFFLINE-1.0`) for forward compatibility.
 * - Declares modular interfaces for future Bluetooth and NFC transport without
 *   falsely claiming Bluetooth/NFC hardware exchange is active in Stage 10.
 */

import QRCode from 'qrcode';
import {
  IOfflineTransportAdapter,
  OFFLINE_PROTOCOL_VERSION,
  OfflineTransferBundle,
  ReceiverQrPayload,
} from '../../types/offline';

export const OFFLINE_TRANSPORTS: readonly IOfflineTransportAdapter[] = [
  {
    id: 'qr',
    label: 'Offline QR Exchange',
    available: true,
    statusNotice: 'Active — Local QR generation & camera/payload scanning (zero internet required)',
  },
  {
    id: 'bluetooth',
    label: 'Bluetooth LE Peer Transfer',
    available: false,
    statusNotice: 'Prepared interface only — not implemented in Stage 10',
  },
  {
    id: 'nfc',
    label: 'NFC Tap-to-Transfer',
    available: false,
    statusNotice: 'Prepared interface only — not implemented in Stage 10',
  },
];

const FORBIDDEN_SECRET_KEYS = new Set([
  'password',
  'password_hash',
  'private_key',
  'privatekey',
  'secret',
  'access_token',
  'accesstoken',
  'pin',
  'upi_pin',
  'otp',
  'd', // JWK private exponent
]);

function containsForbiddenSecretKeys(obj: unknown): string | null {
  if (!obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = containsForbiddenSecretKeys(item);
      if (found) return found;
    }
    return null;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (FORBIDDEN_SECRET_KEYS.has(k.toLowerCase())) {
      return k;
    }
    const nested = containsForbiddenSecretKeys(v);
    if (nested) return nested;
  }
  return null;
}

export function encodeOfflineQrPayload(
  payload: ReceiverQrPayload | OfflineTransferBundle,
): string {
  const forbidden = containsForbiddenSecretKeys(payload);
  if (forbidden) {
    throw new Error(
      `Security policy violation: field "${forbidden}" is forbidden inside offline QR payloads.`,
    );
  }
  return JSON.stringify(payload);
}

export async function generateOfflineQrDataUrl(
  payload: ReceiverQrPayload | OfflineTransferBundle,
): Promise<string> {
  const encoded = encodeOfflineQrPayload(payload);
  return QRCode.toDataURL(encoded, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 280,
    color: {
      dark: '#102342',
      light: '#FAF3E3',
    },
  });
}

export function parseReceiverQrPayload(
  rawText: string,
): { ok: true; payload: ReceiverQrPayload } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawText.trim()) as Partial<ReceiverQrPayload>;
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'QR data is not a valid JSON object.' };
    }
    const forbidden = containsForbiddenSecretKeys(parsed);
    if (forbidden) {
      return {
        ok: false,
        error: `Rejected unsafe QR payload containing restricted field "${forbidden}".`,
      };
    }
    if (parsed.kind !== 'VPAY_OFFLINE_RECEIVER_CHALLENGE') {
      return {
        ok: false,
        error: 'QR code is not a VoicePay Receiver Challenge QR.',
      };
    }
    if (parsed.protocol_version !== OFFLINE_PROTOCOL_VERSION) {
      return {
        ok: false,
        error: `Unsupported offline protocol version "${parsed.protocol_version ?? 'unknown'}".`,
      };
    }
    if (
      !parsed.receiver_id ||
      !parsed.receiver_name ||
      !parsed.challenge ||
      !parsed.receiver_public_key_jwk
    ) {
      return {
        ok: false,
        error: 'Receiver QR payload is missing required identity or challenge fields.',
      };
    }
    if (parsed.expires_at && new Date(parsed.expires_at).getTime() < Date.now()) {
      return {
        ok: false,
        error: 'Receiver challenge QR has expired. Ask the receiver to generate a fresh QR.',
      };
    }
    return { ok: true, payload: parsed as ReceiverQrPayload };
  } catch {
    return {
      ok: false,
      error: 'Unable to parse QR data. Paste or scan a valid VoicePay Receiver QR payload.',
    };
  }
}

export function parseTransferBundleQrPayload(
  rawText: string,
): { ok: true; bundle: OfflineTransferBundle } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawText.trim()) as Partial<OfflineTransferBundle>;
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'QR data is not a valid JSON object.' };
    }
    const forbidden = containsForbiddenSecretKeys(parsed);
    if (forbidden) {
      return {
        ok: false,
        error: `Rejected unsafe QR payload containing restricted field "${forbidden}".`,
      };
    }
    if (parsed.kind !== 'VPAY_OFFLINE_TRANSFER') {
      return {
        ok: false,
        error: 'QR code is not a VoicePay Offline Transfer payload.',
      };
    }
    if (parsed.protocol_version !== OFFLINE_PROTOCOL_VERSION) {
      return {
        ok: false,
        error: `Unsupported offline protocol version "${parsed.protocol_version ?? 'unknown'}".`,
      };
    }
    if (
      !parsed.transaction_id ||
      !parsed.canonical_payload ||
      !parsed.sender_signature_b64 ||
      !parsed.sender_public_key_jwk ||
      !parsed.payload_sha256
    ) {
      return {
        ok: false,
        error: 'Offline transfer QR payload is incomplete or corrupted.',
      };
    }
    return { ok: true, bundle: parsed as OfflineTransferBundle };
  } catch {
    return {
      ok: false,
      error: 'Unable to parse offline transfer QR JSON. Ensure the full payload was scanned or pasted.',
    };
  }
}
