/**
 * Stage 10 Transferable Offline Digital Money Type Definitions
 * ------------------------------------------------------------
 * All monetary amounts are strictly integer paise (₹1.00 = 100 paise) and
 * represent SIMULATED DEVELOPMENT VALUE — never real bank money or legal currency.
 */

export const OFFLINE_PROTOCOL_VERSION = 'VPAY-OFFLINE-1.0' as const;
export const STAGE11_CRYPTO_VERSION = 'VPAY-CRYPTO-2.0' as const;
export const OFFLINE_ISSUER_ID = 'VPAY-DEMO-ISSUER-STAGE10' as const;
export const OFFLINE_DEMO_VALUE_DISCLAIMER =
  'SIMULATED DEVELOPMENT VALUE — Offline INR outputs are for VoicePay development testing only and are NOT real bank money or legally issued digital currency.' as const;
export const OFFLINE_SECURITY_LIMITATION_NOTICE =
  'Hardware Security Notice: Ordinary disconnected smartphones cannot guarantee absolute double-spending prevention if local storage or software keys are cloned or rolled back. Where hardware-backed keystores and monotonic hardware counters are unavailable, VoicePay uses RISK_LIMITED_SOFTWARE_MODE with offline spend caps, replay checks, rollback watermarks, and sync conflict detection.' as const;

export type OfflineCryptoAlgorithm = 'ED25519' | 'ECDSA_P256_SHA256';

export type OfflineTransferStateMachine =
  | 'CREATED'
  | 'PREPARED'
  | 'RECEIVER_VERIFIED'
  | 'COMMITTED'
  | 'ACKNOWLEDGED'
  | 'PENDING_SYNC'
  | 'SYNCED'
  | 'CONFLICTED'
  | 'REJECTED';

export type DigitalValueOutputStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'SPENT'
  | 'PENDING_SYNC'
  | 'CONFLICTED'
  | 'EXPIRED'
  | 'REJECTED';

export type OfflineSyncStatus =
  | 'CREATED_OFFLINE'
  | 'LOCALLY_VERIFIED'
  | 'AWAITING_SYNC'
  | 'SYNCING'
  | 'SYNCED'
  | 'REJECTED'
  | 'CONFLICTED';

export type OfflineVerificationClassification =
  | 'LOCALLY_VALIDATED'
  | 'AWAITING_TRUSTED_DEVICE_SECURITY_VERIFICATION'
  | 'AWAITING_SYNCHRONIZATION'
  | 'CONFLICTED'
  | 'REJECTED';

export interface DigitalValueOutput {
  output_id: string;
  value_paise: number;
  currency: 'INR';
  issuer_id: string;
  current_owner_id: string;
  current_owner_name: string;
  previous_owner_id: string | null;
  previous_owner_name: string;
  parent_output_id: string | null;
  creation_transaction_id: string;
  spent_by_transaction_id: string | null;
  previous_ownership_ref: string | null;
  public_key_ref: string;
  signature_ref: string;
  issuer_signature_b64: string;
  created_at: string;
  expires_at: string;
  status: DigitalValueOutputStatus;
  is_demo_value: true;
}

export interface ChangeOutputSpec {
  output_id: string;
  owner_id: string;
  amount_paise: number;
}

/**
 * Exact 9-field canonical payload bound by the ECDSA P-256 digital signature.
 * Modifying any single field invalidates the cryptographic signature.
 */
export interface CanonicalOfflineTransferPayload {
  protocol_version: string;
  transaction_id: string;
  previous_output_ids: string[];
  sender_id: string;
  receiver_id: string;
  transfer_amount_paise: number;
  change_output: ChangeOutputSpec | null;
  sequence_number: number;
  receiver_challenge: string;
}

export interface OfflineTransferBundle {
  kind: 'VPAY_OFFLINE_TRANSFER';
  protocol_version: string;
  transaction_id: string;
  canonical_payload: CanonicalOfflineTransferPayload;
  payload_sha256: string;
  receiver_output_id: string;
  sender_name: string;
  receiver_name: string;
  sender_key_ref: string;
  sender_public_key_jwk: string;
  sender_signature_b64: string;
  issuer_public_key_jwk: string;
  parent_issuer_signatures: Record<string, string>;
  signature_algorithm: OfflineCryptoAlgorithm;
  crypto_version?: string;
  previous_transaction_hash?: string;
  state_machine_status?: OfflineTransferStateMachine;
  receiver_acknowledgement_b64?: string | null;
  verification_classification: OfflineVerificationClassification;
  sync_status: OfflineSyncStatus;
  created_at: string;
  expires_at: string;
  note: string | null;
}

export interface ReceiverQrPayload {
  kind: 'VPAY_OFFLINE_RECEIVER_CHALLENGE';
  protocol_version: string;
  receiver_id: string;
  receiver_name: string;
  receiver_key_ref: string;
  receiver_public_key_jwk: string;
  challenge: string;
  issued_at: string;
  expires_at: string;
}

export interface OfflineOwnershipHop {
  hop_id: string;
  transaction_id: string;
  parent_output_id: string | null;
  child_output_id: string;
  from_owner_id: string;
  from_owner_name: string;
  to_owner_id: string;
  to_owner_name: string;
  transfer_role: 'ISSUANCE' | 'PAYMENT' | 'CHANGE';
  amount_paise: number;
  signature_verified: boolean;
  sync_status: OfflineSyncStatus;
  timestamp: string;
}

export interface OfflineVerificationResult {
  valid: boolean;
  digest_valid: boolean;
  signature_valid: boolean;
  issuer_signature_valid: boolean;
  lineage_valid: boolean;
  not_expired: boolean;
  not_duplicate: boolean;
  no_double_spend_detected: boolean;
  classification: OfflineVerificationClassification;
  checks: string[];
  errors: string[];
  security_limitation_notice: string;
}

export interface OfflineQueueRecord {
  offline_transaction_id: string;
  sender_id: string;
  sender_name: string;
  receiver_id: string;
  receiver_name: string;
  input_output_ids: string[];
  created_output_ids: string[];
  amount_paise: number;
  created_at: string;
  sequence_number: number;
  signature_evidence: {
    payload_sha256: string;
    previous_transaction_hash?: string;
    sender_key_ref: string;
    sender_signature_b64: string;
    receiver_acknowledgement_b64?: string | null;
    algorithm: OfflineCryptoAlgorithm;
  };
  bundle: OfflineTransferBundle;
  state_machine_status?: OfflineTransferStateMachine;
  verification_status: OfflineVerificationClassification;
  sync_status: OfflineSyncStatus;
  retry_count: number;
  last_sync_attempt_at: string | null;
  last_error: string | null;
}

export interface DeviceSecurityPosture {
  user_id: string;
  user_name: string;
  device_id: string;
  crypto_version: string;
  active_algorithm: OfflineCryptoAlgorithm;
  key_id: string;
  key_version: number;
  public_key_fingerprint: string;
  hardware_protection_available: boolean;
  protection_mode: 'RISK_LIMITED_SOFTWARE_MODE';
  storage_tier_label: string;
  device_revoked: boolean;
  available_offline_paise: number;
  reserved_offline_paise: number;
  pending_sync_paise: number;
  offline_spent_since_sync_paise: number;
  max_offline_spend_paise: number;
  offline_tx_since_sync: number;
  max_offline_tx_before_sync: number;
  verified_ownership_records: number;
  rejected_transactions: number;
  conflicting_transactions: number;
  rollback_detected_count: number;
  last_sync_at: string | null;
  last_sync_status: string;
}

export interface OfflineConflictRecord {
  conflict_id: string;
  conflicted_output_id: string;
  first_transaction_id: string;
  competing_transaction_id: string;
  conflict_type: 'DOUBLE_SPEND_ATTEMPT';
  resolution_status: 'FLAGGED_FOR_INVESTIGATION';
  detected_at: string;
  first_receiver_name: string;
  competing_receiver_name: string;
  competing_amount_paise: number;
  evidence_summary: string;
}

export interface OfflineSyncItemResult {
  transaction_id: string;
  outcome: 'SYNCED' | 'REJECTED' | 'CONFLICTED' | 'DUPLICATE_IGNORED';
  detail: string;
}

export interface OfflineSyncReport {
  sync_batch_id: string;
  mode: 'FASTAPI_BACKEND' | 'LOCAL_SIMULATED_SYNC_VALIDATOR';
  processed_count: number;
  synced_count: number;
  conflicted_count: number;
  rejected_count: number;
  items: OfflineSyncItemResult[];
  conflicts_detected: OfflineConflictRecord[];
  completed_at: string;
}

export interface OfflineWalletSummary {
  user_id: string;
  user_name: string;
  total_offline_value_paise: number;
  available_offline_value_paise: number;
  reserved_offline_value_paise: number;
  pending_sync_value_paise: number;
  conflicted_value_paise: number;
  offline_transfer_count: number;
  pending_sync_count: number;
  conflict_count: number;
  last_sync_status: string;
  last_sync_at: string | null;
}

export interface OfflineParticipant {
  user_id: string;
  full_name: string;
  masked_mobile: string;
  role_label: string;
  is_sandbox_persona: boolean;
}

export interface IOfflineTransportAdapter {
  readonly id: 'qr' | 'bluetooth' | 'nfc';
  readonly label: string;
  readonly available: boolean;
  readonly statusNotice: string;
}
