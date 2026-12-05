import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flag,
  HelpCircle,
  Info,
  ShieldAlert,
  ShieldCheck,
  ThumbsUp,
} from 'lucide-react';
import {
  formatShieldClassificationLabel,
  ShieldAnalysisReport,
  ShieldFeedbackType,
} from '../../types/shield';

interface ShieldResultCardProps {
  report: ShieldAnalysisReport;
  onSubmitFeedback?: (
    reportId: string,
    feedbackType: ShieldFeedbackType,
  ) => Promise<void> | void;
}

function getClassificationStyles(classification: ShieldAnalysisReport['classification']) {
  switch (classification) {
    case 'DANGEROUS':
      return {
        container:
          'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#DC2626]/35 text-[#7F1D1D] dark:text-[#FECACA]',
        accentBar: 'bg-[#DC2626]',
        iconColor: 'text-[#DC2626] dark:text-[#F87171]',
        Icon: ShieldAlert,
      };
    case 'SUSPICIOUS':
      return {
        container:
          'bg-[#FFFBEB] dark:bg-[#2B2110] border-[#D97706]/40 text-[#78350F] dark:text-[#FDE68A]',
        accentBar: 'bg-[#D97706]',
        iconColor: 'text-[#D97706] dark:text-[#FBBF24]',
        Icon: AlertTriangle,
      };
    case 'UNKNOWN':
      return {
        container:
          'bg-[#F8FAFC] dark:bg-[#172844] border-[#102342]/20 dark:border-[#F3E4C6]/22 text-[#102342] dark:text-[#F3E4C6]',
        accentBar: 'bg-[#64748B]',
        iconColor: 'text-[#475569] dark:text-[#CBD5E1]',
        Icon: HelpCircle,
      };
    case 'SAFE':
    default:
      return {
        container:
          'bg-[#F0FDF4] dark:bg-[#0F291E] border-[#15803D]/30 text-[#14532D] dark:text-[#BBF7D0]',
        accentBar: 'bg-[#15803D]',
        iconColor: 'text-[#15803D] dark:text-[#4ADE80]',
        Icon: ShieldCheck,
      };
  }
}

export function ShieldResultCard({ report, onSubmitFeedback }: ShieldResultCardProps) {
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [feedbackSubmitting, setFeedbackSubmitting] = useState<ShieldFeedbackType | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

  const styles = getClassificationStyles(report.classification);
  const StatusIcon = styles.Icon;
  const label = formatShieldClassificationLabel(report.classification);

  const handleFeedback = async (type: ShieldFeedbackType) => {
    if (!onSubmitFeedback || feedbackSubmitting) return;
    setFeedbackSubmitting(type);
    setFeedbackNotice(null);
    try {
      await onSubmitFeedback(report.analysis_id, type);
      setFeedbackNotice(
        type === 'FALSE_POSITIVE'
          ? 'Thank you. Your false-positive report has been logged for review.'
          : 'Thank you. This item has been flagged as suspicious in your Shield records.',
      );
    } catch {
      setFeedbackNotice('Could not save feedback right now. Please try again.');
    } finally {
      setFeedbackSubmitting(null);
    }
  };

  const formattedTime = (() => {
    try {
      return new Date(report.analyzed_at).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
    } catch {
      return report.analyzed_at;
    }
  })();

  const qrPayloadType =
    typeof report.technical_details?.qr_payload_type === 'string'
      ? report.technical_details.qr_payload_type
      : null;

  const upiDetails =
    report.technical_details?.upi_details &&
    typeof report.technical_details.upi_details === 'object'
      ? (report.technical_details.upi_details as Record<string, unknown>)
      : null;

  const paymentLinkDetails =
    report.technical_details?.payment_link_details &&
    typeof report.technical_details.payment_link_details === 'object'
      ? (report.technical_details.payment_link_details as Record<string, unknown>)
      : null;

  const hasPaymentInspection = Boolean(
    report.analysis_type === 'QR' || paymentLinkDetails || upiDetails,
  );
  const cautionBanner =
    typeof paymentLinkDetails?.caution_banner === 'string' && paymentLinkDetails.caution_banner
      ? paymentLinkDetails.caution_banner
      : hasPaymentInspection && report.classification !== 'SAFE'
        ? 'CAUTION: This payment request contains suspicious indicators.'
        : null;
  const displayVpa =
    (typeof paymentLinkDetails?.payee_vpa === 'string' && paymentLinkDetails.payee_vpa) ||
    (typeof upiDetails?.payee_vpa === 'string' && upiDetails.payee_vpa) ||
    null;
  const displayName =
    (typeof paymentLinkDetails?.payee_name === 'string' && paymentLinkDetails.payee_name) ||
    (typeof upiDetails?.payee_name === 'string' && upiDetails.payee_name) ||
    null;
  const displayAmount =
    (typeof paymentLinkDetails?.amount === 'string' && paymentLinkDetails.amount) ||
    (typeof upiDetails?.amount === 'string' && upiDetails.amount) ||
    null;
  const displayCurrency =
    (typeof paymentLinkDetails?.currency === 'string' && paymentLinkDetails.currency) ||
    (typeof upiDetails?.currency === 'string' && upiDetails.currency) ||
    'INR';
  const displayNote =
    (typeof paymentLinkDetails?.note === 'string' && paymentLinkDetails.note) ||
    (typeof upiDetails?.note === 'string' && upiDetails.note) ||
    null;
  const displayScheme =
    typeof paymentLinkDetails?.scheme === 'string' && paymentLinkDetails.scheme
      ? paymentLinkDetails.scheme.toUpperCase()
      : null;
  const redirectUrls = Array.isArray(paymentLinkDetails?.redirect_urls)
    ? paymentLinkDetails.redirect_urls.filter((u): u is string => typeof u === 'string')
    : [];

  return (
    <article
      aria-label={`VoicePay Shield analysis result: ${label}`}
      className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/15 dark:border-[#F3E4C6]/16 overflow-hidden shadow-sm"
    >
      {/* Top Classification Banner (icon + explicit text + accessible color) */}
      <div className={`p-5 sm:p-6 border-b ${styles.container}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <span className="w-11 h-11 rounded-2xl bg-white/80 dark:bg-[#0A1628]/60 border border-current/15 flex items-center justify-center shrink-0">
              <StatusIcon className={`w-6 h-6 ${styles.iconColor}`} aria-hidden="true" />
            </span>
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider opacity-80">
                {report.analysis_type} Analysis · {report.classification}
              </p>
              <h3 className="text-xl sm:text-2xl font-bold tracking-tight leading-tight">
                {label}
              </h3>
              <p className="text-xs opacity-80 tabular-nums">Analyzed {formattedTime}</p>
            </div>
          </div>

          {/* Numeric Heuristic Risk Score */}
          <div className="min-w-[140px] rounded-2xl bg-white/80 dark:bg-[#0A1628]/65 border border-current/15 px-4 py-3 text-right">
            <p className="text-[11px] font-semibold uppercase tracking-wider opacity-75">
              Risk Score
            </p>
            <p
              className="text-2xl font-bold tabular-nums leading-tight mt-0.5"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {report.risk_score}
              <span className="text-sm font-medium opacity-70"> / 100</span>
            </p>
            <div className="mt-2 h-1.5 w-full rounded-full bg-black/10 dark:bg-white/15 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${styles.accentBar}`}
                style={{ width: `${Math.min(100, Math.max(4, report.risk_score))}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Main Plain-Language Explanation Body */}
      <div className="p-5 sm:p-6 space-y-5 text-[#102342] dark:text-[#F3E4C6]">
        {cautionBanner && (
          <div
            role="alert"
            className="rounded-2xl bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#DC2626]/45 p-4 flex items-start gap-3 text-[#7F1D1D] dark:text-[#FECACA]"
          >
            <AlertTriangle className="w-5 h-5 text-[#DC2626] dark:text-[#F87171] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-bold">{cautionBanner}</p>
              <p className="text-xs opacity-90">
                VoicePay Shield will never auto-start a payment or rewrite recipient details. Review
                all extracted parameters carefully before taking any action.
              </p>
            </div>
          </div>
        )}

        {/* Recommended User Action */}
        <div className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/65 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-[#102342]/70 dark:text-[#FFB020]">
            Recommended Action
          </p>
          <p className="text-sm font-medium leading-relaxed">{report.recommended_action}</p>
        </div>

        {/* Decoded UPI / Payment Deep-Link & QR Preview (never auto-initiates payment) */}
        {hasPaymentInspection && (
          <div className="rounded-2xl bg-[#102342] text-[#F3E4C6] p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[#FFB020]">
                Decoded Payment / QR Inspection (No Payment Started)
              </p>
              {(qrPayloadType || displayScheme) && (
                <span
                  className="text-xs font-semibold text-[#F3E4C6]/85"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {qrPayloadType || `${displayScheme} DEEP LINK`}
                </span>
              )}
            </div>
            {(displayVpa || displayName || displayAmount || displayNote || redirectUrls.length > 0) && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs pt-1">
                {displayVpa && (
                  <div className="rounded-xl bg-white/8 px-3 py-2">
                    <p className="text-[11px] text-[#F3E4C6]/65">Payee VPA (pa)</p>
                    <p className="font-semibold break-all">{displayVpa}</p>
                  </div>
                )}
                {displayName && (
                  <div className="rounded-xl bg-white/8 px-3 py-2">
                    <p className="text-[11px] text-[#F3E4C6]/65">Payee Name (pn)</p>
                    <p className="font-semibold">{displayName}</p>
                  </div>
                )}
                {displayAmount && (
                  <div className="rounded-xl bg-white/8 px-3 py-2">
                    <p className="text-[11px] text-[#F3E4C6]/65">Requested Amount (am)</p>
                    <p className="font-semibold tabular-nums">
                      {displayCurrency} {displayAmount}
                    </p>
                  </div>
                )}
                {displayNote && (
                  <div className="sm:col-span-2 rounded-xl bg-white/8 px-3 py-2">
                    <p className="text-[11px] text-[#F3E4C6]/65">Transaction Note (tn)</p>
                    <p className="font-semibold break-words">{displayNote}</p>
                  </div>
                )}
                {redirectUrls.length > 0 && (
                  <div className="sm:col-span-3 rounded-xl bg-[#DC2626]/20 border border-[#FCA5A5]/30 px-3 py-2">
                    <p className="text-[11px] text-[#FCA5A5]">Embedded Redirect URL(s)</p>
                    <p className="font-semibold break-all" style={{ fontFamily: 'var(--font-mono)' }}>
                      {redirectUrls.join(' · ')}
                    </p>
                  </div>
                )}
              </div>
            )}
            <p className="text-xs text-[#F3E4C6]/82 leading-relaxed">
              No payment was initiated and no external link was opened. Always verify the payee
              before approving any transfer.
            </p>
          </div>
        )}

        {/* Redacted Input Preview (Plain non-clickable text only — NEVER auto-open or clickable) */}
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-[#102342]/70 dark:text-[#F3E4C6]/72">
            Inspected Content Preview (Sensitive values redacted · Non-clickable for safety)
          </p>
          <div
            className="rounded-xl bg-[#F3E4C6]/50 dark:bg-[#0A1628]/80 border border-[#102342]/12 dark:border-[#F3E4C6]/14 px-3.5 py-2.5 text-xs break-all select-all"
            style={{ fontFamily: 'var(--font-mono)' }}
          >
            {report.redacted_preview || '(Empty preview)'}
          </div>
        </div>

        {/* Detected Reasons & Signals */}
        <div className="space-y-2.5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#102342]/70 dark:text-[#F3E4C6]/72">
            {report.indicators.length > 0
              ? `Detected Signals (${report.indicators.length})`
              : 'Inspection Findings'}
          </p>

          {report.indicators.length > 0 ? (
            <ul className="space-y-2">
              {report.indicators.map((ind, index) => (
                <li
                  key={`${ind.code}-${index}`}
                  className="rounded-2xl border border-[#102342]/12 dark:border-[#F3E4C6]/14 bg-white/75 dark:bg-[#0A1628]/55 p-3.5 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">{ind.title}</p>
                    <span
                      className="text-[11px] font-bold uppercase tracking-wider text-[#102342]/65 dark:text-[#FFB020]"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {ind.severity} · {ind.category}
                    </span>
                  </div>
                  <p className="text-xs text-[#102342]/80 dark:text-[#F3E4C6]/82 leading-relaxed">
                    {ind.explanation}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="space-y-1.5 text-sm text-[#102342]/85 dark:text-[#F3E4C6]/85">
              {report.reasons.map((reason, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <CheckCircle2
                    className="w-4 h-4 text-[#15803D] dark:text-[#4ADE80] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Honest Heuristic Score Disclaimer */}
        <div className="flex items-start gap-2 text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70 pt-1">
          <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="leading-relaxed">{report.score_disclaimer}</p>
        </div>

        {/* Feedback Actions & Collapsible Technical Details */}
        <div className="pt-3 border-t border-[#102342]/12 dark:border-[#F3E4C6]/14 flex flex-wrap items-center justify-between gap-3">
          {onSubmitFeedback && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={feedbackSubmitting !== null}
                onClick={() => handleFeedback('REPORT_SUSPICIOUS')}
                className="min-h-[44px] px-4 rounded-xl border border-[#DC2626]/35 hover:bg-[#DC2626]/10 text-[#991B1B] dark:text-[#FCA5A5] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Flag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {report.user_reported_suspicious
                    ? 'Marked Suspicious'
                    : 'Report Suspicious Link'}
                </span>
              </button>

              <button
                type="button"
                disabled={feedbackSubmitting !== null}
                onClick={() => handleFeedback('FALSE_POSITIVE')}
                className="min-h-[44px] px-4 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                <ThumbsUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Report False Positive</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowTechnicalDetails((prev) => !prev)}
            aria-expanded={showTechnicalDetails}
            className="min-h-[44px] px-3.5 rounded-xl text-xs font-semibold text-[#102342]/75 dark:text-[#F3E4C6]/75 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <span>{showTechnicalDetails ? 'Hide Technical Details' : 'Technical Details'}</span>
            {showTechnicalDetails ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {feedbackNotice && (
          <p
            role="status"
            className="text-xs font-medium text-[#15803D] dark:text-[#4ADE80] pt-1"
          >
            {feedbackNotice}
          </p>
        )}

        {/* Hidden-by-default Technical Details Panel */}
        {showTechnicalDetails && (
          <div className="rounded-2xl bg-[#0A1628] text-[#F3E4C6] p-4 space-y-2 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" style={{ fontFamily: 'var(--font-mono)' }}>
              <div>
                <span className="text-[#F3E4C6]/55">Analysis ID: </span>
                <span>{report.analysis_id}</span>
              </div>
              <div>
                <span className="text-[#F3E4C6]/55">Classifier Mode: </span>
                <span>{report.classifier_mode}</span>
              </div>
              <div>
                <span className="text-[#F3E4C6]/55">Trained ML Model: </span>
                <span>{report.classifier_is_trained ? 'Yes' : 'No (Heuristic Rules)'}</span>
              </div>
              <div>
                <span className="text-[#F3E4C6]/55">Execution Engine: </span>
                <span>{report.execution_source ?? 'PYTHON_FASTAPI_BACKEND'}</span>
              </div>
              {report.domain && (
                <div>
                  <span className="text-[#F3E4C6]/55">Parsed Domain: </span>
                  <span>{report.domain}</span>
                </div>
              )}
              <div className="sm:col-span-2 break-all">
                <span className="text-[#F3E4C6]/55">Input SHA-256: </span>
                <span>{report.input_hash_sha256}</span>
              </div>
            </div>
            {Object.keys(report.technical_details || {}).length > 0 && (
              <pre
                className="mt-2 p-3 rounded-xl bg-black/30 overflow-x-auto text-[11px] leading-relaxed text-[#F3E4C6]/85"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {JSON.stringify(report.technical_details, null, 2)}
              </pre>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
