export type WalletStatus = 'ACTIVE_DEMO' | 'NOT_PROVISIONED' | 'SUSPENDED';

export interface Wallet {
  wallet_id: string | null;
  user_id: string;
  currency: 'INR';
  /** Integer paise currently spendable for permitted online transfers or offline reservations */
  available_balance: number;
  /** Integer paise explicitly reserved for offline transfer operations (not spendable online) */
  reserved_offline_balance: number;
  /** Integer paise involved in offline transfers awaiting synchronization/reconciliation */
  pending_sync_balance: number;
  /** Exact reconciled sum: available_balance + reserved_offline_balance + pending_sync_balance */
  total_wallet_value: number;
  status: WalletStatus;
  is_demo_wallet: true;
  created_at: string;
}

export type WalletActivityType =
  | 'DEMO_RECHARGE'
  | 'DEMO_TRANSFER'
  | 'DEMO_WITHDRAWAL'
  | 'OFFLINE_RESERVATION'
  | 'OFFLINE_RELEASE'
  | 'SYNC_UPDATE';

export type WalletActivityStatus =
  | 'COMPLETED_DEMO'
  | 'PENDING_SYNC'
  | 'RECONCILED_DEMO'
  | 'FAILED';

export interface WalletActivity {
  activity_id: string;
  wallet_id: string | null;
  user_id: string;
  activity_type: WalletActivityType;
  direction: 'CREDIT' | 'DEBIT' | 'INTERNAL';
  description: string;
  /** Exact integer paise (always positive) */
  amount: number;
  currency: 'INR';
  status: WalletActivityStatus;
  reference_id: string;
  demo_label: string;
  created_at: string;
}

export interface WalletPolicy {
  /** All limit values are stored in exact integer paise */
  maximum_single_transfer: number;
  daily_transfer_limit: number;
  maximum_wallet_balance: number;
  maximum_recharge: number;
  minimum_recharge: number;
  maximum_offline_reservation: number;
  policy_label: string;
  is_demo_policy: true;
}

export interface WalletLimitsSummary {
  policy: WalletPolicy;
  daily_transferred_paise: number;
  daily_remaining_paise: number;
}

export interface WalletPolicyCheckResult {
  allowed: boolean;
  code?:
    | 'INVALID_AMOUNT'
    | 'BELOW_MIN_RECHARGE'
    | 'EXCEEDS_MAX_RECHARGE'
    | 'EXCEEDS_MAX_WALLET_BALANCE'
    | 'EXCEEDS_SINGLE_TRANSFER_LIMIT'
    | 'EXCEEDS_DAILY_TRANSFER_LIMIT'
    | 'INSUFFICIENT_AVAILABLE_BALANCE'
    | 'EXCEEDS_OFFLINE_RESERVATION_LIMIT'
    | 'INSUFFICIENT_RESERVED_BALANCE'
    | 'INSUFFICIENT_PENDING_SYNC_BALANCE';
  error?: string;
}

export interface DemoRechargeResult {
  wallet: Wallet;
  activity: WalletActivity;
  referenceId: string;
  demoNotice: 'DEMO CREDIT — NO REAL MONEY ADDED';
}

export interface LinkedDemoBankAccount {
  account_id: string;
  user_id: string;
  bank_name: string;
  account_holder_name: string;
  account_type: 'SAVINGS' | 'CURRENT';
  /** Strictly masked format: •••• •••• XXXX (full account numbers are never stored) */
  masked_account_number: string;
  ifsc_code: string;
  is_demo_account: true;
  provider_adapter: string;
  disclaimer: string;
  created_at: string;
}

export interface DemoWithdrawalResult {
  wallet: Wallet;
  activity: WalletActivity;
  transactionId: string;
  idempotentReplay: boolean;
  destinationBank: LinkedDemoBankAccount;
  demoNotice: 'DEMO TRANSACTION — NO REAL MONEY TRANSFERRED';
}

export interface RechargeProviderOption {
  id: 'demo_credit' | 'upi' | 'bank_transfer' | 'debit_card';
  label: string;
  subtitle: string;
  available: boolean;
  availabilityLabel: string;
}

export const PRESET_RECHARGE_AMOUNTS_PAISE: readonly number[] = [
  10_000, // ₹100
  50_000, // ₹500
  100_000, // ₹1,000
  200_000, // ₹2,000
];

export const RECHARGE_PROVIDER_OPTIONS: readonly RechargeProviderOption[] = [
  {
    id: 'demo_credit',
    label: 'Development Demo INR Credit',
    subtitle: 'Instant simulated credit for testing VoicePay wallet flows',
    available: true,
    availabilityLabel: 'Available (DEMO ONLY)',
  },
  {
    id: 'upi',
    label: 'UPI',
    subtitle: 'Future integration with authorized UPI payment rails',
    available: false,
    availabilityLabel: 'Unavailable · Future integration',
  },
  {
    id: 'bank_transfer',
    label: 'Bank Transfer (IMPS / NEFT)',
    subtitle: 'Future integration with regulated banking settlement',
    available: false,
    availabilityLabel: 'Unavailable · Future integration',
  },
  {
    id: 'debit_card',
    label: 'Debit Card',
    subtitle: 'Future integration via PCI-DSS compliant payment gateway',
    available: false,
    availabilityLabel: 'Unavailable · Future integration',
  },
];
