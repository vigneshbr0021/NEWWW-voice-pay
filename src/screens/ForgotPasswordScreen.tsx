import React, { useRef, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2 } from 'lucide-react';
import { motion } from 'motion/react';
import { AuthLayout } from '../components/AuthLayout';
import { CountryPhoneInput } from '../components/CountryPhoneInput';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { PasswordInput } from '../components/PasswordInput';
import { DEFAULT_COUNTRY_CODE } from '../constants/countries';
import { authService } from '../services/authService';
import { AuthServiceError } from '../services/devAuthAdapter';
import { AuthRoute, OtpChallenge } from '../types/auth';
import {
  validateConfirmPassword,
  validateMobileNumber,
  validatePassword,
} from '../utils/validation';
import { OtpVerificationScreen } from './OtpVerificationScreen';

interface ForgotPasswordScreenProps {
  onNavigate: (route: AuthRoute, options?: { signInMessage?: string }) => void;
}

type ResetStep = 'mobile' | 'otp' | 'new-password' | 'success';

export function ForgotPasswordScreen({ onNavigate }: ForgotPasswordScreenProps) {
  const [step, setStep] = useState<ResetStep>('mobile');

  // Step 1 state
  const [countryCode, setCountryCode] = useState(DEFAULT_COUNTRY_CODE);
  const [mobileNumber, setMobileNumber] = useState('');
  const [mobileError, setMobileError] = useState<string | undefined>(undefined);
  const [requestNotice, setRequestNotice] = useState<string | null>(null);

  // Step 2 state
  const [otpChallenge, setOtpChallenge] = useState<OtpChallenge | null>(null);

  // Step 3 state
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [maskedTarget, setMaskedTarget] = useState<string>('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined);
  const [confirmError, setConfirmError] = useState<string | undefined>(undefined);

  // Step 4 state
  const [successMessage, setSuccessMessage] = useState<string>('');

  // Shared submit state
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inFlightRef = useRef(false);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || isSubmitting) return;

    setFormError(null);
    const error = validateMobileNumber(countryCode, mobileNumber);
    setMobileError(error);
    if (error) return;

    inFlightRef.current = true;
    setIsSubmitting(true);

    try {
      const result = await authService.requestPasswordReset(countryCode, mobileNumber);
      setOtpChallenge(result.challenge);
      setRequestNotice(result.notice);
      setStep('otp');
    } catch (err) {
      if (err instanceof AuthServiceError) {
        setFormError(err.message);
      } else {
        setFormError('Unable to start password recovery. Please try again.');
      }
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleVerifyOtp = async (code: string) => {
    if (!otpChallenge) {
      throw new Error('Verification session missing. Please try again.');
    }
    const result = await authService.verifyPasswordResetOtp(otpChallenge.challengeId, code);
    setResetToken(result.resetToken);
    setMaskedTarget(result.maskedTarget);
    setOtpChallenge(null);
    setFormError(null);
    setStep('new-password');
  };

  const handleCompleteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || isSubmitting) return;

    setFormError(null);
    const nextPasswordError = validatePassword(newPassword);
    const nextConfirmError = validateConfirmPassword(newPassword, confirmPassword);
    setPasswordError(nextPasswordError);
    setConfirmError(nextConfirmError);

    if (nextPasswordError || nextConfirmError) return;
    if (!resetToken) {
      setFormError('Your password reset session has expired. Please start again.');
      return;
    }

    inFlightRef.current = true;
    setIsSubmitting(true);

    try {
      const result = await authService.completePasswordReset(resetToken, newPassword);
      setResetToken(null);
      setNewPassword('');
      setConfirmPassword('');
      setSuccessMessage(result.message);
      setStep('success');
    } catch (err) {
      if (err instanceof AuthServiceError) {
        setFormError(err.message);
      } else {
        setFormError('Could not update your password. Please try again.');
      }
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Step 2: Dedicated Demo OTP verification view
  if (step === 'otp' && otpChallenge) {
    return (
      <OtpVerificationScreen
        channel="mobile"
        challenge={otpChallenge}
        stepLabel="Step 2 of 3 · Development-only password reset OTP"
        previousStepCompletedLabel={requestNotice ?? undefined}
        onVerifyCode={handleVerifyOtp}
        onResendSuccess={(updated) => setOtpChallenge(updated)}
        onBack={() => {
          setOtpChallenge(null);
          setStep('mobile');
        }}
        backLabel="Change number"
      />
    );
  }

  return (
    <AuthLayout
      onBack={() =>
        step === 'new-password' ? setStep('mobile') : onNavigate('signin')
      }
      backLabel={step === 'new-password' ? 'Start over' : 'Sign In'}
    >
      <motion.div
        key={step}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="space-y-6"
      >
        {step === 'mobile' && (
          <>
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#C47F05]">
                Step 1 of 3 · Account recovery
              </p>
              <h1 className="text-2xl sm:text-[30px] font-bold tracking-tight text-[#102342]">
                Reset your password
              </h1>
              <p className="text-sm text-[#102342]/75 leading-relaxed">
                Enter your registered mobile number to continue with the development-only OTP
                verification step.
              </p>
            </div>

            <FeedbackBanner tone="demo" title="Development-only recovery flow">
              No SMS is sent in Stage 1. After submitting your mobile number, you will verify
              using the development OTP code{' '}
              <strong
                className="font-semibold tabular-nums"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {authService.demoOtpCode}
              </strong>
              .
            </FeedbackBanner>

            <form
              onSubmit={handleRequestOtp}
              noValidate
              className="bg-[#FAF3E3] border border-[#102342]/12 rounded-2xl p-5 sm:p-7 space-y-5"
            >
              {formError && (
                <FeedbackBanner tone="error" title="Could not continue">
                  {formError}
                </FeedbackBanner>
              )}

              <CountryPhoneInput
                id="forgot-mobile"
                label="Registered mobile number"
                countryCode={countryCode}
                mobileNumber={mobileNumber}
                onCountryCodeChange={(code) => {
                  setCountryCode(code);
                  setMobileError(undefined);
                  setFormError(null);
                }}
                onMobileNumberChange={(digits) => {
                  setMobileNumber(digits);
                  setMobileError(undefined);
                  setFormError(null);
                }}
                onBlur={() => setMobileError(validateMobileNumber(countryCode, mobileNumber))}
                error={mobileError}
                disabled={isSubmitting}
                autoFocus
              />

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[50px] px-6 py-3 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.99] disabled:opacity-65 disabled:cursor-not-allowed text-[#102342] font-semibold text-[15px] inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Preparing OTP step…</span>
                  </>
                ) : (
                  <span>Continue to OTP Verification</span>
                )}
              </button>
            </form>
          </>
        )}

        {step === 'new-password' && (
          <>
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#C47F05]">
                Step 3 of 3 · Set new password
              </p>
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl bg-[#102342] text-[#FFB020] flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" aria-hidden="true" />
                </span>
                <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-[#102342]">
                  Create a new password
                </h1>
              </div>
              <p className="text-sm text-[#102342]/75 leading-relaxed">
                OTP verified for <span className="font-semibold text-[#102342]">{maskedTarget}</span>.
                Choose a strong new password below.
              </p>
            </div>

            <form
              onSubmit={handleCompleteReset}
              noValidate
              className="bg-[#FAF3E3] border border-[#102342]/12 rounded-2xl p-5 sm:p-7 space-y-5"
            >
              {formError && (
                <FeedbackBanner tone="error" title="Password reset failed">
                  {formError}
                </FeedbackBanner>
              )}

              <PasswordInput
                id="reset-new-password"
                label="New password"
                value={newPassword}
                onChange={(val) => {
                  setNewPassword(val);
                  setPasswordError(undefined);
                  if (confirmPassword) setConfirmError(undefined);
                }}
                onBlur={() => setPasswordError(validatePassword(newPassword))}
                placeholder="Enter a strong new password"
                autoComplete="new-password"
                error={passwordError}
                disabled={isSubmitting}
                showStrengthChecklist
              />

              <PasswordInput
                id="reset-confirm-password"
                label="Confirm new password"
                value={confirmPassword}
                onChange={(val) => {
                  setConfirmPassword(val);
                  setConfirmError(undefined);
                }}
                onBlur={() =>
                  setConfirmError(validateConfirmPassword(newPassword, confirmPassword))
                }
                placeholder="Re-enter your new password"
                autoComplete="new-password"
                error={confirmError}
                disabled={isSubmitting}
              />

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[50px] px-6 py-3 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.99] disabled:opacity-65 disabled:cursor-not-allowed text-[#102342] font-semibold text-[15px] inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Updating password…</span>
                  </>
                ) : (
                  <span>Reset Password</span>
                )}
              </button>
            </form>
          </>
        )}

        {step === 'success' && (
          <div className="bg-[#FAF3E3] border border-[#102342]/12 rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="w-12 h-12 rounded-2xl bg-[#F0FDF4] border border-[#15803D]/25 text-[#15803D] flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
            </div>

            <div className="space-y-2">
              <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-[#102342]">
                Password reset complete
              </h1>
              <p className="text-sm text-[#102342]/80 leading-relaxed">{successMessage}</p>
            </div>

            <button
              type="button"
              onClick={() =>
                onNavigate('signin', {
                  signInMessage: 'You can now sign in with your updated password.',
                })
              }
              className="w-full min-h-[50px] px-6 py-3 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.99] text-[#102342] font-semibold text-[15px] inline-flex items-center justify-center transition-all cursor-pointer whitespace-nowrap"
            >
              Return to Sign In
            </button>
          </div>
        )}
      </motion.div>
    </AuthLayout>
  );
}
