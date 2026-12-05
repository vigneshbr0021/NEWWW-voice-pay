/**
 * VoicePay Stage 9 Typed FastAPI REST Client
 * ------------------------------------------
 * Maps 1-to-1 to the Python FastAPI endpoints defined under `/backend/app/routes/`.
 */

import { apiRequest } from './apiClient';
import type {
  BlockchainAnchorRecord,
  BlockchainAnchorResponse,
  BlockchainContractInfo,
  BlockchainGasEstimate,
  BlockchainHistoryResponse,
  BlockchainNetworkStatus,
  BlockchainPublicConfig,
  BlockchainVerifyResponse,
} from '../../types/blockchain';
import type {
  ShieldAnalysisReport,
  ShieldFeedbackResponse,
  ShieldFeedbackType,
  ShieldPaymentGuardResult,
  ShieldReportsListResponse,
  ShieldSecuritySummary,
  ShieldSettings,
  ShieldSourceChannel,
} from '../../types/shield';

// ---- Health ----

export interface BackendHealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  environment: string;
  database_connected: boolean;
  database_dialect: string;
  simulated_integrations: string[];
}

// ---- Auth ----

export interface BackendOtpChallenge {
  challenge_id: string;
  channel: 'MOBILE' | 'EMAIL';
  purpose: string;
  destination_masked: string;
  expires_at: string;
  dev_mock_otp_hint?: string | null;
}

export interface BackendSignUpResponse {
  user_id: string;
  full_name: string;
  e164_mobile: string;
  email: string;
  mobile_verified: boolean;
  email_verified: boolean;
  otp_challenge: BackendOtpChallenge;
  message: string;
}

export interface BackendUserSummary {
  id: string;
  full_name: string;
  country_code: string;
  mobile_number_masked: string;
  e164_mobile_masked: string;
  email: string;
  email_masked: string;
  mobile_verified: boolean;
  email_verified: boolean;
  account_status: string;
  wallet_id?: string | null;
  profile_picture_ref?: string | null;
  created_at: string;
}

export interface BackendAuthTokenResponse {
  access_token: string;
  token_type: 'bearer';
  expires_at: string;
  session_id: string;
  device_id?: string | null;
  user: BackendUserSummary;
}

export interface BackendVerifyOtpResponse {
  verified: boolean;
  channel: 'MOBILE' | 'EMAIL';
  purpose: string;
  account_activated: boolean;
  next_otp_challenge?: BackendOtpChallenge | null;
  auth_session?: BackendAuthTokenResponse | null;
  message: string;
}

export interface BackendForgotPasswordResponse {
  message: string;
  otp_challenge?: BackendOtpChallenge | null;
}

export interface BackendMessageResponse {
  ok: boolean;
  message: string;
}

// ---- Profile, Contacts & Devices ----

export interface BackendProfileResponse {
  user_id: string;
  full_name: string;
  country_code: string;
  mobile_number_masked: string;
  email: string;
  email_masked: string;
  mobile_verified: boolean;
  email_verified: boolean;
  account_status: string;
  display_note?: string | null;
  profile_picture_ref?: string | null;
  kyc_status: string;
  wallet_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BackendDirectoryMember {
  user_id: string;
  full_name: string;
  mobile_masked: string;
  wallet_id?: string | null;
}

export interface BackendDevice {
  device_id: string;
  device_name: string;
  device_type: string;
  is_active: boolean;
  is_current_device: boolean;
  attestation_status: string;
  attestation_notice: string;
  registered_at: string;
  last_active_at: string;
  revoked_at?: string | null;
}

export interface BackendDeviceListResponse {
  max_devices: number;
  active_count: number;
  devices: BackendDevice[];
}

// ---- Wallet & Linked Demo Bank Accounts ----

export interface BackendWalletDetail {
  wallet_id: string;
  currency: 'INR';
  status: string;
  is_demo_wallet: boolean;
  available_balance_paise: number;
  reserved_offline_paise: number;
  pending_sync_paise: number;
  total_balance_paise: number;
  daily_deposit_limit_paise: number;
  daily_transfer_limit_paise: number;
  daily_withdrawal_limit_paise: number;
  single_tx_limit_paise: number;
  max_balance_paise: number;
  disclaimer: string;
  created_at: string;
  updated_at: string;
}

export interface BackendWalletLimits {
  wallet_id: string;
  currency: 'INR';
  max_balance_paise: number;
  daily_deposit_limit_paise: number;
  daily_deposit_used_paise: number;
  daily_deposit_remaining_paise: number;
  daily_transfer_limit_paise: number;
  daily_transfer_used_paise: number;
  daily_transfer_remaining_paise: number;
  daily_withdrawal_limit_paise: number;
  daily_withdrawal_used_paise: number;
  daily_withdrawal_remaining_paise: number;
  single_tx_limit_paise: number;
}

export interface BackendLinkedBankAccount {
  account_id: string;
  bank_name: string;
  account_holder_name: string;
  account_type: 'SAVINGS' | 'CURRENT';
  masked_account_number: string;
  ifsc_code: string;
  is_demo_account: boolean;
  provider_adapter: string;
  disclaimer: string;
  created_at: string;
}

export interface BackendLinkedBankAccountList {
  accounts: BackendLinkedBankAccount[];
  integration_notice: string;
}

// ---- Payments & History ----

export interface BackendTransactionStatusEvent {
  from_status?: string | null;
  to_status: string;
  detail?: string | null;
  changed_at: string;
}

export interface BackendTransaction {
  transaction_id: string;
  transaction_type: 'BANK_TO_WALLET' | 'WALLET_TO_WALLET' | 'WALLET_TO_BANK';
  direction: 'INCOMING' | 'OUTGOING';
  amount_paise: number;
  fee_paise: number;
  currency: 'INR';
  status: string;
  payment_mode: string;
  sender_name: string;
  sender_masked_ref: string;
  receiver_name: string;
  receiver_masked_ref: string;
  note?: string | null;
  failure_reason?: string | null;
  is_demo_transaction: boolean;
  integration_mode: string;
  disclaimer: string;
  created_at: string;
  updated_at: string;
  status_history: BackendTransactionStatusEvent[];
}

export interface BackendPaymentExecutionResponse {
  idempotent_replay: boolean;
  transaction: BackendTransaction;
  updated_available_balance_paise: number;
  updated_total_balance_paise: number;
}

export interface BackendTransactionHistoryResponse {
  summary: {
    total_count: number;
    successful_incoming_paise: number;
    successful_outgoing_paise: number;
    net_flow_paise: number;
  };
  transactions: BackendTransaction[];
}

// ---- Settings, Notifications & Support ----

export interface BackendUserSettings {
  language: 'en' | 'hi' | 'kn';
  theme: 'light' | 'dark' | 'system';
  auto_session_lock: boolean;
  session_timeout_minutes: 1 | 5 | 10 | 15;
  require_auth_on_reopen: boolean;
  show_wallet_balance: boolean;
  hide_sensitive_transaction_details: boolean;
  prefer_webauthn_passkey: boolean;
  symbol_auth_enabled: boolean;
  stronger_auth_above_2000: boolean;
  enable_offline_payment_attempts: boolean;
  auto_sync_when_online: boolean;
  notify_offline_created: boolean;
  notify_offline_received: boolean;
  notify_sync_starts: boolean;
  notify_sync_outcome: boolean;
  updated_at: string;
}

export interface BackendNotificationPreferences {
  payment_sent_alerts: boolean;
  payment_received_alerts: boolean;
  bank_to_wallet_deposit_alerts: boolean;
  wallet_to_bank_withdrawal_alerts: boolean;
  offline_payment_pending_alerts: boolean;
  offline_sync_completed_alerts: boolean;
  offline_sync_failed_alerts: boolean;
  security_alerts: boolean;
  suspicious_activity_alerts: boolean;
  login_device_security_alerts: boolean;
  promotional_notifications: boolean;
  email_notifications: boolean;
  delivery_notice: string;
  updated_at: string;
}

export interface BackendSupportTicket {
  ticket_id: string;
  category: string;
  description: string;
  related_transaction_id?: string | null;
  status: string;
  created_at: string;
  notice: string;
}

export const voicepayBackendApi = {
  // Health
  health(baseUrlOverride?: string): Promise<BackendHealthResponse> {
    return apiRequest<BackendHealthResponse>('/health', {
      method: 'GET',
      auth: false,
      timeoutMs: 6000,
      baseUrlOverride,
    });
  },

  // Auth
  signup(body: {
    full_name: string;
    country_code: string;
    mobile_number: string;
    email: string;
    password: string;
    confirm_password: string;
    device_name?: string;
    device_type?: string;
  }): Promise<BackendSignUpResponse> {
    return apiRequest<BackendSignUpResponse>('/auth/signup', {
      method: 'POST',
      auth: false,
      body,
    });
  },

  verifyOtp(body: {
    challenge_id: string;
    otp_code: string;
  }): Promise<BackendVerifyOtpResponse> {
    return apiRequest<BackendVerifyOtpResponse>('/auth/verify-otp', {
      method: 'POST',
      auth: false,
      body,
    });
  },

  signin(body: {
    country_code: string;
    mobile_number: string;
    password: string;
    device_name?: string;
    device_type?: string;
  }): Promise<BackendAuthTokenResponse> {
    return apiRequest<BackendAuthTokenResponse>('/auth/signin', {
      method: 'POST',
      auth: false,
      body,
    });
  },

  logout(token?: string): Promise<BackendMessageResponse> {
    return apiRequest<BackendMessageResponse>('/auth/logout', {
      method: 'POST',
      token,
    });
  },

  logoutAll(token?: string): Promise<BackendMessageResponse> {
    return apiRequest<BackendMessageResponse>('/auth/logout-all', {
      method: 'POST',
      token,
    });
  },

  me(token?: string): Promise<BackendUserSummary> {
    return apiRequest<BackendUserSummary>('/auth/me', {
      method: 'GET',
      token,
    });
  },

  forgotPassword(body: {
    country_code?: string;
    mobile_number?: string;
    email?: string;
  }): Promise<BackendForgotPasswordResponse> {
    return apiRequest<BackendForgotPasswordResponse>('/auth/forgot-password', {
      method: 'POST',
      auth: false,
      body,
    });
  },

  resetPassword(body: {
    challenge_id: string;
    otp_code: string;
    new_password: string;
    confirm_password: string;
  }): Promise<BackendMessageResponse> {
    return apiRequest<BackendMessageResponse>('/auth/reset-password', {
      method: 'POST',
      auth: false,
      body,
    });
  },

  verifyPassword(password: string, token?: string): Promise<BackendMessageResponse> {
    return apiRequest<BackendMessageResponse>('/auth/verify-password', {
      method: 'POST',
      token,
      body: { password },
    });
  },

  // Profile & Contacts
  getProfile(): Promise<BackendProfileResponse> {
    return apiRequest<BackendProfileResponse>('/profile', { method: 'GET' });
  },

  updateProfile(body: {
    full_name?: string;
    email?: string;
    display_note?: string;
    profile_picture_ref?: string;
  }): Promise<BackendProfileResponse> {
    return apiRequest<BackendProfileResponse>('/profile', {
      method: 'PUT',
      body,
    });
  },

  searchContacts(q?: string): Promise<BackendDirectoryMember[]> {
    return apiRequest<BackendDirectoryMember[]>('/contacts', {
      method: 'GET',
      query: q ? { q } : undefined,
    });
  },

  // Devices
  listDevices(): Promise<BackendDeviceListResponse> {
    return apiRequest<BackendDeviceListResponse>('/devices', { method: 'GET' });
  },

  registerDevice(body: {
    device_name: string;
    device_type: string;
    device_fingerprint?: string;
  }): Promise<BackendDevice> {
    return apiRequest<BackendDevice>('/devices/register', {
      method: 'POST',
      body,
    });
  },

  revokeDevice(deviceId: string): Promise<{
    ok: boolean;
    device_id: string;
    revoked_current_device: boolean;
    sessions_invalidated: number;
    message: string;
  }> {
    return apiRequest(`/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
    });
  },

  // Wallet & Bank Accounts
  getWallet(): Promise<BackendWalletDetail> {
    return apiRequest<BackendWalletDetail>('/wallet', { method: 'GET' });
  },

  getWalletLimits(): Promise<BackendWalletLimits> {
    return apiRequest<BackendWalletLimits>('/wallet/limits', { method: 'GET' });
  },

  listBankAccounts(): Promise<BackendLinkedBankAccountList> {
    return apiRequest<BackendLinkedBankAccountList>('/bank-accounts', {
      method: 'GET',
    });
  },

  linkDemoBankAccount(body: {
    bank_name: string;
    account_holder_name: string;
    account_type: 'SAVINGS' | 'CURRENT';
    account_last4: string;
    ifsc_code: string;
  }): Promise<BackendLinkedBankAccount> {
    return apiRequest<BackendLinkedBankAccount>('/bank-accounts/link-demo', {
      method: 'POST',
      body,
    });
  },

  unlinkBankAccount(accountId: string): Promise<BackendMessageResponse> {
    return apiRequest<BackendMessageResponse>(
      `/bank-accounts/${encodeURIComponent(accountId)}`,
      { method: 'DELETE' },
    );
  },

  // Payments (All 3 INR directions)
  bankToWallet(body: {
    bank_account_id: string;
    amount_paise: number;
    idempotency_key: string;
    note?: string;
    transaction_auth_token?: string;
  }): Promise<BackendPaymentExecutionResponse> {
    return apiRequest<BackendPaymentExecutionResponse>('/payments/bank-to-wallet', {
      method: 'POST',
      body,
      headers: { 'X-Idempotency-Key': body.idempotency_key },
    });
  },

  walletToWallet(body: {
    recipient_user_id?: string;
    recipient_wallet_id?: string;
    recipient_mobile?: string;
    amount_paise: number;
    idempotency_key: string;
    note?: string;
    transaction_auth_token?: string;
  }): Promise<BackendPaymentExecutionResponse> {
    return apiRequest<BackendPaymentExecutionResponse>('/payments/wallet-to-wallet', {
      method: 'POST',
      body,
      headers: { 'X-Idempotency-Key': body.idempotency_key },
    });
  },

  walletToBank(body: {
    bank_account_id: string;
    amount_paise: number;
    idempotency_key: string;
    note?: string;
    transaction_auth_token?: string;
  }): Promise<BackendPaymentExecutionResponse> {
    return apiRequest<BackendPaymentExecutionResponse>('/payments/wallet-to-bank', {
      method: 'POST',
      body,
      headers: { 'X-Idempotency-Key': body.idempotency_key },
    });
  },

  // Transaction History
  getPaymentHistory(query?: {
    date_preset?: string;
    start_date?: string;
    end_date?: string;
    direction?: string;
    transaction_type?: string;
    status?: string;
    search?: string;
  }): Promise<BackendTransactionHistoryResponse> {
    return apiRequest<BackendTransactionHistoryResponse>('/payments/history', {
      method: 'GET',
      query,
    });
  },

  getPaymentDetail(transactionId: string): Promise<BackendTransaction> {
    return apiRequest<BackendTransaction>(
      `/payments/${encodeURIComponent(transactionId)}`,
      { method: 'GET' },
    );
  },

  // Settings, Notifications & Support
  getSettings(): Promise<BackendUserSettings> {
    return apiRequest<BackendUserSettings>('/settings', { method: 'GET' });
  },

  updateSettings(body: Partial<BackendUserSettings>): Promise<BackendUserSettings> {
    return apiRequest<BackendUserSettings>('/settings', {
      method: 'PUT',
      body,
    });
  },

  getNotificationPreferences(): Promise<BackendNotificationPreferences> {
    return apiRequest<BackendNotificationPreferences>('/notifications/preferences', {
      method: 'GET',
    });
  },

  updateNotificationPreferences(
    body: Partial<BackendNotificationPreferences>,
  ): Promise<BackendNotificationPreferences> {
    return apiRequest<BackendNotificationPreferences>('/notifications/preferences', {
      method: 'PUT',
      body,
    });
  },

  createSupportTicket(body: {
    category: string;
    description: string;
    related_transaction_id?: string | null;
  }): Promise<BackendSupportTicket> {
    return apiRequest<BackendSupportTicket>('/support/tickets', {
      method: 'POST',
      body,
    });
  },

  listSupportTickets(): Promise<{ tickets: BackendSupportTicket[] }> {
    return apiRequest<{ tickets: BackendSupportTicket[] }>('/support/tickets', {
      method: 'GET',
    });
  },

  // ---- Stage 10: Transferable Offline Digital Money (/offline/*) ----

  getOfflineWallet(): Promise<BackendOfflineWalletSummary> {
    return apiRequest<BackendOfflineWalletSummary>('/offline/wallet', {
      method: 'GET',
    });
  },

  getOfflineOutputs(statusFilter?: string): Promise<BackendDigitalValueOutput[]> {
    return apiRequest<BackendDigitalValueOutput[]>('/offline/outputs', {
      method: 'GET',
      query: statusFilter ? { status_filter: statusFilter } : undefined,
    });
  },

  reserveOffline(body: {
    amount_paise: number;
    idempotency_key: string;
    denominations_paise?: number[];
  }): Promise<BackendOfflineReserveResponse> {
    return apiRequest<BackendOfflineReserveResponse>('/offline/reserve', {
      method: 'POST',
      body,
    });
  },

  prepareOffline(body: {
    receiver_user_id: string;
    amount_paise: number;
    receiver_challenge?: string;
    note?: string;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/offline/prepare', {
      method: 'POST',
      body,
    });
  },

  commitOffline(body: {
    canonical_payload: Record<string, unknown>;
    receiver_output_id: string;
    sender_signature_b64?: string;
    sender_public_key_pem_or_jwk?: string;
    note?: string;
    offline_mode_confirmed?: boolean;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/offline/commit', {
      method: 'POST',
      body,
    });
  },

  receiveOffline(body: {
    bundle: Record<string, unknown>;
    accept_transfer?: boolean;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/offline/receive', {
      method: 'POST',
      body,
    });
  },

  verifyOffline(body: {
    bundle: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/offline/verify', {
      method: 'POST',
      body,
    });
  },

  getOfflineHistory(): Promise<BackendOfflineTransactionDetail[]> {
    return apiRequest<BackendOfflineTransactionDetail[]>('/offline/history', {
      method: 'GET',
    });
  },

  getOfflineTransaction(transactionId: string): Promise<BackendOfflineTransactionDetail> {
    return apiRequest<BackendOfflineTransactionDetail>(
      `/offline/transaction/${encodeURIComponent(transactionId)}`,
      { method: 'GET' },
    );
  },

  getOfflinePendingSync(): Promise<BackendOfflineQueueItem[]> {
    return apiRequest<BackendOfflineQueueItem[]>('/offline/pending-sync', {
      method: 'GET',
    });
  },

  syncOffline(body: {
    bundles?: Record<string, unknown>[];
  }): Promise<BackendOfflineSyncResponse> {
    return apiRequest<BackendOfflineSyncResponse>('/offline/sync', {
      method: 'POST',
      body,
    });
  },

  getOfflineSyncStatus(): Promise<BackendOfflineSyncStatusResponse> {
    return apiRequest<BackendOfflineSyncStatusResponse>('/offline/sync-status', {
      method: 'GET',
    });
  },

  // ---- Stage 11: Advanced Cryptography & Double-Spending Protection ----

  registerCryptoKey(body: {
    device_id: string;
    algorithm?: 'ED25519' | 'ECDSA_P256_SHA256';
    public_key_pem?: string;
    hardware_backed?: boolean;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/crypto/keys/register', {
      method: 'POST',
      body,
    });
  },

  rotateCryptoKey(body: {
    device_id: string;
    algorithm?: 'ED25519' | 'ECDSA_P256_SHA256';
    reason?: string;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/crypto/keys/rotate', {
      method: 'POST',
      body,
    });
  },

  getDevicePublicKey(deviceId: string): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>(
      `/crypto/keys/${encodeURIComponent(deviceId)}/public`,
      { method: 'GET' },
    );
  },

  cryptoSign(body: {
    device_id: string;
    payload: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/crypto/sign', {
      method: 'POST',
      body,
    });
  },

  cryptoVerify(body: {
    payload: Record<string, unknown>;
    signature_b64: string;
    public_key: string;
    algorithm?: 'ED25519' | 'ECDSA_P256_SHA256';
    expected_sha256?: string;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/crypto/verify', {
      method: 'POST',
      body,
    });
  },

  cryptoHashTransaction(body: {
    payload: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/crypto/transaction/hash', {
      method: 'POST',
      body,
    });
  },

  cryptoVerifyOwnership(body: {
    output_id: string;
    expected_owner_id?: string;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/crypto/ownership/verify', {
      method: 'POST',
      body,
    });
  },

  validateOfflineTransferStage11(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/offline/validate-transfer', {
      method: 'POST',
      body,
    });
  },

  checkDoubleSpend(body: {
    output_ids: string[];
    transaction_id?: string;
    sender_device_id?: string;
    sequence_number?: number;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/offline/check-double-spend', {
      method: 'POST',
      body,
    });
  },

  verifyOfflineLineage(body: { output_id: string }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/offline/verify-lineage', {
      method: 'POST',
      body,
    });
  },

  getOfflineOwnershipHistory(outputId: string): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>(
      `/offline/ownership-history/${encodeURIComponent(outputId)}`,
      { method: 'GET' },
    );
  },

  getOfflineSecurityStatus(deviceId?: string): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/offline/security-status', {
      method: 'GET',
      query: deviceId ? { device_id: deviceId } : undefined,
    });
  },

  reportOfflineConflict(body: {
    conflicted_output_id: string;
    first_transaction_id: string;
    competing_transaction_id: string;
    conflict_type?: string;
    evidence?: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    return apiRequest<Record<string, unknown>>('/offline/report-conflict', {
      method: 'POST',
      body,
    });
  },

  // ---- Stage 12: Blockchain Integration & On-Chain Verification (/blockchain/*) ----

  getBlockchainNetworkStatus(): Promise<BlockchainNetworkStatus> {
    return apiRequest<BlockchainNetworkStatus>('/blockchain/network-status', {
      method: 'GET',
      auth: false,
      timeoutMs: 10_000,
    });
  },

  getBlockchainConfig(): Promise<BlockchainPublicConfig> {
    return apiRequest<BlockchainPublicConfig>('/blockchain/config', {
      method: 'GET',
      auth: false,
      timeoutMs: 8_000,
    });
  },

  getBlockchainGasEstimate(): Promise<BlockchainGasEstimate> {
    return apiRequest<BlockchainGasEstimate>('/blockchain/gas-estimate', {
      method: 'GET',
      auth: false,
      timeoutMs: 10_000,
    });
  },

  getBlockchainContractInfo(): Promise<BlockchainContractInfo> {
    return apiRequest<BlockchainContractInfo>('/blockchain/contract-info', {
      method: 'GET',
      auth: false,
      timeoutMs: 10_000,
    });
  },

  anchorTransactionOnChain(body: {
    transaction_id: string;
    idempotency_key: string;
    wait_for_receipt?: boolean;
  }): Promise<BlockchainAnchorResponse> {
    return apiRequest<BlockchainAnchorResponse>('/blockchain/anchor', {
      method: 'POST',
      body,
      headers: { 'X-Idempotency-Key': body.idempotency_key },
      timeoutMs: 25_000,
    });
  },

  getBlockchainTransaction(transactionId: string): Promise<BlockchainAnchorRecord> {
    return apiRequest<BlockchainAnchorRecord>(
      `/blockchain/transaction/${encodeURIComponent(transactionId)}`,
      { method: 'GET', timeoutMs: 12_000 },
    );
  },

  verifyBlockchainTransaction(transactionId: string): Promise<BlockchainVerifyResponse> {
    return apiRequest<BlockchainVerifyResponse>(
      `/blockchain/verify/${encodeURIComponent(transactionId)}`,
      { method: 'GET', timeoutMs: 15_000 },
    );
  },

  getBlockchainHistory(query?: {
    status?: string;
    limit?: number;
  }): Promise<BlockchainHistoryResponse> {
    return apiRequest<BlockchainHistoryResponse>('/blockchain/transaction-history', {
      method: 'GET',
      query,
      timeoutMs: 12_000,
    });
  },

  // ---- Stage 13: VoicePay Shield (/shield/*) ----

  analyzeShieldUrl(body: {
    url: string;
    source_channel?: ShieldSourceChannel;
    allow_live_fetch?: boolean;
  }): Promise<ShieldAnalysisReport> {
    return apiRequest<ShieldAnalysisReport>('/shield/analyze-url', {
      method: 'POST',
      body,
      timeoutMs: 15_000,
    });
  },

  analyzeShieldMessage(body: {
    message: string;
    source_channel?: ShieldSourceChannel;
    allow_live_fetch?: boolean;
  }): Promise<ShieldAnalysisReport> {
    return apiRequest<ShieldAnalysisReport>('/shield/analyze-message', {
      method: 'POST',
      body,
      timeoutMs: 15_000,
    });
  },

  analyzeShieldQr(body: {
    qr_payload: string;
    source_channel?: 'QR_SCAN' | 'QR_UPLOAD' | 'MANUAL_PASTE';
    allow_live_fetch?: boolean;
  }): Promise<ShieldAnalysisReport> {
    return apiRequest<ShieldAnalysisReport>('/shield/analyze-qr', {
      method: 'POST',
      body,
      timeoutMs: 15_000,
    });
  },

  evaluateShieldPaymentGuard(body: {
    recipient_name: string;
    payment_destination: string;
    amount_inr: number;
    note?: string;
    payment_url?: string;
    source_message?: string;
  }): Promise<ShieldPaymentGuardResult> {
    return apiRequest<ShieldPaymentGuardResult>('/shield/payment-guard', {
      method: 'POST',
      body,
      timeoutMs: 10_000,
    });
  },

  getShieldReport(reportId: string): Promise<ShieldAnalysisReport> {
    return apiRequest<ShieldAnalysisReport>(
      `/shield/report/${encodeURIComponent(reportId)}`,
      { method: 'GET', timeoutMs: 10_000 },
    );
  },

  listShieldReports(query?: {
    classification?: string;
    analysis_type?: string;
    limit?: number;
  }): Promise<ShieldReportsListResponse> {
    return apiRequest<ShieldReportsListResponse>('/shield/reports', {
      method: 'GET',
      query,
      timeoutMs: 10_000,
    });
  },

  clearShieldReports(): Promise<{ ok: boolean; deleted_count: number; message: string }> {
    return apiRequest<{ ok: boolean; deleted_count: number; message: string }>('/shield/reports', {
      method: 'DELETE',
      timeoutMs: 10_000,
    });
  },

  submitShieldFeedback(body: {
    report_id: string;
    feedback_type: ShieldFeedbackType;
    note?: string;
  }): Promise<ShieldFeedbackResponse> {
    return apiRequest<ShieldFeedbackResponse>('/shield/report-feedback', {
      method: 'POST',
      body,
      timeoutMs: 10_000,
    });
  },

  getShieldSecuritySummary(): Promise<ShieldSecuritySummary> {
    return apiRequest<ShieldSecuritySummary>('/shield/security-summary', {
      method: 'GET',
      timeoutMs: 10_000,
    });
  },

  getShieldSettings(): Promise<ShieldSettings> {
    return apiRequest<ShieldSettings>('/shield/settings', {
      method: 'GET',
      timeoutMs: 10_000,
    });
  },

  updateShieldSettings(body: Partial<ShieldSettings>): Promise<ShieldSettings> {
    return apiRequest<ShieldSettings>('/shield/settings', {
      method: 'PUT',
      body,
      timeoutMs: 10_000,
    });
  },

  // ---- Step 13 Continuation: Security Enhancement (/security/*) ----

  getPasskeyRegisterOptions(body: {
    device_label?: string;
  }): Promise<BackendPasskeyRegisterOptionsResponse> {
    return apiRequest<BackendPasskeyRegisterOptionsResponse>(
      '/security/passkeys/register/options',
      { method: 'POST', body, timeoutMs: 10_000 },
    );
  },

  verifyPasskeyRegister(body: {
    challenge_id: string;
    credential_id: string;
    client_data_json: string;
    attestation_object: string;
    public_key_spki_b64url?: string | null;
    public_key_alg?: number | null;
    device_label?: string;
    transports?: string[];
    authenticator_attachment?: string;
  }): Promise<BackendPasskeyRegisterVerifyResponse> {
    return apiRequest<BackendPasskeyRegisterVerifyResponse>(
      '/security/passkeys/register/verify',
      { method: 'POST', body, timeoutMs: 12_000 },
    );
  },

  getPasskeyLoginOptions(body: {
    country_code?: string;
    mobile_number?: string;
  }): Promise<BackendPasskeyLoginOptionsResponse> {
    return apiRequest<BackendPasskeyLoginOptionsResponse>(
      '/security/passkeys/login/options',
      { method: 'POST', auth: false, body, timeoutMs: 10_000 },
    );
  },

  verifyPasskeyLogin(body: {
    challenge_id: string;
    credential_id: string;
    client_data_json: string;
    authenticator_data: string;
    signature: string;
    user_handle?: string | null;
    device_name?: string;
    device_type?: string;
  }): Promise<BackendAuthTokenResponse> {
    return apiRequest<BackendAuthTokenResponse>(
      '/security/passkeys/login/verify',
      { method: 'POST', auth: false, body, timeoutMs: 12_000 },
    );
  },

  deletePasskey(credentialId: string): Promise<BackendMessageResponse> {
    return apiRequest<BackendMessageResponse>(
      `/security/passkeys/${encodeURIComponent(credentialId)}`,
      { method: 'DELETE', timeoutMs: 10_000 },
    );
  },

  issueLivenessChallenge(): Promise<BackendLivenessChallengeResponse> {
    return apiRequest<BackendLivenessChallengeResponse>(
      '/security/liveness/challenge',
      { method: 'POST', body: {}, timeoutMs: 10_000 },
    );
  },

  verifyLivenessChallenge(body: {
    challenge_id: string;
    nonce: string;
    blinks_completed: number;
    left_turn_completed: boolean;
    return_centre_1_completed: boolean;
    right_turn_completed: boolean;
    return_centre_2_completed: boolean;
    multi_face_detected: boolean;
    state_sequence: string[];
  }): Promise<BackendLivenessVerifyResponse> {
    return apiRequest<BackendLivenessVerifyResponse>(
      '/security/liveness/verify',
      { method: 'POST', body, timeoutMs: 10_000 },
    );
  },

  authorizeSecurityPayment(body: {
    action_type: string;
    amount_paise: number;
    currency: 'INR';
    destination_ref: string;
    idempotency_or_intent_key: string;
    method_used: 'webauthn_passkey' | 'symbol_sequence' | 'dev_password_fallback';
    credential_id?: string | null;
    client_data_json?: string | null;
    authenticator_data?: string | null;
    signature?: string | null;
  }): Promise<BackendPaymentAuthorizeResponse> {
    return apiRequest<BackendPaymentAuthorizeResponse>(
      '/security/payments/authorize',
      { method: 'POST', body, timeoutMs: 12_000 },
    );
  },

  listSecurityDevices(): Promise<BackendSecurityDevicesResponse> {
    return apiRequest<BackendSecurityDevicesResponse>('/security/devices', {
      method: 'GET',
      timeoutMs: 10_000,
    });
  },

  revokeSecurityDevice(deviceId: string): Promise<BackendMessageResponse> {
    return apiRequest<BackendMessageResponse>(
      `/security/devices/${encodeURIComponent(deviceId)}`,
      { method: 'DELETE', timeoutMs: 10_000 },
    );
  },

  listSecurityEvents(limit = 40): Promise<BackendSecurityEventsResponse> {
    return apiRequest<BackendSecurityEventsResponse>('/security/events', {
      method: 'GET',
      query: { limit },
      timeoutMs: 10_000,
    });
  },

  getSecurityStatus(): Promise<BackendSecurityStatusResponse> {
    return apiRequest<BackendSecurityStatusResponse>('/security/status', {
      method: 'GET',
      timeoutMs: 10_000,
    });
  },
};

// ---- Stage 10 Offline Money Backend Interfaces ----

export interface BackendDigitalValueOutput {
  output_id: string;
  value_paise: number;
  currency: 'INR';
  issuer_id: string;
  current_owner_id: string;
  current_owner_name: string;
  previous_owner_id?: string | null;
  previous_owner_name?: string | null;
  parent_output_id?: string | null;
  creation_transaction_id: string;
  spent_by_transaction_id?: string | null;
  previous_ownership_ref?: string | null;
  public_key_ref: string;
  signature_ref: string;
  status: string;
  is_demo_value: boolean;
  created_at: string;
  expires_at: string;
}

export interface BackendOfflineWalletSummary {
  currency: 'INR';
  online_available_balance_paise: number;
  total_offline_value_paise: number;
  available_offline_value_paise: number;
  reserved_offline_value_paise: number;
  pending_sync_value_paise: number;
  conflicted_value_paise: number;
  offline_transfer_count: number;
  pending_sync_count: number;
  conflict_count: number;
  last_sync_status: string;
  last_sync_at?: string | null;
  is_demo_value: boolean;
  security_limitation_notice: string;
  disclaimer: string;
}

export interface BackendOfflineReserveResponse {
  reservation_transaction_id: string;
  online_available_balance_paise: number;
  reserved_offline_balance_paise: number;
  created_outputs: BackendDigitalValueOutput[];
  disclaimer: string;
}

export interface BackendOfflineTransactionDetail {
  transaction_id: string;
  protocol_version: string;
  sender_id: string;
  sender_name: string;
  receiver_id: string;
  receiver_name: string;
  amount_paise: number;
  change_amount_paise: number;
  currency: 'INR';
  input_output_ids: string[];
  receiver_output_id: string;
  change_output_id?: string | null;
  sequence_number: number;
  payload_sha256: string;
  verification_classification: string;
  sync_status: string;
  note?: string | null;
  created_at: string;
  expires_at: string;
  is_demo_transaction: boolean;
}

export interface BackendOfflineQueueItem {
  offline_transaction_id: string;
  sender_id: string;
  receiver_id: string;
  input_output_ids: string[];
  created_output_ids: string[];
  amount_paise: number;
  sequence_number: number;
  verification_status: string;
  sync_status: string;
  retry_count: number;
  last_error?: string | null;
  created_at: string;
  last_sync_attempt_at?: string | null;
}

export interface BackendOfflineSyncResponse {
  sync_batch_id: string;
  processed_count: number;
  synced_count: number;
  conflicted_count: number;
  rejected_count: number;
  items: Array<{
    transaction_id: string;
    outcome: 'SYNCED' | 'REJECTED' | 'CONFLICTED' | 'DUPLICATE_IGNORED';
    detail: string;
  }>;
  conflicts: Array<Record<string, unknown>>;
  completed_at: string;
}

export interface BackendOfflineSyncStatusResponse {
  pending_count: number;
  synced_count: number;
  conflicted_count: number;
  rejected_count: number;
  last_sync_at?: string | null;
  last_sync_status: string;
  conflicts: Array<Record<string, unknown>>;
  security_limitation_notice: string;
}

// ---- Step 13 Continuation: Security Enhancement Backend Interfaces ----

export interface BackendPasskeyItem {
  credential_id: string;
  user_name_masked: string;
  device_label: string;
  rp_id: string;
  transports: string[];
  authenticator_attachment: string;
  sign_count: number;
  created_at: string;
  last_used_at?: string | null;
}

export interface BackendPasskeyRegisterOptionsResponse {
  challenge_id: string;
  public_key: {
    challenge: string;
    rp: { id: string; name: string };
    user: { id: string; name: string; displayName: string };
    excludeCredentials?: Array<{ id: string; type: 'public-key' }>;
  };
}

export interface BackendPasskeyRegisterVerifyResponse {
  ok: boolean;
  credential: BackendPasskeyItem;
  message: string;
}

export interface BackendPasskeyLoginOptionsResponse {
  challenge_id: string;
  public_key: {
    challenge: string;
    rpId: string;
    allowCredentials?: Array<{ id: string; type: 'public-key' }>;
  };
}

export interface BackendLivenessChallengeResponse {
  challenge_id: string;
  nonce: string;
  expires_at: string;
  max_duration_seconds: number;
}

export interface BackendLivenessVerifyResponse {
  ok: boolean;
  challenge_id: string;
  status: 'VERIFICATION_SUCCESS' | 'VERIFICATION_FAILED';
  blinks_completed: number;
  failure_reason?: string | null;
  completed_at: string;
  demo_notice: string;
}

export interface BackendPaymentAuthorizeResponse {
  ok: boolean;
  transaction_auth_token: string;
  binding_hash: string;
  expires_at: string;
}

export interface BackendSecurityDevicesResponse {
  max_devices: number;
  active_count: number;
  devices: Array<{
    device_id: string;
    device_name: string;
    device_type: string;
    is_active: boolean;
    is_current_device: boolean;
    has_passkey: boolean;
    attestation_status: string;
    registered_at: string;
    last_active_at: string;
    revoked_at?: string | null;
  }>;
}

export interface BackendSecurityEventItem {
  event_id: string;
  user_id?: string | null;
  kind: string;
  outcome: 'SUCCESS' | 'FAILURE' | 'INFO';
  summary: string;
  device_label?: string | null;
  binding_hash?: string | null;
  created_at: string;
}

export interface BackendSecurityEventsResponse {
  events: BackendSecurityEventItem[];
}

export interface BackendSecurityStatusResponse {
  biometric_enrolled: boolean;
  passkey_count: number;
  active_device_count: number;
  max_devices: number;
  active_session_count: number;
  failed_auth_attempts_recent: number;
  passkeys: BackendPasskeyItem[];
  last_liveness_status?: string | null;
  last_liveness_at?: string | null;
}


