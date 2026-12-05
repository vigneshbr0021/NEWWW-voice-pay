/**
 * Stage 12: Blockchain Integration & On-Chain Verification Types
 * --------------------------------------------------------------
 * Mirrors `/backend/app/schemas/blockchain.py` 1-to-1.
 * Strict honesty: nullable on-chain fields remain null until confirmed by a live EVM RPC.
 */

export type BlockchainStatus =
  | 'LOCAL_ONLY'
  | 'LOCALLY_VERIFIED'
  | 'AWAITING_SYNC'
  | 'READY_FOR_SUBMISSION'
  | 'SUBMITTED'
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED'
  | 'REJECTED'
  | 'FAILED';

export type BlockchainCategory =
  | 'OFFLINE_TRANSFER'
  | 'BANK_TO_WALLET'
  | 'WALLET_TO_WALLET'
  | 'WALLET_TO_BANK';

export interface BlockchainNetworkStatus {
  enabled: boolean;
  configured: boolean;
  connected: boolean;
  status_label: 'CONNECTED' | 'DISCONNECTED' | 'NOT_CONFIGURED';
  network_name: string;
  chain_id: number | null;
  latest_block_number: number | null;
  rpc_host_display: string | null;
  contract_address: string | null;
  contract_deployed: boolean;
  relayer_configured: boolean;
  relayer_address: string | null;
  native_symbol: string;
  confirmations_required: number;
  message: string;
}

export interface BlockchainPublicConfig {
  enabled: boolean;
  configured: boolean;
  network_name: string;
  chain_id: number | null;
  rpc_host_display: string | null;
  contract_address: string | null;
  explorer_base_url: string | null;
  native_symbol: string;
  confirmations_required: number;
  rpc_timeout_seconds: number;
  relayer_configured: boolean;
  testnet_disclaimer: string;
}

export interface BlockchainGasEstimate {
  available: boolean;
  network_name: string;
  chain_id: number | null;
  native_symbol: string;
  estimated_gas_units: number | null;
  gas_price_wei: string | null;
  gas_price_gwei: string | null;
  max_fee_per_gas_wei: string | null;
  max_priority_fee_per_gas_wei: string | null;
  estimated_fee_wei: string | null;
  estimated_fee_native: string | null;
  applies_to_local_offline_transfers: boolean;
  message: string;
}

export interface BlockchainContractInfo {
  contract_name: string;
  contract_address: string | null;
  network_name: string;
  chain_id: number | null;
  explorer_address_url: string | null;
  abi_functions: string[];
  abi_events: string[];
  deployed: boolean;
  owner_address: string | null;
  total_commitments: number | null;
  relayer_address: string | null;
  relayer_authorized: boolean | null;
  status_message: string;
}

export interface BlockchainAnchorRecord {
  id: string;
  transaction_id: string;
  transaction_category: BlockchainCategory | string;
  canonical_transaction_hash: string;
  tx_id_hash_bytes32: string;
  payload_commitment_bytes32: string;
  sender_wallet_ref_hash: string;
  receiver_wallet_ref_hash: string;
  blockchain_tx_hash: string | null;
  network_name: string;
  chain_id: number | null;
  contract_address: string | null;
  block_number: number | null;
  block_timestamp: string | null;
  confirmation_count: number;
  confirmations_required: number;
  gas_used: number | null;
  gas_price_wei: string | null;
  actual_fee_wei: string | null;
  actual_fee_native: string | null;
  native_symbol: string;
  blockchain_status: BlockchainStatus;
  verification_status: string;
  last_sync_status: string;
  explorer_url: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface BlockchainAnchorResponse {
  idempotent_replay: boolean;
  record: BlockchainAnchorRecord;
  stage11_checks: string[];
  offline_vs_onchain_notice: string;
}

export interface BlockchainVerifyResponse {
  transaction_id: string;
  on_chain_verified: boolean;
  is_registered: boolean;
  blockchain_status: BlockchainStatus;
  verification_status: string;
  contract_status: string;
  blockchain_tx_hash: string | null;
  block_number: number | null;
  contract_block_number: number | null;
  latest_block_number: number | null;
  confirmation_count: number;
  confirmations_required: number;
  registered_at: string | null;
  explorer_url: string | null;
  message: string;
}

export interface BlockchainHistorySummary {
  total_records: number;
  submitted_count: number;
  pending_confirmation_count: number;
  confirmed_count: number;
  failed_or_rejected_count: number;
}

export interface BlockchainHistoryResponse {
  summary: BlockchainHistorySummary;
  records: BlockchainAnchorRecord[];
  offline_vs_onchain_notice: string;
}

/**
 * Validates that a block explorer URL uses an explicit http:// or https:// scheme.
 * Prevents javascript: or malformed links from being rendered.
 */
export function isSafeExplorerUrl(url: string | null | undefined): url is string {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function formatBlockchainStatusLabel(status: BlockchainStatus | string): string {
  switch (status) {
    case 'LOCAL_ONLY':
      return 'Local Only';
    case 'LOCALLY_VERIFIED':
      return 'Locally Verified';
    case 'AWAITING_SYNC':
      return 'Awaiting Sync';
    case 'READY_FOR_SUBMISSION':
      return 'Ready for Submission';
    case 'SUBMITTED':
      return 'Submitted';
    case 'PENDING_CONFIRMATION':
      return 'Pending Confirmation';
    case 'CONFIRMED':
      return 'Confirmed On-Chain';
    case 'REJECTED':
      return 'Rejected';
    case 'FAILED':
      return 'Failed';
    default:
      return status;
  }
}

export function formatCategoryLabel(category: string): string {
  switch (category) {
    case 'OFFLINE_TRANSFER':
      return 'Offline Transfer';
    case 'BANK_TO_WALLET':
      return 'Bank → Wallet';
    case 'WALLET_TO_WALLET':
      return 'Wallet → Wallet';
    case 'WALLET_TO_BANK':
      return 'Wallet → Bank';
    default:
      return category;
  }
}
