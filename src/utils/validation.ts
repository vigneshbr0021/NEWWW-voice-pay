import { findCountryByDialCode } from '../constants/countries';
import { RegistrationPayload } from '../types/auth';

export interface PasswordCriteria {
  minLength: boolean;
  hasUppercase: boolean;
  hasLowercase: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
}

export interface PasswordEvaluation {
  criteria: PasswordCriteria;
  score: number;
  label: 'Weak' | 'Fair' | 'Strong';
  isValid: boolean;
}

export interface RegistrationValidationErrors {
  fullName?: string;
  mobileNumber?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
  acceptedTerms?: string;
}

const FULL_NAME_ALLOWED_REGEX = /^[\p{L}][\p{L}\s.'-]*[\p{L}.]$/u;
const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;

export function sanitizeMobileDigits(value: string): string {
  return value.replace(/\D/g, '');
}

export function formatE164(countryCode: string, mobileNumber: string): string {
  return `${countryCode}${sanitizeMobileDigits(mobileNumber)}`;
}

export function maskMobileNumber(countryCode: string, mobileNumber: string): string {
  const digits = sanitizeMobileDigits(mobileNumber);
  if (digits.length <= 4) {
    return `${countryCode} ${digits}`;
  }
  const visible = digits.slice(-4);
  const masked = '•'.repeat(digits.length - 4);
  return `${countryCode} ${masked}${visible}`;
}

export function maskEmailAddress(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const [localPart, domain] = trimmed.split('@');
  if (!localPart || !domain) return trimmed;
  if (localPart.length <= 2) {
    return `${localPart[0]}••@${domain}`;
  }
  return `${localPart.slice(0, 2)}${'•'.repeat(Math.min(localPart.length - 2, 5))}@${domain}`;
}

export function validateFullName(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Full name is required.';
  }
  if (trimmed.length < 2) {
    return 'Full name must be at least 2 characters.';
  }
  if (trimmed.length > 80) {
    return 'Full name must be 80 characters or fewer.';
  }
  if (/\s{2,}/.test(trimmed)) {
    return 'Please avoid extra consecutive spaces in your name.';
  }
  if (!FULL_NAME_ALLOWED_REGEX.test(trimmed)) {
    return 'Use only letters, spaces, hyphens, apostrophes, or periods.';
  }
  return undefined;
}

export function validateMobileNumber(
  countryCode: string,
  rawMobile: string,
): string | undefined {
  const digits = sanitizeMobileDigits(rawMobile);
  if (!digits) {
    return 'Mobile number is required.';
  }
  const country = findCountryByDialCode(countryCode);
  if (digits.length < country.minDigits || digits.length > country.maxDigits) {
    return country.ruleDescription;
  }
  if (!country.pattern.test(digits)) {
    return country.ruleDescription;
  }
  return undefined;
}

export function validateEmail(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Email address is required.';
  }
  if (trimmed.length > 254 || trimmed.includes('..') || !EMAIL_REGEX.test(trimmed)) {
    return 'Enter a valid email address (for example, name@example.com).';
  }
  return undefined;
}

export function evaluatePasswordStrength(password: string): PasswordEvaluation {
  const criteria: PasswordCriteria = {
    minLength: password.length >= 8 && password.length <= 128,
    hasUppercase: /[A-Z]/.test(password),
    hasLowercase: /[a-z]/.test(password),
    hasNumber: /\d/.test(password),
    hasSpecial: /[^A-Za-z0-9\s]/.test(password),
  };

  const passedCount = Object.values(criteria).filter(Boolean).length;
  const label: PasswordEvaluation['label'] =
    passedCount <= 2 ? 'Weak' : passedCount <= 4 ? 'Fair' : 'Strong';

  return {
    criteria,
    score: passedCount,
    label,
    isValid: passedCount === 5,
  };
}

export function validatePassword(password: string): string | undefined {
  if (!password) {
    return 'Password is required.';
  }
  if (password.length > 128) {
    return 'Password must be 128 characters or fewer.';
  }
  const { criteria } = evaluatePasswordStrength(password);
  if (!criteria.minLength) {
    return 'Password must be at least 8 characters long.';
  }
  if (!criteria.hasUppercase || !criteria.hasLowercase) {
    return 'Password must include both uppercase and lowercase letters.';
  }
  if (!criteria.hasNumber) {
    return 'Password must include at least one number.';
  }
  if (!criteria.hasSpecial) {
    return 'Password must include at least one special character (e.g., !@#$%).';
  }
  return undefined;
}

export function validateConfirmPassword(
  password: string,
  confirmPassword: string,
): string | undefined {
  if (!confirmPassword) {
    return 'Please confirm your password.';
  }
  if (password !== confirmPassword) {
    return 'Passwords do not match.';
  }
  return undefined;
}

export function validateOtpCode(code: string): string | undefined {
  const trimmed = code.trim();
  if (!trimmed) {
    return 'Please enter the 6-digit verification code.';
  }
  if (!/^\d{6}$/.test(trimmed)) {
    return 'Verification code must be exactly 6 numeric digits.';
  }
  return undefined;
}

export function validateRegistrationForm(
  payload: RegistrationPayload,
): RegistrationValidationErrors {
  const errors: RegistrationValidationErrors = {};

  const fullNameError = validateFullName(payload.fullName);
  if (fullNameError) errors.fullName = fullNameError;

  const mobileError = validateMobileNumber(payload.countryCode, payload.mobileNumber);
  if (mobileError) errors.mobileNumber = mobileError;

  const emailError = validateEmail(payload.email);
  if (emailError) errors.email = emailError;

  const passwordError = validatePassword(payload.password);
  if (passwordError) errors.password = passwordError;

  const confirmError = validateConfirmPassword(payload.password, payload.confirmPassword);
  if (confirmError) errors.confirmPassword = confirmError;

  if (!payload.acceptedTerms) {
    errors.acceptedTerms = 'You must accept the Terms and Conditions to create an account.';
  }

  return errors;
}
