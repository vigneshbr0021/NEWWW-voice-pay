import { VoicePayUser } from '../../types/auth';
import {
  PaymentAuthMethod,
  PaymentAuthProof,
} from '../../types/payment';
import type { WebAuthnAssertionProof } from '../../types/security';
import { PreparedPaymentIntent } from '../../types/voice';
import { isBackendApiConfigured } from '../api/apiClient';
import { voicepayBackendApi } from '../api/voicepayBackendApi';
import { authService } from '../authService';
import { generateRandomToken } from '../crypto';
import { detectBiometricPlatform } from '../security/nativeBiometricBridge';
import {
  computeTransactionBindingHash,
  webauthnService,
} from '../security/webauthnService';
import {
  computeIntentDetailsFingerprint,
  isHighValueTransaction,
} from './paymentValidator';

/**
 * PAYMENT AUTHENTICATION ADAPTER (WebAuthn Passkey + Fallback Factors)
 * -------------------------------------------------------------------
 * - Uses browser WebAuthn / Passkeys when available, bound to a deterministic
 *   SHA-256 transaction payload digest (`actionType|amountPaise|currency|destination|intentKey`).
 * - When `VITE_API_BASE_URL` is configured, verifies assertions & issues a
 *   single-use backend `transaction_auth_token` via `/security/payments/authorize`.
 * - Falls back cleanly to Private Symbol Sequence and Account Password re-verification
 *   when passkeys are unavailable or skipped; high-value transfers (> ₹2,000) require
 *   Passkey + second factor OR Symbol Sequence + Password.
 */

export interface WebAuthnCapabilityReport {
  browserSupportsWebAuthn: boolean;
  platformAuthenticatorAvailable: boolean;
  backendChallengeReady: boolean;
  nativeAndroidBridgeAvailable: boolean;
  statusSummary: string;
}

export interface IPaymentAuthAdapter {
  readonly adapterName: string;
  readonly isDevelopmentFallback: boolean;
  inspectWebAuthnCapability(): Promise<WebAuthnCapabilityReport>;
  verifyAccountPassword(user: VoicePayUser, password: string): Promise<boolean>;
  authenticateWithPasskey(params: {
    user: VoicePayUser;
    intent: PreparedPaymentIntent;
    note: string;
  }): Promise<{
    webauthnProof: WebAuthnAssertionProof;
    backendAuthToken: string | null;
  }>;
  buildAuthProof(params: {
    intent: PreparedPaymentIntent;
    note: string;
    methodsCompleted: PaymentAuthMethod[];
    webauthnProof?: WebAuthnAssertionProof | null;
    backendAuthToken?: string | null;
  }): PaymentAuthProof;
}

export class UniversalPaymentAuthAdapter implements IPaymentAuthAdapter {
  readonly adapterName = 'VoicePay Universal Biometric & Multi-Factor Payment Adapter';
  readonly isDevelopmentFallback = !isBackendApiConfigured();

  async inspectWebAuthnCapability(): Promise<WebAuthnCapabilityReport> {
    const bridgeStatus = await detectBiometricPlatform();
    const backendChallengeReady = isBackendApiConfigured();

    let statusSummary = bridgeStatus.honestDisclosure;
    if (bridgeStatus.supportsWebAuthn && backendChallengeReady) {
      statusSummary =
        'WebAuthn passkey verification and backend cryptographic challenge verification are active.';
    } else if (bridgeStatus.supportsWebAuthn) {
      statusSummary =
        'Browser WebAuthn passkeys are available in local preview mode. Native Android BiometricPrompt requires an Android app build.';
    }

    return {
      browserSupportsWebAuthn: bridgeStatus.supportsWebAuthn,
      platformAuthenticatorAvailable: bridgeStatus.platformAuthenticatorAvailable,
      backendChallengeReady,
      nativeAndroidBridgeAvailable: bridgeStatus.nativeAndroidBridgeAvailable,
      statusSummary,
    };
  }

  async verifyAccountPassword(user: VoicePayUser, password: string): Promise<boolean> {
    if (!password) return false;
    return authService.verifyPassword(user.countryCode, user.mobileNumber, password);
  }

  async authenticateWithPasskey(params: {
    user: VoicePayUser;
    intent: PreparedPaymentIntent;
    note: string;
  }): Promise<{
    webauthnProof: WebAuthnAssertionProof;
    backendAuthToken: string | null;
  }> {
    const amountPaise = Math.round(params.intent.amount * 100);
    const destinationRef =
      params.intent.recipient_id ?? params.intent.recipient_name;

    const webauthnProof = await webauthnService.assertWithPasskey({
      userId: params.user.id,
      purpose: 'transaction',
      bindingContext: {
        actionType: 'WALLET_TO_WALLET',
        amountPaise,
        currency: 'INR',
        destinationRef,
        idempotencyOrIntentKey: params.intent.intent_id,
      },
    });

    let backendAuthToken: string | null = null;
    if (isBackendApiConfigured()) {
      const authRes = await voicepayBackendApi.authorizeSecurityPayment({
        action_type: 'WALLET_TO_WALLET',
        amount_paise: amountPaise,
        currency: 'INR',
        destination_ref: destinationRef,
        idempotency_or_intent_key: params.intent.intent_id,
        method_used: 'webauthn_passkey',
        credential_id: webauthnProof.credentialId,
        client_data_json: webauthnProof.clientDataJSON,
        authenticator_data: webauthnProof.authenticatorData,
        signature: webauthnProof.signature,
      });
      backendAuthToken = authRes.transaction_auth_token;
      webauthnProof.verifiedByBackend = true;
    }

    return { webauthnProof, backendAuthToken };
  }

  async computeBindingHash(params: {
    intent: PreparedPaymentIntent;
  }): Promise<string> {
    return computeTransactionBindingHash({
      actionType: 'WALLET_TO_WALLET',
      amountPaise: Math.round(params.intent.amount * 100),
      currency: 'INR',
      destinationRef: params.intent.recipient_id ?? params.intent.recipient_name,
      idempotencyOrIntentKey: params.intent.intent_id,
    });
  }

  buildAuthProof(params: {
    intent: PreparedPaymentIntent;
    note: string;
    methodsCompleted: PaymentAuthMethod[];
    webauthnProof?: WebAuthnAssertionProof | null;
    backendAuthToken?: string | null;
  }): PaymentAuthProof {
    const uniqueMethods = Array.from(new Set(params.methodsCompleted));
    const highValue = isHighValueTransaction(params.intent.amount);

    const hasPasskey = uniqueMethods.includes('webauthn_passkey');
    const hasSymbol = uniqueMethods.includes('symbol_sequence');
    const hasPassword = uniqueMethods.includes('dev_password_fallback');

    // High-value (> ₹2,000) requires Passkey + another factor OR Symbol Sequence + Password
    const isStrongAuthSatisfied = highValue
      ? (hasPasskey && (hasSymbol || hasPassword)) || (hasSymbol && hasPassword)
      : uniqueMethods.length >= 1;

    return {
      authProofId: `auth_${generateRandomToken(8)}`,
      intentId: params.intent.intent_id,
      detailsFingerprint: computeIntentDetailsFingerprint(params.intent, params.note),
      methodsCompleted: uniqueMethods,
      isStrongAuthSatisfied,
      verifiedAt: new Date().toISOString(),
      isDevelopmentSimulated: !Boolean(params.webauthnProof?.verifiedByBackend),
      webauthnProof: params.webauthnProof ?? null,
      backendAuthToken: params.backendAuthToken ?? null,
    };
  }
}

export const paymentAuthAdapter: IPaymentAuthAdapter = new UniversalPaymentAuthAdapter();

