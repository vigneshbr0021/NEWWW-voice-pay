import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FileText,
  RotateCcw,
} from 'lucide-react';
import { motion } from 'motion/react';
import { formatInrAmount } from '../../services/voice/indianAmountParser';
import {
  DemoTransactionRecord,
  PaymentFailureResult,
} from '../../types/payment';
import { FeedbackBanner } from '../FeedbackBanner';
import { PaymentReceiptModal } from './PaymentReceiptModal';

interface PaymentResultViewProps {
  transaction?: DemoTransactionRecord | null;
  failure?: PaymentFailureResult | null;
  onBackToHome: () => void;
  onStartAnother: () => void;
}

export function PaymentResultView({
  transaction,
  failure,
  onBackToHome,
  onStartAnother,
}: PaymentResultViewProps) {
  const [showReceipt, setShowReceipt] = useState(false);

  if (transaction) {
    const formattedDate = new Date(transaction.createdAt).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });

    return (
      <>
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          aria-label="Demo payment completed"
          className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/14 p-6 sm:p-8 space-y-6 shadow-md"
        >
          {/* Prominent Demo Label */}
          <FeedbackBanner tone="demo" title={transaction.demoLabel}>
            Simulated development settlement only. No real bank transfer or wallet deduction
            occurred.
          </FeedbackBanner>

          {/* Success Header */}
          <div className="flex flex-col items-center text-center space-y-3 pt-1">
            <span
              aria-hidden="true"
              className="w-16 h-16 rounded-full bg-[#F0FDF4] border border-[#15803D]/30 text-[#15803D] flex items-center justify-center"
            >
              <CheckCircle2 className="w-9 h-9" />
            </span>

            <div className="space-y-1">
              <p className="text-xs font-bold tracking-wide text-[#15803D]">
                DEMO SUCCESS
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#102342]">
                Payment completed in demo mode.
              </h2>
              <p className="text-3xl sm:text-4xl font-bold text-[#102342] tabular-nums pt-1">
                {formatInrAmount(transaction.amount)}
              </p>
            </div>
          </div>

          {/* Structured Transaction Summary */}
          <dl className="rounded-2xl bg-[#F3E4C6]/65 border border-[#102342]/12 px-5 py-2 divide-y divide-[#102342]/10 text-sm">
            <DetailRow label="Recipient" value={transaction.recipientName} />
            <DetailRow
              label="Mobile (masked)"
              value={transaction.recipientMobileMasked}
              mono
            />
            <DetailRow
              label="Development Transaction ID"
              value={transaction.transactionId}
              mono
            />
            <DetailRow label="Date & Time" value={formattedDate} />
            {transaction.note && (
              <DetailRow label="Payment Note" value={transaction.note} />
            )}
            <DetailRow label="Payment Mode" value={transaction.paymentMode} />
            <DetailRow label="Status" value="DEMO SUCCESS" highlight />
          </dl>

          {/* Action Buttons */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => setShowReceipt(true)}
              className="flex-1 min-h-[48px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.99] text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>View Receipt</span>
            </button>

            <button
              type="button"
              onClick={onStartAnother}
              className="flex-1 min-h-[48px] px-5 rounded-xl bg-[#102342] hover:bg-[#1B345E] active:scale-[0.99] text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Start Another Payment</span>
            </button>

            <button
              type="button"
              onClick={onBackToHome}
              className="min-h-[48px] px-5 rounded-xl border border-[#102342]/20 hover:bg-[#102342]/8 active:scale-[0.99] text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Back to Home</span>
            </button>
          </div>
        </motion.section>

        {showReceipt && (
          <PaymentReceiptModal
            transaction={transaction}
            onClose={() => setShowReceipt(false)}
          />
        )}
      </>
    );
  }

  // Failure View — never shows success and never auto-retries
  const displayFailure: PaymentFailureResult = failure ?? {
    reason: 'PROCESSING_FAILURE',
    title: 'Payment was not completed',
    message: 'The payment could not be processed. No money was transferred.',
    intentId: null,
    failedAt: new Date().toISOString(),
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      aria-label="Payment not completed"
      className="rounded-3xl bg-[#FAF3E3] border border-[#B42318]/30 p-6 sm:p-8 space-y-6 shadow-md"
    >
      <div className="flex flex-col items-center text-center space-y-3">
        <span
          aria-hidden="true"
          className="w-16 h-16 rounded-full bg-[#FEF2F2] border border-[#B42318]/30 text-[#B42318] flex items-center justify-center"
        >
          <AlertCircle className="w-9 h-9" />
        </span>

        <div className="space-y-1.5 max-w-md">
          <p className="text-xs font-bold tracking-wide text-[#B42318]">
            {displayFailure.reason.replace(/_/g, ' ')}
          </p>
          <h2 className="text-2xl font-bold tracking-tight text-[#102342]">
            {displayFailure.title}
          </h2>
          <p className="text-sm text-[#102342]/80 leading-relaxed">
            {displayFailure.message}
          </p>
        </div>
      </div>

      <FeedbackBanner tone="info">
        No money was moved and no automatic retry was performed. Review your details or start
        a new command when ready.
      </FeedbackBanner>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-1">
        <button
          type="button"
          onClick={onStartAnother}
          className="min-h-[48px] px-6 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Start Another Payment</span>
        </button>

        <button
          type="button"
          onClick={onBackToHome}
          className="min-h-[48px] px-6 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Back to Home</span>
        </button>
      </div>
    </motion.section>
  );
}

function DetailRow({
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
