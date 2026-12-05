/**
 * VoicePay Stage 9 Demo Linked Bank Accounts & Wallet-to-Bank Service
 * -------------------------------------------------------------------
 * Supports:
 * - Linking masked fictional/demo bank accounts (last 4 digits + IFSC ONLY; never passwords or UPI PINs).
 * - Unlinking owned demo bank accounts.
 * - Executing Wallet-to-Bank DEMO withdrawals with idempotency protection and non-negative balance checks.
 *
 * Dual-mode architecture (NO silent fallback):
 * - When `isBackendApiConfigured()` is true (`VITE_API_BASE_URL` set):
 *   Calls the real Python FastAPI endpoints (`/bank-accounts`, `/bank-accounts/link-demo`,
 *   `/bank-accounts/{id}`, `/payments/wallet-to-bank`) and surfaces explicit connection errors if unreachable.
 * - When `isBackendApiConfigured()` is false (Standalone Local Preview Mode):
 *   Operates cleanly in local preview memory, synchronizing directly with `walletService`
 *   and `transactionHistoryService` so all 3 payment directions work end-to-end.
 */

import {
  DemoWithdrawalResult,
  LinkedDemoBankAccount,
} from '../../types/wallet';
import { isValidPositivePaise } from '../../utils/money';
import { isBackendApiConfigured } from '../api/apiClient';
import {
  BackendLinkedBankAccount,
  voicepayBackendApi,
} from '../api/voicepayBackendApi';
import { generateRandomToken } from '../crypto';
import {
  DEMO_TRANSACTION_DISCLAIMER,
  transactionHistoryService,
} from '../transactions/transactionHistoryService';
import { walletService } from '../wallet/walletService';

export interface LinkDemoBankInput {
  bankName: string;
  accountHolderName: string;
  accountType: 'SAVINGS' | 'CURRENT';
  accountLast4: string;
  ifscCode: string;
}

export interface WalletToBankInput {
  userId: string;
  userFullName: string;
  bankAccountId: string;
  amountPaise: number;
  idempotencyKey: string;
  note?: string;
  transactionAuthToken?: string;
}

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const LAST4_RE = /^\d{4}$/;

export const DEMO_BANK_DISCLAIMER =
  'DEMO LINKED BANK ACCOUNT — Simulated development account only. No real bank rails or credentials are stored.';

function mapBackendBankAccount(
  raw: BackendLinkedBankAccount,
  userId: string,
): LinkedDemoBankAccount {
  return {
    account_id: raw.account_id,
    user_id: userId,
    bank_name: raw.bank_name,
    account_holder_name: raw.account_holder_name,
    account_type: raw.account_type,
    masked_account_number: raw.masked_account_number,
    ifsc_code: raw.ifsc_code,
    is_demo_account: true,
    provider_adapter: raw.provider_adapter,
    disclaimer: raw.disclaimer,
    created_at: raw.created_at,
  };
}

export function validateLinkDemoBankInput(
  input: LinkDemoBankInput,
): { ok: true; cleaned: LinkDemoBankInput } | { ok: false; error: string } {
  const bankName = input.bankName.trim();
  const accountHolderName = input.accountHolderName.trim();
  const accountLast4 = input.accountLast4.trim();
  const ifscCode = input.ifscCode.trim().toUpperCase();

  if (bankName.length < 2 || bankName.length > 120) {
    return { ok: false, error: 'Bank name must be between 2 and 120 characters.' };
  }
  if (accountHolderName.length < 2 || accountHolderName.length > 120) {
    return {
      ok: false,
      error: 'Account holder name must be between 2 and 120 characters.',
    };
  }
  if (!LAST4_RE.test(accountLast4)) {
    return {
      ok: false,
      error: 'Enter only the last 4 digits of the demo bank account (never a full account number).',
    };
  }
  if (!IFSC_RE.test(ifscCode)) {
    return {
      ok: false,
      error: 'IFSC code must match format AAAA0XXXXXX (11 characters, e.g., VPAY0001042).',
    };
  }

  return {
    ok: true,
    cleaned: {
      bankName,
      accountHolderName,
      accountType: input.accountType,
      accountLast4,
      ifscCode,
    },
  };
}

class BankAccountsService {
  private readonly localAccountsByUser = new Map<string, LinkedDemoBankAccount[]>();
  private readonly localWithdrawalIdempotency = new Map<string, DemoWithdrawalResult>();

  private ensureLocalAccounts(
    userId: string,
    defaultHolderName?: string,
  ): LinkedDemoBankAccount[] {
    let list = this.localAccountsByUser.get(userId);
    if (!list) {
      // Seed one clearly labelled fictional demo bank account in standalone local preview
      const starter: LinkedDemoBankAccount = {
        account_id: `demo_bank_${generateRandomToken(6)}`,
        user_id: userId,
        bank_name: 'VoicePay Demo State Bank',
        account_holder_name: defaultHolderName?.trim() || 'VoicePay Account Holder',
        account_type: 'SAVINGS',
        masked_account_number: '•••• •••• 4821',
        ifsc_code: 'VPAY0001042',
        is_demo_account: true,
        provider_adapter: 'LocalPreviewDemoBankAdapter',
        disclaimer: DEMO_BANK_DISCLAIMER,
        created_at: new Date().toISOString(),
      };
      list = [starter];
      this.localAccountsByUser.set(userId, list);
    }
    return list;
  }

  async listAccounts(
    userId: string,
    defaultHolderName?: string,
  ): Promise<LinkedDemoBankAccount[]> {
    if (!userId) {
      throw new Error('Authentication is required to view linked demo bank accounts.');
    }

    if (isBackendApiConfigured()) {
      const res = await voicepayBackendApi.listBankAccounts();
      return res.accounts.map((item) => mapBackendBankAccount(item, userId));
    }

    return this.ensureLocalAccounts(userId, defaultHolderName).map((a) => ({ ...a }));
  }

  async linkDemoAccount(
    userId: string,
    input: LinkDemoBankInput,
  ): Promise<LinkedDemoBankAccount> {
    if (!userId) {
      throw new Error('Authentication is required to link a demo bank account.');
    }

    const validation = validateLinkDemoBankInput(input);
    if (!validation.ok) {
      throw new Error(validation.error);
    }
    const { cleaned } = validation;

    if (isBackendApiConfigured()) {
      const created = await voicepayBackendApi.linkDemoBankAccount({
        bank_name: cleaned.bankName,
        account_holder_name: cleaned.accountHolderName,
        account_type: cleaned.accountType,
        account_last4: cleaned.accountLast4,
        ifsc_code: cleaned.ifscCode,
      });
      return mapBackendBankAccount(created, userId);
    }

    const accounts = this.ensureLocalAccounts(userId, cleaned.accountHolderName);
    if (accounts.length >= 5) {
      throw new Error('Maximum of 5 demo linked bank accounts reached.');
    }

    const created: LinkedDemoBankAccount = {
      account_id: `demo_bank_${generateRandomToken(6)}`,
      user_id: userId,
      bank_name: cleaned.bankName,
      account_holder_name: cleaned.accountHolderName,
      account_type: cleaned.accountType,
      masked_account_number: `•••• •••• ${cleaned.accountLast4}`,
      ifsc_code: cleaned.ifscCode,
      is_demo_account: true,
      provider_adapter: 'LocalPreviewDemoBankAdapter',
      disclaimer: DEMO_BANK_DISCLAIMER,
      created_at: new Date().toISOString(),
    };

    accounts.unshift(created);
    return { ...created };
  }

  async unlinkAccount(userId: string, accountId: string): Promise<void> {
    if (!userId) {
      throw new Error('Authentication is required to remove a demo bank account.');
    }

    if (isBackendApiConfigured()) {
      await voicepayBackendApi.unlinkBankAccount(accountId);
      return;
    }

    const accounts = this.ensureLocalAccounts(userId);
    const idx = accounts.findIndex(
      (a) => a.account_id === accountId && a.user_id === userId,
    );
    if (idx === -1) {
      throw new Error('Linked demo bank account not found.');
    }
    accounts.splice(idx, 1);
  }

  async executeWalletToBankWithdrawal(
    input: WalletToBankInput,
  ): Promise<DemoWithdrawalResult> {
    const cleanKey = input.idempotencyKey.trim();
    if (cleanKey.length < 8) {
      throw new Error('Invalid idempotency key for withdrawal protection.');
    }
    if (!isValidPositivePaise(input.amountPaise)) {
      throw new Error('Withdrawal amount must be a positive INR value.');
    }

    if (isBackendApiConfigured()) {
      const accounts = await this.listAccounts(input.userId, input.userFullName);
      const bank = accounts.find((a) => a.account_id === input.bankAccountId);
      if (!bank) {
        throw new Error('Selected linked demo bank account was not found.');
      }

      const res = await voicepayBackendApi.walletToBank({
        bank_account_id: input.bankAccountId,
        amount_paise: input.amountPaise,
        idempotency_key: cleanKey,
        note: input.note?.trim() || undefined,
        transaction_auth_token: input.transactionAuthToken,
      });

      const currentWallet = walletService.getWalletSnapshot(input.userId);
      const syncedWallet = {
        ...currentWallet,
        available_balance: res.updated_available_balance_paise,
        total_wallet_value: res.updated_total_balance_paise,
      };

      return {
        wallet: syncedWallet,
        activity: {
          activity_id: `wact_${res.transaction.transaction_id}`,
          wallet_id: syncedWallet.wallet_id,
          user_id: input.userId,
          activity_type: 'DEMO_WITHDRAWAL',
          direction: 'DEBIT',
          description: `Demo withdrawal to ${bank.bank_name} (${bank.masked_account_number})`,
          amount: res.transaction.amount_paise,
          currency: 'INR',
          status: 'COMPLETED_DEMO',
          reference_id: res.transaction.transaction_id,
          demo_label: DEMO_TRANSACTION_DISCLAIMER,
          created_at: res.transaction.created_at,
        },
        transactionId: res.transaction.transaction_id,
        idempotentReplay: res.idempotent_replay,
        destinationBank: bank,
        demoNotice: DEMO_TRANSACTION_DISCLAIMER,
      };
    }

    // Standalone Local Preview Mode: enforce idempotency, ownership, non-negative balance & history record
    const scopedKey = `${input.userId}:${cleanKey}`;
    const existing = this.localWithdrawalIdempotency.get(scopedKey);
    if (existing) {
      return {
        ...existing,
        idempotentReplay: true,
      };
    }

    const accounts = this.ensureLocalAccounts(input.userId, input.userFullName);
    const bank = accounts.find(
      (a) => a.account_id === input.bankAccountId && a.user_id === input.userId,
    );
    if (!bank) {
      throw new Error('Selected linked demo bank account does not belong to your account.');
    }

    const transactionId = `VPAY-W2B-${generateRandomToken(5).toUpperCase()}`;
    const { wallet, activity } = walletService.debitForApprovedWithdrawal({
      userId: input.userId,
      amountPaise: input.amountPaise,
      bankName: bank.bank_name,
      maskedAccountNumber: bank.masked_account_number,
      transactionId,
    });

    transactionHistoryService.recordTransaction({
      transaction_id: transactionId,
      reference_id: transactionId,
      intent_id: null,
      transaction_type: 'WALLET_TO_BANK',
      amount_paise: input.amountPaise,
      fee_paise: 0,
      currency: 'INR',
      status: 'SUCCESSFUL',
      payment_mode: 'ONLINE',
      online_stage: 'COMPLETED',
      offline_stage: null,
      sender_user_id: input.userId,
      sender_name: input.userFullName || 'VoicePay Account Holder',
      sender_mobile_masked: null,
      receiver_user_id: null,
      receiver_name: `${bank.bank_name} (${bank.masked_account_number})`,
      receiver_mobile_masked: bank.masked_account_number,
      receiver_contact_id: null,
      source_account: {
        kind: 'WALLET',
        label: 'VoicePay DEMO Wallet',
        walletId: wallet.wallet_id,
        maskedAccountNumber: null,
      },
      destination_account: {
        kind: 'BANK_ACCOUNT',
        label: `${bank.bank_name} · ${bank.account_type}`,
        walletId: null,
        maskedAccountNumber: bank.masked_account_number,
      },
      note: input.note?.trim() || `Demo withdrawal to ${bank.bank_name}`,
      created_at: activity.created_at,
      updated_at: activity.created_at,
      is_demo_transaction: true,
      demo_label: DEMO_TRANSACTION_DISCLAIMER,
      blockchain_details: null,
    });

    const result: DemoWithdrawalResult = {
      wallet,
      activity,
      transactionId,
      idempotentReplay: false,
      destinationBank: { ...bank },
      demoNotice: DEMO_TRANSACTION_DISCLAIMER,
    };

    this.localWithdrawalIdempotency.set(scopedKey, result);
    return result;
  }
}

export const bankAccountsService = new BankAccountsService();
