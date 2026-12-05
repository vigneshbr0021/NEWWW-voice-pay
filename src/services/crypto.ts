/**
 * Development-stage cryptographic helpers using the browser Web Crypto API.
 *
 * SECURITY NOTE:
 * In Stage 1, this ensures plaintext passwords are NEVER kept in memory inside
 * the isolated development authentication adapter. In production (FastAPI backend),
 * password hashing must be executed server-side using Argon2id or bcrypt.
 */

const PBKDF2_ITERATIONS = 100_000;
const KEY_LENGTH_BITS = 256;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

export function generateRandomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function hashPasswordForDevAdapter(
  password: string,
  existingSaltHex?: string,
): Promise<{ hashHex: string; saltHex: string }> {
  const saltBytes = existingSaltHex
    ? hexToBytes(existingSaltHex)
    : crypto.getRandomValues(new Uint8Array(16));

  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    KEY_LENGTH_BITS,
  );

  return {
    hashHex: bytesToHex(new Uint8Array(derivedBits)),
    saltHex: bytesToHex(saltBytes),
  };
}

export async function verifyPasswordForDevAdapter(
  password: string,
  expectedHashHex: string,
  saltHex: string,
): Promise<boolean> {
  const { hashHex } = await hashPasswordForDevAdapter(password, saltHex);
  if (hashHex.length !== expectedHashHex.length) {
    return false;
  }
  let mismatch = 0;
  for (let i = 0; i < hashHex.length; i += 1) {
    mismatch |= hashHex.charCodeAt(i) ^ expectedHashHex.charCodeAt(i);
  }
  return mismatch === 0;
}
