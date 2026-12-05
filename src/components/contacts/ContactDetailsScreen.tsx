import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  History,
  Loader2,
  Send,
  Share2,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { motion } from 'motion/react';
import { getUserInitials } from '../../constants/navigation';
import { contactsService } from '../../services/contacts/contactsService';
import { formatInrAmount } from '../../services/voice/indianAmountParser';
import {
  ContactTransactionDateRange,
  ContactTransactionDirection,
  ContactTransactionItem,
  VoicePayContact,
} from '../../types/profile';
import { FeedbackBanner } from '../FeedbackBanner';
import { ShareContactModal } from './ShareContactModal';

interface ContactDetailsScreenProps {
  ownerUserId: string;
  contact: VoicePayContact;
  onBackToContacts: () => void;
  onStartSendMoney: (contact: VoicePayContact) => void;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function ContactDetailsScreen({
  ownerUserId,
  contact,
  onBackToContacts,
  onStartSendMoney,
}: ContactDetailsScreenProps) {
  const [isHistoryExpanded, setIsHistoryExpanded] = useState(true);
  const [directionFilter, setDirectionFilter] =
    useState<ContactTransactionDirection>('ALL');
  const [dateRangeFilter, setDateRangeFilter] =
    useState<ContactTransactionDateRange>('ALL');
  const [transactions, setTransactions] = useState<ContactTransactionItem[]>([]);
  const [isLoadingTx, setIsLoadingTx] = useState(true);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [copiedWallet, setCopiedWallet] = useState(false);

  const historySectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let active = true;
    setIsLoadingTx(true);

    contactsService
      .getContactTransactions(ownerUserId, contact.contact_id, {
        direction: directionFilter,
        dateRange: dateRangeFilter,
      })
      .then((items) => {
        if (active) setTransactions(items);
      })
      .finally(() => {
        if (active) setIsLoadingTx(false);
      });

    return () => {
      active = false;
    };
  }, [ownerUserId, contact.contact_id, directionFilter, dateRangeFilter]);

  const handleCopyWalletId = async () => {
    if (!contact.wallet_id) return;
    try {
      await navigator.clipboard.writeText(contact.wallet_id);
      setCopiedWallet(true);
      window.setTimeout(() => setCopiedWallet(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleOpenHistory = () => {
    setIsHistoryExpanded(true);
    window.setTimeout(() => {
      historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const initials = getUserInitials(contact.contact_name);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {/* Back Navigation */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToContacts}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] hover:bg-[#102342]/8 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Contacts</span>
        </button>

        <span className="text-xs font-semibold text-[#102342]/65">
          Development Contact Profile
        </span>
      </div>

      {/* Contact Hero Card */}
      <section
        aria-label="Contact profile summary"
        className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-7 space-y-5 shadow-md"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-16 h-16 rounded-2xl overflow-hidden bg-[#FFB020] text-[#102342] flex items-center justify-center shrink-0">
              {contact.profile_image ? (
                <img
                  src={contact.profile_image}
                  alt={contact.contact_name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span
                  className="text-xl font-bold tracking-tight"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {initials}
                </span>
              )}
            </div>

            <div className="min-w-0 space-y-1">
              <p className="text-xs font-semibold text-[#FFB020]">
                Registered VoicePay Development Member
              </p>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F3E4C6] truncate">
                {contact.contact_name}
              </h1>
              <p
                className="text-xs sm:text-sm text-[#F3E4C6]/80 tabular-nums"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {contact.masked_mobile}
              </p>
            </div>
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onStartSendMoney(contact)}
              className="min-h-[46px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.98] text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              <span>Send Money</span>
            </button>

            <button
              type="button"
              onClick={() => setIsShareOpen(true)}
              className="min-h-[46px] px-4 rounded-xl border border-[#F3E4C6]/25 hover:bg-[#F3E4C6]/10 text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Share2 className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
              <span>Share Contact</span>
            </button>
          </div>
        </div>

        {/* Action Hint */}
        <p className="text-xs text-[#F3E4C6]/70 pt-3 border-t border-[#F3E4C6]/12">
          Selecting Send Money opens the Stage 3/4 payment flow with {contact.contact_name}{' '}
          pre-selected. Payments are never executed automatically without your explicit
          confirmation and authentication.
        </p>
      </section>

      {/* Contact Wallet & Verification Details */}
      <section
        aria-label="Contact wallet information"
        className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-7 space-y-5 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#102342]/10">
          <div>
            <p className="text-xs font-semibold text-[#C47F05]">Public Member Information</p>
            <h2 className="text-lg font-bold tracking-tight text-[#102342]">
              Wallet &amp; Registration Details
            </h2>
          </div>
          <button
            type="button"
            onClick={handleOpenHistory}
            className="min-h-[42px] px-3.5 rounded-xl border border-[#102342]/18 hover:bg-[#102342]/8 text-xs font-semibold text-[#102342] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <History className="w-3.5 h-3.5 text-[#C47F05]" aria-hidden="true" />
            <span>View Transaction History</span>
          </button>
        </div>

        <dl className="divide-y divide-[#102342]/10 text-sm">
          <div className="py-3.5 first:pt-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="min-w-0">
              <dt className="text-xs font-medium text-[#102342]/65 inline-flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-[#C47F05]" aria-hidden="true" />
                Wallet ID (development)
              </dt>
              <dd
                className="font-semibold text-[#102342] break-all mt-0.5"
                style={{ fontFamily: contact.wallet_id ? 'var(--font-mono)' : undefined }}
              >
                {contact.wallet_id ?? 'Not issued yet'}
              </dd>
            </div>
            {contact.wallet_id && (
              <button
                type="button"
                onClick={handleCopyWalletId}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-center cursor-pointer"
              >
                {copiedWallet ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                    <span>Copy Wallet ID</span>
                  </>
                )}
              </button>
            )}
          </div>

          <div className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <dt className="text-xs font-medium text-[#102342]/65">
              Public blockchain address
            </dt>
            <dd className="font-medium text-[#102342]/80">
              {contact.public_blockchain_address ?? 'Not linked'}
            </dd>
          </div>

          <div className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <dt className="text-xs font-medium text-[#102342]/65">
              VoicePay registration status
            </dt>
            <dd className="font-semibold text-[#102342]">
              Registered VoicePay member (development directory)
            </dd>
          </div>

          <div className="py-3.5 last:pb-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <dt className="text-xs font-medium text-[#102342]/65 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#C47F05]" aria-hidden="true" />
              Verification status
            </dt>
            <dd className="font-semibold text-[#102342]">
              {contact.verification_status === 'DEMO_VERIFIED'
                ? 'Demo verified profile (fictional test contact)'
                : 'Unverified development contact'}
            </dd>
          </div>
        </dl>
      </section>

      {/* Contact-Scoped Transaction History */}
      <section
        ref={historySectionRef}
        aria-label={`Transaction history with ${contact.contact_name}`}
        className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-7 space-y-5 shadow-xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#102342]/10">
          <div>
            <p className="text-xs font-semibold text-[#C47F05]">
              Contact Transaction History
            </p>
            <h2 className="text-lg font-bold tracking-tight text-[#102342]">
              Activity with {contact.contact_name}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setIsHistoryExpanded((prev) => !prev)}
            className="min-h-[40px] px-3 rounded-xl border border-[#102342]/16 hover:bg-[#102342]/6 text-xs font-semibold text-[#102342] cursor-pointer"
          >
            {isHistoryExpanded ? 'Collapse' : 'Expand'}
          </button>
        </div>

        {isHistoryExpanded && (
          <div className="space-y-4">
            {/* Filters: Incoming / Outgoing & Date Range */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div
                role="group"
                aria-label="Filter transactions by direction"
                className="inline-flex rounded-xl bg-[#F3E4C6] border border-[#102342]/12 p-1 gap-1 self-start"
              >
                {(
                  [
                    { id: 'ALL', label: 'All' },
                    { id: 'OUTGOING', label: 'Outgoing' },
                    { id: 'INCOMING', label: 'Incoming' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDirectionFilter(tab.id)}
                    aria-pressed={directionFilter === tab.id}
                    className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      directionFilter === tab.id
                        ? 'bg-[#102342] text-[#F3E4C6]'
                        : 'text-[#102342]/75 hover:text-[#102342]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor="contact-tx-date-range"
                  className="text-xs font-semibold text-[#102342]/70 whitespace-nowrap"
                >
                  Date range
                </label>
                <select
                  id="contact-tx-date-range"
                  value={dateRangeFilter}
                  onChange={(e) =>
                    setDateRangeFilter(e.target.value as ContactTransactionDateRange)
                  }
                  className="min-h-[40px] px-3 rounded-xl bg-[#F3E4C6]/75 border border-[#102342]/16 text-xs font-semibold text-[#102342]"
                >
                  <option value="ALL">All dates</option>
                  <option value="LAST_7_DAYS">Last 7 days</option>
                  <option value="LAST_30_DAYS">Last 30 days</option>
                </select>
              </div>
            </div>

            {isLoadingTx ? (
              <div className="py-8 flex flex-col items-center justify-center gap-2 text-center">
                <Loader2 className="w-5 h-5 text-[#102342] animate-spin" aria-hidden="true" />
                <p className="text-xs text-[#102342]/70">
                  Loading authorized transactions for this contact…
                </p>
              </div>
            ) : transactions.length === 0 ? (
              <div className="rounded-2xl bg-[#F3E4C6]/65 border border-[#102342]/10 p-5 text-center space-y-2">
                <p className="text-sm font-semibold text-[#102342]">
                  No transactions with {contact.contact_name} yet
                </p>
                <p className="text-xs text-[#102342]/70 max-w-md mx-auto leading-relaxed">
                  {directionFilter !== 'ALL' || dateRangeFilter !== 'ALL'
                    ? 'No demo transactions match your selected filter. Try switching to All dates or All directions.'
                    : 'Only authorized demo transactions completed during your active session appear here. VoicePay does not display fabricated transaction history.'}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {transactions.map((tx) => (
                  <div
                    key={tx.transactionId}
                    className="rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/12 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="w-10 h-10 rounded-xl bg-[#102342] text-[#FFB020] flex items-center justify-center shrink-0">
                        <ArrowUpRight className="w-4.5 h-4.5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-bold text-[#102342]">
                          Sent to {tx.contactName}
                        </p>
                        <p className="text-xs text-[#102342]/70">
                          {formatDateTime(tx.createdAt)} · {tx.paymentMode} ·{' '}
                          {tx.note ?? 'No note'}
                        </p>
                        <p
                          className="text-[11px] text-[#102342]/60 break-all"
                          style={{ fontFamily: 'var(--font-mono)' }}
                        >
                          {tx.transactionId} · DEMO ONLY
                        </p>
                      </div>
                    </div>

                    <div className="text-left sm:text-right shrink-0">
                      <p className="text-base font-bold tabular-nums text-[#102342]">
                        -{formatInrAmount(tx.amount)}
                      </p>
                      <p className="text-xs font-semibold text-[#15803D]">
                        Demo completed
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <FeedbackBanner tone="info" title="Scoped contact history">
              Results are strictly scoped to your authenticated account and{' '}
              {contact.contact_name}. Prepared for GET /contacts/{'{contact_id}'}/transactions
              in the future Python FastAPI backend.
            </FeedbackBanner>
          </div>
        )}
      </section>

      {/* Consent-gated Share Modal */}
      <ShareContactModal
        contact={contact}
        isOpen={isShareOpen}
        onClose={() => setIsShareOpen(false)}
      />
    </motion.div>
  );
}
