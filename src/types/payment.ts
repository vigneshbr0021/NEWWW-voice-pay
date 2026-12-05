import type { WebAuthnAssertionProof } from './security';
import { PreparedPaymentIntent } from './voice';

export const PAYMENT_POLICY_CONFIG = {
  /** Configurable threshold above which stronger multi-factor authentication is required */
  highValueThresholdInr: 2_000,
  maxSingleTransactionInr: 10_000_000,
  symbolSequenceLength: 4,
  maxSymbolFailedAttempts: 3,
  symbolLockoutDurationMs: 30_000,
  sessionInactivityTimeoutMs: 10 * 60_000,
  sessionBackgroundLockMs: 5 * 60_000,
} as const;

export type PaymentMode = 'ONLINE' | 'OFFLINE';

export type PaymentWorkflowStep =
  | 'review'
  | 'authenticating'
  | 'processing'
  | 'success'
  | 'failure';

export type VoiceConfirmationDecision = 'YES' | 'NO' | 'CANCEL' | 'AMBIGUOUS';

export type PaymentAuthMethod =
  | 'webauthn_passkey'
  | 'symbol_sequence'
  | 'dev_password_fallback';

export interface SymbolOption {
  id: string;
  glyph: string;
  label: string;
}

export interface PaymentApprovalRecord {
  approvalId: string;
  intentId: string;
  detailsFingerprint: string;
  method: 'voice_yes' | 'touch_confirm';
  approvedAt: string;
}

export interface PaymentAuthProof {
  authProofId: string;
  intentId: string;
  detailsFingerprint: string;
  methodsCompleted: PaymentAuthMethod[];
  isStrongAuthSatisfied: boolean;
  verifiedAt: string;
  isDevelopmentSimulated: boolean;
  webauthnProof?: WebAuthnAssertionProof | null;
  backendAuthToken?: string | null;
}

export type PaymentFailureReason =
  | 'INSUFFICIENT_BALANCE'
  | 'AUTH_FAILED'
  | 'CANCELLED'
  | 'DUPLICATE_SUBMISSION'
  | 'INVALID_INTENT'
  | 'PROCESSING_FAILURE';

export interface DemoTransactionRecord {
  transactionId: string;
  intentId: string;
  senderUserId?: string | null;
  recipientId: string | null;
  recipientName: string;
  recipientMobileMasked: string;
  amount: number;
  currency: 'INR';
  note: string | null;
  paymentMode: PaymentMode;
  status: 'DEMO_SUCCESS';
  demoLabel: 'DEMO TRANSACTION — NO REAL MONEY TRANSFERRED';
  authMethodsUsed: PaymentAuthMethod[];
  createdAt: string;
}

export interface PaymentFailureResult {
  reason: PaymentFailureReason;
  title: string;
  message: string;
  intentId: string | null;
  failedAt: string;
}

export interface DemoReceipt {
  receiptNumber: string;
  transaction: DemoTransactionRecord;
  formattedAmount: string;
  formattedDateTime: string;
  disclaimer: string;
}

export interface PaymentValidationRequest {
  intent: PreparedPaymentIntent | null;
  note: string;
  isUserAuthenticated: boolean;
  walletBalanceInr: number | null;
  approval: PaymentApprovalRecord | null;
  authProof: PaymentAuthProof | null;
}

export interface PaymentValidationResult {
  valid: boolean;
  reason?: PaymentFailureReason;
  error?: string;
}
