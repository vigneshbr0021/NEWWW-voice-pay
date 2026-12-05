import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Fingerprint, Loader2, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { AuthLayout } from '../components/AuthLayout';
import { CountryPhoneInput } from '../components/CountryPhoneInput';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { PasswordInput } from '../components/PasswordInput';
import { FaceLivenessModal } from '../components/security/FaceLivenessModal';
import { DEFAULT_COUNTRY_CODE } from '../constants/countries';
import { useAuth } from '../context/AuthContext';
import { authService } from '../services/authService';
import { AuthServiceError } from '../services/devAuthAdapter';
import { detectBiometricPlatform } from '../services/security/nativeBiometricBridge';
import { AuthRoute } from '../types/auth';
import type {
  LivenessVerificationSummary,
  NativeBiometricBridgeStatus,
} from '../types/security';
import { validateMobileNumber } from '../utils/validation';

interface SignInScreenProps {
  onNavigate: (route: AuthRoute) => void;
  successMessage?: string | null;
}

export function SignInScreen({ onNavigate, successMessage }: SignInScreenProps) {
  const { establishSession } = useAuth();

  const [countryCode, setCountryCode] = useState(DEFAULT_COUNTRY_CODE);
  const [mobileNumber, setMobileNumber] = useState('');
  const [password, setPassword] = useState('');

  const [mobileError, setMobileError] = useState<string | undefined>(undefined);
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPasskeyLoading, setIsPasskeyLoading] = useState(false);
  const [requireLivenessOnSignIn, setRequireLivenessOnSignIn] = useState(false);
  const [livenessModalOpen, setLivenessModalOpen] = useState(false);
  const [livenessResult, setLivenessResult] =
    useState<LivenessVerificationSummary | null>(null);
  const [platformStatus, setPlatformStatus] =
    useState<NativeBiometricBridgeStatus | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    let active = true;
    detectBiometricPlatform().then((status) => {
      if (active) setPlatformStatus(status);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || isSubmitting || isPasskeyLoading) return;

    setAuthError(null);
    const nextMobileError = validateMobileNumber(countryCode, mobileNumber);
    const nextPasswordError = password ? undefined : 'Password is required.';

    setMobileError(nextMobileError);
    setPasswordError(nextPasswordError);

    if (nextMobileError || nextPasswordError) {
      return;
    }

    if (
      requireLivenessOnSignIn &&
      livenessResult?.status !== 'VERIFICATION_SUCCESS'
    ) {
      setLivenessModalOpen(true);
      setAuthError(
        'Complete the active face-liveness challenge (or disable the optional liveness toggle) to finish signing in.',
      );
      return;
    }

    inFlightRef.current = true;
    setIsSubmitting(true);

    try {
      const session = await authService.signIn({
        countryCode,
        mobileNumber,
        password,
      });
      establishSession(session);
      onNavigate('home');
    } catch (err) {
      if (err instanceof AuthServiceError) {
        setAuthError(err.message);
      } else {
        setAuthError('Unable to sign in right now. Please try again.');
      }
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handlePasskeySignIn = async () => {
    if (isSubmitting || isPasskeyLoading || typeof authService.signInWithPasskey !== 'function') {
      return;
    }
    setAuthError(null);
    setIsPasskeyLoading(true);
    try {
      const session = await authService.signInWithPasskey({
        countryCode: mobileNumber.trim() ? countryCode : undefined,
        mobileNumber: mobileNumber.trim() || undefined,
      });
      establishSession(session);
      onNavigate('home');
    } catch (err) {
      if (err instanceof AuthServiceError) {
        setAuthError(err.message);
      } else if (err instanceof Error) {
        setAuthError(err.message);
      } else {
        setAuthError('Passkey / biometric sign-in failed. Use your password below to sign in.');
      }
    } finally {
      setIsPasskeyLoading(false);
    }
  };

  return (
    <AuthLayout onBack={() => onNavigate('welcome')} backLabel="Welcome">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="space-y-6"
      >
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-[#102342]/65 dark:text-[#F3E4C6]/68">
            Member access · Password &amp; WebAuthn Passkeys
          </p>
          <h1 className="text-2xl sm:text-[30px] font-bold tracking-tight text-[#102342] dark:text-[#F3E4C6]">
            Sign in to VoicePay
          </h1>
          <p className="text-sm text-[#102342]/75 dark:text-[#F3E4C6]/78 leading-relaxed">
            Sign in with your mobile number &amp; password, or use an enrolled device passkey.
          </p>
        </div>

        {successMessage && (
          <FeedbackBanner tone="success">{successMessage}</FeedbackBanner>
        )}

        <form
          onSubmit={handleSubmit}
          noValidate
          className="bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/16 rounded-2xl p-5 sm:p-7 space-y-5"
        >
          {authError && (
            <FeedbackBanner tone="error" title="Sign in unsuccessful">
              {authError}
            </FeedbackBanner>
          )}

          <CountryPhoneInput
            id="signin-mobile"
            countryCode={countryCode}
            mobileNumber={mobileNumber}
            onCountryCodeChange={(code) => {
              setCountryCode(code);
              setMobileError(undefined);
              setAuthError(null);
            }}
            onMobileNumberChange={(digits) => {
              setMobileNumber(digits);
              setMobileError(undefined);
              setAuthError(null);
            }}
            onBlur={() => setMobileError(validateMobileNumber(countryCode, mobileNumber))}
            error={mobileError}
            disabled={isSubmitting || isPasskeyLoading}
            autoFocus
          />

          <div className="space-y-1">
            <PasswordInput
              id="signin-password"
              label="Password"
              value={password}
              onChange={(val) => {
                setPassword(val);
                setPasswordError(undefined);
                setAuthError(null);
              }}
              onBlur={() => {
                if (!password) setPasswordError('Password is required.');
              }}
              placeholder="Enter your password"
              autoComplete="current-password"
              error={passwordError}
              disabled={isSubmitting || isPasskeyLoading}
            />

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => onNavigate('forgot-password')}
                disabled={isSubmitting || isPasskeyLoading}
                className="min-h-[44px] px-1 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:text-[#1B345E] underline underline-offset-4 decoration-[#102342]/35 hover:decoration-[#FFB020] transition-colors cursor-pointer"
              >
                Forgot Password?
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            <button
              type="submit"
              disabled={isSubmitting || isPasskeyLoading}
              className="w-full min-h-[50px] px-6 py-3 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.99] disabled:opacity-65 disabled:cursor-not-allowed text-[#102342] font-semibold text-[15px] inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Signing in…</span>
                </>
              ) : (
                <span>Sign In</span>
              )}
            </button>

            <button
              type="button"
              onClick={handlePasskeySignIn}
              disabled={isSubmitting || isPasskeyLoading || !platformStatus?.supportsWebAuthn}
              className="w-full min-h-[48px] px-5 py-2.5 rounded-xl bg-[#102342] hover:bg-[#1B345E] dark:bg-[#172E54] dark:hover:bg-[#1E3B6B] disabled:opacity-50 disabled:cursor-not-allowed text-[#FAF3E3] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              {isPasskeyLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Verifying device passkey…</span>
                </>
              ) : (
                <>
                  <Fingerprint className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
                  <span>Sign in with Passkey / Biometrics</span>
                </>
              )}
            </button>
          </div>

          {platformStatus && (
            <div className="rounded-xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/60 border border-[#102342]/10 dark:border-[#F3E4C6]/12 p-3 flex items-start gap-2.5 text-xs text-[#102342]/75 dark:text-[#F3E4C6]/78">
              <ShieldCheck className="w-4 h-4 text-[#15803D] dark:text-[#4ADE80] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {platformStatus.honestDisclosure} Use password sign-in or Forgot Password anytime if biometrics are unavailable.
              </span>
            </div>
          )}

          {/* Optional Active Face-Liveness Challenge on Sign In */}
          <div className="rounded-xl border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3.5 space-y-2.5 bg-[#F3E4C6]/45 dark:bg-[#0A1628]/45">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] flex items-center gap-2">
                <Camera className="w-4 h-4 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
                <span>Require Active Face-Liveness Check</span>
              </span>
              <input
                type="checkbox"
                checked={requireLivenessOnSignIn}
                onChange={(e) => setRequireLivenessOnSignIn(e.target.checked)}
                className="w-4.5 h-4.5 accent-[#102342] cursor-pointer"
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[#102342]/70 dark:text-[#F3E4C6]/70">
                {livenessResult?.status === 'VERIFICATION_SUCCESS'
                  ? 'Live 3-blink + head-pose check passed for this sign-in.'
                  : 'Optional demonstration-grade camera presence step (blinks + head turns).'}
              </span>
              <button
                type="button"
                onClick={() => setLivenessModalOpen(true)}
                className="text-xs font-semibold text-[#102342] dark:text-[#FFB020] underline underline-offset-2 inline-flex items-center gap-1 cursor-pointer"
              >
                {livenessResult?.status === 'VERIFICATION_SUCCESS' ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
                    <span>Liveness Verified</span>
                  </>
                ) : (
                  <span>Run Face Liveness</span>
                )}
              </button>
            </div>
          </div>
        </form>

        <FaceLivenessModal
          isOpen={livenessModalOpen}
          title="Sign-In Active Face-Liveness Challenge"
          onClose={() => setLivenessModalOpen(false)}
          onComplete={(res) => {
            setLivenessResult(res);
            if (res.status === 'VERIFICATION_SUCCESS') {
              setAuthError(null);
            }
          }}
        />

        <p className="text-center text-sm text-[#102342]/75 dark:text-[#F3E4C6]/75">
          New to VoicePay?{' '}
          <button
            type="button"
            onClick={() => onNavigate('signup')}
            className="font-semibold text-[#102342] dark:text-[#F3E4C6] underline underline-offset-4 hover:text-[#1B345E] cursor-pointer min-h-[44px] px-1"
          >
            Create Account
          </button>
        </p>
      </motion.div>
    </AuthLayout>
  );
}

