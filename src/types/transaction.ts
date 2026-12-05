export type TransactionType =
  | 'BANK_TO_WALLET'
  | 'WALLET_TO_WALLET'
  | 'WALLET_TO_BANK';

export type TransactionStatus =
  | 'INITIATED'
  | 'PENDING'
  | 'PROCESSING'
  | 'SUCCESSFUL'
  | 'FAILED'
  | 'CANCELLED'
  | 'REVERSED';

export type TransactionDirection = 'INCOMING' | 'OUTGOING';

export type TransactionPaymentMode = 'ONLINE' | 'OFFLINE';

export type OnlineLifecycleStage =
  | 'CREATED_ONLINE'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED';

export type OfflineLifecycleStage =
  | 'CREATED_OFFLINE'
  | 'LOCALLY_VERIFIED'
  | 'AWAITING_SYNCHRONIZATION'
  | 'SYNCHRONIZING'
  | 'SUBMITTED_FOR_VALIDATION'
  | 'BLOCKCHAIN_ANCHORING_PENDING'
  | 'ANCHORED'
  | 'CONFLICT_DETECTED';

export type DatePresetFilter =
  | 'ALL'
  | 'TODAY'
  | 'YESTERDAY'
  | 'LAST_7_DAYS'
  | 'LAST_30_DAYS'
  | 'THIS_MONTH'
  | 'PREVIOUS_MONTH'
  | 'CUSTOM';

export interface TransactionPartyAccount {
  kind: 'WALLET' | 'BANK_ACCOUNT';
  label: string;
  walletId: string | null;
  /** Always masked (e.g., "•••• 4821"). Full account numbers are never stored or displayed. */
  maskedAccountNumber: string | null;
}

export interface ConfirmedBlockchainDetails {
  networkName: string;
  transactionHash: string;
  blockNumber: number;
  confirmationCount: number;
  anchoredAt: string;
}

export interface TransactionRecord {
  transaction_id: string;
  reference_id: string | null;
  intent_id: string | null;
  transaction_type: TransactionType;
  /** Exact integer paise (₹1 = 100 paise) */
  amount_paise: number;
  /** Configured fee in integer paise, or null if not applicable */
  fee_paise: number | null;
  currency: 'INR';
  status: TransactionStatus;
  payment_mode: TransactionPaymentMode;
  online_stage: OnlineLifecycleStage | null;
  offline_stage: OfflineLifecycleStage | null;
  sender_user_id: string | null;
  sender_name: string;
  sender_mobile_masked: string | null;
  receiver_user_id: string | null;
  receiver_name: string;
  receiver_mobile_masked: string | null;
  receiver_contact_id: string | null;
  source_account: TransactionPartyAccount;
  destination_account: TransactionPartyAccount;
  note: string | null;
  /** ISO 8601 UTC timestamp */
  created_at: string;
  updated_at: string;
  is_demo_transaction: true;
  demo_label: string;
  /** Populated ONLY when a real confirmed blockchain transaction exists; null otherwise */
  blockchain_details: ConfirmedBlockchainDetails | null;
}

export interface UserScopedTransactionView {
  record: TransactionRecord;
  direction: TransactionDirection;
  description: string;
  counterparty_name: string;
  counterparty_mobile_masked: string | null;
}

export interface TransactionHistoryQuery {
  date_preset?: DatePresetFilter;
  /** YYYY-MM-DD local date string for custom range */
  start_date?: string;
  /** YYYY-MM-DD local date string for custom range */
  end_date?: string;
  direction?: 'ALL' | TransactionDirection;
  transaction_type?: 'ALL' | TransactionType;
  status?: 'ALL' | TransactionStatus;
  payment_mode?: 'ALL' | TransactionPaymentMode;
  search?: string;
}

export interface TransactionHistorySummary {
  total_count: number;
  /** Exact integer paise of SUCCESSFUL incoming transactions only */
  total_incoming_paise: number;
  /** Exact integer paise of SUCCESSFUL outgoing transactions only */
  total_outgoing_paise: number;
  successful_count: number;
  pending_count: number;
  failed_count: number;
  cancelled_count: number;
  reversed_count: number;
}

export interface TransactionHistoryResponse {
  items: UserScopedTransactionView[];
  summary: TransactionHistorySummary;
  dateRangeError: string | null;
}

export interface DetailedTransactionReceipt {
  receipt_number: string;
  transaction_id: string;
  reference_id: string | null;
  transaction_type: TransactionType;
  transaction_type_label: string;
  description: string;
  direction: TransactionDirection;
  status: TransactionStatus;
  status_label: string;
  amount_paise: number;
  formatted_amount: string;
  fee_paise: number | null;
  formatted_fee: string | null;
  currency: 'INR';
  sender_name: string;
  sender_mobile_masked: string | null;
  receiver_name: string;
  receiver_mobile_masked: string | null;
  source_account_summary: string;
  destination_account_summary: string;
  payment_mode: TransactionPaymentMode;
  lifecycle_stage_label: string;
  note: string | null;
  created_at_iso: string;
  formatted_local_datetime: string;
  demo_disclaimer: 'DEMO TRANSACTION — NO REAL MONEY TRANSFERRED';
  is_demo_transaction: true;
  blockchain_details: ConfirmedBlockchainDetails | null;
}
