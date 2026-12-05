import React, { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  Landmark,
  ShieldAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  buildDetailedReceipt,
  formatLifecycleStageLabel,
  formatTransactionStatusLabel,
  formatTransactionTypeLabel,
} from '../../services/transactions/transactionHistoryService';
import { UserScopedTransactionView } from '../../types/transaction';
import { formatPaiseAsInr } from '../../utils/money';
import { FeedbackBanner } from '../FeedbackBanner';
import { TransactionReceiptScreen } from './TransactionReceiptScreen';

interface TransactionDetailsScreenProps {
  view: UserScopedTransactionView;
  onBackToHistory: () => void;
}

function formatLocalDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
}

export function TransactionDetailsScreen({
  view,
  onBackToHistory,
}: TransactionDetailsScreenProps) {
  const [showReceipt, setShowReceipt] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const { record, direction, description } = view;

  if (showReceipt) {
    const receipt = buildDetailedReceipt(view);
    return (
      <TransactionReceiptScreen
        receipt={receipt}
        onBack={() => setShowReceipt(false)}
      />
    );
  }

  const handleCopyTxId = async () => {
    try {
      await navigator.clipboard.writeText(record.transaction_id);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const statusToneClass =
    record.status === 'SUCCESSFUL'
      ? 'text-[#15803D]'
      : record.status === 'FAILED' || record.status === 'CANCELLED'
        ? 'text-[#B42318]'
        : 'text-[#FFB020]';

  const HeroIcon =
    record.payment_mode === 'OFFLINE'
      ? WifiOff
      : record.transaction_type === 'BANK_TO_WALLET' ||
          record.transaction_type === 'WALLET_TO_BANK'
        ? Landmark
        : direction === 'INCOMING'
          ? ArrowDownLeft
          : ArrowUpRight;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToHistory}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] hover:bg-[#102342]/8 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Transaction History</span>
        </button>

        <button
          type="button"
          onClick={() => setShowReceipt(true)}
          className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          <FileText className="w-4 h-4" aria-hidden="true" />
          <span>View Detailed Receipt</span>
        </button>
      </div>

      {/* Hero Summary Card */}
      <section
        aria-label="Transaction overview"
        className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-7 space-y-5 shadow-md"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            <span className="w-13 h-13 rounded-2xl bg-[#FFB020] text-[#102342] flex items-center justify-center shrink-0">
              <HeroIcon className="w-6 h-6" aria-hidden="true" />
            </span>
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-semibold text-[#FFB020]">
                {formatTransactionTypeLabel(record.transaction_type)} · {direction}
              </p>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F3E4C6]">
                {description}
              </h1>
              <p className="text-xs text-[#F3E4C6]/75">
                {formatLocalDateTime(record.created_at)}
              </p>
            </div>
          </div>

          <div className="text-left sm:text-right shrink-0 space-y-1">
            <p
              className="text-3xl sm:text-4xl font-bold tracking-tight text-[#FFB020] tabular-nums"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {direction === 'INCOMING' ? '+' : '-'}
              {formatPaiseAsInr(record.amount_paise)}
            </p>
            <p className={`text-xs font-bold uppercase tracking-wide ${statusToneClass}`}>
              {formatTransactionStatusLabel(record.status)}
            </p>
          </div>
        </div>

        <div className="pt-4 border-t border-[#F3E4C6]/12 flex flex-wrap items-center justify-between gap-3 text-xs text-[#F3E4C6]/80">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            {record.payment_mode === 'ONLINE' ? (
              <Wifi className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
            )}
            Mode: {record.payment_mode} · {formatLifecycleStageLabel(record)}
          </span>
          <span className="text-[#F3E4C6]/65">{record.demo_label}</span>
        </div>
      </section>

      {/* Offline Verification Honesty Banner when Offline */}
      {record.payment_mode === 'OFFLINE' && (
        <FeedbackBanner
          tone="demo"
          title="Offline transaction tracking status"
        >
          Current offline stage: <strong>{formatLifecycleStageLabel(record)}</strong>. Local
          device verification does not equal blockchain confirmation or final settlement.
        </FeedbackBanner>
      )}

      {/* 1. GENERAL DETAILS & PEOPLE */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section
          aria-label="General transaction details"
          className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-6 space-y-4 shadow-xs"
        >
          <h2 className="text-base font-bold text-[#102342] pb-2.5 border-b border-[#102342]/10">
            General Details
          </h2>
          <dl className="divide-y divide-[#102342]/10 text-sm">
            <DetailRow label="Description" value={description} />
            <DetailRow
              label="Amount"
              value={`${formatPaiseAsInr(record.amount_paise)} (${record.currency})`}
              mono
            />
            <DetailRow
              label="Transaction type"
              value={formatTransactionTypeLabel(record.transaction_type)}
            />
            <DetailRow
              label="Date & time (local)"
              value={formatLocalDateTime(record.created_at)}
            />
            <DetailRow
              label="Status"
              value={formatTransactionStatusLabel(record.status)}
            />
          </dl>
        </section>

        <section
          aria-label="Transaction participants"
          className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-6 space-y-4 shadow-xs"
        >
          <h2 className="text-base font-bold text-[#102342] pb-2.5 border-b border-[#102342]/10">
            People
          </h2>
          <dl className="divide-y divide-[#102342]/10 text-sm">
            <DetailRow label="Sender name" value={record.sender_name} />
            {record.sender_mobile_masked && (
              <DetailRow
                label="Sender mobile (masked)"
                value={record.sender_mobile_masked}
                mono
              />
            )}
            <DetailRow label="Receiver name" value={record.receiver_name} />
            {record.receiver_mobile_masked && (
              <DetailRow
                label="Receiver mobile (masked)"
                value={record.receiver_mobile_masked}
                mono
              />
            )}
          </dl>
        </section>
      </div>

      {/* 2. ACCOUNT DETAILS */}
      <section
        aria-label="Account details"
        className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-6 space-y-4 shadow-xs"
      >
        <h2 className="text-base font-bold text-[#102342] pb-2.5 border-b border-[#102342]/10">
          Account Details
        </h2>
        <dl className="divide-y divide-[#102342]/10 text-sm">
          <DetailRow
            label="Source account"
            value={
              record.source_account.kind === 'BANK_ACCOUNT'
                ? record.source_account.maskedAccountNumber
                  ? `${record.source_account.label} (${record.source_account.maskedAccountNumber})`
                  : record.source_account.label
                : record.source_account.walletId
                  ? `${record.source_account.label} (${record.source_account.walletId})`
                  : record.source_account.label
            }
          />
          <DetailRow
            label="Destination account"
            value={
              record.destination_account.kind === 'BANK_ACCOUNT'
                ? record.destination_account.maskedAccountNumber
                  ? `${record.destination_account.label} (${record.destination_account.maskedAccountNumber})`
                  : record.destination_account.label
                : record.destination_account.walletId
                  ? `${record.destination_account.label} (${record.destination_account.walletId})`
                  : record.destination_account.label
            }
          />
          <DetailRow
            label="Wallet ID"
            value={
              record.source_account.walletId ??
              record.destination_account.walletId ??
              'Not provisioned yet'
            }
            mono={Boolean(
              record.source_account.walletId ?? record.destination_account.walletId,
            )}
          />
        </dl>
      </section>

      {/* 3. TRANSACTION & TRACKING INFORMATION */}
      <section
        aria-label="Transaction tracking information"
        className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-6 space-y-4 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#102342]/10">
          <h2 className="text-base font-bold text-[#102342]">Transaction Information</h2>
          <button
            type="button"
            onClick={handleCopyTxId}
            className="min-h-[38px] px-3 rounded-xl border border-[#102342]/18 hover:bg-[#102342]/8 text-xs font-semibold text-[#102342] inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copiedId ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
                <span>Transaction ID Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-[#C47F05]" aria-hidden="true" />
                <span>Copy Transaction ID</span>
              </>
            )}
          </button>
        </div>

        <dl className="divide-y divide-[#102342]/10 text-sm">
          <DetailRow label="Unique transaction ID" value={record.transaction_id} mono />
          <DetailRow
            label="Development reference ID"
            value={record.reference_id ?? 'Not applicable'}
            mono={Boolean(record.reference_id)}
          />
          <DetailRow label="Payment note" value={record.note ?? 'No note added'} />
          <DetailRow label="Payment mode" value={record.payment_mode} />
          <DetailRow
            label="Processing / tracking status"
            value={formatLifecycleStageLabel(record)}
          />
          <DetailRow
            label="Applicable fees"
            value={
              record.fee_paise !== null
                ? formatPaiseAsInr(record.fee_paise)
                : 'None configured'
            }
            mono={record.fee_paise !== null}
          />
          {record.blockchain_details ? (
            <>
              <DetailRow
                label="Blockchain network"
                value={record.blockchain_details.networkName}
              />
              <DetailRow
                label="Transaction hash"
                value={record.blockchain_details.transactionHash}
                mono
              />
              <DetailRow
                label="Block number"
                value={String(record.blockchain_details.blockNumber)}
                mono
              />
              <DetailRow
                label="Confirmations"
                value={String(record.blockchain_details.confirmationCount)}
                mono
              />
            </>
          ) : (
            <DetailRow
              label="Blockchain anchoring"
              value="Not anchored (no blockchain transaction recorded)"
            />
          )}
        </dl>

        <div className="rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/12 px-4 py-3 flex items-start gap-2.5 text-xs text-[#102342]/75">
          <ShieldAlert className="w-4 h-4 text-[#C47F05] shrink-0 mt-0.5" aria-hidden="true" />
          <p>
            VoicePay never fabricates real bank UTR/RRN numbers, blockchain transaction hashes,
            block numbers, gas fees, or confirmation counts.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          <button
            type="button"
            onClick={() => setShowReceipt(true)}
            className="flex-1 min-h-[48px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <FileText className="w-4 h-4" aria-hidden="true" />
            <span>Open Detailed Receipt</span>
          </button>
          <button
            type="button"
            onClick={onBackToHistory}
            className="min-h-[48px] px-5 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] font-semibold text-sm transition-colors cursor-pointer"
          >
            Back to History
          </button>
        </div>
      </section>
    </motion.div>
  );
}

function DetailRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
      <dt className="text-xs font-medium text-[#102342]/65">{label}</dt>
      <dd
        className={`font-semibold text-[#102342] break-all sm:text-right ${
          mono ? 'tabular-nums text-xs sm:text-sm' : 'text-sm'
        }`}
        style={mono ? { fontFamily: 'var(--font-mono)' } : undefined}
      >
        {value}
      </dd>
    </div>
  );
}
