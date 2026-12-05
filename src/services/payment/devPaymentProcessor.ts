import {
  DemoTransactionRecord,
  PaymentApprovalRecord,
  PaymentAuthProof,
  PaymentFailureResult,
  PaymentMode,
} from '../../types/payment';
import { PreparedPaymentIntent } from '../../types/voice';
import { rupeesToPaise } from '../../utils/money';
import { generateRandomToken } from '../crypto';
import {
  WalletServiceError,
  walletService,
} from '../wallet/walletService';
import {
  getCurrentPaymentMode,
  validatePaymentBeforeProcessing,
} from './paymentValidator';
import {
  DEMO_TRANSACTION_DISCLAIMER,
  transactionHistoryService,
} from '../transactions/transactionHistoryService';

/**
 * STAGE 4 ISOLATED DEVELOPMENT PAYMENT PROCESSOR
 * ----------------------------------------------
 * - Simulates a demo payment WITHOUT moving real money.
 * - Accepts ONLY validated, explicitly approved, and authenticated intents.
 * - Enforces idempotency via in-flight lock + processed-intent registry.
 * - Replaceable with a regulated payment provider + FastAPI backend in later stages.
 */

export interface ProcessPaymentRequest {
  intent: PreparedPaymentIntent;
  senderUserId?: string | null;
  senderName?: string | null;
  senderMobileMasked?: string | null;
  note: string;
  isUserAuthenticated: boolean;
  walletBalanceInr: number | null;
  approval: PaymentApprovalRecord | null;
  authProof: PaymentAuthProof | null;
  paymentMode?: PaymentMode;
}

export type ProcessPaymentResponse =
  | { ok: true; transaction: DemoTransactionRecord }
  | { ok: false; failure: PaymentFailureResult };

export interface IPaymentProcessor {
  readonly processorName: string;
  readonly isDemoMode: boolean;
  isIntentProcessed(intentId: string): boolean;
  processPayment(request: ProcessPaymentRequest): Promise<ProcessPaymentResponse>;
  getDemoTransactions(): DemoTransactionRecord[];
}

const SIMULATED_PROCESS_DELAY_MS = 520;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

function buildFailure(
  reason: PaymentFailureResult['reason'],
  title: string,
  message: string,
  intentId: string | null,
): PaymentFailureResult {
  return {
    reason,
    title,
    message,
    intentId,
    failedAt: new Date().toISOString(),
  };
}

export class DevPaymentProcessor implements IPaymentProcessor {
  readonly processorName = 'Stage 4 Development Payment Processor (Demo Only)';
  readonly isDemoMode = true;

  private readonly processedIntents = new Map<string, DemoTransactionRecord>();
  private readonly inFlightIntentIds = new Set<string>();

  isIntentProcessed(intentId: string): boolean {
    return this.processedIntents.has(intentId);
  }

  getDemoTransactions(): DemoTransactionRecord[] {
    return Array.from(this.processedIntents.values());
  }

  async processPayment(request: ProcessPaymentRequest): Promise<ProcessPaymentResponse> {
    const intentId = request.intent?.intent_id ?? null;

    // 1. Immediate synchronous in-flight duplicate lock (prevents double-tap / concurrent submit)
    if (intentId && this.inFlightIntentIds.has(intentId)) {
      return {
        ok: false,
        failure: buildFailure(
          'DUPLICATE_SUBMISSION',
          'Duplicate submission blocked',
          'This payment is already being processed. Duplicate execution was prevented.',
          intentId,
        ),
      };
    }

    // 2. Synchronous idempotency check against already completed intents
    if (intentId && this.processedIntents.has(intentId)) {
      return {
        ok: false,
        failure: buildFailure(
          'DUPLICATE_SUBMISSION',
          'Payment already processed',
          'This payment intent was already completed and cannot be reused.',
          intentId,
        ),
      };
    }

    // 3. Full pre-processing validation gate
    const validation = validatePaymentBeforeProcessing(
      {
        intent: request.intent,
        note: request.note,
        isUserAuthenticated: request.isUserAuthenticated,
        walletBalanceInr: request.walletBalanceInr,
        approval: request.approval,
        authProof: request.authProof,
      },
      (id) => this.processedIntents.has(id),
    );

    if (!validation.valid) {
      const reason = validation.reason ?? 'INVALID_INTENT';
      const titleMap: Record<PaymentFailureResult['reason'], string> = {
        INSUFFICIENT_BALANCE: 'Insufficient balance',
        AUTH_FAILED: 'Authentication required',
        CANCELLED: 'Payment cancelled',
        DUPLICATE_SUBMISSION: 'Duplicate submission blocked',
        INVALID_INTENT: 'Invalid payment intent',
        PROCESSING_FAILURE: 'Payment processing failed',
      };

      return {
        ok: false,
        failure: buildFailure(
          reason,
          titleMap[reason],
          validation.error ?? 'Payment validation failed.',
          intentId,
        ),
      };
    }

    // Acquire in-flight lock for this intent ID
    this.inFlightIntentIds.add(request.intent.intent_id);

    try {
      await delay(SIMULATED_PROCESS_DELAY_MS);

      // Re-verify idempotency after async boundary
      if (this.processedIntents.has(request.intent.intent_id)) {
        return {
          ok: false,
          failure: buildFailure(
            'DUPLICATE_SUBMISSION',
            'Duplicate submission blocked',
            'This payment intent has already been processed.',
            request.intent.intent_id,
          ),
        };
      }

      const transactionId = `DEMO-TXN-${generateRandomToken(5).toUpperCase()}`;
      const resolvedMode = request.paymentMode ?? getCurrentPaymentMode();
      const cleanedNote = request.note.trim() ? request.note.trim() : null;
      const amountPaise = rupeesToPaise(request.intent.amount);

      // Deduct from DEMO wallet strictly AFTER explicit approval & authentication succeed
      // (skipped only when walletBalanceInr is explicitly null in isolated pre-Stage-6 tests)
      let senderWalletId: string | null = null;
      if (request.senderUserId && request.walletBalanceInr !== null) {
        try {
          const debitResult = walletService.debitForApprovedTransfer({
            userId: request.senderUserId,
            amountPaise,
            recipientName: request.intent.recipient_name,
            transactionId,
          });
          senderWalletId = debitResult.wallet.wallet_id;
        } catch (walletErr) {
          if (walletErr instanceof WalletServiceError) {
            const isBalanceIssue =
              walletErr.code === 'INSUFFICIENT_AVAILABLE_BALANCE';
            const nowIso = new Date().toISOString();
            transactionHistoryService.recordTransaction({
              transaction_id: `DEMO-FAIL-${generateRandomToken(5).toUpperCase()}`,
              reference_id: request.intent.intent_id,
              intent_id: request.intent.intent_id,
              transaction_type: 'WALLET_TO_WALLET',
              amount_paise: amountPaise,
              fee_paise: null,
              currency: 'INR',
              status: 'FAILED',
              payment_mode: resolvedMode,
              online_stage: resolvedMode === 'ONLINE' ? 'FAILED' : null,
              offline_stage: resolvedMode === 'OFFLINE' ? 'CONFLICT_DETECTED' : null,
              sender_user_id: request.senderUserId,
              sender_name: request.senderName?.trim() || 'VoicePay Account Holder',
              sender_mobile_masked: request.senderMobileMasked ?? null,
              receiver_user_id: request.intent.recipient_id,
              receiver_name: request.intent.recipient_name,
              receiver_mobile_masked: request.intent.recipient_mobile_masked,
              receiver_contact_id: request.intent.recipient_id,
              source_account: {
                kind: 'WALLET',
                label: 'VoicePay DEMO Wallet',
                walletId: null,
                maskedAccountNumber: null,
              },
              destination_account: {
                kind: 'WALLET',
                label: `${request.intent.recipient_name}'s VoicePay Wallet (DEMO)`,
                walletId: null,
                maskedAccountNumber: null,
              },
              note: cleanedNote,
              created_at: nowIso,
              updated_at: nowIso,
              is_demo_transaction: true,
              demo_label: DEMO_TRANSACTION_DISCLAIMER,
              blockchain_details: null,
            });
            return {
              ok: false,
              failure: buildFailure(
                isBalanceIssue ? 'INSUFFICIENT_BALANCE' : 'INVALID_INTENT',
                isBalanceIssue ? 'Insufficient balance' : 'Wallet policy limit exceeded',
                walletErr.message,
                request.intent.intent_id,
              ),
            };
          }
          throw walletErr;
        }
      }

      const transaction: DemoTransactionRecord = {
        transactionId,
        intentId: request.intent.intent_id,
        senderUserId: request.senderUserId ?? null,
        recipientId: request.intent.recipient_id,
        recipientName: request.intent.recipient_name,
        recipientMobileMasked: request.intent.recipient_mobile_masked,
        amount: request.intent.amount,
        currency: 'INR',
        note: cleanedNote,
        paymentMode: resolvedMode,
        status: 'DEMO_SUCCESS',
        demoLabel: 'DEMO TRANSACTION — NO REAL MONEY TRANSFERRED',
        authMethodsUsed: request.authProof ? [...request.authProof.methodsCompleted] : [],
        createdAt: new Date().toISOString(),
      };

      this.processedIntents.set(request.intent.intent_id, transaction);

      if (request.senderUserId) {
        transactionHistoryService.recordTransaction({
          transaction_id: transaction.transactionId,
          reference_id: transaction.intentId,
          intent_id: transaction.intentId,
          transaction_type: 'WALLET_TO_WALLET',
          amount_paise: amountPaise,
          fee_paise: null,
          currency: 'INR',
          status: 'SUCCESSFUL',
          payment_mode: transaction.paymentMode,
          online_stage: transaction.paymentMode === 'ONLINE' ? 'COMPLETED' : null,
          offline_stage:
            transaction.paymentMode === 'OFFLINE' ? 'AWAITING_SYNCHRONIZATION' : null,
          sender_user_id: request.senderUserId,
          sender_name: request.senderName?.trim() || 'VoicePay Account Holder',
          sender_mobile_masked: request.senderMobileMasked ?? null,
          receiver_user_id: transaction.recipientId,
          receiver_name: transaction.recipientName,
          receiver_mobile_masked: transaction.recipientMobileMasked,
          receiver_contact_id: transaction.recipientId,
          source_account: {
            kind: 'WALLET',
            label: 'VoicePay DEMO Wallet',
            walletId: senderWalletId,
            maskedAccountNumber: null,
          },
          destination_account: {
            kind: 'WALLET',
            label: `${transaction.recipientName}'s VoicePay Wallet (DEMO)`,
            walletId: null,
            maskedAccountNumber: null,
          },
          note: transaction.note,
          created_at: transaction.createdAt,
          updated_at: transaction.createdAt,
          is_demo_transaction: true,
          demo_label: DEMO_TRANSACTION_DISCLAIMER,
          blockchain_details: null,
        });
      }

      return {
        ok: true,
        transaction,
      };
    } catch {
      if (request.senderUserId && request.intent && request.intent.amount > 0) {
        const nowIso = new Date().toISOString();
        const resolvedMode = request.paymentMode ?? getCurrentPaymentMode();
        transactionHistoryService.recordTransaction({
          transaction_id: `DEMO-FAIL-${generateRandomToken(5).toUpperCase()}`,
          reference_id: request.intent.intent_id,
          intent_id: request.intent.intent_id,
          transaction_type: 'WALLET_TO_WALLET',
          amount_paise: rupeesToPaise(request.intent.amount),
          fee_paise: null,
          currency: 'INR',
          status: 'FAILED',
          payment_mode: resolvedMode,
          online_stage: resolvedMode === 'ONLINE' ? 'FAILED' : null,
          offline_stage: resolvedMode === 'OFFLINE' ? 'CONFLICT_DETECTED' : null,
          sender_user_id: request.senderUserId,
          sender_name: request.senderName?.trim() || 'VoicePay Account Holder',
          sender_mobile_masked: request.senderMobileMasked ?? null,
          receiver_user_id: request.intent.recipient_id,
          receiver_name: request.intent.recipient_name,
          receiver_mobile_masked: request.intent.recipient_mobile_masked,
          receiver_contact_id: request.intent.recipient_id,
          source_account: {
            kind: 'WALLET',
            label: 'VoicePay DEMO Wallet',
            walletId: null,
            maskedAccountNumber: null,
          },
          destination_account: {
            kind: 'WALLET',
            label: `${request.intent.recipient_name}'s VoicePay Wallet (DEMO)`,
            walletId: null,
            maskedAccountNumber: null,
          },
          note: request.note.trim() ? request.note.trim() : null,
          created_at: nowIso,
          updated_at: nowIso,
          is_demo_transaction: true,
          demo_label: DEMO_TRANSACTION_DISCLAIMER,
          blockchain_details: null,
        });
      }
      return {
        ok: false,
        failure: buildFailure(
          'PROCESSING_FAILURE',
          'Processing error',
          'An unexpected error occurred during development processing. No funds were moved.',
          request.intent.intent_id,
        ),
      };
    } finally {
      this.inFlightIntentIds.delete(request.intent.intent_id);
    }
  }
}

export const paymentProcessor: IPaymentProcessor = new DevPaymentProcessor();
