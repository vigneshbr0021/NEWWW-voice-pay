import {
  PAYMENT_POLICY_CONFIG,
  PaymentMode,
  PaymentValidationRequest,
  PaymentValidationResult,
  VoiceConfirmationDecision,
} from '../../types/payment';
import { PreparedPaymentIntent } from '../../types/voice';

const UNAMBIGUOUS_YES_PATTERNS: RegExp[] = [
  /^(?:yes|yes\s+confirm|yes\s+pay|yes\s+send|yes\s+proceed|confirm|confirm\s+payment|approve|approve\s+payment)[.!?]*$/i,
  /^(?:हाँ|हां|जी\s*हाँ)[.!?]*$/i,
  /^(?:ಹೌದು)[.!?]*$/i,
];

const EXPLICIT_NO_PATTERNS: RegExp[] = [
  /^(?:no|nope|no[,\s]+thanks|no[,\s]+wait|don'?t|do\s+not|reject|decline)[.!?]*$/i,
  /^(?:नहीं|ना)[.!?]*$/i,
  /^(?:ಇಲ್ಲ|ಬೇಡ)[.!?]*$/i,
];

const EXPLICIT_CANCEL_PATTERNS: RegExp[] = [
  /^(?:cancel|cancel\s+payment|stop|abort|never\s*mind|nevermind|forget\s+it)[.!?]*$/i,
  /^(?:रद्द(?:\s*करें)?|रुको)[.!?]*$/i,
  /^(?:ರದ್ದು(?:ಮಾಡಿ)?|ನಿಲ್ಲಿಸಿ)[.!?]*$/i,
];

export function isHighValueTransaction(amount: number): boolean {
  return amount > PAYMENT_POLICY_CONFIG.highValueThresholdInr;
}

export function getCurrentPaymentMode(): PaymentMode {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'OFFLINE';
  }
  return 'ONLINE';
}

export function getLastFourDigits(maskedMobile: string): string {
  const digits = maskedMobile.replace(/\D/g, '');
  return digits.slice(-4) || maskedMobile;
}

/**
 * Deterministic fingerprint binding explicit user approval and authentication
 * to the exact intent ID, recipient, amount, and optional payment note.
 * Any edit invalidates previous approvals.
 */
export function computeIntentDetailsFingerprint(
  intent: PreparedPaymentIntent,
  note: string,
): string {
  const canonical = [
    intent.intent_id,
    intent.intent_type,
    intent.recipient_id ?? '',
    intent.recipient_name.trim(),
    intent.recipient_mobile_masked.trim(),
    intent.amount.toFixed(2),
    intent.currency,
    note.trim(),
  ].join('|');

  // FNV-1a 64-bit-like two-lane hex digest for synchronous deterministic binding
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i += 1) {
    const c = canonical.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fp_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Strictly classifies voice confirmation replies ONLY while in confirmation state.
 * Unrelated or uncertain speech ("Maybe.", "Okay, what next?", "No, wait.")
 * is NEVER treated as approval.
 */
export function parseVoiceConfirmationResponse(
  rawTranscript: string,
): VoiceConfirmationDecision {
  const cleaned = rawTranscript.trim().replace(/\s+/g, ' ');
  if (!cleaned) return 'AMBIGUOUS';

  if (EXPLICIT_CANCEL_PATTERNS.some((pattern) => pattern.test(cleaned))) {
    return 'CANCEL';
  }

  if (EXPLICIT_NO_PATTERNS.some((pattern) => pattern.test(cleaned))) {
    return 'NO';
  }

  if (UNAMBIGUOUS_YES_PATTERNS.some((pattern) => pattern.test(cleaned))) {
    return 'YES';
  }

  return 'AMBIGUOUS';
}

export function buildVoiceConfirmationPrompt(
  intent: PreparedPaymentIntent,
): string {
  const lastFour = getLastFourDigits(intent.recipient_mobile_masked);
  const amountText = Number.isInteger(intent.amount)
    ? `${intent.amount}`
    : intent.amount.toFixed(2);
  return `Do you want to send ${amountText} rupees to ${intent.recipient_name}, whose mobile number ends in ${lastFour}?`;
}

export function validatePaymentBeforeProcessing(
  request: PaymentValidationRequest,
  isIntentAlreadyProcessed: (intentId: string) => boolean,
): PaymentValidationResult {
  // 1. User authentication session check
  if (!request.isUserAuthenticated) {
    return {
      valid: false,
      reason: 'AUTH_FAILED',
      error: 'Your session is not authenticated. Please sign in again before paying.',
    };
  }

  // 2. Payment intent existence and status check
  const { intent } = request;
  if (!intent || !intent.intent_id || intent.intent_type !== 'SEND_MONEY') {
    return {
      valid: false,
      reason: 'INVALID_INTENT',
      error: 'No valid payment intent is available to process.',
    };
  }

  if (intent.status !== 'READY_FOR_CONFIRMATION') {
    return {
      valid: false,
      reason: 'INVALID_INTENT',
      error: 'This payment intent is not ready for confirmation.',
    };
  }

  // 3. Recipient resolution check
  if (
    !intent.recipient_id ||
    !intent.recipient_name.trim() ||
    !intent.recipient_mobile_masked.trim()
  ) {
    return {
      valid: false,
      reason: 'INVALID_INTENT',
      error: 'Recipient must be uniquely resolved before processing payment.',
    };
  }

  // 4. Positive amount & policy limit check
  if (!Number.isFinite(intent.amount) || intent.amount <= 0) {
    return {
      valid: false,
      reason: 'INVALID_INTENT',
      error: 'Payment amount must be a valid positive INR value.',
    };
  }

  const scaled = intent.amount * 100;
  if (Math.abs(scaled - Math.round(scaled)) > 1e-6) {
    return {
      valid: false,
      reason: 'INVALID_INTENT',
      error: 'Payment amount has unsupported sub-paise precision.',
    };
  }

  if (intent.amount > PAYMENT_POLICY_CONFIG.maxSingleTransactionInr) {
    return {
      valid: false,
      reason: 'INVALID_INTENT',
      error: `Payment exceeds the maximum single-transaction limit of ₹${PAYMENT_POLICY_CONFIG.maxSingleTransactionInr.toLocaleString('en-IN')}.`,
    };
  }

  // 5. Real wallet balance check (only when actual wallet balance data exists)
  if (request.walletBalanceInr !== null && intent.amount > request.walletBalanceInr) {
    return {
      valid: false,
      reason: 'INSUFFICIENT_BALANCE',
      error: 'Insufficient wallet balance for this payment amount.',
    };
  }

  // 6. Duplicate / replay check
  if (isIntentAlreadyProcessed(intent.intent_id)) {
    return {
      valid: false,
      reason: 'DUPLICATE_SUBMISSION',
      error: 'This payment intent has already been processed and cannot be submitted again.',
    };
  }

  // 7. Explicit approval binding check
  const expectedFingerprint = computeIntentDetailsFingerprint(intent, request.note);
  if (
    !request.approval ||
    request.approval.intentId !== intent.intent_id ||
    request.approval.detailsFingerprint !== expectedFingerprint
  ) {
    return {
      valid: false,
      reason: 'INVALID_INTENT',
      error: 'Payment details changed or were not explicitly approved. Please reconfirm.',
    };
  }

  // 8. High-value voice-only block
  const highValue = isHighValueTransaction(intent.amount);
  if (highValue && request.approval.method === 'voice_yes') {
    return {
      valid: false,
      reason: 'AUTH_FAILED',
      error: `Transactions above ₹${PAYMENT_POLICY_CONFIG.highValueThresholdInr.toLocaleString('en-IN')} cannot rely on voice confirmation alone.`,
    };
  }

  // 9. Authentication proof & strong-auth check
  if (
    !request.authProof ||
    request.authProof.intentId !== intent.intent_id ||
    request.authProof.detailsFingerprint !== expectedFingerprint ||
    request.authProof.methodsCompleted.length === 0
  ) {
    return {
      valid: false,
      reason: 'AUTH_FAILED',
      error: 'Payment authentication is missing or does not match the current payment details.',
    };
  }

  if (highValue && !request.authProof.isStrongAuthSatisfied) {
    return {
      valid: false,
      reason: 'AUTH_FAILED',
      error: `Transactions above ₹${PAYMENT_POLICY_CONFIG.highValueThresholdInr.toLocaleString('en-IN')} require stronger multi-factor authentication.`,
    };
  }

  return { valid: true };
}
