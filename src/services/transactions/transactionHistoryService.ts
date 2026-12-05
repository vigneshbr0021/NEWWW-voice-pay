import {
  DatePresetFilter,
  DetailedTransactionReceipt,
  OfflineLifecycleStage,
  OnlineLifecycleStage,
  TransactionDirection,
  TransactionHistoryQuery,
  TransactionHistoryResponse,
  TransactionHistorySummary,
  TransactionRecord,
  TransactionStatus,
  TransactionType,
  UserScopedTransactionView,
} from '../../types/transaction';
import {
  formatPaiseAsInr,
  isValidNonNegativePaise,
  isValidPositivePaise,
} from '../../utils/money';
import { ApiClientError, isBackendApiConfigured } from '../api/apiClient';
import { BackendTransaction, voicepayBackendApi } from '../api/voicepayBackendApi';

/**
 * STAGE 7 CENTRALIZED TRANSACTION HISTORY, RECEIPT & TRACKING SERVICE
 * -------------------------------------------------------------------
 * - Scopes every query strictly to the authenticated user's own account.
 * - Uses exact integer paise for all summary calculations (zero float arithmetic).
 * - Never fabricates sample transactions, bank references, or blockchain confirmations.
 * - Masks bank account numbers strictly (full numbers are never stored or returned).
 *
 * Planned Python FastAPI endpoints (NOT yet connected in Stage 7):
 * - GET /payments/history
 * - GET /payments/{transaction_id}
 * - GET /payments/{transaction_id}/receipt
 */
export const TRANSACTION_API_ENDPOINTS = {
  history: 'GET /payments/history',
  details: 'GET /payments/{transaction_id}',
  receipt: 'GET /payments/{transaction_id}/receipt',
  plannedBackend: 'Python FastAPI + Pydantic (not yet connected in Stage 7)',
} as const;

export const DEMO_TRANSACTION_DISCLAIMER =
  'DEMO TRANSACTION — NO REAL MONEY TRANSFERRED' as const;

export function maskBankAccountNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 0) return null;
  if (digits.length <= 4) {
    return `•••• ${digits}`;
  }
  return `•••• ${digits.slice(-4)}`;
}

export function formatTransactionTypeLabel(type: TransactionType): string {
  switch (type) {
    case 'BANK_TO_WALLET':
      return 'Bank to Wallet';
    case 'WALLET_TO_WALLET':
      return 'Wallet to Wallet';
    case 'WALLET_TO_BANK':
      return 'Wallet to Bank';
  }
}

export function formatTransactionStatusLabel(status: TransactionStatus): string {
  switch (status) {
    case 'INITIATED':
      return 'Initiated';
    case 'PENDING':
      return 'Pending';
    case 'PROCESSING':
      return 'Processing';
    case 'SUCCESSFUL':
      return 'Successful';
    case 'FAILED':
      return 'Failed';
    case 'CANCELLED':
      return 'Cancelled';
    case 'REVERSED':
      return 'Reversed';
  }
}

export function formatOnlineStageLabel(stage: OnlineLifecycleStage): string {
  switch (stage) {
    case 'CREATED_ONLINE':
      return 'Created online';
    case 'PROCESSING':
      return 'Processing online';
    case 'COMPLETED':
      return 'Completed online (DEMO)';
    case 'FAILED':
      return 'Failed online';
  }
}

export function formatOfflineStageLabel(stage: OfflineLifecycleStage): string {
  switch (stage) {
    case 'CREATED_OFFLINE':
      return 'Created offline';
    case 'LOCALLY_VERIFIED':
      return 'Locally verified (not blockchain confirmed)';
    case 'AWAITING_SYNCHRONIZATION':
      return 'Awaiting synchronization';
    case 'SYNCHRONIZING':
      return 'Synchronizing';
    case 'SUBMITTED_FOR_VALIDATION':
      return 'Submitted for validation';
    case 'BLOCKCHAIN_ANCHORING_PENDING':
      return 'Blockchain anchoring pending';
    case 'ANCHORED':
      return 'Anchored (confirmed)';
    case 'CONFLICT_DETECTED':
      return 'Conflict detected';
  }
}

export function formatLifecycleStageLabel(record: TransactionRecord): string {
  if (record.payment_mode === 'OFFLINE') {
    return record.offline_stage
      ? formatOfflineStageLabel(record.offline_stage)
      : 'Created offline';
  }
  return record.online_stage
    ? formatOnlineStageLabel(record.online_stage)
    : formatTransactionStatusLabel(record.status);
}

/**
 * Determines whether a transaction belongs to `viewerUserId` and classifies its
 * direction strictly:
 * - BANK_TO_WALLET -> INCOMING (only for receiver_user_id)
 * - WALLET_TO_BANK -> OUTGOING (only for sender_user_id)
 * - WALLET_TO_WALLET -> OUTGOING if viewer is sender; INCOMING if viewer is receiver.
 * Never returns both directions for the same user.
 */
export function classifyDirectionForUser(
  record: TransactionRecord,
  viewerUserId: string,
): TransactionDirection | null {
  if (!viewerUserId) return null;

  if (record.transaction_type === 'BANK_TO_WALLET') {
    return record.receiver_user_id === viewerUserId ? 'INCOMING' : null;
  }

  if (record.transaction_type === 'WALLET_TO_BANK') {
    return record.sender_user_id === viewerUserId ? 'OUTGOING' : null;
  }

  // WALLET_TO_WALLET: sender sees OUTGOING, receiver sees INCOMING (never both)
  if (record.sender_user_id === viewerUserId) {
    return 'OUTGOING';
  }
  if (record.receiver_user_id === viewerUserId) {
    return 'INCOMING';
  }

  return null;
}

export function buildTransactionDescription(
  record: TransactionRecord,
  direction: TransactionDirection,
): string {
  if (record.transaction_type === 'BANK_TO_WALLET') {
    return 'Money added from bank account.';
  }
  if (record.transaction_type === 'WALLET_TO_BANK') {
    return 'Money withdrawn to bank account.';
  }
  if (direction === 'OUTGOING') {
    return `Money sent to ${record.receiver_name}`;
  }
  return `Money received from ${record.sender_name}`;
}

export function projectTransactionForUser(
  record: TransactionRecord,
  viewerUserId: string,
): UserScopedTransactionView | null {
  const direction = classifyDirectionForUser(record, viewerUserId);
  if (!direction) return null;

  const isOutgoing = direction === 'OUTGOING';
  const counterpartyName =
    record.transaction_type === 'BANK_TO_WALLET'
      ? record.source_account.label
      : record.transaction_type === 'WALLET_TO_BANK'
        ? record.destination_account.label
        : isOutgoing
          ? record.receiver_name
          : record.sender_name;

  const counterpartyMobileMasked =
    record.transaction_type === 'WALLET_TO_WALLET'
      ? isOutgoing
        ? record.receiver_mobile_masked
        : record.sender_mobile_masked
      : null;

  return {
    record: { ...record },
    direction,
    description: buildTransactionDescription(record, direction),
    counterparty_name: counterpartyName,
    counterparty_mobile_masked: counterpartyMobileMasked,
  };
}

function parseLocalYyyyMmDd(dateStr: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, month, day, 0, 0, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

export interface DateBoundsResult {
  startMs: number | null;
  endMs: number | null;
  error: string | null;
}

/**
 * Resolves local-timezone calendar bounds for preset & custom date filters.
 */
export function resolveDateFilterBounds(
  preset: DatePresetFilter = 'ALL',
  customStart?: string,
  customEnd?: string,
  now: Date = new Date(),
): DateBoundsResult {
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
  const endOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999,
  );

  switch (preset) {
    case 'ALL':
      return { startMs: null, endMs: null, error: null };

    case 'TODAY':
      return {
        startMs: startOfToday.getTime(),
        endMs: endOfToday.getTime(),
        error: null,
      };

    case 'YESTERDAY': {
      const start = new Date(startOfToday);
      start.setDate(start.getDate() - 1);
      const end = new Date(
        start.getFullYear(),
        start.getMonth(),
        start.getDate(),
        23,
        59,
        59,
        999,
      );
      return { startMs: start.getTime(), endMs: end.getTime(), error: null };
    }

    case 'LAST_7_DAYS': {
      const start = new Date(startOfToday);
      start.setDate(start.getDate() - 6);
      return {
        startMs: start.getTime(),
        endMs: endOfToday.getTime(),
        error: null,
      };
    }

    case 'LAST_30_DAYS': {
      const start = new Date(startOfToday);
      start.setDate(start.getDate() - 29);
      return {
        startMs: start.getTime(),
        endMs: endOfToday.getTime(),
        error: null,
      };
    }

    case 'THIS_MONTH': {
      const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      return {
        startMs: start.getTime(),
        endMs: endOfToday.getTime(),
        error: null,
      };
    }

    case 'PREVIOUS_MONTH': {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
      const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
      return { startMs: start.getTime(), endMs: end.getTime(), error: null };
    }

    case 'CUSTOM': {
      const hasStart = Boolean(customStart?.trim());
      const hasEnd = Boolean(customEnd?.trim());
      if (!hasStart && !hasEnd) {
        return { startMs: null, endMs: null, error: null };
      }

      const parsedStart = hasStart ? parseLocalYyyyMmDd(customStart!) : null;
      const parsedEnd = hasEnd ? parseLocalYyyyMmDd(customEnd!) : null;

      if (hasStart && !parsedStart) {
        return {
          startMs: null,
          endMs: null,
          error: 'Invalid start date. Use YYYY-MM-DD format.',
        };
      }
      if (hasEnd && !parsedEnd) {
        return {
          startMs: null,
          endMs: null,
          error: 'Invalid end date. Use YYYY-MM-DD format.',
        };
      }

      const startMs = parsedStart ? parsedStart.getTime() : null;
      const endMs = parsedEnd
        ? new Date(
            parsedEnd.getFullYear(),
            parsedEnd.getMonth(),
            parsedEnd.getDate(),
            23,
            59,
            59,
            999,
          ).getTime()
        : null;

      if (startMs !== null && endMs !== null && startMs > endMs) {
        return {
          startMs: null,
          endMs: null,
          error: 'Start date cannot be later than end date.',
        };
      }

      return { startMs, endMs, error: null };
    }
  }
}

export function matchesTransactionSearch(
  view: UserScopedTransactionView,
  rawQuery: string,
): boolean {
  const normalized = rawQuery.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!normalized) return true;

  const { record } = view;
  const haystacks: string[] = [
    record.transaction_id,
    record.reference_id ?? '',
    record.sender_name,
    record.receiver_name,
    view.description,
    record.note ?? '',
  ];

  if (haystacks.some((field) => field.toLowerCase().includes(normalized))) {
    return true;
  }

  // Privacy-restricted mobile matching: match only visible masked digits (e.g. last 4)
  const queryDigits = normalized.replace(/\D/g, '');
  if (queryDigits.length >= 3 && !/[a-z]/i.test(normalized)) {
    const visibleSenderDigits = (record.sender_mobile_masked ?? '').replace(/\D/g, '');
    const visibleReceiverDigits = (record.receiver_mobile_masked ?? '').replace(/\D/g, '');
    if (
      (visibleSenderDigits && visibleSenderDigits.includes(queryDigits)) ||
      (visibleReceiverDigits && visibleReceiverDigits.includes(queryDigits))
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Computes exact integer-paise summary totals strictly from the provided records.
 * Excludes FAILED, CANCELLED, REVERSED, INITIATED, PENDING, and PROCESSING transactions
 * from successful incoming/outgoing amount totals.
 */
export function calculateTransactionSummary(
  views: readonly UserScopedTransactionView[],
): TransactionHistorySummary {
  let totalIncomingPaise = 0;
  let totalOutgoingPaise = 0;
  let successfulCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;
  let reversedCount = 0;

  for (const view of views) {
    const { status, amount_paise } = view.record;

    if (status === 'SUCCESSFUL') {
      successfulCount += 1;
      if (isValidNonNegativePaise(amount_paise)) {
        if (view.direction === 'INCOMING') {
          totalIncomingPaise += amount_paise;
        } else {
          totalOutgoingPaise += amount_paise;
        }
      }
    } else if (
      status === 'INITIATED' ||
      status === 'PENDING' ||
      status === 'PROCESSING'
    ) {
      pendingCount += 1;
    } else if (status === 'FAILED') {
      failedCount += 1;
    } else if (status === 'CANCELLED') {
      cancelledCount += 1;
    } else if (status === 'REVERSED') {
      reversedCount += 1;
    }
  }

  return {
    total_count: views.length,
    total_incoming_paise: totalIncomingPaise,
    total_outgoing_paise: totalOutgoingPaise,
    successful_count: successfulCount,
    pending_count: pendingCount,
    failed_count: failedCount,
    cancelled_count: cancelledCount,
    reversed_count: reversedCount,
  };
}

function formatAccountSummary(account: TransactionRecord['source_account']): string {
  if (account.kind === 'BANK_ACCOUNT') {
    return account.maskedAccountNumber
      ? `${account.label} (${account.maskedAccountNumber})`
      : account.label;
  }
  return account.walletId ? `${account.label} (${account.walletId})` : account.label;
}

export function buildDetailedReceipt(
  view: UserScopedTransactionView,
): DetailedTransactionReceipt {
  const { record } = view;
  const formattedLocalDateTime = new Date(record.created_at).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
  const suffix = record.transaction_id.replace(/^(?:DEMO-TXN-|DEV-RCH-|DEV-WDL-)/, '');

  return {
    receipt_number: `VP-RCPT-${suffix}`,
    transaction_id: record.transaction_id,
    reference_id: record.reference_id,
    transaction_type: record.transaction_type,
    transaction_type_label: formatTransactionTypeLabel(record.transaction_type),
    description: view.description,
    direction: view.direction,
    status: record.status,
    status_label: formatTransactionStatusLabel(record.status),
    amount_paise: record.amount_paise,
    formatted_amount: formatPaiseAsInr(record.amount_paise),
    fee_paise: record.fee_paise,
    formatted_fee:
      record.fee_paise !== null ? formatPaiseAsInr(record.fee_paise) : null,
    currency: record.currency,
    sender_name: record.sender_name,
    sender_mobile_masked: record.sender_mobile_masked,
    receiver_name: record.receiver_name,
    receiver_mobile_masked: record.receiver_mobile_masked,
    source_account_summary: formatAccountSummary(record.source_account),
    destination_account_summary: formatAccountSummary(record.destination_account),
    payment_mode: record.payment_mode,
    lifecycle_stage_label: formatLifecycleStageLabel(record),
    note: record.note,
    created_at_iso: record.created_at,
    formatted_local_datetime: formattedLocalDateTime,
    demo_disclaimer: DEMO_TRANSACTION_DISCLAIMER,
    is_demo_transaction: true,
    blockchain_details: record.blockchain_details,
  };
}

export function formatDetailedReceiptPlainText(
  receipt: DetailedTransactionReceipt,
): string {
  const lines: string[] = [
    'VOICEPAY — TRANSACTION RECEIPT',
    '================================================',
    receipt.demo_disclaimer,
    '------------------------------------------------',
    `Receipt No.:         ${receipt.receipt_number}`,
    `Status:              ${receipt.status_label}`,
    `Description:         ${receipt.description}`,
    `Amount:              ${receipt.formatted_amount} (${receipt.currency})`,
    `Transaction Type:    ${receipt.transaction_type_label}`,
    `Direction:           ${receipt.direction}`,
    `Sender:              ${receipt.sender_name}${
      receipt.sender_mobile_masked ? ` (${receipt.sender_mobile_masked})` : ''
    }`,
    `Receiver:            ${receipt.receiver_name}${
      receipt.receiver_mobile_masked ? ` (${receipt.receiver_mobile_masked})` : ''
    }`,
    `Source Account:      ${receipt.source_account_summary}`,
    `Destination Account: ${receipt.destination_account_summary}`,
    `Transaction ID:      ${receipt.transaction_id}`,
  ];

  if (receipt.reference_id) {
    lines.push(`Dev Reference ID:    ${receipt.reference_id}`);
  }
  lines.push(`Date & Time:         ${receipt.formatted_local_datetime}`);
  lines.push(`Payment Mode:        ${receipt.payment_mode}`);
  lines.push(`Tracking Stage:      ${receipt.lifecycle_stage_label}`);
  if (receipt.formatted_fee !== null) {
    lines.push(`Applicable Fees:     ${receipt.formatted_fee}`);
  }
  if (receipt.note) {
    lines.push(`Note:                ${receipt.note}`);
  }
  if (receipt.blockchain_details) {
    lines.push(`Blockchain Network:  ${receipt.blockchain_details.networkName}`);
    lines.push(`Blockchain Tx Hash:  ${receipt.blockchain_details.transactionHash}`);
    lines.push(`Block Number:        ${receipt.blockchain_details.blockNumber}`);
    lines.push(`Confirmations:       ${receipt.blockchain_details.confirmationCount}`);
  } else {
    lines.push('Blockchain Record:   Not anchored (no blockchain transaction)');
  }
  lines.push('================================================');
  lines.push('Private credentials, passwords, and full bank numbers are excluded.');
  return lines.join('\n');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Generates a clean, self-contained printable HTML receipt file for browser download.
 * All dynamic fields are strictly HTML-escaped and contain zero private credentials.
 */
export function buildPrintableReceiptHtml(
  receipt: DetailedTransactionReceipt,
): string {
  const rows: Array<[string, string]> = [
    ['Status', receipt.status_label],
    ['Description', receipt.description],
    ['Transaction Type', receipt.transaction_type_label],
    ['Amount', `${receipt.formatted_amount} (${receipt.currency})`],
    [
      'Sender',
      `${receipt.sender_name}${
        receipt.sender_mobile_masked ? ` · ${receipt.sender_mobile_masked}` : ''
      }`,
    ],
    [
      'Receiver',
      `${receipt.receiver_name}${
        receipt.receiver_mobile_masked ? ` · ${receipt.receiver_mobile_masked}` : ''
      }`,
    ],
    ['Source Account', receipt.source_account_summary],
    ['Destination Account', receipt.destination_account_summary],
    ['Transaction ID', receipt.transaction_id],
    ...(receipt.reference_id
      ? ([['Development Reference ID', receipt.reference_id]] as Array<[string, string]>)
      : []),
    ['Date & Time (Local)', receipt.formatted_local_datetime],
    ['Payment Mode', receipt.payment_mode],
    ['Tracking Status', receipt.lifecycle_stage_label],
    ...(receipt.formatted_fee !== null
      ? ([['Applicable Fees', receipt.formatted_fee]] as Array<[string, string]>)
      : []),
    ...(receipt.note ? ([['Payment Note', receipt.note]] as Array<[string, string]>) : []),
    [
      'Blockchain Anchoring',
      receipt.blockchain_details
        ? `${receipt.blockchain_details.networkName} · ${receipt.blockchain_details.transactionHash}`
        : 'None (no blockchain transaction exists)',
    ],
  ];

  const tableRowsHtml = rows
    .map(
      ([label, val]) => `
        <tr>
          <th>${escapeHtml(label)}</th>
          <td>${escapeHtml(val)}</td>
        </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>VoicePay Receipt ${escapeHtml(receipt.receipt_number)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #F3E4C6; color: #102342; margin: 0; padding: 32px 16px; }
    .card { max-width: 640px; margin: 0 auto; background: #FAF3E3; border: 1px solid rgba(16,35,66,0.16); border-radius: 20px; overflow: hidden; }
    .header { background: #102342; color: #F3E4C6; padding: 24px 28px; display: flex; justify-content: space-between; align-items: center; }
    .brand { font-size: 20px; font-weight: 800; letter-spacing: -0.02em; }
    .brand span { color: #FFB020; }
    .banner { background: #FFF4D8; color: #8A5300; padding: 12px 28px; font-size: 12px; font-weight: 700; border-bottom: 1px solid rgba(16,35,66,0.12); }
    .hero { padding: 24px 28px 12px; }
    .amount { font-size: 32px; font-weight: 800; margin: 4px 0 0; }
    table { width: 100%; border-collapse: collapse; padding: 0 28px 24px; display: block; }
    tbody { display: table; width: 100%; }
    tr { border-bottom: 1px solid rgba(16,35,66,0.1); }
    th { text-align: left; font-size: 12px; color: rgba(16,35,66,0.68); padding: 12px 12px 12px 0; font-weight: 600; width: 42%; }
    td { text-align: right; font-size: 13px; font-weight: 600; padding: 12px 0; word-break: break-word; }
    .footer { padding: 16px 28px 24px; font-size: 11px; color: rgba(16,35,66,0.65); }
    @media print { body { background: #fff; padding: 0; } .card { border: none; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div class="brand">Voice<span>Pay</span></div>
      <div style="font-size:12px;opacity:0.85;">${escapeHtml(receipt.receipt_number)}</div>
    </div>
    <div class="banner">${escapeHtml(receipt.demo_disclaimer)}</div>
    <div class="hero">
      <div style="font-size:12px;font-weight:700;color:#C47F05;">${escapeHtml(receipt.status_label.toUpperCase())}</div>
      <div class="amount">${escapeHtml(receipt.formatted_amount)}</div>
    </div>
    <table><tbody>${tableRowsHtml}</tbody></table>
    <div class="footer">
      Generated from your VoicePay development transaction record. Full bank account numbers, passwords, and private keys are never included.
    </div>
  </div>
</body>
</html>`;
}

export interface ITransactionHistoryService {
  readonly adapterName: string;
  readonly isDevelopmentSimulation: boolean;

  recordTransaction(record: TransactionRecord): TransactionRecord;
  getHistory(
    userId: string,
    query?: TransactionHistoryQuery,
    now?: Date,
  ): Promise<TransactionHistoryResponse>;
  getTransactionById(
    userId: string,
    transactionId: string,
  ): Promise<UserScopedTransactionView | null>;
  getTransactionReceipt(
    userId: string,
    transactionId: string,
  ): Promise<DetailedTransactionReceipt | null>;
  getUserTransactionCountSnapshot(userId: string): number;
  subscribe(listener: () => void): () => void;
}

function mapBackendStatus(raw: string): TransactionStatus {
  const upper = raw.toUpperCase();
  if (
    upper === 'INITIATED' ||
    upper === 'PENDING' ||
    upper === 'PROCESSING' ||
    upper === 'SUCCESSFUL' ||
    upper === 'FAILED' ||
    upper === 'CANCELLED' ||
    upper === 'REVERSED'
  ) {
    return upper;
  }
  return 'PENDING';
}

function mapBackendTransactionToUserView(
  raw: BackendTransaction,
  viewerUserId: string,
): UserScopedTransactionView {
  const direction: TransactionDirection =
    raw.direction === 'INCOMING' ? 'INCOMING' : 'OUTGOING';
  const isOutgoing = direction === 'OUTGOING';
  const isBankSource = raw.transaction_type === 'BANK_TO_WALLET';
  const isBankDest = raw.transaction_type === 'WALLET_TO_BANK';

  const record: TransactionRecord = {
    transaction_id: raw.transaction_id,
    reference_id: raw.transaction_id,
    intent_id: null,
    transaction_type: raw.transaction_type,
    amount_paise: raw.amount_paise,
    fee_paise: raw.fee_paise ?? 0,
    currency: 'INR',
    status: mapBackendStatus(raw.status),
    payment_mode: raw.payment_mode === 'OFFLINE' ? 'OFFLINE' : 'ONLINE',
    online_stage:
      raw.payment_mode === 'OFFLINE'
        ? null
        : raw.status === 'FAILED'
          ? 'FAILED'
          : raw.status === 'SUCCESSFUL'
            ? 'COMPLETED'
            : 'PROCESSING',
    offline_stage: raw.payment_mode === 'OFFLINE' ? 'AWAITING_SYNCHRONIZATION' : null,
    sender_user_id: isOutgoing ? viewerUserId : null,
    sender_name: raw.sender_name,
    sender_mobile_masked: raw.sender_masked_ref || null,
    receiver_user_id: !isOutgoing ? viewerUserId : null,
    receiver_name: raw.receiver_name,
    receiver_mobile_masked: raw.receiver_masked_ref || null,
    receiver_contact_id: null,
    source_account: {
      kind: isBankSource ? 'BANK_ACCOUNT' : 'WALLET',
      label: raw.sender_name,
      walletId: isBankSource ? null : raw.sender_masked_ref || null,
      maskedAccountNumber: isBankSource ? raw.sender_masked_ref || null : null,
    },
    destination_account: {
      kind: isBankDest ? 'BANK_ACCOUNT' : 'WALLET',
      label: raw.receiver_name,
      walletId: isBankDest ? null : raw.receiver_masked_ref || null,
      maskedAccountNumber: isBankDest ? raw.receiver_masked_ref || null : null,
    },
    note: raw.note ?? null,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
    is_demo_transaction: true,
    demo_label: DEMO_TRANSACTION_DISCLAIMER,
    blockchain_details: null,
  };

  const counterpartyName = isBankSource
    ? raw.sender_name
    : isBankDest
      ? raw.receiver_name
      : isOutgoing
        ? raw.receiver_name
        : raw.sender_name;

  return {
    record,
    direction,
    description: buildTransactionDescription(record, direction),
    counterparty_name: counterpartyName,
    counterparty_mobile_masked:
      raw.transaction_type === 'WALLET_TO_WALLET'
        ? isOutgoing
          ? raw.receiver_masked_ref || null
          : raw.sender_masked_ref || null
        : null,
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

export class DevTransactionHistoryService implements ITransactionHistoryService {
  readonly adapterName = 'Stage 7 Development Transaction History Service';
  readonly isDevelopmentSimulation = true;

  private readonly recordsById = new Map<string, TransactionRecord>();
  private readonly listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Keep listener errors isolated
      }
    }
  }

  recordTransaction(input: TransactionRecord): TransactionRecord {
    if (!input.transaction_id || !isValidPositivePaise(input.amount_paise)) {
      throw new Error('Cannot record transaction without a valid ID and positive paise amount.');
    }

    // Defense-in-depth: always mask bank account numbers before storage
    const sanitized: TransactionRecord = {
      ...input,
      source_account: {
        ...input.source_account,
        maskedAccountNumber:
          input.source_account.kind === 'BANK_ACCOUNT'
            ? maskBankAccountNumber(input.source_account.maskedAccountNumber)
            : null,
      },
      destination_account: {
        ...input.destination_account,
        maskedAccountNumber:
          input.destination_account.kind === 'BANK_ACCOUNT'
            ? maskBankAccountNumber(input.destination_account.maskedAccountNumber)
            : null,
      },
      demo_label: DEMO_TRANSACTION_DISCLAIMER,
      is_demo_transaction: true,
    };

    this.recordsById.set(sanitized.transaction_id, sanitized);
    this.notify();
    return { ...sanitized };
  }

  getUserTransactionCountSnapshot(userId: string): number {
    if (!userId) return 0;
    let count = 0;
    for (const record of this.recordsById.values()) {
      if (classifyDirectionForUser(record, userId) !== null) {
        count += 1;
      }
    }
    return count;
  }

  async getHistory(
    userId: string,
    query: TransactionHistoryQuery = {},
    now: Date = new Date(),
  ): Promise<TransactionHistoryResponse> {
    if (!userId) {
      return {
        items: [],
        summary: calculateTransactionSummary([]),
        dateRangeError: null,
      };
    }

    const dateBounds = resolveDateFilterBounds(
      query.date_preset ?? 'ALL',
      query.start_date,
      query.end_date,
      now,
    );

    if (dateBounds.error) {
      return {
        items: [],
        summary: calculateTransactionSummary([]),
        dateRangeError: dateBounds.error,
      };
    }

    if (isBackendApiConfigured()) {
      const apiRes = await voicepayBackendApi.getPaymentHistory({
        date_preset: query.date_preset && query.date_preset !== 'ALL' ? query.date_preset : undefined,
        start_date: query.start_date,
        end_date: query.end_date,
        direction: query.direction && query.direction !== 'ALL' ? query.direction : undefined,
        transaction_type:
          query.transaction_type && query.transaction_type !== 'ALL'
            ? query.transaction_type
            : undefined,
        status: query.status && query.status !== 'ALL' ? query.status : undefined,
        search: query.search?.trim() || undefined,
      });

      const items = apiRes.transactions
        .map((tx) => mapBackendTransactionToUserView(tx, userId))
        .filter((view) => {
          if (
            query.payment_mode &&
            query.payment_mode !== 'ALL' &&
            view.record.payment_mode !== query.payment_mode
          ) {
            return false;
          }
          return true;
        });

      return {
        items,
        summary: calculateTransactionSummary(items),
        dateRangeError: null,
      };
    }

    await wait(70);

    const userViews: UserScopedTransactionView[] = [];
    for (const record of this.recordsById.values()) {
      const projected = projectTransactionForUser(record, userId);
      if (projected) {
        userViews.push(projected);
      }
    }

    const filtered = userViews
      .filter((view) => {
        const { record } = view;

        if (
          query.direction &&
          query.direction !== 'ALL' &&
          view.direction !== query.direction
        ) {
          return false;
        }

        if (
          query.transaction_type &&
          query.transaction_type !== 'ALL' &&
          record.transaction_type !== query.transaction_type
        ) {
          return false;
        }

        if (
          query.status &&
          query.status !== 'ALL' &&
          record.status !== query.status
        ) {
          return false;
        }

        if (
          query.payment_mode &&
          query.payment_mode !== 'ALL' &&
          record.payment_mode !== query.payment_mode
        ) {
          return false;
        }

        if (dateBounds.startMs !== null || dateBounds.endMs !== null) {
          const createdMs = new Date(record.created_at).getTime();
          if (Number.isNaN(createdMs)) return false;
          if (dateBounds.startMs !== null && createdMs < dateBounds.startMs) {
            return false;
          }
          if (dateBounds.endMs !== null && createdMs > dateBounds.endMs) {
            return false;
          }
        }

        if (query.search && !matchesTransactionSearch(view, query.search)) {
          return false;
        }

        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.record.created_at).getTime() -
          new Date(a.record.created_at).getTime(),
      );

    return {
      items: filtered,
      summary: calculateTransactionSummary(filtered),
      dateRangeError: null,
    };
  }

  async getTransactionById(
    userId: string,
    transactionId: string,
  ): Promise<UserScopedTransactionView | null> {
    if (!userId || !transactionId) return null;
    if (isBackendApiConfigured()) {
      try {
        const raw = await voicepayBackendApi.getPaymentDetail(transactionId);
        return mapBackendTransactionToUserView(raw, userId);
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 404) {
          return null;
        }
        throw err;
      }
    }
    await wait(50);
    const record = this.recordsById.get(transactionId);
    if (!record) return null;
    return projectTransactionForUser(record, userId);
  }

  async getTransactionReceipt(
    userId: string,
    transactionId: string,
  ): Promise<DetailedTransactionReceipt | null> {
    const view = await this.getTransactionById(userId, transactionId);
    if (!view) return null;
    return buildDetailedReceipt(view);
  }
}

export const transactionHistoryService: ITransactionHistoryService =
  new DevTransactionHistoryService();
