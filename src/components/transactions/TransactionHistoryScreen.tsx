import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Calendar,
  ChevronRight,
  HelpCircle,
  History,
  Landmark,
  Loader2,
  Mic,
  Plus,
  RotateCcw,
  Search,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useSettings } from '../../context/SettingsContext';
import {
  formatLifecycleStageLabel,
  formatTransactionStatusLabel,
  formatTransactionTypeLabel,
  transactionHistoryService,
} from '../../services/transactions/transactionHistoryService';
import { AuthenticatedRoute, VoicePayUser } from '../../types/auth';
import {
  DatePresetFilter,
  TransactionDirection,
  TransactionHistorySummary,
  TransactionPaymentMode,
  TransactionStatus,
  TransactionType,
  UserScopedTransactionView,
} from '../../types/transaction';
import { formatPaiseAsInr } from '../../utils/money';
import { FeedbackBanner } from '../FeedbackBanner';
import { HelpTopicId } from '../settings/HelpAndAboutViews';
import { TransactionDetailsScreen } from './TransactionDetailsScreen';

interface TransactionHistoryScreenProps {
  user: VoicePayUser;
  onNavigate: (route: AuthenticatedRoute) => void;
  onOpenWalletAddMoney: () => void;
  onOpenHelp?: (topic?: HelpTopicId) => void;
}

const DATE_PRESET_OPTIONS: Array<{ id: DatePresetFilter; label: string }> = [
  { id: 'ALL', label: 'All dates' },
  { id: 'TODAY', label: 'Today' },
  { id: 'YESTERDAY', label: 'Yesterday' },
  { id: 'LAST_7_DAYS', label: 'Last 7 days' },
  { id: 'LAST_30_DAYS', label: 'Last 30 days' },
  { id: 'THIS_MONTH', label: 'This month' },
  { id: 'PREVIOUS_MONTH', label: 'Previous month' },
  { id: 'CUSTOM', label: 'Custom range' },
];

const STATUS_OPTIONS: Array<{ id: 'ALL' | TransactionStatus; label: string }> = [
  { id: 'ALL', label: 'All statuses' },
  { id: 'INITIATED', label: 'Initiated' },
  { id: 'PENDING', label: 'Pending' },
  { id: 'PROCESSING', label: 'Processing' },
  { id: 'SUCCESSFUL', label: 'Successful' },
  { id: 'FAILED', label: 'Failed' },
  { id: 'CANCELLED', label: 'Cancelled' },
  { id: 'REVERSED', label: 'Reversed' },
];

const TYPE_OPTIONS: Array<{ id: 'ALL' | TransactionType; label: string }> = [
  { id: 'ALL', label: 'All types' },
  { id: 'BANK_TO_WALLET', label: 'Bank to Wallet' },
  { id: 'WALLET_TO_WALLET', label: 'Wallet to Wallet' },
  { id: 'WALLET_TO_BANK', label: 'Wallet to Bank' },
];

function formatLocalTimestamp(iso: string): string {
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

function getStatusColorClass(status: TransactionStatus): string {
  switch (status) {
    case 'SUCCESSFUL':
      return 'text-[#15803D]';
    case 'FAILED':
    case 'CANCELLED':
      return 'text-[#B42318]';
    case 'REVERSED':
      return 'text-[#102342]/75';
    default:
      return 'text-[#C47F05]';
  }
}

export function TransactionHistoryScreen({
  user,
  onNavigate,
  onOpenWalletAddMoney,
  onOpenHelp,
}: TransactionHistoryScreenProps) {
  const { settings, updatePrivacySecurity, t } = useSettings();
  const hideSensitive = settings.privacySecurity.hideSensitiveTransactionDetails;
  const [searchQuery, setSearchQuery] = useState('');
  const [direction, setDirection] = useState<'ALL' | TransactionDirection>('ALL');
  const [transactionType, setTransactionType] = useState<'ALL' | TransactionType>('ALL');
  const [status, setStatus] = useState<'ALL' | TransactionStatus>('ALL');
  const [paymentMode, setPaymentMode] = useState<'ALL' | TransactionPaymentMode>('ALL');
  const [datePreset, setDatePreset] = useState<DatePresetFilter>('ALL');

  // Custom date range draft vs applied inputs
  const [customStartDraft, setCustomStartDraft] = useState('');
  const [customEndDraft, setCustomEndDraft] = useState('');
  const [appliedStartDate, setAppliedStartDate] = useState('');
  const [appliedEndDate, setAppliedEndDate] = useState('');

  const [items, setItems] = useState<UserScopedTransactionView[]>([]);
  const [summary, setSummary] = useState<TransactionHistorySummary>({
    total_count: 0,
    total_incoming_paise: 0,
    total_outgoing_paise: 0,
    successful_count: 0,
    pending_count: 0,
    failed_count: 0,
    cancelled_count: 0,
    reversed_count: 0,
  });
  const [dateRangeError, setDateRangeError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedView, setSelectedView] = useState<UserScopedTransactionView | null>(null);

  const totalAccountRecords = transactionHistoryService.getUserTransactionCountSnapshot(
    user.id,
  );

  const loadHistory = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await transactionHistoryService.getHistory(user.id, {
        date_preset: datePreset,
        start_date: datePreset === 'CUSTOM' ? appliedStartDate : undefined,
        end_date: datePreset === 'CUSTOM' ? appliedEndDate : undefined,
        direction,
        transaction_type: transactionType,
        status,
        payment_mode: paymentMode,
        search: searchQuery,
      });
      setItems(response.items);
      setSummary(response.summary);
      setDateRangeError(response.dateRangeError);
    } finally {
      setIsLoading(false);
    }
  }, [
    user.id,
    datePreset,
    appliedStartDate,
    appliedEndDate,
    direction,
    transactionType,
    status,
    paymentMode,
    searchQuery,
  ]);

  useEffect(() => {
    loadHistory();
    return transactionHistoryService.subscribe(() => {
      loadHistory();
    });
  }, [loadHistory]);

  if (selectedView) {
    return (
      <TransactionDetailsScreen
        view={selectedView}
        onBackToHistory={() => setSelectedView(null)}
      />
    );
  }

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    direction !== 'ALL' ||
    transactionType !== 'ALL' ||
    status !== 'ALL' ||
    paymentMode !== 'ALL' ||
    datePreset !== 'ALL';

  const handleApplyCustomDates = (event: React.FormEvent) => {
    event.preventDefault();
    setDatePreset('CUSTOM');
    setAppliedStartDate(customStartDraft);
    setAppliedEndDate(customEndDraft);
  };

  const handleClearCustomDates = () => {
    setCustomStartDraft('');
    setCustomEndDraft('');
    setAppliedStartDate('');
    setAppliedEndDate('');
    setDateRangeError(null);
    if (datePreset === 'CUSTOM') {
      setDatePreset('ALL');
    }
  };

  const handleResetAllFilters = () => {
    setSearchQuery('');
    setDirection('ALL');
    setTransactionType('ALL');
    setStatus('ALL');
    setPaymentMode('ALL');
    setDatePreset('ALL');
    setCustomStartDraft('');
    setCustomEndDraft('');
    setAppliedStartDate('');
    setAppliedEndDate('');
    setDateRangeError(null);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {/* Top Navigation Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>{t('nav.backToHome')}</span>
        </button>

        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
            Account-Scoped History
          </span>
          {onOpenHelp && (
            <button
              type="button"
              onClick={() => onOpenHelp('transaction_statuses')}
              aria-label="Transaction history help"
              className="min-h-[40px] px-3 rounded-xl border border-[#102342]/16 dark:border-[#F3E4C6]/20 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
              <span>{t('common.help')}</span>
            </button>
          )}
        </div>
      </div>

      {hideSensitive && (
        <div className="rounded-2xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#FFB020]/45 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#102342] dark:text-[#F3E4C6]">
          <span>{t('transactions.sensitiveHidden')}</span>
          <button
            type="button"
            onClick={() =>
              updatePrivacySecurity('hideSensitiveTransactionDetails', false)
            }
            className="font-semibold text-[#C47F05] dark:text-[#FFB020] hover:underline cursor-pointer"
          >
            Reveal details
          </button>
        </div>
      )}

      {/* 1. NAVY SUMMARY DASHBOARD HEADER */}
      <section
        aria-label="Transaction history summary"
        className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-7 space-y-6 shadow-md border border-[#F3E4C6]/12"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#FFB020]">
              DEMO TRANSACTIONS · NO REAL MONEY TRANSFERRED
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F3E4C6]">
              {t('transactions.title')}
            </h1>
            <p className="text-xs sm:text-sm text-[#F3E4C6]/75">
              Showing {summary.total_count}{' '}
              {summary.total_count === 1 ? 'transaction' : 'transactions'} for{' '}
              {user.fullName}
              {hasActiveFilters ? ' (filtered)' : ''}
            </p>
          </div>

          <span className="w-11 h-11 rounded-2xl bg-[#FFB020]/15 border border-[#FFB020]/35 text-[#FFB020] flex items-center justify-center shrink-0">
            <History className="w-5 h-5" aria-hidden="true" />
          </span>
        </div>

        {/* Incoming / Outgoing Summary (Exact Integer Paise — Successful Only) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/14 p-4 space-y-1">
            <p className="text-xs font-medium text-[#F3E4C6]/70 inline-flex items-center gap-1.5">
              <ArrowDownLeft className="w-3.5 h-3.5 text-[#4ADE80]" aria-hidden="true" />
              Incoming Summary (Successful)
            </p>
            <p className="text-2xl sm:text-3xl font-bold text-[#F3E4C6] tabular-nums">
              {hideSensitive ? '₹•••••' : formatPaiseAsInr(summary.total_incoming_paise)}
            </p>
          </div>

          <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/14 p-4 space-y-1">
            <p className="text-xs font-medium text-[#F3E4C6]/70 inline-flex items-center gap-1.5">
              <ArrowUpRight className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
              Outgoing Summary (Successful)
            </p>
            <p className="text-2xl sm:text-3xl font-bold text-[#FFB020] tabular-nums">
              {hideSensitive ? '₹•••••' : formatPaiseAsInr(summary.total_outgoing_paise)}
            </p>
          </div>
        </div>

        {/* Clean Unboxed Status Breakdown Line (Zero Pills) */}
        <p className="text-xs text-[#F3E4C6]/75 tabular-nums pt-1 border-t border-[#F3E4C6]/12">
          Successful: <strong className="text-[#F3E4C6]">{summary.successful_count}</strong>{' '}
          · Pending: <strong className="text-[#F3E4C6]">{summary.pending_count}</strong> ·
          Failed: <strong className="text-[#F3E4C6]">{summary.failed_count}</strong> ·
          Cancelled: <strong className="text-[#F3E4C6]">{summary.cancelled_count}</strong> ·
          Reversed: <strong className="text-[#F3E4C6]">{summary.reversed_count}</strong>
        </p>
      </section>

      {/* 2. SEARCH & MULTI-FILTER PANEL */}
      <section
        aria-label="Search and filter transactions"
        className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-6 space-y-4 shadow-xs"
      >
        {/* Search Bar */}
        <div className="relative">
          <Search
            className="w-4.5 h-4.5 text-[#102342]/55 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by recipient, sender, masked mobile digits, transaction ID, or reference ID…"
            aria-label="Search transactions"
            className="w-full min-h-[48px] pl-11 pr-12 rounded-2xl bg-[#F3E4C6]/70 border border-[#102342]/18 text-sm text-[#102342] placeholder:text-[#102342]/50 focus:outline-none focus:border-[#102342]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#102342]/65 hover:text-[#102342] hover:bg-[#102342]/8 absolute right-1 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Direction Segmented Control + Dropdown Filters */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          {/* Direction Filter */}
          <div className="lg:col-span-4 space-y-1">
            <span className="block text-xs font-semibold text-[#102342]/75">Direction</span>
            <div
              role="group"
              aria-label="Filter by direction"
              className="grid grid-cols-3 rounded-xl bg-[#F3E4C6] border border-[#102342]/14 p-1 gap-1"
            >
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'INCOMING', label: 'Incoming' },
                  { id: 'OUTGOING', label: 'Outgoing' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDirection(opt.id)}
                  aria-pressed={direction === opt.id}
                  className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    direction === opt.id
                      ? 'bg-[#102342] text-[#F3E4C6]'
                      : 'text-[#102342]/75 hover:text-[#102342]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Date Preset Filter */}
          <div className="lg:col-span-2 space-y-1">
            <label
              htmlFor="tx-filter-date"
              className="block text-xs font-semibold text-[#102342]/75"
            >
              Date
            </label>
            <select
              id="tx-filter-date"
              value={datePreset}
              onChange={(e) => {
                const next = e.target.value as DatePresetFilter;
                setDatePreset(next);
                if (next !== 'CUSTOM') {
                  setDateRangeError(null);
                }
              }}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#F3E4C6]/75 border border-[#102342]/16 text-xs font-semibold text-[#102342]"
            >
              {DATE_PRESET_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Transaction Type Filter */}
          <div className="lg:col-span-2 space-y-1">
            <label
              htmlFor="tx-filter-type"
              className="block text-xs font-semibold text-[#102342]/75"
            >
              Type
            </label>
            <select
              id="tx-filter-type"
              value={transactionType}
              onChange={(e) =>
                setTransactionType(e.target.value as 'ALL' | TransactionType)
              }
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#F3E4C6]/75 border border-[#102342]/16 text-xs font-semibold text-[#102342]"
            >
              {TYPE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Status Filter */}
          <div className="lg:col-span-2 space-y-1">
            <label
              htmlFor="tx-filter-status"
              className="block text-xs font-semibold text-[#102342]/75"
            >
              Status
            </label>
            <select
              id="tx-filter-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as 'ALL' | TransactionStatus)}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#F3E4C6]/75 border border-[#102342]/16 text-xs font-semibold text-[#102342]"
            >
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Online / Offline Mode Filter */}
          <div className="lg:col-span-2 space-y-1">
            <label
              htmlFor="tx-filter-mode"
              className="block text-xs font-semibold text-[#102342]/75"
            >
              Mode
            </label>
            <select
              id="tx-filter-mode"
              value={paymentMode}
              onChange={(e) =>
                setPaymentMode(e.target.value as 'ALL' | TransactionPaymentMode)
              }
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#F3E4C6]/75 border border-[#102342]/16 text-xs font-semibold text-[#102342]"
            >
              <option value="ALL">Online &amp; Offline</option>
              <option value="ONLINE">Online only</option>
              <option value="OFFLINE">Offline only</option>
            </select>
          </div>
        </div>

        {/* Custom Date Range Controls */}
        {datePreset === 'CUSTOM' && (
          <form
            onSubmit={handleApplyCustomDates}
            className="rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/14 p-4 space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-[#102342]">
              <Calendar className="w-4 h-4 text-[#C47F05]" aria-hidden="true" />
              <span>Custom Date Range (Local Time)</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div className="space-y-1">
                <label
                  htmlFor="tx-custom-start"
                  className="block text-xs font-semibold text-[#102342]/75"
                >
                  Start date
                </label>
                <input
                  id="tx-custom-start"
                  type="date"
                  value={customStartDraft}
                  onChange={(e) => setCustomStartDraft(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#FAF3E3] border border-[#102342]/18 text-xs font-semibold text-[#102342]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="tx-custom-end"
                  className="block text-xs font-semibold text-[#102342]/75"
                >
                  End date
                </label>
                <input
                  id="tx-custom-end"
                  type="date"
                  value={customEndDraft}
                  onChange={(e) => setCustomEndDraft(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#FAF3E3] border border-[#102342]/18 text-xs font-semibold text-[#102342]"
                />
              </div>

              <button
                type="submit"
                className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] text-xs font-semibold cursor-pointer"
              >
                Apply Filter
              </button>

              <button
                type="button"
                onClick={handleClearCustomDates}
                className="min-h-[44px] px-4 rounded-xl border border-[#102342]/20 hover:bg-[#102342]/8 text-[#102342] text-xs font-semibold cursor-pointer"
              >
                Clear Dates
              </button>
            </div>
          </form>
        )}

        {dateRangeError && <FeedbackBanner tone="error">{dateRangeError}</FeedbackBanner>}

        {hasActiveFilters && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleResetAllFilters}
              className="min-h-[38px] px-3 rounded-xl text-xs font-semibold text-[#102342] hover:bg-[#102342]/8 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#C47F05]" aria-hidden="true" />
              <span>Reset All Filters</span>
            </button>
          </div>
        )}
      </section>

      {/* 3. TRANSACTION LIST / EMPTY STATES */}
      <section
        aria-label="Transaction records list"
        className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-6 shadow-xs"
      >
        {isLoading ? (
          <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-center">
            <Loader2 className="w-6 h-6 text-[#102342] animate-spin" aria-hidden="true" />
            <p className="text-sm font-medium text-[#102342]/70">
              Loading your transaction history…
            </p>
          </div>
        ) : items.length === 0 ? (
          totalAccountRecords === 0 && !hasActiveFilters ? (
            <div className="rounded-2xl bg-[#F3E4C6]/65 border border-[#102342]/10 p-7 text-center space-y-4">
              <span className="w-12 h-12 rounded-2xl bg-[#102342] text-[#FFB020] inline-flex items-center justify-center mx-auto">
                <History className="w-6 h-6" aria-hidden="true" />
              </span>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h2 className="text-lg font-bold text-[#102342]">No transactions yet</h2>
                <p className="text-xs sm:text-sm text-[#102342]/75 leading-relaxed">
                  VoicePay never displays fabricated sample transactions. Add DEMO INR
                  credits in Wallet or complete a voice payment to see your real development
                  transactions and receipts here.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onOpenWalletAddMoney}
                  className="min-h-[44px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-xs inline-flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Add DEMO Money in Wallet</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('home')}
                  className="min-h-[44px] px-5 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] font-semibold text-xs inline-flex items-center gap-2 cursor-pointer"
                >
                  <Mic className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
                  <span>Start Voice Payment</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-[#F3E4C6]/65 border border-[#102342]/10 p-7 text-center space-y-3">
              <p className="text-base font-bold text-[#102342]">
                No matching transactions found
              </p>
              <p className="text-xs sm:text-sm text-[#102342]/75 max-w-md mx-auto">
                Try adjusting your search keywords, date range, direction, type, mode, or
                status filters.
              </p>
              <button
                type="button"
                onClick={handleResetAllFilters}
                className="min-h-[44px] px-5 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] text-xs font-semibold cursor-pointer"
              >
                Clear Search &amp; Filters
              </button>
            </div>
          )
        ) : (
          <ul aria-label="Transactions" className="divide-y divide-[#102342]/10">
            {items.map((view) => {
              const { record, direction: dir, description } = view;
              const isIncoming = dir === 'INCOMING';
              const isOffline = record.payment_mode === 'OFFLINE';
              const isBankDeposit = record.transaction_type === 'BANK_TO_WALLET';
              const isBankWithdrawal = record.transaction_type === 'WALLET_TO_BANK';

              const RowIcon = isOffline
                ? WifiOff
                : isBankDeposit || isBankWithdrawal
                  ? Landmark
                  : isIncoming
                    ? ArrowDownLeft
                    : ArrowUpRight;

              const iconBoxClass = isOffline
                ? 'bg-[#102342] text-[#FFB020] ring-2 ring-[#FFB020]/50'
                : isBankDeposit
                  ? 'bg-[#15803D] text-[#FAF3E3]'
                  : isBankWithdrawal
                    ? 'bg-[#C47F05] text-[#FAF3E3]'
                    : isIncoming
                      ? 'bg-[#15803D]/15 text-[#15803D]'
                      : 'bg-[#102342] text-[#FFB020]';

              return (
                <li key={record.transaction_id} className="py-1.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => setSelectedView(view)}
                    className="w-full min-h-[74px] px-3 py-3 rounded-2xl hover:bg-[#F3E4C6]/80 active:scale-[0.995] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#FFB020]"
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <span
                        aria-hidden="true"
                        className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${iconBoxClass}`}
                      >
                        <RowIcon className="w-5 h-5" />
                      </span>

                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm sm:text-base font-bold text-[#102342] truncate">
                          {description}
                        </p>
                        <p className="text-xs text-[#102342]/75">
                          {formatTransactionTypeLabel(record.transaction_type)} ·{' '}
                          {isIncoming ? 'Incoming' : 'Outgoing'} ·{' '}
                          <span className="inline-flex items-center gap-1">
                            {isOffline ? (
                              <WifiOff className="w-3 h-3 inline text-[#C47F05]" aria-hidden="true" />
                            ) : (
                              <Wifi className="w-3 h-3 inline text-[#102342]/60" aria-hidden="true" />
                            )}
                            {record.payment_mode}
                          </span>
                        </p>
                        <p className="text-xs text-[#102342]/65">
                          {formatLocalTimestamp(record.created_at)}
                          {isOffline ? ` · ${formatLifecycleStageLabel(record)}` : ''}
                        </p>
                        <p
                          className="text-[11px] text-[#102342]/55 truncate"
                          style={{ fontFamily: 'var(--font-mono)' }}
                        >
                          {record.transaction_id}
                          {record.reference_id ? ` · Ref: ${record.reference_id}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 pl-14 sm:pl-0 shrink-0">
                      <p
                        className={`text-base sm:text-lg font-bold tabular-nums ${
                          isIncoming ? 'text-[#15803D]' : 'text-[#102342]'
                        }`}
                      >
                        {hideSensitive
                          ? '₹•••••'
                          : `${isIncoming ? '+' : '-'}${formatPaiseAsInr(record.amount_paise)}`}
                      </p>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-xs font-bold ${getStatusColorClass(
                            record.status,
                          )}`}
                        >
                          {formatTransactionStatusLabel(record.status)}
                        </span>
                        <ChevronRight
                          className="w-4 h-4 text-[#102342]/40 hidden sm:inline"
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </motion.div>
  );
}
