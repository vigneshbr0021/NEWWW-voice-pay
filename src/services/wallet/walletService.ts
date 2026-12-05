import {
  DemoRechargeResult,
  Wallet,
  WalletActivity,
  WalletLimitsSummary,
  WalletPolicy,
} from '../../types/wallet';
import {
  formatPaiseAsInr,
  isValidNonNegativePaise,
  isValidPositivePaise,
} from '../../utils/money';
import { isBackendApiConfigured } from '../api/apiClient';
import { BackendTransaction, voicepayBackendApi } from '../api/voicepayBackendApi';
import { generateRandomToken } from '../crypto';
import {
  DEFAULT_DEMO_WALLET_POLICY,
  validateOfflineReleaseAgainstPolicy,
  validateOfflineReservationAgainstPolicy,
  validateRechargeAgainstPolicy,
  validateTransferAgainstWalletAndPolicy,
} from './walletPolicyService';
import {
  DEMO_TRANSACTION_DISCLAIMER,
  transactionHistoryService,
} from '../transactions/transactionHistoryService';

/**
 * STAGE 6 DEDICATED WALLET ACCOUNTING SERVICE
 * -------------------------------------------
 * Accounting model (strictly non-overlapping integer-paise buckets, zero double-counting):
 *   total_wallet_value = available_balance + reserved_offline_balance + pending_sync_balance
 *
 * - Reserving offline value transfers integer paise OUT of available_balance INTO
 *   reserved_offline_balance (total_wallet_value unchanged; reserved value is NOT spendable online).
 * - Recording pending synchronization transfers integer paise OUT of reserved_offline_balance
 *   INTO pending_sync_balance (total_wallet_value unchanged until reconciled).
 * - Reconciling pending sync either settles outgoing value (reduces pending_sync_balance and
 *   total_wallet_value) or reverts it back to available_balance.
 * - No bucket may ever become negative.
 *
 * Planned Python FastAPI backend endpoints (NOT yet connected in Stage 6):
 * - GET  /wallet
 * - GET  /wallet/activity
 * - POST /wallet/recharge-demo
 * - GET  /wallet/limits
 * - POST /wallet/reserve-offline
 * - POST /wallet/release-offline
 */
export const WALLET_API_ENDPOINTS = {
  getWallet: 'GET /wallet',
  getActivity: 'GET /wallet/activity',
  rechargeDemo: 'POST /wallet/recharge-demo',
  getLimits: 'GET /wallet/limits',
  reserveOffline: 'POST /wallet/reserve-offline',
  releaseOffline: 'POST /wallet/release-offline',
  plannedBackend: 'Python FastAPI + Pydantic (not yet connected in Stage 6)',
} as const;

export class WalletServiceError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'WalletServiceError';
    this.code = code;
  }
}

export interface IWalletService {
  readonly adapterName: string;
  readonly isDevelopmentSimulation: boolean;

  getWallet(userId: string): Promise<Wallet>;
  getWalletSnapshot(userId: string): Wallet;
  getWalletActivity(userId: string): Promise<WalletActivity[]>;
  getLimits(userId: string): Promise<WalletLimitsSummary>;
  getDailyTransferredPaise(userId: string): number;

  rechargeDemo(
    userId: string,
    amountPaise: number,
    idempotencyKey: string,
    userFullName?: string,
    sourceBank?: { bankName: string; maskedAccountNumber: string } | null,
  ): Promise<DemoRechargeResult>;

  /**
   * Called strictly by the payment processor after explicit approval & authentication succeed.
   */
  debitForApprovedTransfer(params: {
    userId: string;
    amountPaise: number;
    recipientName: string;
    transactionId: string;
  }): { wallet: Wallet; activity: WalletActivity };

  /**
   * Called strictly after explicit user confirmation for a Wallet-to-Bank DEMO withdrawal.
   */
  debitForApprovedWithdrawal(params: {
    userId: string;
    amountPaise: number;
    bankName: string;
    maskedAccountNumber: string;
    transactionId: string;
  }): { wallet: Wallet; activity: WalletActivity };

  /**
   * Offline balance preparation operations (controlled development state transitions only;
   * NOT an offline transfer protocol).
   */
  reserveOfflineValue(userId: string, amountPaise: number): Promise<Wallet>;
  releaseReservedValue(userId: string, amountPaise: number): Promise<Wallet>;
  recordPendingSynchronization(
    userId: string,
    amountPaise: number,
    referenceNote?: string,
  ): Promise<Wallet>;
  reconcileAfterSynchronization(
    userId: string,
    amountPaise: number,
    outcome: 'SETTLE_OUTGOING' | 'REVERT_TO_AVAILABLE',
  ): Promise<Wallet>;

  subscribe(listener: (userId: string) => void): () => void;
}

interface InternalUserWalletRecord {
  wallet: Wallet;
  activities: WalletActivity[];
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

function isSameCalendarDay(isoA: string, now: Date): boolean {
  const dateA = new Date(isoA);
  if (Number.isNaN(dateA.getTime())) return false;
  return (
    dateA.getFullYear() === now.getFullYear() &&
    dateA.getMonth() === now.getMonth() &&
    dateA.getDate() === now.getDate()
  );
}

/**
 * Reconciles and verifies non-negative integer-paise invariants across all three buckets.
 */
export function computeReconciledWallet(wallet: Wallet): Wallet {
  const { available_balance, reserved_offline_balance, pending_sync_balance } = wallet;

  if (
    !isValidNonNegativePaise(available_balance) ||
    !isValidNonNegativePaise(reserved_offline_balance) ||
    !isValidNonNegativePaise(pending_sync_balance)
  ) {
    throw new WalletServiceError(
      'ACCOUNTING_INVARIANT_VIOLATION',
      'Wallet balances must remain non-negative integer paise values.',
    );
  }

  const total =
    available_balance + reserved_offline_balance + pending_sync_balance;
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new WalletServiceError(
      'ACCOUNTING_INVARIANT_VIOLATION',
      'Total wallet value failed exact reconciliation.',
    );
  }

  return {
    ...wallet,
    total_wallet_value: total,
  };
}

export class DevWalletService implements IWalletService {
  readonly adapterName = 'Stage 6 Development In-Memory Wallet Service (DEMO INR)';
  readonly isDevelopmentSimulation = true;

  private readonly policy: WalletPolicy;
  private readonly recordsByUserId = new Map<string, InternalUserWalletRecord>();
  private readonly inFlightRechargeKeys = new Set<string>();
  private readonly processedRechargeKeys = new Set<string>();
  private readonly processedTransferTxIds = new Set<string>();
  private readonly listeners = new Set<(userId: string) => void>();

  constructor(policy: WalletPolicy = DEFAULT_DEMO_WALLET_POLICY) {
    this.policy = { ...policy };
  }

  subscribe(listener: (userId: string) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(userId: string): void {
    for (const listener of this.listeners) {
      try {
        listener(userId);
      } catch {
        // Isolate subscriber errors from wallet accounting
      }
    }
  }

  private ensureRecord(userId: string): InternalUserWalletRecord {
    if (!userId || !userId.trim()) {
      throw new WalletServiceError(
        'UNAUTHORIZED',
        'Authentication is required to access your VoicePay wallet.',
      );
    }

    const existing = this.recordsByUserId.get(userId);
    if (existing) {
      return existing;
    }

    // Initialize clearly labelled DEMO wallet strictly at ₹0 (0 paise) and wallet_id: null
    const wallet: Wallet = computeReconciledWallet({
      wallet_id: null,
      user_id: userId,
      currency: 'INR',
      available_balance: 0,
      reserved_offline_balance: 0,
      pending_sync_balance: 0,
      total_wallet_value: 0,
      status: 'ACTIVE_DEMO',
      is_demo_wallet: true,
      created_at: new Date().toISOString(),
    });

    const record: InternalUserWalletRecord = {
      wallet,
      activities: [],
    };
    this.recordsByUserId.set(userId, record);
    return record;
  }

  getWalletSnapshot(userId: string): Wallet {
    const record = this.ensureRecord(userId);
    return computeReconciledWallet(record.wallet);
  }

  async getWallet(userId: string): Promise<Wallet> {
    if (isBackendApiConfigured()) {
      const raw = await voicepayBackendApi.getWallet();
      const mapped = computeReconciledWallet({
        wallet_id: raw.wallet_id,
        user_id: userId,
        currency: 'INR',
        available_balance: raw.available_balance_paise,
        reserved_offline_balance: raw.reserved_offline_paise,
        pending_sync_balance: raw.pending_sync_paise,
        total_wallet_value: raw.total_balance_paise,
        status:
          raw.status === 'ACTIVE'
            ? 'ACTIVE_DEMO'
            : raw.status === 'SUSPENDED'
              ? 'SUSPENDED'
              : 'NOT_PROVISIONED',
        is_demo_wallet: true,
        created_at: raw.created_at,
      });
      const existing = this.ensureRecord(userId);
      existing.wallet = mapped;
      return { ...mapped };
    }
    await wait(90);
    return this.getWalletSnapshot(userId);
  }

  async getWalletActivity(userId: string): Promise<WalletActivity[]> {
    if (isBackendApiConfigured()) {
      const [wallet, history] = await Promise.all([
        this.getWallet(userId),
        voicepayBackendApi.getPaymentHistory(),
      ]);
      return history.transactions.map((tx: BackendTransaction) => {
        const activityType: WalletActivity['activity_type'] =
          tx.transaction_type === 'BANK_TO_WALLET'
            ? 'DEMO_RECHARGE'
            : tx.transaction_type === 'WALLET_TO_BANK'
              ? 'DEMO_WITHDRAWAL'
              : 'DEMO_TRANSFER';
        const direction: WalletActivity['direction'] =
          tx.direction === 'INCOMING' ? 'CREDIT' : 'DEBIT';
        const status: WalletActivity['status'] =
          tx.status === 'FAILED' || tx.status === 'CANCELLED'
            ? 'FAILED'
            : tx.status === 'PENDING' || tx.status === 'INITIATED' || tx.status === 'PROCESSING'
              ? 'PENDING_SYNC'
              : 'COMPLETED_DEMO';
        return {
          activity_id: `wact_${tx.transaction_id}`,
          wallet_id: wallet.wallet_id,
          user_id: userId,
          activity_type: activityType,
          direction,
          description:
            tx.transaction_type === 'BANK_TO_WALLET'
              ? `Bank-to-Wallet deposit from ${tx.sender_name}`
              : tx.transaction_type === 'WALLET_TO_BANK'
                ? `Wallet-to-Bank withdrawal to ${tx.receiver_name}`
                : tx.direction === 'INCOMING'
                  ? `Received from ${tx.sender_name}`
                  : `Transfer to ${tx.receiver_name}`,
          amount: tx.amount_paise,
          currency: 'INR',
          status,
          reference_id: tx.transaction_id,
          demo_label: tx.disclaimer,
          created_at: tx.created_at,
        };
      });
    }
    await wait(90);
    const record = this.ensureRecord(userId);
    return record.activities
      .map((item) => ({ ...item }))
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
  }

  getDailyTransferredPaise(userId: string): number {
    const record = this.ensureRecord(userId);
    const now = new Date();
    return record.activities.reduce((sum, item) => {
      if (
        item.activity_type === 'DEMO_TRANSFER' &&
        item.status === 'COMPLETED_DEMO' &&
        isSameCalendarDay(item.created_at, now)
      ) {
        return sum + item.amount;
      }
      return sum;
    }, 0);
  }

  async getLimits(userId: string): Promise<WalletLimitsSummary> {
    if (isBackendApiConfigured()) {
      const limits = await voicepayBackendApi.getWalletLimits();
      return {
        policy: {
          ...this.policy,
          maximum_single_transfer: limits.single_tx_limit_paise,
          daily_transfer_limit: limits.daily_transfer_limit_paise,
          maximum_wallet_balance: limits.max_balance_paise,
          maximum_recharge: limits.daily_deposit_limit_paise,
        },
        daily_transferred_paise: limits.daily_transfer_used_paise,
        daily_remaining_paise: limits.daily_transfer_remaining_paise,
      };
    }
    await wait(60);
    const dailyTransferred = this.getDailyTransferredPaise(userId);
    return {
      policy: { ...this.policy },
      daily_transferred_paise: dailyTransferred,
      daily_remaining_paise: Math.max(
        0,
        this.policy.daily_transfer_limit - dailyTransferred,
      ),
    };
  }

  async rechargeDemo(
    userId: string,
    amountPaise: number,
    idempotencyKey: string,
    userFullName?: string,
    sourceBank?: { bankName: string; maskedAccountNumber: string } | null,
  ): Promise<DemoRechargeResult> {
    const cleanKey = idempotencyKey.trim();
    if (!cleanKey) {
      throw new WalletServiceError(
        'INVALID_REQUEST',
        'Missing submission key for recharge protection.',
      );
    }

    // Immediate synchronous duplicate/re-entry guard
    const scopedKey = `${userId}:${cleanKey}`;
    if (this.inFlightRechargeKeys.has(scopedKey)) {
      throw new WalletServiceError(
        'DUPLICATE_SUBMISSION',
        'This DEMO recharge is already in progress. Duplicate submission was prevented.',
      );
    }
    if (this.processedRechargeKeys.has(scopedKey)) {
      throw new WalletServiceError(
        'DUPLICATE_SUBMISSION',
        'This DEMO recharge request was already completed and cannot be submitted again.',
      );
    }

    const record = this.ensureRecord(userId);
    const check = validateRechargeAgainstPolicy(record.wallet, amountPaise, this.policy);
    if (!check.allowed) {
      throw new WalletServiceError(
        check.code ?? 'POLICY_VIOLATION',
        check.error ?? 'Recharge amount violates DEMO wallet policy.',
      );
    }

    this.inFlightRechargeKeys.add(scopedKey);
    try {
      await wait(240);

      // Re-verify after async boundary
      const postCheck = validateRechargeAgainstPolicy(
        record.wallet,
        amountPaise,
        this.policy,
      );
      if (!postCheck.allowed) {
        throw new WalletServiceError(
          postCheck.code ?? 'POLICY_VIOLATION',
          postCheck.error ?? 'Recharge amount violates DEMO wallet policy.',
        );
      }

      const nextWallet = computeReconciledWallet({
        ...record.wallet,
        available_balance: record.wallet.available_balance + amountPaise,
      });
      record.wallet = nextWallet;

      const referenceId = `DEV-RCH-${generateRandomToken(5).toUpperCase()}`;
      const activity: WalletActivity = {
        activity_id: `wact_${generateRandomToken(8)}`,
        wallet_id: nextWallet.wallet_id,
        user_id: userId,
        activity_type: 'DEMO_RECHARGE',
        direction: 'CREDIT',
        description: `Demo wallet recharge (${formatPaiseAsInr(amountPaise)})`,
        amount: amountPaise,
        currency: 'INR',
        status: 'COMPLETED_DEMO',
        reference_id: referenceId,
        demo_label: 'DEMO CREDIT — NO REAL MONEY ADDED',
        created_at: new Date().toISOString(),
      };

      record.activities.unshift(activity);
      this.processedRechargeKeys.add(scopedKey);

      const sourceLabel = sourceBank
        ? `${sourceBank.bankName} (${sourceBank.maskedAccountNumber})`
        : 'Development Funding Source (DEMO)';

      transactionHistoryService.recordTransaction({
        transaction_id: referenceId,
        reference_id: referenceId,
        intent_id: null,
        transaction_type: 'BANK_TO_WALLET',
        amount_paise: amountPaise,
        fee_paise: null,
        currency: 'INR',
        status: 'SUCCESSFUL',
        payment_mode: 'ONLINE',
        online_stage: 'COMPLETED',
        offline_stage: null,
        sender_user_id: null,
        sender_name: sourceLabel,
        sender_mobile_masked: sourceBank?.maskedAccountNumber ?? null,
        receiver_user_id: userId,
        receiver_name: userFullName?.trim() || 'VoicePay Account Holder',
        receiver_mobile_masked: null,
        receiver_contact_id: null,
        source_account: {
          kind: 'BANK_ACCOUNT',
          label: sourceBank ? sourceBank.bankName : 'Development Bank / Funding Source (DEMO)',
          walletId: null,
          maskedAccountNumber: sourceBank?.maskedAccountNumber ?? null,
        },
        destination_account: {
          kind: 'WALLET',
          label: 'VoicePay DEMO Wallet',
          walletId: nextWallet.wallet_id,
          maskedAccountNumber: null,
        },
        note: sourceBank
          ? `DEMO Bank-to-Wallet deposit from ${sourceBank.bankName}`
          : 'DEMO wallet recharge credit',
        created_at: activity.created_at,
        updated_at: activity.created_at,
        is_demo_transaction: true,
        demo_label: DEMO_TRANSACTION_DISCLAIMER,
        blockchain_details: null,
      });

      this.notify(userId);

      return {
        wallet: { ...nextWallet },
        activity: { ...activity },
        referenceId,
        demoNotice: 'DEMO CREDIT — NO REAL MONEY ADDED',
      };
    } finally {
      this.inFlightRechargeKeys.delete(scopedKey);
    }
  }

  debitForApprovedTransfer(params: {
    userId: string;
    amountPaise: number;
    recipientName: string;
    transactionId: string;
  }): { wallet: Wallet; activity: WalletActivity } {
    const { userId, amountPaise, recipientName, transactionId } = params;

    if (this.processedTransferTxIds.has(transactionId)) {
      throw new WalletServiceError(
        'DUPLICATE_SUBMISSION',
        'This transfer transaction has already been applied to your wallet.',
      );
    }

    const record = this.ensureRecord(userId);
    const dailyTransferred = this.getDailyTransferredPaise(userId);
    const check = validateTransferAgainstWalletAndPolicy(
      record.wallet,
      amountPaise,
      dailyTransferred,
      this.policy,
    );
    if (!check.allowed) {
      throw new WalletServiceError(
        check.code ?? 'POLICY_VIOLATION',
        check.error ?? 'Transfer cannot be debited from wallet.',
      );
    }

    const nextAvailable = record.wallet.available_balance - amountPaise;
    if (nextAvailable < 0) {
      throw new WalletServiceError(
        'INSUFFICIENT_AVAILABLE_BALANCE',
        'Insufficient available balance. Negative balances are strictly prevented.',
      );
    }

    const nextWallet = computeReconciledWallet({
      ...record.wallet,
      available_balance: nextAvailable,
    });
    record.wallet = nextWallet;

    const activity: WalletActivity = {
      activity_id: `wact_${generateRandomToken(8)}`,
      wallet_id: nextWallet.wallet_id,
      user_id: userId,
      activity_type: 'DEMO_TRANSFER',
      direction: 'DEBIT',
      description: `Demo transfer to ${recipientName}`,
      amount: amountPaise,
      currency: 'INR',
      status: 'COMPLETED_DEMO',
      reference_id: transactionId,
      demo_label: 'DEMO TRANSACTION — NO REAL MONEY TRANSFERRED',
      created_at: new Date().toISOString(),
    };

    record.activities.unshift(activity);
    this.processedTransferTxIds.add(transactionId);
    this.notify(userId);

    return {
      wallet: { ...nextWallet },
      activity: { ...activity },
    };
  }

  debitForApprovedWithdrawal(params: {
    userId: string;
    amountPaise: number;
    bankName: string;
    maskedAccountNumber: string;
    transactionId: string;
  }): { wallet: Wallet; activity: WalletActivity } {
    const { userId, amountPaise, bankName, maskedAccountNumber, transactionId } = params;

    if (this.processedTransferTxIds.has(transactionId)) {
      throw new WalletServiceError(
        'DUPLICATE_SUBMISSION',
        'This withdrawal transaction has already been applied to your wallet.',
      );
    }

    if (!isValidPositivePaise(amountPaise)) {
      throw new WalletServiceError(
        'INVALID_AMOUNT',
        'Withdrawal amount must be a positive INR value.',
      );
    }

    const record = this.ensureRecord(userId);
    if (amountPaise > record.wallet.available_balance) {
      throw new WalletServiceError(
        'INSUFFICIENT_AVAILABLE_BALANCE',
        `Insufficient available wallet balance (${formatPaiseAsInr(record.wallet.available_balance)} available). Negative balances are strictly prevented.`,
      );
    }

    if (amountPaise > this.policy.maximum_single_transfer) {
      throw new WalletServiceError(
        'EXCEEDS_SINGLE_TRANSFER_LIMIT',
        `Withdrawal exceeds the single-transaction DEMO limit of ${formatPaiseAsInr(this.policy.maximum_single_transfer)}.`,
      );
    }

    const nextAvailable = record.wallet.available_balance - amountPaise;
    const nextWallet = computeReconciledWallet({
      ...record.wallet,
      available_balance: nextAvailable,
    });
    record.wallet = nextWallet;

    const activity: WalletActivity = {
      activity_id: `wact_${generateRandomToken(8)}`,
      wallet_id: nextWallet.wallet_id,
      user_id: userId,
      activity_type: 'DEMO_WITHDRAWAL',
      direction: 'DEBIT',
      description: `Demo withdrawal to ${bankName} (${maskedAccountNumber})`,
      amount: amountPaise,
      currency: 'INR',
      status: 'COMPLETED_DEMO',
      reference_id: transactionId,
      demo_label: 'DEMO TRANSACTION — NO REAL MONEY TRANSFERRED',
      created_at: new Date().toISOString(),
    };

    record.activities.unshift(activity);
    this.processedTransferTxIds.add(transactionId);
    this.notify(userId);

    return {
      wallet: { ...nextWallet },
      activity: { ...activity },
    };
  }

  async reserveOfflineValue(userId: string, amountPaise: number): Promise<Wallet> {
    await wait(160);
    const record = this.ensureRecord(userId);
    const check = validateOfflineReservationAgainstPolicy(
      record.wallet,
      amountPaise,
      this.policy,
    );
    if (!check.allowed) {
      throw new WalletServiceError(
        check.code ?? 'POLICY_VIOLATION',
        check.error ?? 'Unable to reserve offline value.',
      );
    }

    // Move value strictly from available_balance -> reserved_offline_balance (no double count)
    const nextWallet = computeReconciledWallet({
      ...record.wallet,
      available_balance: record.wallet.available_balance - amountPaise,
      reserved_offline_balance: record.wallet.reserved_offline_balance + amountPaise,
    });
    record.wallet = nextWallet;

    record.activities.unshift({
      activity_id: `wact_${generateRandomToken(8)}`,
      wallet_id: nextWallet.wallet_id,
      user_id: userId,
      activity_type: 'OFFLINE_RESERVATION',
      direction: 'INTERNAL',
      description: `Reserved ${formatPaiseAsInr(amountPaise)} for future offline wallet pool`,
      amount: amountPaise,
      currency: 'INR',
      status: 'COMPLETED_DEMO',
      reference_id: `DEV-OFL-${generateRandomToken(5).toUpperCase()}`,
      demo_label: 'DEMO OFFLINE PREPARATION — NO OFFLINE PROTOCOL ACTIVE',
      created_at: new Date().toISOString(),
    });

    this.notify(userId);
    return { ...nextWallet };
  }

  async releaseReservedValue(userId: string, amountPaise: number): Promise<Wallet> {
    await wait(160);
    const record = this.ensureRecord(userId);
    const check = validateOfflineReleaseAgainstPolicy(record.wallet, amountPaise);
    if (!check.allowed) {
      throw new WalletServiceError(
        check.code ?? 'POLICY_VIOLATION',
        check.error ?? 'Unable to release reserved offline value.',
      );
    }

    // Move value strictly from reserved_offline_balance -> available_balance
    const nextWallet = computeReconciledWallet({
      ...record.wallet,
      available_balance: record.wallet.available_balance + amountPaise,
      reserved_offline_balance: record.wallet.reserved_offline_balance - amountPaise,
    });
    record.wallet = nextWallet;

    record.activities.unshift({
      activity_id: `wact_${generateRandomToken(8)}`,
      wallet_id: nextWallet.wallet_id,
      user_id: userId,
      activity_type: 'OFFLINE_RELEASE',
      direction: 'INTERNAL',
      description: `Released ${formatPaiseAsInr(amountPaise)} back to available balance`,
      amount: amountPaise,
      currency: 'INR',
      status: 'COMPLETED_DEMO',
      reference_id: `DEV-REL-${generateRandomToken(5).toUpperCase()}`,
      demo_label: 'DEMO OFFLINE PREPARATION',
      created_at: new Date().toISOString(),
    });

    this.notify(userId);
    return { ...nextWallet };
  }

  async recordPendingSynchronization(
    userId: string,
    amountPaise: number,
    referenceNote = 'Offline transfer awaiting synchronization',
  ): Promise<Wallet> {
    await wait(140);
    if (!isValidPositivePaise(amountPaise)) {
      throw new WalletServiceError(
        'INVALID_AMOUNT',
        'Pending synchronization amount must be a positive integer paise value.',
      );
    }

    const record = this.ensureRecord(userId);
    if (amountPaise > record.wallet.reserved_offline_balance) {
      throw new WalletServiceError(
        'INSUFFICIENT_RESERVED_BALANCE',
        'Pending offline synchronization cannot exceed reserved offline balance.',
      );
    }

    const nextWallet = computeReconciledWallet({
      ...record.wallet,
      reserved_offline_balance: record.wallet.reserved_offline_balance - amountPaise,
      pending_sync_balance: record.wallet.pending_sync_balance + amountPaise,
    });
    record.wallet = nextWallet;

    record.activities.unshift({
      activity_id: `wact_${generateRandomToken(8)}`,
      wallet_id: nextWallet.wallet_id,
      user_id: userId,
      activity_type: 'SYNC_UPDATE',
      direction: 'INTERNAL',
      description: referenceNote,
      amount: amountPaise,
      currency: 'INR',
      status: 'PENDING_SYNC',
      reference_id: `DEV-SYNC-${generateRandomToken(5).toUpperCase()}`,
      demo_label: 'DEMO SYNC PREPARATION',
      created_at: new Date().toISOString(),
    });

    this.notify(userId);
    return { ...nextWallet };
  }

  async reconcileAfterSynchronization(
    userId: string,
    amountPaise: number,
    outcome: 'SETTLE_OUTGOING' | 'REVERT_TO_AVAILABLE',
  ): Promise<Wallet> {
    await wait(140);
    if (!isValidPositivePaise(amountPaise)) {
      throw new WalletServiceError(
        'INVALID_AMOUNT',
        'Reconciliation amount must be a positive integer paise value.',
      );
    }

    const record = this.ensureRecord(userId);
    if (amountPaise > record.wallet.pending_sync_balance) {
      throw new WalletServiceError(
        'INSUFFICIENT_PENDING_SYNC_BALANCE',
        'Reconciliation amount exceeds current pending synchronization balance.',
      );
    }

    const nextWallet = computeReconciledWallet({
      ...record.wallet,
      pending_sync_balance: record.wallet.pending_sync_balance - amountPaise,
      available_balance:
        outcome === 'REVERT_TO_AVAILABLE'
          ? record.wallet.available_balance + amountPaise
          : record.wallet.available_balance,
    });
    record.wallet = nextWallet;

    record.activities.unshift({
      activity_id: `wact_${generateRandomToken(8)}`,
      wallet_id: nextWallet.wallet_id,
      user_id: userId,
      activity_type: 'SYNC_UPDATE',
      direction: outcome === 'SETTLE_OUTGOING' ? 'DEBIT' : 'INTERNAL',
      description:
        outcome === 'SETTLE_OUTGOING'
          ? `Reconciled outgoing offline sync (${formatPaiseAsInr(amountPaise)})`
          : `Reverted pending sync (${formatPaiseAsInr(amountPaise)}) to available balance`,
      amount: amountPaise,
      currency: 'INR',
      status: 'RECONCILED_DEMO',
      reference_id: `DEV-REC-${generateRandomToken(5).toUpperCase()}`,
      demo_label: 'DEMO SYNC RECONCILIATION',
      created_at: new Date().toISOString(),
    });

    this.notify(userId);
    return { ...nextWallet };
  }
}

export const walletService: IWalletService = new DevWalletService();
