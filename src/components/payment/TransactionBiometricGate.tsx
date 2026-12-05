import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { isBackendApiConfigured } from '../../services/api/apiClient';
import { voicepayBackendApi } from '../../services/api/voicepayBackendApi';
import { authService } from '../../services/authService';
import { generateRandomToken } from '../../services/crypto';
import { detectBiometricPlatform } from '../../services/security/nativeBiometricBridge';
import { securityEventsService } from '../../services/security/securityEventsService';
import {
  computeTransactionBindingHash,
  webauthnService,
} from '../../services/security/webauthnService';
import type { VoicePayUser } from '../../types/auth';
import type {
  NativeBiometricBridgeStatus,
  TransactionAuthorizationProof,
  TransactionBindingContext,
} from '../../types/security';
import { FeedbackBanner } from '../FeedbackBanner';
import { PasswordInput } from '../PasswordInput';

interface TransactionBiometricGateProps {
  user: VoicePayUser;
  bindingContext: TransactionBindingContext;
  actionSummary: string;
  onAuthorized: (proof: TransactionAuthorizationProof) => void;
  onAuthorizationInvalidated: () => void;
}

export function TransactionBiometricGate({
  user,
  bindingContext,
  actionSummary,
  onAuthorized,
  onAuthorizationInvalidated,
}: TransactionBiometricGateProps) {
  const [platformStatus, setPlatformStatus] =
    useState<NativeBiometricBridgeStatus | null>(null);
  const [bindingHash, setBindingHash] = useState<string>('');
  const [authorizedProof, setAuthorizedProof] =
    useState<TransactionAuthorizationProof | null>(null);
  const [invalidatedNotice, setInvalidatedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBiometricBusy, setIsBiometricBusy] = useState(false);
  const [isEnrollingPasskey, setIsEnrollingPasskey] = useState(false);

  const [showPasswordFallback, setShowPasswordFallback] = useState(false);
  const [password, setPassword] = useState('');
  const [isPasswordBusy, setIsPasswordBusy] = useState(false);

  const prevHashRef = useRef<string>('');
  const hadAuthRef = useRef<boolean>(false);

  useEffect(() => {
    let active = true;
    detectBiometricPlatform().then((s) => {
      if (active) setPlatformStatus(s);
    });
    return () => {
      active = false;
    };
  }, []);

  // Recompute binding hash whenever transaction/action parameters change, and invalidate prior approval
  useEffect(() => {
    let active = true;
    computeTransactionBindingHash(bindingContext).then((nextHash) => {
      if (!active) return;
      setBindingHash(nextHash);
      if (prevHashRef.current && prevHashRef.current !== nextHash && hadAuthRef.current) {
        hadAuthRef.current = false;
        setAuthorizedProof(null);
        setInvalidatedNotice(
          'Details were modified after verification. Previous biometric authorization was invalidated — please re-verify.',
        );
        securityEventsService.recordEvent({
          userId: user.id,
          kind: 'PAYMENT_BINDING_INVALIDATED',
          outcome: 'INFO',
          summary: `Invalidated prior authorization for ${bindingContext.actionType} because details changed.`,
          bindingHash: nextHash,
        });
        onAuthorizationInvalidated();
      }
      prevHashRef.current = nextHash;
    });
    return () => {
      active = false;
    };
  }, [bindingContext, onAuthorizationInvalidated, user.id]);

  const handleBiometricVerify = async () => {
    if (isBiometricBusy || isPasswordBusy) return;
    setError(null);
    setInvalidatedNotice(null);
    setIsBiometricBusy(true);

    try {
      const assertion = await webauthnService.assertWithPasskey({
        userId: user.id,
        purpose:
          bindingContext.actionType === 'BANK_TO_WALLET' ||
          bindingContext.actionType === 'WALLET_TO_WALLET' ||
          bindingContext.actionType === 'WALLET_TO_BANK'
            ? 'transaction'
            : 'sensitive_action',
        bindingContext,
      });

      let backendAuthToken: string | null = null;
      if (isBackendApiConfigured()) {
        const res = await voicepayBackendApi.authorizeSecurityPayment({
          action_type: bindingContext.actionType,
          amount_paise: bindingContext.amountPaise,
          currency: bindingContext.currency,
          destination_ref: bindingContext.destinationRef,
          idempotency_or_intent_key: bindingContext.idempotencyOrIntentKey,
          method_used: 'webauthn_passkey',
          credential_id: assertion.credentialId,
          client_data_json: assertion.clientDataJSON,
          authenticator_data: assertion.authenticatorData,
          signature: assertion.signature,
        });
        backendAuthToken = res.transaction_auth_token;
        assertion.verifiedByBackend = true;
      }

      const proof: TransactionAuthorizationProof = {
        proofId: `txauth_${generateRandomToken(8)}`,
        bindingHash: bindingHash || (await computeTransactionBindingHash(bindingContext)),
        actionType: bindingContext.actionType,
        amountPaise: bindingContext.amountPaise,
        currency: bindingContext.currency,
        destinationRef: bindingContext.destinationRef,
        methodUsed: 'webauthn_passkey',
        strongAuthSatisfied: true,
        webauthnProof: assertion,
        backendAuthToken,
        authorizedAt: new Date().toISOString(),
      };

      hadAuthRef.current = true;
      setAuthorizedProof(proof);
      securityEventsService.recordEvent({
        userId: user.id,
        kind:
          bindingContext.actionType === 'BANK_TO_WALLET' ||
          bindingContext.actionType === 'WALLET_TO_WALLET' ||
          bindingContext.actionType === 'WALLET_TO_BANK'
            ? 'PAYMENT_BIOMETRIC_APPROVED'
            : 'SENSITIVE_ACTION_VERIFIED',
        outcome: 'SUCCESS',
        summary: `Authorized ${actionSummary} via WebAuthn passkey.`,
        bindingHash: proof.bindingHash,
      });
      onAuthorized(proof);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Biometric passkey verification failed. Transaction remains unsubmitted.';
      setError(msg);
      securityEventsService.recordEvent({
        userId: user.id,
        kind: 'PAYMENT_BIOMETRIC_FAILED',
        outcome: 'FAILURE',
        summary: `Biometric authorization failed for ${actionSummary}: ${msg}`,
        bindingHash,
      });
    } finally {
      setIsBiometricBusy(false);
    }
  };

  const handleQuickEnrollPasskey = async () => {
    if (isEnrollingPasskey) return;
    setError(null);
    setIsEnrollingPasskey(true);
    try {
      await webauthnService.enrollPasskey({
        userId: user.id,
        userDisplayName: user.fullName,
        userNameMasked: user.e164Mobile || user.email,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not enroll passkey right now. You can use Account Password below.',
      );
    } finally {
      setIsEnrollingPasskey(false);
    }
  };

  const handlePasswordFallbackVerify = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isPasswordBusy || isBiometricBusy) return;
    setError(null);
    setInvalidatedNotice(null);

    if (!password) {
      setError('Enter your VoicePay account password to authorize.');
      return;
    }

    setIsPasswordBusy(true);
    try {
      const ok = await authService.verifyPassword(
        user.countryCode,
        user.mobileNumber,
        password,
      );
      setPassword('');
      if (!ok) {
        setError('Incorrect account password. Action remains blocked.');
        securityEventsService.recordEvent({
          userId: user.id,
          kind: 'PAYMENT_BIOMETRIC_FAILED',
          outcome: 'FAILURE',
          summary: `Password fallback failed for ${actionSummary}.`,
          bindingHash,
        });
        return;
      }

      let backendAuthToken: string | null = null;
      if (isBackendApiConfigured()) {
        const res = await voicepayBackendApi.authorizeSecurityPayment({
          action_type: bindingContext.actionType,
          amount_paise: bindingContext.amountPaise,
          currency: bindingContext.currency,
          destination_ref: bindingContext.destinationRef,
          idempotency_or_intent_key: bindingContext.idempotencyOrIntentKey,
          method_used: 'dev_password_fallback',
        });
        backendAuthToken = res.transaction_auth_token;
      }

      const proof: TransactionAuthorizationProof = {
        proofId: `txauth_${generateRandomToken(8)}`,
        bindingHash: bindingHash || (await computeTransactionBindingHash(bindingContext)),
        actionType: bindingContext.actionType,
        amountPaise: bindingContext.amountPaise,
        currency: bindingContext.currency,
        destinationRef: bindingContext.destinationRef,
        methodUsed: 'dev_password_fallback',
        strongAuthSatisfied: false,
        webauthnProof: null,
        backendAuthToken,
        authorizedAt: new Date().toISOString(),
      };

      hadAuthRef.current = true;
      setAuthorizedProof(proof);
      securityEventsService.recordEvent({
        userId: user.id,
        kind:
          bindingContext.actionType === 'BANK_TO_WALLET' ||
          bindingContext.actionType === 'WALLET_TO_WALLET' ||
          bindingContext.actionType === 'WALLET_TO_BANK'
            ? 'PAYMENT_BIOMETRIC_APPROVED'
            : 'SENSITIVE_ACTION_VERIFIED',
        outcome: 'SUCCESS',
        summary: `Authorized ${actionSummary} via Account Password fallback.`,
        bindingHash: proof.bindingHash,
      });
      onAuthorized(proof);
    } finally {
      setIsPasswordBusy(false);
    }
  };

  const hasLocalPasskey = webauthnService.hasRegisteredPasskey(user.id);

  if (authorizedProof && authorizedProof.bindingHash === bindingHash) {
    return (
      <div className="rounded-2xl bg-[#ECFDF3] dark:bg-[#15803D]/20 border border-[#15803D]/30 p-4 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <CheckCircle2
              className="w-5 h-5 text-[#15803D] dark:text-[#4ADE80] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-[#14532D] dark:text-[#4ADE80]">
                Cryptographically Bound Verification Complete
              </p>
              <p className="text-xs text-[#14532D]/85 dark:text-[#F3E4C6]/85">
                {authorizedProof.methodUsed === 'webauthn_passkey'
                  ? 'Verified via WebAuthn passkey.'
                  : 'Verified via VoicePay account password fallback.'}{' '}
                Bound to exact payload digest{' '}
                <span style={{ fontFamily: 'var(--font-mono)' }}>
                  {authorizedProof.bindingHash.slice(0, 12)}…
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              hadAuthRef.current = false;
              setAuthorizedProof(null);
              onAuthorizationInvalidated();
            }}
            className="text-[11px] font-semibold text-[#14532D] dark:text-[#F3E4C6] underline cursor-pointer shrink-0"
          >
            Reset
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0A1628]/75 border border-[#102342]/16 dark:border-[#F3E4C6]/18 p-4 sm:p-5 space-y-3.5">
      <div className="flex items-start gap-2.5">
        <ShieldCheck
          className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020] shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="space-y-0.5 min-w-0">
          <p className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6]">
            Biometric / Passkey Authorization Required
          </p>
          <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75 leading-relaxed">
            Confirm <strong>{actionSummary}</strong> before execution. Changing amount or
            destination automatically invalidates this approval.
          </p>
          {bindingHash && (
            <p
              className="text-[11px] text-[#102342]/60 dark:text-[#F3E4C6]/60 truncate"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              Payload binding SHA-256: {bindingHash.slice(0, 18)}…
            </p>
          )}
        </div>
      </div>

      {invalidatedNotice && (
        <FeedbackBanner tone="demo">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {invalidatedNotice}
          </span>
        </FeedbackBanner>
      )}

      {error && <FeedbackBanner tone="error">{error}</FeedbackBanner>}

      <div className="flex flex-wrap gap-2.5">
        {platformStatus?.supportsWebAuthn && (
          <button
            type="button"
            onClick={handleBiometricVerify}
            disabled={isBiometricBusy || isPasswordBusy}
            className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#102342] hover:bg-[#1B345E] dark:bg-[#FFB020] dark:hover:bg-[#ECA014] text-[#FAF3E3] dark:text-[#102342] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55"
          >
            {isBiometricBusy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Waiting for device biometric…</span>
              </>
            ) : (
              <>
                <Fingerprint className="w-4 h-4 text-[#FFB020] dark:text-[#102342]" aria-hidden="true" />
                <span>Verify with Passkey / Biometrics</span>
              </>
            )}
          </button>
        )}

        {platformStatus?.supportsWebAuthn && !hasLocalPasskey && (
          <button
            type="button"
            onClick={handleQuickEnrollPasskey}
            disabled={isEnrollingPasskey}
            className="min-h-[44px] px-3.5 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 inline-flex items-center gap-1.5 cursor-pointer"
          >
            {isEnrollingPasskey ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Fingerprint className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>Enroll Passkey</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowPasswordFallback((prev) => !prev)}
          className="min-h-[44px] px-3.5 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{showPasswordFallback ? 'Hide Password Fallback' : 'Use Account Password'}</span>
        </button>
      </div>

      {(showPasswordFallback || !platformStatus?.supportsWebAuthn) && (
        <div className="pt-2 border-t border-[#102342]/12 dark:border-[#F3E4C6]/12 space-y-2.5">
          <PasswordInput
            id={`gate-password-${bindingContext.idempotencyOrIntentKey}`}
            label="VoicePay account password (fallback)"
            value={password}
            onChange={(val) => {
              setPassword(val);
              setError(null);
            }}
            placeholder="Enter your password"
            autoComplete="current-password"
            disabled={isPasswordBusy}
          />
          <button
            type="button"
            onClick={() => void handlePasswordFallbackVerify()}
            disabled={isPasswordBusy || !password}
            className="w-full min-h-[42px] px-4 rounded-xl bg-[#102342] dark:bg-[#172E54] hover:bg-[#1B345E] disabled:opacity-50 text-[#FAF3E3] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {isPasswordBusy ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Verifying password…</span>
              </>
            ) : (
              <span>Verify Password &amp; Bind Action</span>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
