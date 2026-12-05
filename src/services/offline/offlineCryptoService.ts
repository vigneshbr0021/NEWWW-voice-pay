/**
 * Stage 10-11 Real Web Crypto Engine (Ed25519 primary + ECDSA P-256 fallback + SHA-256)
 * -------------------------------------------------------------------------------------
 * - Uses browser/Node native `crypto.subtle` — ZERO custom cryptography.
 * - Prefers Web Crypto Ed25519 (RFC 8032) where runtime supports it, with automatic
 *   fallback to Web Crypto ECDSA P-256 (SHA-256) on older browsers, reporting the active
 *   algorithm transparently.
 * - Private keys are generated with `extractable: false` and held ONLY in runtime memory
 *   (NEVER exported, NEVER written to localStorage, DB, or QR codes).
 * - Supports per-user/per-device key rotation with versioned public key fingerprints.
 * - Canonical JSON serializer matches Python `json.dumps(..., sort_keys=True, separators=(",", ":"))`
 *   byte-for-byte.
 */

import {
  OFFLINE_ISSUER_ID,
  OFFLINE_PROTOCOL_VERSION,
  OfflineCryptoAlgorithm,
  STAGE11_CRYPTO_VERSION,
} from '../../types/offline';

export interface PublicKeyIdentity {
  keyRefId: string;
  keyVersion: number;
  algorithm: OfflineCryptoAlgorithm;
  cryptoVersion: string;
  publicKeyJwkJson: string;
  fingerprint: string;
  hardwareBacked: boolean;
  storageTier: string;
}

export interface IOfflineKeyStorageProvider {
  readonly providerName: string;
  readonly isHardwareBacked: boolean;
  getOrCreateIdentity(ownerId: string): Promise<PublicKeyIdentity>;
  rotateIdentity(ownerId: string): Promise<PublicKeyIdentity>;
  signCanonical(ownerId: string, canonicalJson: string): Promise<string>;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      'Web Crypto API (crypto.subtle) is unavailable in this runtime context.',
    );
  }
  return subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof globalThis.btoa === 'function') {
    return globalThis.btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  let bytes: Uint8Array;
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(b64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
  } else {
    bytes = new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  return ab;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = sortJsonValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Deterministic canonical JSON matching Python `json.dumps(..., sort_keys=True, separators=(",", ":"))`.
 */
export function canonicalizeJson(value: unknown): string {
  return JSON.stringify(sortJsonValue(value));
}

export async function sha256Hex(input: string): Promise<string> {
  const subtle = getSubtle();
  const encoded = new TextEncoder().encode(input);
  const digest = await subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

let cachedEd25519Support: boolean | null = null;

export async function isWebCryptoEd25519Supported(): Promise<boolean> {
  if (cachedEd25519Support !== null) return cachedEd25519Support;
  try {
    const subtle = getSubtle();
    const pair = (await subtle.generateKey({ name: 'Ed25519' }, false, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    cachedEd25519Support = Boolean(pair?.publicKey && pair?.privateKey);
  } catch {
    cachedEd25519Support = false;
  }
  return cachedEd25519Support;
}

export async function verifyEd25519Signature(
  publicKeyJwkJson: string,
  canonicalJson: string,
  signatureB64: string,
): Promise<boolean> {
  try {
    const subtle = getSubtle();
    const parsedJwk = JSON.parse(publicKeyJwkJson) as JsonWebKey;
    if (parsedJwk.kty !== 'OKP' || parsedJwk.crv !== 'Ed25519' || parsedJwk.d) {
      return false;
    }
    const publicKey = await subtle.importKey(
      'jwk',
      {
        kty: 'OKP',
        crv: 'Ed25519',
        x: parsedJwk.x,
        ext: true,
      },
      { name: 'Ed25519' },
      false,
      ['verify'],
    );
    const sigBuffer = base64ToArrayBuffer(signatureB64);
    const dataBytes = new TextEncoder().encode(canonicalJson);
    return await subtle.verify({ name: 'Ed25519' }, publicKey, sigBuffer, dataBytes);
  } catch {
    return false;
  }
}

export async function verifyEcdsaP256Signature(
  publicKeyJwkJson: string,
  canonicalJson: string,
  signatureB64: string,
): Promise<boolean> {
  try {
    const subtle = getSubtle();
    const parsedJwk = JSON.parse(publicKeyJwkJson) as JsonWebKey;
    if (parsedJwk.kty !== 'EC' || parsedJwk.crv !== 'P-256' || parsedJwk.d) {
      return false;
    }

    const publicKey = await subtle.importKey(
      'jwk',
      {
        kty: parsedJwk.kty,
        crv: parsedJwk.crv,
        x: parsedJwk.x,
        y: parsedJwk.y,
        ext: true,
      },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );

    const sigBuffer = base64ToArrayBuffer(signatureB64);
    const dataBytes = new TextEncoder().encode(canonicalJson);
    return await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      sigBuffer,
      dataBytes,
    );
  } catch {
    return false;
  }
}

export async function verifySignatureVersioned(
  algorithm: OfflineCryptoAlgorithm,
  publicKeyJwkJson: string,
  canonicalJson: string,
  signatureB64: string,
): Promise<boolean> {
  if (algorithm === 'ED25519') {
    return verifyEd25519Signature(publicKeyJwkJson, canonicalJson, signatureB64);
  }
  return verifyEcdsaP256Signature(publicKeyJwkJson, canonicalJson, signatureB64);
}

interface StoredKeyRecord {
  privateKey: CryptoKey; // non-extractable runtime memory handle ONLY
  identity: PublicKeyIdentity;
}

class InMemoryWebCryptoKeyProvider implements IOfflineKeyStorageProvider {
  readonly providerName =
    'Stage 11 Non-Extractable In-Memory Web Crypto Key Provider (Ed25519 / ECDSA P-256)';
  readonly isHardwareBacked = false;

  private readonly keys = new Map<string, StoredKeyRecord>();

  private async generateKeyRecord(
    ownerId: string,
    version: number,
  ): Promise<StoredKeyRecord> {
    const subtle = getSubtle();
    const supportsEd25519 = await isWebCryptoEd25519Supported();

    let pair: CryptoKeyPair;
    let algorithm: OfflineCryptoAlgorithm;
    let cleanPublicJwk: JsonWebKey;

    if (supportsEd25519) {
      pair = (await subtle.generateKey({ name: 'Ed25519' }, false, [
        'sign',
        'verify',
      ])) as CryptoKeyPair;
      algorithm = 'ED25519';
      const exported = await subtle.exportKey('jwk', pair.publicKey);
      cleanPublicJwk = {
        kty: exported.kty,
        crv: exported.crv,
        x: exported.x,
      };
    } else {
      pair = (await subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign', 'verify'],
      )) as CryptoKeyPair;
      algorithm = 'ECDSA_P256_SHA256';
      const exported = await subtle.exportKey('jwk', pair.publicKey);
      cleanPublicJwk = {
        kty: exported.kty,
        crv: exported.crv,
        x: exported.x,
        y: exported.y,
      };
    }

    const publicKeyJwkJson = canonicalizeJson(cleanPublicJwk);
    const fingerprint = await sha256Hex(publicKeyJwkJson);
    const prefix = algorithm === 'ED25519' ? 'ed25519' : 'ecdsa256';
    const identity: PublicKeyIdentity = {
      keyRefId: `${prefix}_${fingerprint.slice(0, 14)}_v${version}`,
      keyVersion: version,
      algorithm,
      cryptoVersion: STAGE11_CRYPTO_VERSION,
      publicKeyJwkJson,
      fingerprint,
      hardwareBacked: false,
      storageTier: 'NON_EXTRACTABLE_MEMORY_SOFTWARE_VAULT (DEV)',
    };

    const record: StoredKeyRecord = {
      privateKey: pair.privateKey,
      identity,
    };
    this.keys.set(ownerId, record);
    return record;
  }

  async getOrCreateIdentity(ownerId: string): Promise<PublicKeyIdentity> {
    const existing = this.keys.get(ownerId);
    if (existing) return existing.identity;
    const created = await this.generateKeyRecord(ownerId, 1);
    return created.identity;
  }

  async rotateIdentity(ownerId: string): Promise<PublicKeyIdentity> {
    const existing = this.keys.get(ownerId);
    const nextVersion = existing ? existing.identity.keyVersion + 1 : 1;
    const rotated = await this.generateKeyRecord(ownerId, nextVersion);
    return rotated.identity;
  }

  async signCanonical(ownerId: string, canonicalJson: string): Promise<string> {
    if (!this.keys.has(ownerId)) {
      await this.getOrCreateIdentity(ownerId);
    }
    const record = this.keys.get(ownerId)!;
    const subtle = getSubtle();
    const payloadBytes = new TextEncoder().encode(canonicalJson);

    const sigBuffer =
      record.identity.algorithm === 'ED25519'
        ? await subtle.sign({ name: 'Ed25519' }, record.privateKey, payloadBytes)
        : await subtle.sign(
            { name: 'ECDSA', hash: 'SHA-256' },
            record.privateKey,
            payloadBytes,
          );
    return bytesToBase64(new Uint8Array(sigBuffer));
  }

  resetForTests(): void {
    this.keys.clear();
  }
}

export const offlineKeyProvider = new InMemoryWebCryptoKeyProvider();

/**
 * Signs an issued digital value output record using the simulated VoicePay Demo Offline Issuer key.
 */
export async function signIssuerOutputRecord(params: {
  output_id: string;
  value_paise: number;
  owner_id: string;
  creation_transaction_id: string;
}): Promise<{
  issuerPublicKeyJwk: string;
  issuerAlgorithm: OfflineCryptoAlgorithm;
  issuerSignatureB64: string;
}> {
  const issuerOwnerKey = `issuer:${OFFLINE_ISSUER_ID}`;
  const issuerIdentity = await offlineKeyProvider.getOrCreateIdentity(issuerOwnerKey);
  const canonical = canonicalizeJson({
    creation_transaction_id: params.creation_transaction_id,
    currency: 'INR',
    issuer_id: OFFLINE_ISSUER_ID,
    output_id: params.output_id,
    owner_id: params.owner_id,
    protocol_version: OFFLINE_PROTOCOL_VERSION,
    value_paise: params.value_paise,
  });
  const sig = await offlineKeyProvider.signCanonical(issuerOwnerKey, canonical);
  return {
    issuerPublicKeyJwk: issuerIdentity.publicKeyJwkJson,
    issuerAlgorithm: issuerIdentity.algorithm,
    issuerSignatureB64: sig,
  };
}

export async function verifyIssuerOutputRecord(
  issuerPublicKeyJwk: string,
  params: {
    output_id: string;
    value_paise: number;
    owner_id: string;
    creation_transaction_id: string;
  },
  issuerSignatureB64: string,
): Promise<boolean> {
  const canonical = canonicalizeJson({
    creation_transaction_id: params.creation_transaction_id,
    currency: 'INR',
    issuer_id: OFFLINE_ISSUER_ID,
    output_id: params.output_id,
    owner_id: params.owner_id,
    protocol_version: OFFLINE_PROTOCOL_VERSION,
    value_paise: params.value_paise,
  });
  // Auto-detect Ed25519 (OKP) vs ECDSA P-256 (EC) from the public JWK
  try {
    const parsed = JSON.parse(issuerPublicKeyJwk) as JsonWebKey;
    const algo: OfflineCryptoAlgorithm =
      parsed.kty === 'OKP' && parsed.crv === 'Ed25519' ? 'ED25519' : 'ECDSA_P256_SHA256';
    return await verifySignatureVersioned(
      algo,
      issuerPublicKeyJwk,
      canonical,
      issuerSignatureB64,
    );
  } catch {
    return false;
  }
}
