import React, { useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { motion } from 'motion/react';
import { AuthLayout } from '../components/AuthLayout';
import { CountryPhoneInput } from '../components/CountryPhoneInput';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { PasswordInput } from '../components/PasswordInput';
import { DEFAULT_COUNTRY_CODE } from '../constants/countries';
import { useAuth } from '../context/AuthContext';
import { authService } from '../services/authService';
import { AuthServiceError } from '../services/devAuthAdapter';
import { AuthRoute } from '../types/auth';
import {
  RegistrationValidationErrors,
  validateConfirmPassword,
  validateEmail,
  validateFullName,
  validateMobileNumber,
  validatePassword,
  validateRegistrationForm,
} from '../utils/validation';

interface SignUpScreenProps {
  onNavigate: (route: AuthRoute) => void;
}

export function SignUpScreen({ onNavigate }: SignUpScreenProps) {
  const { setPendingRegistration } = useAuth();

  const [fullName, setFullName] = useState('');
  const [countryCode, setCountryCode] = useState(DEFAULT_COUNTRY_CODE);
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const [errors, setErrors] = useState<RegistrationValidationErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const inFlightRef = useRef(false);

  const clearFieldError = (field: keyof RegistrationValidationErrors) => {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleFieldBlur = (field: keyof RegistrationValidationErrors) => {
    let message: string | undefined;
    switch (field) {
      case 'fullName':
        message = validateFullName(fullName);
        break;
      case 'mobileNumber':
        message = validateMobileNumber(countryCode, mobileNumber);
        break;
      case 'email':
        message = validateEmail(email);
        break;
      case 'password':
        message = validatePassword(password);
        break;
      case 'confirmPassword':
        message = validateConfirmPassword(password, confirmPassword);
        break;
      case 'acceptedTerms':
        message = acceptedTerms
          ? undefined
          : 'You must accept the Terms and Conditions to create an account.';
        break;
    }

    setErrors((prev) => {
      const next = { ...prev };
      if (message) {
        next[field] = message;
      } else {
        delete next[field];
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || isSubmitting) return;

    setSubmitError(null);
    const payload = {
      fullName,
      countryCode,
      mobileNumber,
      email,
      password,
      confirmPassword,
      acceptedTerms,
    };

    const validationErrors = validateRegistrationForm(payload);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    inFlightRef.current = true;
    setIsSubmitting(true);

    try {
      const result = await authService.startRegistration(payload);
      setPendingRegistration({
        registrationId: result.registrationId,
        fullName: result.fullName,
        e164Mobile: result.e164Mobile,
        email: result.email,
        mobileVerified: result.mobileVerified,
        emailVerified: result.emailVerified,
        mobileChallenge: result.mobileChallenge,
        emailChallenge: null,
      });
      onNavigate('verify-mobile');
    } catch (err) {
      if (err instanceof AuthServiceError) {
        setSubmitError(err.message);
      } else {
        setSubmitError('Something went wrong while creating your account. Please try again.');
      }
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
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
          <p className="text-xs font-medium text-[#102342]/65">
            New account · Development authentication mode
          </p>
          <h1 className="text-2xl sm:text-[30px] font-bold tracking-tight text-[#102342]">
            Create your VoicePay account
          </h1>
          <p className="text-sm text-[#102342]/75 leading-relaxed">
            Complete your details below. You will verify your mobile number and email address
            in the next two steps.
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          noValidate
          className="bg-[#FAF3E3] border border-[#102342]/12 rounded-2xl p-5 sm:p-7 space-y-5"
        >
          {submitError && (
            <FeedbackBanner tone="error" title="Could not create account">
              {submitError}
            </FeedbackBanner>
          )}

          {/* 1. Full Name */}
          <div className="space-y-1.5">
            <label htmlFor="signup-fullname" className="block text-sm font-medium text-[#102342]">
              Full name
            </label>
            <input
              id="signup-fullname"
              name="fullName"
              type="text"
              autoComplete="name"
              autoFocus
              disabled={isSubmitting}
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                clearFieldError('fullName');
              }}
              onBlur={() => handleFieldBlur('fullName')}
              placeholder="e.g., Aarav Sharma"
              aria-invalid={Boolean(errors.fullName)}
              aria-describedby={errors.fullName ? 'signup-fullname-error' : undefined}
              className={`w-full min-h-[48px] px-4 rounded-xl bg-[#FAF3E3] text-[#102342] placeholder:text-[#102342]/40 text-[15px] border transition-colors disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#FFB020] ${
                errors.fullName
                  ? 'border-[#B42318]'
                  : 'border-[#102342]/18 hover:border-[#102342]/35 focus:border-[#102342]'
              }`}
            />
            {errors.fullName && (
              <p
                id="signup-fullname-error"
                role="alert"
                className="text-xs font-medium text-[#B42318]"
              >
                {errors.fullName}
              </p>
            )}
          </div>

          {/* 2 & 3. Country/ISD Selector + Mobile Number */}
          <CountryPhoneInput
            id="signup-mobile"
            countryCode={countryCode}
            mobileNumber={mobileNumber}
            onCountryCodeChange={(code) => {
              setCountryCode(code);
              clearFieldError('mobileNumber');
            }}
            onMobileNumberChange={(digits) => {
              setMobileNumber(digits);
              clearFieldError('mobileNumber');
            }}
            onBlur={() => handleFieldBlur('mobileNumber')}
            error={errors.mobileNumber}
            disabled={isSubmitting}
          />

          {/* 4. Email Address */}
          <div className="space-y-1.5">
            <label htmlFor="signup-email" className="block text-sm font-medium text-[#102342]">
              Email address
            </label>
            <input
              id="signup-email"
              name="email"
              type="email"
              autoComplete="email"
              disabled={isSubmitting}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearFieldError('email');
              }}
              onBlur={() => handleFieldBlur('email')}
              placeholder="name@example.com"
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? 'signup-email-error' : undefined}
              className={`w-full min-h-[48px] px-4 rounded-xl bg-[#FAF3E3] text-[#102342] placeholder:text-[#102342]/40 text-[15px] border transition-colors disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#FFB020] ${
                errors.email
                  ? 'border-[#B42318]'
                  : 'border-[#102342]/18 hover:border-[#102342]/35 focus:border-[#102342]'
              }`}
            />
            {errors.email && (
              <p
                id="signup-email-error"
                role="alert"
                className="text-xs font-medium text-[#B42318]"
              >
                {errors.email}
              </p>
            )}
          </div>

          {/* 5. Password */}
          <PasswordInput
            id="signup-password"
            label="Password"
            value={password}
            onChange={(val) => {
              setPassword(val);
              clearFieldError('password');
              if (confirmPassword) clearFieldError('confirmPassword');
            }}
            onBlur={() => handleFieldBlur('password')}
            placeholder="Create a strong password"
            autoComplete="new-password"
            error={errors.password}
            disabled={isSubmitting}
            showStrengthChecklist
          />

          {/* 6. Confirm Password */}
          <PasswordInput
            id="signup-confirm-password"
            label="Confirm password"
            value={confirmPassword}
            onChange={(val) => {
              setConfirmPassword(val);
              clearFieldError('confirmPassword');
            }}
            onBlur={() => handleFieldBlur('confirmPassword')}
            placeholder="Re-enter your password"
            autoComplete="new-password"
            error={errors.confirmPassword}
            disabled={isSubmitting}
          />

          {/* 7. Terms and Conditions Acceptance */}
          <div className="space-y-1.5 pt-1">
            <label className="flex items-start gap-3 cursor-pointer select-none min-h-[44px] py-1">
              <input
                id="signup-terms"
                type="checkbox"
                checked={acceptedTerms}
                disabled={isSubmitting}
                onChange={(e) => {
                  setAcceptedTerms(e.target.checked);
                  clearFieldError('acceptedTerms');
                }}
                aria-invalid={Boolean(errors.acceptedTerms)}
                className="mt-0.5 w-5 h-5 rounded border-[#102342]/35 accent-[#102342] shrink-0 cursor-pointer"
              />
              <span className="text-sm text-[#102342]/85 leading-snug">
                I agree to the VoicePay{' '}
                <button
                  type="button"
                  onClick={() => setShowTermsModal(true)}
                  className="font-semibold text-[#102342] underline underline-offset-4 decoration-[#FFB020] decoration-2 hover:text-[#1B345E] cursor-pointer"
                >
                  Terms and Conditions
                </button>{' '}
                and understand this development build uses simulated verification and DEMO INR balances.
              </span>
            </label>
            {errors.acceptedTerms && (
              <p role="alert" className="text-xs font-medium text-[#B42318]">
                {errors.acceptedTerms}
              </p>
            )}
          </div>

          {/* Submit CTA */}
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full min-h-[50px] px-6 py-3 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.99] disabled:opacity-65 disabled:cursor-not-allowed text-[#102342] font-semibold text-[15px] inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Preparing verification…</span>
              </>
            ) : (
              <span>Continue to Verification</span>
            )}
          </button>
        </form>

        <p className="text-center text-sm text-[#102342]/75">
          Already have an account?{' '}
          <button
            type="button"
            onClick={() => onNavigate('signin')}
            className="font-semibold text-[#102342] underline underline-offset-4 hover:text-[#1B345E] cursor-pointer min-h-[44px] px-1"
          >
            Sign In
          </button>
        </p>
      </motion.div>

      {/* Functional Terms & Conditions Dialog */}
      {showTermsModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="terms-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#102342]/60 backdrop-blur-xs"
        >
          <div className="w-full max-w-lg rounded-2xl bg-[#FAF3E3] border border-[#102342]/15 p-6 sm:p-7 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <h2
                id="terms-modal-title"
                className="text-xl font-bold text-[#102342]"
              >
                VoicePay Development Terms &amp; Simulation Notice
              </h2>
              <button
                type="button"
                onClick={() => setShowTermsModal(false)}
                aria-label="Close terms dialog"
                className="min-h-[44px] min-w-[44px] -mt-2 -mr-2 rounded-xl flex items-center justify-center text-[#102342]/70 hover:text-[#102342] hover:bg-[#102342]/8 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-sm text-[#102342]/80 leading-relaxed max-h-[55vh] overflow-y-auto pr-1">
              <p>
                <strong>1. Development &amp; Dual-Mode Scope:</strong> VoicePay supports both an
                in-browser local preview adapter and an optional Python FastAPI + SQLAlchemy
                backend (<code className="text-xs">VITE_API_BASE_URL</code>).
              </p>
              <p>
                <strong>2. Simulated Financial &amp; KYC Operations:</strong> VoicePay does
                not collect Aadhaar numbers, send real carrier SMS/email messages, or process
                real INR settlement over live UPI/NPCI rails. All INR balances and bank accounts
                are clearly labelled DEMO simulations.
              </p>
              <p>
                <strong>3. Memory-First Session Handling:</strong> Passwords are salted and
                hashed rather than stored in plaintext, and active access tokens are kept in
                memory rather than written to <code className="text-xs">localStorage</code>.
              </p>
              <p>
                <strong>4. Security &amp; External Connectors:</strong> WebAuthn passkeys and
                browser camera liveness operate locally in browser when supported; Android
                BiometricPrompt and testnet blockchain anchoring require their native/RPC
                environments.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowTermsModal(false)}
                className="min-h-[46px] px-5 rounded-xl border border-[#102342]/20 text-[#102342] font-semibold text-sm hover:bg-[#102342]/6 cursor-pointer whitespace-nowrap"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setAcceptedTerms(true);
                  clearFieldError('acceptedTerms');
                  setShowTermsModal(false);
                }}
                className="min-h-[46px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-sm cursor-pointer whitespace-nowrap"
              >
                Accept Terms
              </button>
            </div>
          </div>
        </div>
      )}
    </AuthLayout>
  );
}
