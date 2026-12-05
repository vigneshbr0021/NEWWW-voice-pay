import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Mail, RefreshCw, Smartphone } from 'lucide-react';
import { motion } from 'motion/react';
import { AuthLayout } from '../components/AuthLayout';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { OtpInput } from '../components/OtpInput';
import { authService } from '../services/authService';
import { AuthServiceError } from '../services/devAuthAdapter';
import { OtpChallenge } from '../types/auth';
import { validateOtpCode } from '../utils/validation';

interface OtpVerificationScreenProps {
  channel: 'mobile' | 'email';
  challenge: OtpChallenge;
  stepLabel?: string;
  previousStepCompletedLabel?: string;
  onVerifyCode: (code: string) => Promise<void>;
  onResendSuccess: (updatedChallenge: OtpChallenge) => void;
  onBack: () => void;
  backLabel?: string;
}

function getRemainingSeconds(timestampMs: number): number {
  return Math.max(0, Math.ceil((timestampMs - Date.now()) / 1000));
}

export function OtpVerificationScreen({
  channel,
  challenge,
  stepLabel,
  previousStepCompletedLabel,
  onVerifyCode,
  onResendSuccess,
  onBack,
  backLabel = 'Back',
}: OtpVerificationScreenProps) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [resendCountdown, setResendCountdown] = useState<number>(() =>
    getRemainingSeconds(challenge.resendAvailableAt),
  );

  const inFlightRef = useRef(false);

  // Reset local OTP input and countdown whenever the challenge changes (e.g., mobile -> email)
  useEffect(() => {
    setCode('');
    setError(null);
    setStatusMessage(null);
    setResendCountdown(getRemainingSeconds(challenge.resendAvailableAt));
  }, [challenge.challengeId, challenge.resendAvailableAt]);

  // Countdown timer for Resend OTP availability
  useEffect(() => {
    if (resendCountdown <= 0) return;
    const timer = window.setInterval(() => {
      const remaining = getRemainingSeconds(challenge.resendAvailableAt);
      setResendCountdown(remaining);
      if (remaining <= 0) {
        window.clearInterval(timer);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [challenge.resendAvailableAt, resendCountdown]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (inFlightRef.current || isVerifying) return;

    setError(null);
    setStatusMessage(null);

    const validationError = validateOtpCode(code);
    if (validationError) {
      setError(validationError);
      return;
    }

    inFlightRef.current = true;
    setIsVerifying(true);

    try {
      await onVerifyCode(code);
    } catch (err) {
      if (err instanceof AuthServiceError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Verification failed. Please try again.');
      }
    } finally {
      inFlightRef.current = false;
      setIsVerifying(false);
    }
  };

  const handleResend = async () => {
    if (resendCountdown > 0 || isResending || isVerifying) return;

    setError(null);
    setStatusMessage(null);
    setIsResending(true);

    try {
      const refreshed = await authService.resendOtp(challenge.challengeId);
      onResendSuccess(refreshed);
      setCode('');
      setStatusMessage(
        channel === 'mobile'
          ? 'A new development mobile OTP challenge is active. No real SMS was sent.'
          : 'A new development email OTP challenge is active. No real email was sent.',
      );
    } catch (err) {
      if (err instanceof AuthServiceError) {
        setError(err.message);
      } else {
        setError('Unable to refresh verification code right now. Please try again.');
      }
    } finally {
      setIsResending(false);
    }
  };

  const ChannelIcon = channel === 'mobile' ? Smartphone : Mail;
  const heading = channel === 'mobile' ? 'Verify your mobile number' : 'Verify your email address';
  const targetDescription =
    channel === 'mobile'
      ? `Enter the 6-digit verification code for ${challenge.maskedTarget}.`
      : `Enter the 6-digit verification code for ${challenge.maskedTarget}.`;

  return (
    <AuthLayout onBack={onBack} backLabel={backLabel}>
      <motion.div
        key={challenge.challengeId}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="space-y-6"
      >
        <div className="space-y-2">
          {stepLabel && (
            <p className="text-xs font-semibold text-[#C47F05]">{stepLabel}</p>
          )}
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-[#102342] text-[#FFB020] flex items-center justify-center shrink-0">
              <ChannelIcon className="w-5 h-5" aria-hidden="true" />
            </span>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-[#102342]">
              {heading}
            </h1>
          </div>
          <p className="text-sm text-[#102342]/75 leading-relaxed">{targetDescription}</p>
        </div>

        {previousStepCompletedLabel && (
          <FeedbackBanner tone="success">
            <span className="font-medium">{previousStepCompletedLabel}</span>
          </FeedbackBanner>
        )}

        {/* Clear Development DEMO OTP Notice */}
        {challenge.isDemoOtp && authService.demoOtpCode && (
          <FeedbackBanner tone="demo" title="DEMO verification method (Development Mode)">
            Use development OTP{' '}
            <strong
              className="font-semibold text-[#102342] tabular-nums tracking-wider"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {authService.demoOtpCode}
            </strong>
            . No actual {channel === 'mobile' ? 'SMS' : 'email'} was sent. Mobile and email
            verification states are tracked separately.
          </FeedbackBanner>
        )}

        <form
          onSubmit={handleSubmit}
          noValidate
          className="bg-[#FAF3E3] border border-[#102342]/12 rounded-2xl p-5 sm:p-7 space-y-6"
        >
          {error && (
            <FeedbackBanner tone="error" title="Verification error">
              {error}
            </FeedbackBanner>
          )}

          {statusMessage && (
            <FeedbackBanner tone="info">{statusMessage}</FeedbackBanner>
          )}

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs text-[#102342]/70">
              <span className="font-medium text-[#102342]">6-digit OTP code</span>
              <span>Type or paste all 6 digits</span>
            </div>

            <OtpInput
              value={code}
              onChange={(val) => {
                setCode(val);
                if (error) setError(null);
              }}
              disabled={isVerifying}
              hasError={Boolean(error)}
            />
          </div>

          <button
            type="submit"
            disabled={isVerifying}
            className="w-full min-h-[50px] px-6 py-3 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.99] disabled:opacity-65 disabled:cursor-not-allowed text-[#102342] font-semibold text-[15px] inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
          >
            {isVerifying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Verifying code…</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Verify {channel === 'mobile' ? 'Mobile OTP' : 'Email OTP'}</span>
              </>
            )}
          </button>

          {/* Resend OTP Row with Countdown */}
          <div className="pt-3 border-t border-[#102342]/10 flex flex-col sm:flex-row items-center justify-between gap-2 text-sm">
            <span className="text-[#102342]/70">Need a fresh code?</span>
            <button
              type="button"
              onClick={handleResend}
              disabled={resendCountdown > 0 || isResending || isVerifying}
              className="min-h-[44px] px-3 rounded-xl font-semibold text-[#102342] hover:bg-[#102342]/6 disabled:text-[#102342]/45 disabled:hover:bg-transparent disabled:cursor-not-allowed inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap tabular-nums"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isResending ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {isResending ? (
                <span>Refreshing…</span>
              ) : resendCountdown > 0 ? (
                <span>Resend OTP in {resendCountdown}s</span>
              ) : (
                <span>Resend OTP</span>
              )}
            </button>
          </div>
        </form>
      </motion.div>
    </AuthLayout>
  );
}
