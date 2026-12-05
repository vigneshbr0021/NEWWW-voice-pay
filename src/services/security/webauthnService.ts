import type {
  PasskeyCredentialRecord,
  TransactionBindingContext,
  WebAuthnAssertionProof,
} from '../../types/security';
import { isBackendApiConfigured } from '../api/apiClient';
import { voicepayBackendApi } from '../api/voicepayBackendApi';
import { securityEventsService } from './securityEventsService';

/**
 * VoicePay WebAuthn / Passkey Service
 * ------------------------------------
 * - Uses genuine browser `navigator.credentials.create()` and `navigator.credentials.get()`.
 * - Never accesses or stores raw fingerprint images, face templates, or private keys.
 * - Stores ONLY non-sensitive credential metadata (credentialId, rpId, deviceLabel, counters).
 * - In FastAPI mode (`VITE_API_BASE_URL` set): fetches server-generated random challenges and
 *   sends WebAuthn attestation/assertion payloads to `/security/passkeys/*` for real COSE signature verification.
 * - In Standalone Local Preview mode: executes real browser WebAuthn credential prompts against
 *   ephemeral CSPRNG challenges held strictly in memory (labelled honestly as local browser WebAuthn).
 */

export function bufferToBase64Url(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToUint8Array(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const base64 = padded + '='.repeat(padLen);
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic non-crypto fallback only for environments without SubtleCrypto
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function canonicalizeBindingContext(ctx: TransactionBindingContext): string {
  return [
    ctx.actionType,
    String(Math.round(ctx.amountPaise)),
    ctx.currency,
    ctx.destinationRef.trim().toLowerCase(),
    ctx.idempotencyOrIntentKey.trim(),
  ].join('|');
}

export async function computeTransactionBindingHash(
  ctx: TransactionBindingContext,
): Promise<string> {
  return sha256Hex(canonicalizeBindingContext(ctx));
}

function getDefaultRpId(): string {
  if (typeof window !== 'undefined' && window.location.hostname) {
    return window.location.hostname;
  }
  return 'localhost';
}

function getDefaultDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'VoicePay Browser Device';
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android Browser Passkey';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Safari Passkey';
  if (/Mac/i.test(ua)) return 'macOS Browser Passkey';
  if (/Windows/i.test(ua)) return 'Windows Hello / Browser Passkey';
  return 'Linux / Desktop Browser Passkey';
}

function mapWebAuthnDomError(err: unknown): Error {
  if (err instanceof Error) {
    if (err.name === 'NotAllowedError') {
      return new Error(
        'Biometric or device verification was cancelled or timed out. No action was completed.',
      );
    }
    if (err.name === 'SecurityError') {
      return new Error(
        'WebAuthn requires a secure origin (HTTPS or localhost) matching the relying party domain.',
      );
    }
    if (err.name === 'InvalidStateError') {
      return new Error('This device authenticator already holds a registered credential for this prompt.');
    }
    return err;
  }
  return new Error('Device biometric verification could not be completed.');
}

class WebAuthnService {
  // Strictly in-memory registry of public credential IDs (never private keys or templates)
  private readonly localCredentials = new Map<string, PasskeyCredentialRecord>();
  private readonly userCredentialsIndex = new Map<string, Set<string>>();

  isWebAuthnSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof window.PublicKeyCredential !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.credentials && typeof navigator.credentials.create === 'function')
    );
  }

  listLocalPasskeys(userId?: string | null): PasskeyCredentialRecord[] {
    const all = Array.from(this.localCredentials.values());
    if (!userId) return all;
    return all.filter((c) => c.userId === userId);
  }

  hasRegisteredPasskey(userId?: string | null): boolean {
    return this.listLocalPasskeys(userId).length > 0;
  }

  async fetchBackendPasskeys(userId: string): Promise<PasskeyCredentialRecord[]> {
    if (!isBackendApiConfigured()) {
      return this.listLocalPasskeys(userId);
    }
    try {
      const status = await voicepayBackendApi.getSecurityStatus();
      for (const pk of status.passkeys) {
        const rec: PasskeyCredentialRecord = {
          credentialId: pk.credential_id,
          userId,
          userNameMasked: pk.user_name_masked,
          deviceLabel: pk.device_label,
          rpId: pk.rp_id,
          transports: pk.transports ?? ['internal'],
          authenticatorAttachment: pk.authenticator_attachment ?? 'platform',
          signCount: pk.sign_count ?? 0,
          createdAt: pk.created_at,
          lastUsedAt: pk.last_used_at ?? null,
          verifiedByBackend: true,
        };
        this.saveLocalCredentialRecord(rec);
      }
      return this.listLocalPasskeys(userId);
    } catch {
      return this.listLocalPasskeys(userId);
    }
  }

  private saveLocalCredentialRecord(rec: PasskeyCredentialRecord): void {
    this.localCredentials.set(rec.credentialId, rec);
    const set = this.userCredentialsIndex.get(rec.userId) ?? new Set<string>();
    set.add(rec.credentialId);
    this.userCredentialsIndex.set(rec.userId, set);
  }

  async enrollPasskey(params: {
    userId: string;
    userDisplayName: string;
    userNameMasked: string;
    deviceLabel?: string;
  }): Promise<PasskeyCredentialRecord> {
    if (!this.isWebAuthnSupported()) {
      throw new Error(
        'WebAuthn passkeys are unavailable in this browser. You can continue using Account Password and Private Symbol authentication.',
      );
    }

    const label = params.deviceLabel?.trim() || getDefaultDeviceLabel();
    const backendConfigured = isBackendApiConfigured();

    let challengeB64Url = bufferToBase64Url(
      crypto.getRandomValues(new Uint8Array(32)),
    );
    let challengeId: string | null = null;
    let rpId = getDefaultRpId();
    let rpName = 'VoicePay';
    let userHandleB64Url = bufferToBase64Url(new TextEncoder().encode(params.userId));
    let excludeCredentialIds: string[] = this.listLocalPasskeys(params.userId).map(
      (c) => c.credentialId,
    );

    if (backendConfigured) {
      const opts = await voicepayBackendApi.getPasskeyRegisterOptions({
        device_label: label,
      });
      challengeId = opts.challenge_id;
      challengeB64Url = opts.public_key.challenge;
      rpId = opts.public_key.rp.id;
      rpName = opts.public_key.rp.name;
      userHandleB64Url = opts.public_key.user.id;
      excludeCredentialIds = (opts.public_key.excludeCredentials ?? []).map((c) => c.id);
    }

    const publicKeyOptions: PublicKeyCredentialCreationOptions = {
      challenge: base64UrlToUint8Array(challengeB64Url),
      rp: {
        name: rpName,
        id: rpId,
      },
      user: {
        id: base64UrlToUint8Array(userHandleB64Url),
        name: params.userNameMasked,
        displayName: params.userDisplayName,
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 }, // ES256 (ECDSA w/ SHA-256)
        { type: 'public-key', alg: -257 }, // RS256
        { type: 'public-key', alg: -8 }, // EdDSA
      ],
      timeout: 60_000,
      attestation: 'none',
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'required',
      },
      excludeCredentials: excludeCredentialIds.map((id) => ({
        type: 'public-key',
        id: base64UrlToUint8Array(id),
      })),
    };

    let credential: PublicKeyCredential | null = null;
    try {
      credential = (await navigator.credentials.create({
        publicKey: publicKeyOptions,
      })) as PublicKeyCredential | null;
    } catch (err) {
      securityEventsService.recordEvent({
        userId: params.userId,
        kind: 'PASSKEY_ENROLLED',
        outcome: 'FAILURE',
        summary: `Passkey enrollment cancelled or failed on ${label}.`,
        deviceLabel: label,
      });
      throw mapWebAuthnDomError(err);
    }

    if (!credential) {
      throw new Error('Device authenticator did not return a credential.');
    }

    const response = credential.response as AuthenticatorAttestationResponse;
    const rawIdB64 = bufferToBase64Url(credential.rawId);
    const clientDataJSON = bufferToBase64Url(response.clientDataJSON);
    const attestationObject = bufferToBase64Url(response.attestationObject);
    const transports =
      typeof response.getTransports === 'function'
        ? response.getTransports()
        : ['internal'];
    const publicKeySpki =
      typeof response.getPublicKey === 'function' && response.getPublicKey()
        ? bufferToBase64Url(response.getPublicKey()!)
        : null;
    const publicKeyAlg =
      typeof response.getPublicKeyAlgorithm === 'function'
        ? response.getPublicKeyAlgorithm()
        : -7;

    let verifiedByBackend = false;
    let finalRecord: PasskeyCredentialRecord = {
      credentialId: rawIdB64,
      userId: params.userId,
      userNameMasked: params.userNameMasked,
      deviceLabel: label,
      rpId,
      transports,
      authenticatorAttachment: credential.authenticatorAttachment ?? 'platform',
      signCount: 0,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      verifiedByBackend: false,
    };

    if (backendConfigured && challengeId) {
      const verified = await voicepayBackendApi.verifyPasskeyRegister({
        challenge_id: challengeId,
        credential_id: rawIdB64,
        client_data_json: clientDataJSON,
        attestation_object: attestationObject,
        public_key_spki_b64url: publicKeySpki,
        public_key_alg: publicKeyAlg,
        device_label: label,
        transports,
        authenticator_attachment: credential.authenticatorAttachment ?? 'platform',
      });
      verifiedByBackend = true;
      finalRecord = {
        ...finalRecord,
        credentialId: verified.credential.credential_id,
        signCount: verified.credential.sign_count,
        createdAt: verified.credential.created_at,
        verifiedByBackend: true,
      };
    }

    this.saveLocalCredentialRecord(finalRecord);
    securityEventsService.recordEvent({
      userId: params.userId,
      kind: 'PASSKEY_ENROLLED',
      outcome: 'SUCCESS',
      summary: verifiedByBackend
        ? `Enrolled hardware-backed WebAuthn passkey (${label}) and verified public key on backend.`
        : `Enrolled browser WebAuthn passkey (${label}) in local preview memory.`,
      deviceLabel: label,
    });

    return finalRecord;
  }

  /**
   * Executes a real browser WebAuthn assertion (`navigator.credentials.get`) bound either to
   * a login challenge or an exact payment/sensitive action binding hash.
   */
  async assertWithPasskey(params: {
    userId?: string | null;
    countryCode?: string;
    mobileNumber?: string;
    purpose: 'login' | 'transaction' | 'sensitive_action';
    bindingContext?: TransactionBindingContext;
  }): Promise<WebAuthnAssertionProof> {
    if (!this.isWebAuthnSupported()) {
      throw new Error(
        'WebAuthn passkeys are not supported in this browser. Use Symbol Sequence or Password authentication.',
      );
    }

    const backendConfigured = isBackendApiConfigured();
    const bindingHash = params.bindingContext
      ? await computeTransactionBindingHash(params.bindingContext)
      : undefined;

    let challengeB64Url: string;
    let rpId = getDefaultRpId();
    let allowedCredentialIds = this.listLocalPasskeys(params.userId).map(
      (c) => c.credentialId,
    );
    let backendChallengeId: string | null = null;

    if (backendConfigured && params.purpose === 'login') {
      const opts = await voicepayBackendApi.getPasskeyLoginOptions({
        country_code: params.countryCode,
        mobile_number: params.mobileNumber,
      });
      backendChallengeId = opts.challenge_id;
      challengeB64Url = opts.public_key.challenge;
      rpId = opts.public_key.rpId;
      allowedCredentialIds = (opts.public_key.allowCredentials ?? []).map((c) => c.id);
    } else {
      // Combine fresh CSPRNG nonce with optional transaction binding hash in challenge bytes
      const randomNonce = crypto.getRandomValues(new Uint8Array(24));
      if (bindingHash) {
        const hashSlice = new TextEncoder().encode(bindingHash.slice(0, 16));
        const combined = new Uint8Array(randomNonce.length + hashSlice.length);
        combined.set(randomNonce, 0);
        combined.set(hashSlice, randomNonce.length);
        challengeB64Url = bufferToBase64Url(combined);
      } else {
        challengeB64Url = bufferToBase64Url(randomNonce);
      }
    }

    const requestOptions: PublicKeyCredentialRequestOptions = {
      challenge: base64UrlToUint8Array(challengeB64Url),
      rpId,
      timeout: 60_000,
      userVerification: 'required',
      allowCredentials:
        allowedCredentialIds.length > 0
          ? allowedCredentialIds.map((id) => ({
              type: 'public-key',
              id: base64UrlToUint8Array(id),
            }))
          : undefined,
    };

    let assertion: PublicKeyCredential | null = null;
    try {
      assertion = (await navigator.credentials.get({
        publicKey: requestOptions,
      })) as PublicKeyCredential | null;
    } catch (err) {
      throw mapWebAuthnDomError(err);
    }

    if (!assertion) {
      throw new Error('No biometric passkey assertion was returned by the device.');
    }

    const resp = assertion.response as AuthenticatorAssertionResponse;
    const credentialId = bufferToBase64Url(assertion.rawId);
    const clientDataJSON = bufferToBase64Url(resp.clientDataJSON);
    const authenticatorData = bufferToBase64Url(resp.authenticatorData);
    const signature = bufferToBase64Url(resp.signature);
    const userHandle = resp.userHandle ? bufferToBase64Url(resp.userHandle) : null;

    // Update lastUsedAt for matching local credential metadata
    const localMatch = this.localCredentials.get(credentialId);
    if (localMatch) {
      localMatch.lastUsedAt = new Date().toISOString();
      localMatch.signCount += 1;
    }

    return {
      credentialId,
      challenge: backendChallengeId ?? challengeB64Url,
      clientDataJSON,
      authenticatorData,
      signature,
      userHandle,
      verifiedByBackend: false,
      verifiedAt: new Date().toISOString(),
      transactionBindingHash: bindingHash,
    };
  }

  async deletePasskey(credentialId: string, userId?: string | null): Promise<void> {
    if (isBackendApiConfigured()) {
      await voicepayBackendApi.deletePasskey(credentialId);
    }
    this.deleteLocalPasskey(credentialId, userId);
  }

  deleteLocalPasskey(credentialId: string, userId?: string | null): void {
    const existing = this.localCredentials.get(credentialId);
    if (!existing) return;
    if (userId && existing.userId !== userId) return;
    this.localCredentials.delete(credentialId);
    const idx = this.userCredentialsIndex.get(existing.userId);
    idx?.delete(credentialId);
    securityEventsService.recordEvent({
      userId: existing.userId,
      kind: 'PASSKEY_DELETED',
      outcome: 'INFO',
      summary: `Removed passkey "${existing.deviceLabel}".`,
      deviceLabel: existing.deviceLabel,
    });
  }

  findUserIdForLocalCredential(credentialId: string): string | null {
    return this.localCredentials.get(credentialId)?.userId ?? null;
  }
}

export const webauthnService = new WebAuthnService();
