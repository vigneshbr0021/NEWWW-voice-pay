import { PaymentMode } from './payment';

export type KycStatus =
  | 'NOT_STARTED'
  | 'PENDING'
  | 'VERIFIED'
  | 'REJECTED'
  | 'REQUIRES_ADDITIONAL_INFO';

export type AccountStatus =
  | 'ACTIVE'
  | 'LIMITED'
  | 'PENDING_VERIFICATION';

export interface UserProfile {
  user_id: string;
  full_name: string;
  mobile_number: string;
  country_code: string;
  e164_mobile: string;
  email: string;
  profile_image: string | null;
  wallet_id: string | null;
  public_blockchain_address: string | null;
  kyc_status: KycStatus;
  account_status: AccountStatus;
  created_at: string;
  display_note: string | null;
  mobile_verified: boolean;
  email_verified: boolean;
}

export interface ProfileUpdatePayload {
  full_name?: string;
  display_note?: string | null;
}

export interface EmailChangeChallenge {
  challengeId: string;
  pendingEmail: string;
  maskedTarget: string;
  expiresAt: number;
  attemptsRemaining: number;
  isDemoOtp: true;
}

export interface ProfilePhotoValidationResult {
  valid: boolean;
  error?: string;
}

export interface VoicePayContact {
  contact_id: string;
  user_id: string;
  contact_name: string;
  country_code: string;
  masked_mobile: string;
  wallet_id: string | null;
  public_blockchain_address: string | null;
  profile_image: string | null;
  registration_status: 'REGISTERED_DEV_MEMBER';
  verification_status: 'DEMO_VERIFIED' | 'UNVERIFIED_DEV';
  isDevelopmentContact: true;
}

export type ContactTransactionDirection = 'ALL' | 'INCOMING' | 'OUTGOING';
export type ContactTransactionDateRange = 'ALL' | 'LAST_7_DAYS' | 'LAST_30_DAYS';

export interface ContactTransactionFilter {
  direction: ContactTransactionDirection;
  dateRange: ContactTransactionDateRange;
}

export interface ContactTransactionItem {
  transactionId: string;
  intentId: string;
  contactId: string;
  contactName: string;
  direction: 'INCOMING' | 'OUTGOING';
  amount: number;
  currency: 'INR';
  note: string | null;
  paymentMode: PaymentMode;
  status: 'DEMO_SUCCESS';
  demoLabel: string;
  createdAt: string;
}

export interface ShareableContactFields {
  includeName: boolean;
  includeVoicePayId: boolean;
  includeWalletId: boolean;
  includePublicBlockchainAddress: boolean;
}

export const PROFILE_PHOTO_POLICY = {
  allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'] as readonly string[],
  maxBytes: 2 * 1024 * 1024, // 2 MB
  maxSizeLabel: '2 MB',
  allowedLabel: 'JPEG, PNG, or WebP',
} as const;
