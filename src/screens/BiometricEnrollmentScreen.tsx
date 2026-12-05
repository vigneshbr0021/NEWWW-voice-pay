import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Fingerprint,
  Loader2,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { motion } from 'motion/react';
import { AuthLayout } from '../components/AuthLayout';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { useAuth } from '../context/AuthContext';
import { detectBiometricPlatform } from '../services/security/nativeBiometricBridge';
import { webauthnService } from '../services/security/webauthnService';
import type {
  NativeBiometricBridgeStatus,
  PasskeyCredentialRecord,
} from '../types/security';

interface BiometricEnrollmentScreenProps {
  onContinueToHome: () => void;
}

export function BiometricEnrollmentScreen({
  onContinueToHome,
}: BiometricEnrollmentScreenProps) {
  const { session } = useAuth();
  const [platformStatus, setPlatformStatus] =
    useState<NativeBiometricBridgeStatus | null>(null);
  const [deviceLabel, setDeviceLabel] = useState('My Primary VoicePay Device');
  const [enrolling, setEnrolling] = useState(false);
  const [enrolledRecord, setEnrolledRecord] =
    useState<PasskeyCredentialRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    detectBiometricPlatform().then((status) => {
      if (active) setPlatformStatus(status);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleEnrollPasskey = async () => {
    if (!session?.user || enrolling) return;
    setError(null);
    setEnrolling(true);
    try {
      const record = await webauthnService.enrollPasskey({
        userId: session.user.id,
        userDisplayName: session.user.fullName,
        userNameMasked: session.user.e164Mobile || session.user.email,
        deviceLabel: deviceLabel.trim() || 'VoicePay Browser Passkey',
      });
      setEnrolledRecord(record);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not enroll passkey on this device. You can skip for now and use Password / Symbol auth.',
      );
    } finally {
      setEnrolling(false);
    }
  };

  return (
    <AuthLayout>
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="space-y-6"
      >
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[#15803D]">
            Account verified · Optional security setup
          </p>
          <div className="flex items-center gap-3">
            <span className="w-11 h-11 rounded-2xl bg-[#102342] text-[#FFB020] flex items-center justify-center shrink-0">
              <Fingerprint className="w-6 h-6" aria-hidden="true" />
            </span>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-[#102342]">
              Enroll Device Biometrics / Passkey
            </h1>
          </div>
          <p className="text-sm text-[#102342]/75 leading-relaxed">
            Use your device&apos;s fingerprint, face authentication, or screen lock via
            WebAuthn passkeys for faster sign-in and payment approvals—without storing raw
            biometric data on VoicePay servers.
          </p>
        </div>

        <div className="bg-[#FAF3E3] border border-[#102342]/12 rounded-2xl p-5 sm:p-7 space-y-5">
          {platformStatus && (
            <FeedbackBanner
              tone={platformStatus.supportsWebAuthn ? 'info' : 'demo'}
              title={platformStatus.runtimeLabel}
            >
              {platformStatus.honestDisclosure}
            </FeedbackBanner>
          )}

          {error && (
            <FeedbackBanner tone="error" title="Passkey enrollment not completed">
              {error}
            </FeedbackBanner>
          )}

          {enrolledRecord ? (
            <div className="rounded-2xl bg-[#ECFDF3] border border-[#15803D]/25 p-4 space-y-3">
              <div className="flex items-start gap-3">
                <CheckCircle2
                  className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-[#102342]">
                    Passkey enrolled &amp; bound to your account
                  </p>
                  <p className="text-xs text-[#102342]/75">
                    Device label: <strong>{enrolledRecord.deviceLabel}</strong> · RP ID:{' '}
                    <span style={{ fontFamily: 'var(--font-mono)' }}>
                      {enrolledRecord.rpId}
                    </span>
                  </p>
                  <p className="text-xs text-[#102342]/70">
                    Credential ID:{' '}
                    <span style={{ fontFamily: 'var(--font-mono)' }}>
                      {enrolledRecord.credentialId.slice(0, 22)}…
                    </span>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onContinueToHome}
                className="w-full min-h-[48px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Continue to VoicePay Dashboard</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="enroll-device-label"
                  className="block text-sm font-medium text-[#102342]"
                >
                  Trusted device name
                </label>
                <input
                  id="enroll-device-label"
                  type="text"
                  maxLength={60}
                  value={deviceLabel}
                  onChange={(e) => setDeviceLabel(e.target.value)}
                  disabled={enrolling}
                  placeholder="e.g., Pixel 8 Browser / MacBook Touch ID"
                  className="w-full min-h-[46px] px-4 rounded-xl bg-[#FAF3E3] text-[#102342] border border-[#102342]/18 focus:outline-none focus:ring-2 focus:ring-[#FFB020] text-sm"
                />
              </div>

              <div className="rounded-xl bg-[#F3E4C6]/70 border border-[#102342]/10 p-3.5 flex items-start gap-2.5 text-xs text-[#102342]/80">
                <ShieldCheck
                  className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>
                  VoicePay never accesses or stores raw fingerprint scans, face templates,
                  or private keys. Only a device-bound public credential ID is registered.
                </span>
              </div>

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={handleEnrollPasskey}
                  disabled={enrolling || !platformStatus?.supportsWebAuthn}
                  className="w-full min-h-[50px] px-6 py-3 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-55 disabled:cursor-not-allowed text-[#102342] font-semibold text-[15px] inline-flex items-center justify-center gap-2 cursor-pointer transition-all"
                >
                  {enrolling ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Waiting for device prompt…</span>
                    </>
                  ) : (
                    <>
                      <Fingerprint className="w-4 h-4" aria-hidden="true" />
                      <span>Enroll Passkey / Biometrics</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={onContinueToHome}
                  disabled={enrolling}
                  className="w-full min-h-[46px] px-5 rounded-xl border border-[#102342]/18 hover:bg-[#102342]/6 text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Smartphone className="w-4 h-4" aria-hidden="true" />
                  <span>Skip for now · Continue with Password</span>
                </button>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </AuthLayout>
  );
}
