import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Printer,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  buildPrintableReceiptHtml,
  formatDetailedReceiptPlainText,
} from '../../services/transactions/transactionHistoryService';
import { DetailedTransactionReceipt } from '../../types/transaction';
import { BrandMark } from '../BrandMark';
import { FeedbackBanner } from '../FeedbackBanner';

interface TransactionReceiptScreenProps {
  receipt: DetailedTransactionReceipt;
  onBack: () => void;
}

export function TransactionReceiptScreen({
  receipt,
  onBack,
}: TransactionReceiptScreenProps) {
  const [copiedTxId, setCopiedTxId] = useState(false);
  const [copiedReceipt, setCopiedReceipt] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{
    tone: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  const handleCopyTransactionId = async () => {
    setActionFeedback(null);
    try {
      await navigator.clipboard.writeText(receipt.transaction_id);
      setCopiedTxId(true);
      setActionFeedback({
        tone: 'success',
        message: `Transaction ID ${receipt.transaction_id} copied to clipboard.`,
      });
      window.setTimeout(() => setCopiedTxId(false), 2200);
    } catch {
      setActionFeedback({
        tone: 'error',
        message: 'Clipboard access is unavailable in this browser context.',
      });
    }
  };

  const handleCopyReceiptText = async () => {
    setActionFeedback(null);
    try {
      await navigator.clipboard.writeText(formatDetailedReceiptPlainText(receipt));
      setCopiedReceipt(true);
      setActionFeedback({
        tone: 'success',
        message: 'Sanitized text receipt copied to clipboard.',
      });
      window.setTimeout(() => setCopiedReceipt(false), 2200);
    } catch {
      setActionFeedback({
        tone: 'error',
        message: 'Clipboard copy is unavailable in this browser context.',
      });
    }
  };

  const handleDownloadReceipt = () => {
    setActionFeedback(null);
    try {
      const html = buildPrintableReceiptHtml(receipt);
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${receipt.receipt_number}.html`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setActionFeedback({
        tone: 'success',
        message: `Downloaded printable receipt (${receipt.receipt_number}.html).`,
      });
    } catch {
      setActionFeedback({
        tone: 'error',
        message: 'Receipt download is unavailable in this browser environment.',
      });
    }
  };

  const handleShareReceipt = async () => {
    setActionFeedback(null);
    const plainText = formatDetailedReceiptPlainText(receipt);

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `VoicePay Receipt · ${receipt.receipt_number}`,
          text: plainText,
        });
        setActionFeedback({
          tone: 'success',
          message: 'Receipt shared via your device share sheet.',
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }

    // Clear fallback when Web Share API is unsupported or unavailable
    setActionFeedback({
      tone: 'info',
      message:
        'Native browser sharing is not supported in this environment. Use Copy Receipt Text or Download Receipt instead.',
    });
  };

  const handlePrintReceipt = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const statusColorClass =
    receipt.status === 'SUCCESSFUL'
      ? 'text-[#15803D]'
      : receipt.status === 'FAILED' || receipt.status === 'CANCELLED'
        ? 'text-[#B42318]'
        : 'text-[#C47F05]';

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {/* Back Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] hover:bg-[#102342]/8 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Transaction Details</span>
        </button>

        <span
          className="text-xs font-semibold text-[#102342]/70"
          style={{ fontFamily: 'var(--font-mono)' }}
        >
          {receipt.receipt_number}
        </span>
      </div>

      {/* Printable Receipt Surface */}
      <article
        aria-label="Detailed transaction receipt"
        className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/16 overflow-hidden shadow-md"
      >
        {/* Top Navy Brand Header */}
        <header className="bg-[#102342] text-[#F3E4C6] px-6 py-5 sm:px-7 sm:py-6 flex flex-wrap items-center justify-between gap-4">
          <BrandMark variant="light" size="sm" />
          <div className="text-left sm:text-right">
            <p className="text-xs text-[#F3E4C6]/65">Official Development Receipt</p>
            <p
              className="text-xs sm:text-sm font-bold text-[#FFB020]"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {receipt.receipt_number}
            </p>
          </div>
        </header>

        <div className="p-6 sm:p-7 space-y-6">
          {/* Mandatory Demo Disclaimer */}
          <FeedbackBanner tone="demo" title={receipt.demo_disclaimer}>
            Accurately generated from your development transaction record. Not a real bank
            settlement or regulated payment receipt.
          </FeedbackBanner>

          {/* Amount & Status Hero */}
          <div className="text-center py-2 space-y-1.5 border-b border-[#102342]/10 pb-6">
            <p className={`text-xs font-bold tracking-wide uppercase ${statusColorClass}`}>
              {receipt.status_label} · {receipt.direction}
            </p>
            <p
              className="text-4xl sm:text-5xl font-bold tracking-tight text-[#102342] tabular-nums"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {receipt.formatted_amount}
            </p>
            <p className="text-sm font-medium text-[#102342]/80">{receipt.description}</p>
            <p className="text-xs text-[#102342]/65">{receipt.formatted_local_datetime}</p>
          </div>

          {/* Structured Receipt Rows */}
          <dl className="divide-y divide-[#102342]/10 text-sm">
            <ReceiptRow label="Payment Status" value={receipt.status_label} highlight={receipt.status === 'SUCCESSFUL'} />
            <ReceiptRow label="Transaction Type" value={receipt.transaction_type_label} />
            <ReceiptRow
              label="Sender"
              value={`${receipt.sender_name}${
                receipt.sender_mobile_masked ? ` · ${receipt.sender_mobile_masked}` : ''
              }`}
            />
            <ReceiptRow
              label="Receiver"
              value={`${receipt.receiver_name}${
                receipt.receiver_mobile_masked ? ` · ${receipt.receiver_mobile_masked}` : ''
              }`}
            />
            <ReceiptRow label="Source Account" value={receipt.source_account_summary} />
            <ReceiptRow label="Destination Account" value={receipt.destination_account_summary} />
            <ReceiptRow label="Transaction ID" value={receipt.transaction_id} mono />
            {receipt.reference_id && (
              <ReceiptRow label="Development Reference ID" value={receipt.reference_id} mono />
            )}
            <ReceiptRow label="Date & Time (Local)" value={receipt.formatted_local_datetime} />
            <ReceiptRow label="Payment Mode" value={receipt.payment_mode} />
            <ReceiptRow label="Tracking Stage" value={receipt.lifecycle_stage_label} />
            {receipt.formatted_fee !== null && (
              <ReceiptRow label="Applicable Fees" value={receipt.formatted_fee} mono />
            )}
            {receipt.note && <ReceiptRow label="Payment Note" value={receipt.note} />}
            <ReceiptRow
              label="Blockchain Details"
              value={
                receipt.blockchain_details
                  ? `${receipt.blockchain_details.networkName} · ${receipt.blockchain_details.transactionHash}`
                  : 'Not anchored (no blockchain transaction exists)'
              }
            />
          </dl>

          {/* Privacy Guarantee Footer */}
          <div className="rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/12 px-4 py-3 flex items-start gap-2.5 text-xs text-[#102342]/75">
            <ShieldCheck className="w-4 h-4 text-[#C47F05] shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              Full bank account numbers, passwords, OTPs, authentication secrets, and private
              cryptographic keys are never exposed in VoicePay receipts.
            </p>
          </div>
        </div>
      </article>

      {actionFeedback && (
        <div className="print:hidden">
          <FeedbackBanner tone={actionFeedback.tone}>{actionFeedback.message}</FeedbackBanner>
        </div>
      )}

      {/* Share, Download, Print & Copy Actions */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 print:hidden">
        <button
          type="button"
          onClick={handleDownloadReceipt}
          className="min-h-[46px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Download Receipt</span>
        </button>

        <button
          type="button"
          onClick={handleShareReceipt}
          className="min-h-[46px] px-4 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Share2 className="w-4 h-4 text-[#FFB020] shrink-0" aria-hidden="true" />
          <span>Share Receipt</span>
        </button>

        <button
          type="button"
          onClick={handleCopyTransactionId}
          className="min-h-[46px] px-4 rounded-xl border border-[#102342]/20 hover:bg-[#102342]/8 text-[#102342] font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          {copiedTxId ? (
            <>
              <Check className="w-4 h-4 text-[#15803D] shrink-0" aria-hidden="true" />
              <span>ID Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Copy Tx ID</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={handleCopyReceiptText}
          className="min-h-[46px] px-4 rounded-xl border border-[#102342]/20 hover:bg-[#102342]/8 text-[#102342] font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          {copiedReceipt ? (
            <>
              <Check className="w-4 h-4 text-[#15803D] shrink-0" aria-hidden="true" />
              <span>Text Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Copy Receipt</span>
            </>
          )}
        </button>
      </div>

      <div className="flex justify-end print:hidden">
        <button
          type="button"
          onClick={handlePrintReceipt}
          className="min-h-[42px] px-4 rounded-xl text-xs font-semibold text-[#102342]/75 hover:text-[#102342] hover:bg-[#102342]/8 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Printer className="w-4 h-4" aria-hidden="true" />
          <span>Print Receipt</span>
        </button>
      </div>
    </motion.div>
  );
}

function ReceiptRow({
  label,
  value,
  mono = false,
  highlight = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
  highlight?: boolean;
}) {
  return (
    <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
      <dt className="text-xs font-medium text-[#102342]/65">{label}</dt>
      <dd
        className={`font-semibold break-all sm:text-right ${
          highlight ? 'text-[#15803D]' : 'text-[#102342]'
        } ${mono ? 'tabular-nums text-xs sm:text-sm' : 'text-sm'}`}
        style={mono ? { fontFamily: 'var(--font-mono)' } : undefined}
      >
        {value}
      </dd>
    </div>
  );
}
