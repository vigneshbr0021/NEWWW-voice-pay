import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  HelpCircle,
  History,
  Landmark,
  Layers,
  Loader2,
  Lock,
  Mic,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Users,
  Wallet as WalletIcon,
  WifiOff,
  GitBranch,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useSettings } from '../../context/SettingsContext';
import { offlineMoneyService } from '../../services/offline/offlineMoneyService';
import { walletService } from '../../services/wallet/walletService';
import { AuthenticatedRoute, VoicePayUser } from '../../types/auth';
import {
  Wallet,
  WalletActivity,
  WalletLimitsSummary,
} from '../../types/wallet';
import {
  formatPaiseAsInr,
  isValidNonNegativePaise,
  parseRupeeInputToPaise,
} from '../../utils/money';
import { FeedbackBanner } from '../FeedbackBanner';
import { OfflineHubTab, OfflineMoneyScreen } from '../offline/OfflineMoneyScreen';
import { HelpTopicId } from '../settings/HelpAndAboutViews';
import { AddMoneyView } from './AddMoneyView';
import { ReceiveMoneyView } from './ReceiveMoneyView';
import { WithdrawToBankView } from './WithdrawToBankView';

export type WalletSubView = 'dashboard' | 'add-money' | 'receive' | 'withdraw' | 'offline';

interface WalletScreenProps {
  user: VoicePayUser;
  initialSubView?: WalletSubView;
  onSubViewConsumed?: () => void;
  onNavigate: (route: AuthenticatedRoute) => void;
  onOpenQrPayment: () => void;
  onOpenHelp?: (topic?: HelpTopicId) => void;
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

function formatActivityTypeLabel(type: WalletActivity['activity_type']): string {
  switch (type) {
    case 'DEMO_RECHARGE':
      return 'Demo recharge';
    case 'DEMO_TRANSFER':
      return 'Demo transfer';
    case 'DEMO_WITHDRAWAL':
      return 'Demo bank withdrawal';
    case 'OFFLINE_RESERVATION':
      return 'Offline reservation';
    case 'OFFLINE_RELEASE':
      return 'Offline release';
    case 'SYNC_UPDATE':
      return 'Synchronization update';
  }
}

function formatActivityStatusLabel(status: WalletActivity['status']): string {
  switch (status) {
    case 'COMPLETED_DEMO':
      return 'Completed (DEMO)';
    case 'PENDING_SYNC':
      return 'Pending sync (DEMO)';
    case 'RECONCILED_DEMO':
      return 'Reconciled (DEMO)';
    case 'FAILED':
      return 'Failed';
  }
}

export function WalletScreen({
  user,
  initialSubView = 'dashboard',
  onSubViewConsumed,
  onNavigate,
  onOpenQrPayment,
  onOpenHelp,
}: WalletScreenProps) {
  const { settings, updatePrivacySecurity, t } = useSettings();
  const [subView, setSubView] = useState<WalletSubView>(initialSubView);
  const [offlineInitialTab, setOfflineInitialTab] = useState<OfflineHubTab>('dashboard');
  const [, setOfflineTick] = useState(0);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [activities, setActivities] = useState<WalletActivity[]>([]);
  const [limits, setLimits] = useState<WalletLimitsSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const isBalanceVisible = settings.privacySecurity.showWalletBalance;
  const [copiedWalletId, setCopiedWalletId] = useState(false);
  const [showSendChooser, setShowSendChooser] = useState(false);

  // Controlled development Offline Reserve Preparation panel
  const [showOfflinePrep, setShowOfflinePrep] = useState(false);
  const [offlineAmountInput, setOfflineAmountInput] = useState('100');
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [offlineFeedback, setOfflineFeedback] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const refreshWalletData = useCallback(async () => {
    try {
      const [loadedWallet, loadedActivity, loadedLimits] = await Promise.all([
        walletService.getWallet(user.id),
        walletService.getWalletActivity(user.id),
        walletService.getLimits(user.id),
      ]);
      setWallet(loadedWallet);
      setActivities(loadedActivity);
      setLimits(loadedLimits);
      setLoadError(null);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load VoicePay wallet right now.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    setIsLoading(true);
    refreshWalletData();
    const unsubscribeWallet = walletService.subscribe((updatedUserId) => {
      if (updatedUserId === user.id) {
        refreshWalletData();
      }
    });
    const unsubscribeOffline = offlineMoneyService.subscribe(() => {
      setOfflineTick((n) => n + 1);
    });
    return () => {
      unsubscribeWallet();
      unsubscribeOffline();
    };
  }, [refreshWalletData, user.id]);

  const offlineSummary = offlineMoneyService.getOfflineWalletSummary(user.id, user.fullName);

  const openOfflineHub = (tab: OfflineHubTab = 'dashboard') => {
    setOfflineInitialTab(tab);
    setSubView('offline');
  };

  useEffect(() => {
    if (initialSubView !== 'dashboard') {
      setSubView(initialSubView);
      onSubViewConsumed?.();
    }
  }, [initialSubView, onSubViewConsumed]);

  const maskOrFormat = (paise: number) =>
    isBalanceVisible ? formatPaiseAsInr(paise) : '₹•••••';

  const handleCopyWalletId = async () => {
    if (!wallet?.wallet_id) return;
    try {
      await navigator.clipboard.writeText(wallet.wallet_id);
      setCopiedWalletId(true);
      window.setTimeout(() => setCopiedWalletId(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleReserveOffline = async () => {
    if (offlineBusy) return;
    setOfflineFeedback(null);
    const parsed = parseRupeeInputToPaise(offlineAmountInput);
    if (!parsed.ok) {
      setOfflineFeedback({ tone: 'error', message: parsed.error });
      return;
    }
    setOfflineBusy(true);
    try {
      const updated = await walletService.reserveOfflineValue(user.id, parsed.paise);
      setWallet(updated);
      setOfflineFeedback({
        tone: 'success',
        message: `Reserved ${formatPaiseAsInr(parsed.paise)} from available balance into the offline pool. Total wallet value remains ${formatPaiseAsInr(updated.total_wallet_value)}.`,
      });
    } catch (err) {
      setOfflineFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Unable to reserve offline value.',
      });
    } finally {
      setOfflineBusy(false);
    }
  };

  const handleReleaseOffline = async () => {
    if (offlineBusy) return;
    setOfflineFeedback(null);
    const parsed = parseRupeeInputToPaise(offlineAmountInput);
    if (!parsed.ok) {
      setOfflineFeedback({ tone: 'error', message: parsed.error });
      return;
    }
    setOfflineBusy(true);
    try {
      const updated = await walletService.releaseReservedValue(user.id, parsed.paise);
      setWallet(updated);
      setOfflineFeedback({
        tone: 'success',
        message: `Released ${formatPaiseAsInr(parsed.paise)} back to available balance.`,
      });
    } catch (err) {
      setOfflineFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Unable to release reserved value.',
      });
    } finally {
      setOfflineBusy(false);
    }
  };

  const hasValidReconciledTotal = Boolean(
    wallet &&
      isValidNonNegativePaise(wallet.available_balance) &&
      isValidNonNegativePaise(wallet.reserved_offline_balance) &&
      isValidNonNegativePaise(wallet.pending_sync_balance) &&
      wallet.total_wallet_value ===
        wallet.available_balance +
          wallet.reserved_offline_balance +
          wallet.pending_sync_balance,
  );

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {loadError && (
        <FeedbackBanner tone="error" title="Wallet unavailable">
          {loadError}
        </FeedbackBanner>
      )}

      {isLoading || !wallet ? (
        <div className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-10 flex flex-col items-center justify-center gap-3 text-center">
          <Loader2 className="w-7 h-7 text-[#102342] animate-spin" aria-hidden="true" />
          <p className="text-sm font-medium text-[#102342]/75">Loading VoicePay Wallet…</p>
        </div>
      ) : subView === 'add-money' ? (
        <AddMoneyView
          userId={user.id}
          userName={user.fullName}
          wallet={wallet}
          onWalletUpdated={(next) => {
            setWallet(next);
            refreshWalletData();
          }}
          onBackToWallet={() => setSubView('dashboard')}
        />
      ) : subView === 'receive' ? (
        <ReceiveMoneyView
          user={user}
          wallet={wallet}
          onBackToWallet={() => setSubView('dashboard')}
        />
      ) : subView === 'withdraw' ? (
        <WithdrawToBankView
          userId={user.id}
          userName={user.fullName}
          wallet={wallet}
          onWalletUpdated={(next) => {
            setWallet(next);
            refreshWalletData();
          }}
          onBackToWallet={() => setSubView('dashboard')}
        />
      ) : subView === 'offline' ? (
        <OfflineMoneyScreen
          user={user}
          onlineWallet={wallet}
          initialTab={offlineInitialTab}
          onBackToWallet={() => setSubView('dashboard')}
          onOnlineWalletChanged={() => {
            void refreshWalletData();
          }}
        />
      ) : (
        <>
          {/* Top Navigation Bar */}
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
                DEMO INR Wallet
              </span>
              {onOpenHelp && (
                <button
                  type="button"
                  onClick={() => onOpenHelp('bank_to_wallet')}
                  aria-label="Wallet help"
                  className="min-h-[40px] px-3 rounded-xl border border-[#102342]/16 dark:border-[#F3E4C6]/20 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <HelpCircle className="w-3.5 h-3.5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
                  <span>{t('common.help')}</span>
                </button>
              )}
            </div>
          </div>

          {/* 1. MAIN NAVY WALLET CARD */}
          <section
            aria-label="VoicePay Wallet overview"
            className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-7 space-y-6 shadow-md border border-[#F3E4C6]/12"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <p className="text-xs font-semibold text-[#FFB020]">
                  DEMO WALLET · NO REAL MONEY HELD
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F3E4C6]">
                  {t('wallet.title')}
                </h1>
                <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-[#F3E4C6]/75">
                  {wallet.wallet_id ? (
                    <>
                      <span
                        className="break-all"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        Wallet ID: {wallet.wallet_id}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyWalletId}
                        className="min-h-[32px] px-2.5 rounded-lg border border-[#F3E4C6]/25 hover:bg-[#F3E4C6]/10 text-[11px] font-semibold text-[#F3E4C6] inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedWalletId ? (
                          <>
                            <Check className="w-3 h-3 text-[#FFB020]" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 text-[#FFB020]" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    <span>
                      Wallet ID: Not yet provisioned (available after wallet setup)
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  updatePrivacySecurity('showWalletBalance', !isBalanceVisible)
                }
                aria-label={isBalanceVisible ? t('wallet.hideBalance') : t('wallet.showBalance')}
                aria-pressed={!isBalanceVisible}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#F3E4C6]/25 hover:bg-[#F3E4C6]/10 text-[#F3E4C6] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                {isBalanceVisible ? (
                  <>
                    <EyeOff className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
                    <span>{t('wallet.hideBalance')}</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
                    <span>{t('wallet.showBalance')}</span>
                  </>
                )}
              </button>
            </div>

            {/* Primary Available Balance Display */}
            <div className="pt-2 space-y-1">
              <p className="text-xs font-medium text-[#F3E4C6]/70">
                {t('wallet.availableBalance')}
              </p>
              <p
                className="text-4xl sm:text-5xl font-bold tracking-tight text-[#FFB020] tabular-nums"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {maskOrFormat(wallet.available_balance)}
              </p>
              {hasValidReconciledTotal && (
                <p className="text-xs text-[#F3E4C6]/75 tabular-nums pt-1">
                  Total Wallet Value: {maskOrFormat(wallet.total_wallet_value)} · Currency:{' '}
                  {wallet.currency}
                </p>
              )}
            </div>

            {/* Primary Wallet Actions */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowSendChooser(false);
                  setSubView('add-money');
                }}
                className="min-h-[48px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.98] text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('wallet.addMoney')}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSendChooser((prev) => !prev)}
                aria-expanded={showSendChooser}
                className="min-h-[48px] px-4 rounded-xl bg-[#F3E4C6]/12 hover:bg-[#F3E4C6]/20 border border-[#F3E4C6]/20 text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Send className="w-4 h-4 text-[#FFB020] shrink-0" aria-hidden="true" />
                <span>{t('wallet.sendMoney')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowSendChooser(false);
                  setSubView('withdraw');
                }}
                className="min-h-[48px] px-4 rounded-xl bg-[#F3E4C6]/12 hover:bg-[#F3E4C6]/20 border border-[#F3E4C6]/20 text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Landmark className="w-4 h-4 text-[#FFB020] shrink-0" aria-hidden="true" />
                <span>Withdraw</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowSendChooser(false);
                  setSubView('receive');
                }}
                className="min-h-[48px] px-4 rounded-xl bg-[#F3E4C6]/12 hover:bg-[#F3E4C6]/20 border border-[#F3E4C6]/20 text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <ArrowDownLeft className="w-4 h-4 text-[#FFB020] shrink-0" aria-hidden="true" />
                <span>{t('wallet.receiveMoney')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowSendChooser(false);
                  onOpenQrPayment();
                }}
                className="col-span-2 sm:col-span-1 min-h-[48px] px-4 rounded-xl bg-[#F3E4C6]/12 hover:bg-[#F3E4C6]/20 border border-[#F3E4C6]/20 text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <QrCode className="w-4 h-4 text-[#FFB020] shrink-0" aria-hidden="true" />
                <span>{t('wallet.qrPayment')}</span>
              </button>
            </div>

            {/* Send Money Entry Point Chooser (reuses Stage 3/4/5 — never bypasses auth or deducts balance) */}
            {showSendChooser && (
              <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#FFB020]/35 p-4 space-y-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-bold text-[#F3E4C6]">
                    Start a payment via VoicePay
                  </p>
                  <p className="text-xs text-[#F3E4C6]/75">
                    Opening Send Money never deducts your balance. Every transfer goes through
                    recipient verification, Stage 4 confirmation, and authentication.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => onNavigate('contacts')}
                    className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Users className="w-4 h-4" aria-hidden="true" />
                    <span>Select Registered Contact</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('home')}
                    className="flex-1 min-h-[44px] px-4 rounded-xl border border-[#F3E4C6]/25 hover:bg-[#F3E4C6]/12 text-[#F3E4C6] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Mic className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
                    <span>Pay by Voice on Home</span>
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 2. DETAILED BALANCE BREAKDOWN (3 DISTINCT BUCKETS + RECONCILED TOTAL) */}
          <section
            aria-label="Wallet balance breakdown"
            className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-7 space-y-5 shadow-xs"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#102342]/10">
              <div>
                <p className="text-xs font-semibold text-[#C47F05]">
                  Exact Integer-Paise Accounting
                </p>
                <h2 className="text-lg font-bold tracking-tight text-[#102342]">
                  Balance Breakdown
                </h2>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowOfflinePrep((prev) => !prev);
                  setOfflineFeedback(null);
                }}
                className="min-h-[40px] px-3.5 rounded-xl border border-[#102342]/18 hover:bg-[#102342]/8 text-xs font-semibold text-[#102342] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-[#C47F05]" aria-hidden="true" />
                <span>
                  {showOfflinePrep
                    ? 'Hide Offline Pool Controls'
                    : 'Manage Offline Reserve (DEMO)'}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {/* A. Available Balance */}
              <div className="rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/12 p-4 space-y-1.5">
                <p className="text-xs font-semibold text-[#102342]/70">
                  A. Available Balance
                </p>
                <p className="text-2xl font-bold text-[#102342] tabular-nums">
                  {maskOrFormat(wallet.available_balance)}
                </p>
                <p className="text-xs text-[#102342]/70 leading-relaxed">
                  Spendable now for permitted transfers and offline reservations.
                </p>
              </div>

              {/* B. Reserved Offline Balance */}
              <div className="rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/12 p-4 space-y-1.5">
                <p className="text-xs font-semibold text-[#102342]/70">
                  B. Reserved Offline Balance
                </p>
                <p className="text-2xl font-bold text-[#102342] tabular-nums">
                  {maskOrFormat(wallet.reserved_offline_balance)}
                </p>
                <p className="text-xs text-[#102342]/70 leading-relaxed">
                  Held exclusively for future offline transfers; excluded from ordinary online
                  spending.
                </p>
              </div>

              {/* C. Pending Synchronization Balance */}
              <div className="rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/12 p-4 space-y-1.5">
                <p className="text-xs font-semibold text-[#102342]/70">
                  C. Pending Sync Balance
                </p>
                <p className="text-2xl font-bold text-[#102342] tabular-nums">
                  {maskOrFormat(wallet.pending_sync_balance)}
                </p>
                <p className="text-xs text-[#102342]/70 leading-relaxed">
                  Offline transfer value awaiting synchronization and reconciliation.
                </p>
              </div>
            </div>

            {/* Reconciled Total Wallet Value */}
            {hasValidReconciledTotal && (
              <div className="rounded-2xl bg-[#102342]/6 border border-[#102342]/14 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-bold text-[#102342]">
                    Total Wallet Value (Reconciled)
                  </p>
                  <p className="text-xs text-[#102342]/70">
                    Exact sum of Available + Reserved Offline + Pending Sync · Zero
                    double-counting
                  </p>
                </div>
                <p className="text-xl sm:text-2xl font-bold text-[#102342] tabular-nums">
                  {maskOrFormat(wallet.total_wallet_value)}
                </p>
              </div>
            )}

            {/* Controlled Offline Balance Preparation Panel */}
            {showOfflinePrep && (
              <div className="rounded-2xl bg-[#F3E4C6]/85 border border-[#102342]/16 p-4 sm:p-5 space-y-4">
                <div className="space-y-1">
                  <p className="text-sm font-bold text-[#102342]">
                    Offline Balance Preparation (Controlled DEMO Operation)
                  </p>
                  <p className="text-xs text-[#102342]/75 leading-relaxed">
                    Test reserving DEMO funds from Available Balance into Reserved Offline
                    Balance and releasing them back. Reserving immediately removes value from
                    Available Balance so the same value is never double-counted.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
                  <div className="flex-1 space-y-1">
                    <label
                      htmlFor="offline-prep-amount"
                      className="block text-xs font-semibold text-[#102342]"
                    >
                      Amount (INR)
                    </label>
                    <input
                      id="offline-prep-amount"
                      type="text"
                      inputMode="decimal"
                      value={offlineAmountInput}
                      onChange={(e) => {
                        setOfflineAmountInput(e.target.value);
                        setOfflineFeedback(null);
                      }}
                      disabled={offlineBusy}
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF3E3] border border-[#102342]/18 text-sm font-semibold tabular-nums text-[#102342]"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={offlineBusy}
                    onClick={handleReserveOffline}
                    className="min-h-[44px] px-4 rounded-xl bg-[#102342] hover:bg-[#1B345E] disabled:opacity-50 text-[#F3E4C6] text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Reserve Offline
                  </button>
                  <button
                    type="button"
                    disabled={offlineBusy || wallet.reserved_offline_balance === 0}
                    onClick={handleReleaseOffline}
                    className="min-h-[44px] px-4 rounded-xl border border-[#102342]/22 hover:bg-[#102342]/8 disabled:opacity-50 text-[#102342] text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Release to Available
                  </button>
                </div>

                {offlineFeedback && (
                  <FeedbackBanner tone={offlineFeedback.tone}>
                    {offlineFeedback.message}
                  </FeedbackBanner>
                )}

                <FeedbackBanner tone="demo" title="Stage 10 Transferable Offline Digital Money">
                  Use the Stage 10 Transferable Offline Digital Money Hub below to mint signed UTXO
                  offline outputs, transfer peer-to-peer offline via QR (including Swathi → Rahul →
                  Priya multi-hop chains), verify signatures, and synchronize pending transfers.
                </FeedbackBanner>
              </div>
            )}
          </section>

          {/* 2B. STAGE 10 TRANSFERABLE OFFLINE DIGITAL MONEY DASHBOARD SECTION */}
          <section
            aria-label="Transferable Offline Digital Money"
            className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-5 sm:p-7 space-y-5 shadow-sm border border-[#FFB020]/30"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#F3E4C6]/12 pb-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#FFB020]">
                  STAGE 10–11 · TRANSFERABLE OFFLINE DIGITAL MONEY & CRYPTOGRAPHIC SECURITY
                </p>
                <h2 className="text-xl font-bold tracking-tight text-[#F3E4C6] flex items-center gap-2">
                  <WifiOff className="w-5 h-5 text-[#FFB020]" aria-hidden="true" />
                  <span>Offline Digital Money Wallet</span>
                </h2>
                <p className="text-xs text-[#F3E4C6]/75 max-w-2xl">
                  Strictly separated from your Online Wallet Balance above. Transfer signed UTXO
                  digital value peer-to-peer offline via QR across multiple hops (Swathi → Rahul →
                  Priya) with Ed25519/ECDSA verification, hash-chained records, and double-spend
                  conflict detection.
                </p>
              </div>

              <button
                type="button"
                onClick={() => openOfflineHub('dashboard')}
                className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] text-xs font-bold inline-flex items-center gap-2 cursor-pointer shrink-0"
              >
                <WifiOff className="w-4 h-4" aria-hidden="true" />
                <span>Open Offline Money Hub</span>
              </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/14 p-3.5 space-y-0.5">
                <p className="text-[11px] font-semibold text-[#F3E4C6]/70">Total Offline Value</p>
                <p className="text-lg font-bold text-[#FFB020] tabular-nums">
                  {maskOrFormat(offlineSummary.total_offline_value_paise)}
                </p>
              </div>
              <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/14 p-3.5 space-y-0.5">
                <p className="text-[11px] font-semibold text-[#F3E4C6]/70">Available Offline</p>
                <p className="text-lg font-bold text-[#F3E4C6] tabular-nums">
                  {maskOrFormat(offlineSummary.available_offline_value_paise)}
                </p>
              </div>
              <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/14 p-3.5 space-y-0.5">
                <p className="text-[11px] font-semibold text-[#F3E4C6]/70">Pending Sync Value</p>
                <p className="text-lg font-bold text-[#F3E4C6] tabular-nums">
                  {maskOrFormat(offlineSummary.pending_sync_value_paise)}
                </p>
              </div>
              <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/14 p-3.5 space-y-0.5">
                <p className="text-[11px] font-semibold text-[#F3E4C6]/70">
                  Transfers · Sync Status
                </p>
                <p className="text-sm font-bold text-[#F3E4C6] tabular-nums">
                  {offlineSummary.offline_transfer_count} tx · {offlineSummary.last_sync_status}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <button
                type="button"
                onClick={() => openOfflineHub('send')}
                className="min-h-[44px] px-3 rounded-xl bg-[#F3E4C6]/14 hover:bg-[#F3E4C6]/22 border border-[#F3E4C6]/20 text-xs font-semibold text-[#F3E4C6] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                <span>Send Offline</span>
              </button>
              <button
                type="button"
                onClick={() => openOfflineHub('receive')}
                className="min-h-[44px] px-3 rounded-xl bg-[#F3E4C6]/14 hover:bg-[#F3E4C6]/22 border border-[#F3E4C6]/20 text-xs font-semibold text-[#F3E4C6] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ArrowDownLeft className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                <span>Receive Offline</span>
              </button>
              <button
                type="button"
                onClick={() => openOfflineHub('ownership')}
                className="min-h-[44px] px-3 rounded-xl bg-[#F3E4C6]/14 hover:bg-[#F3E4C6]/22 border border-[#F3E4C6]/20 text-xs font-semibold text-[#F3E4C6] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                <span>Ownership</span>
              </button>
              <button
                type="button"
                onClick={() => openOfflineHub('sync')}
                className="min-h-[44px] px-3 rounded-xl bg-[#F3E4C6]/14 hover:bg-[#F3E4C6]/22 border border-[#F3E4C6]/20 text-xs font-semibold text-[#F3E4C6] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                <span>Pending Sync</span>
              </button>
              <button
                type="button"
                onClick={() => openOfflineHub('verify')}
                className="min-h-[44px] px-3 rounded-xl bg-[#F3E4C6]/14 hover:bg-[#F3E4C6]/22 border border-[#F3E4C6]/20 text-xs font-semibold text-[#F3E4C6] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                <span>Verify Tx</span>
              </button>
              <button
                type="button"
                onClick={() => openOfflineHub('security')}
                className="min-h-[44px] px-3 rounded-xl bg-[#F3E4C6]/14 hover:bg-[#F3E4C6]/22 border border-[#FFB020]/35 text-xs font-semibold text-[#F3E4C6] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                <span>Security</span>
              </button>
            </div>
          </section>

          {/* 3. WALLET LIMITS SECTION */}
          {limits && (
            <section
              aria-label="Wallet limits"
              className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-7 space-y-4 shadow-xs"
            >
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#102342]/10">
                <div>
                  <p className="text-xs font-semibold text-[#C47F05]">
                    {limits.policy.policy_label}
                  </p>
                  <h2 className="text-lg font-bold tracking-tight text-[#102342]">
                    Wallet Limits
                  </h2>
                </div>
                <ShieldCheck
                  className="w-5 h-5 text-[#102342]/70 shrink-0 mt-1"
                  aria-hidden="true"
                />
              </div>

              <dl className="divide-y divide-[#102342]/10 text-sm">
                <div className="py-3 first:pt-0 flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-xs sm:text-sm font-medium text-[#102342]/75">
                    Maximum single transfer
                  </dt>
                  <dd className="font-bold text-[#102342] tabular-nums">
                    {formatPaiseAsInr(limits.policy.maximum_single_transfer)}
                  </dd>
                </div>

                <div className="py-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <dt className="text-xs sm:text-sm font-medium text-[#102342]/75">
                      Daily transfer limit
                    </dt>
                    <p className="text-xs text-[#102342]/60 tabular-nums">
                      Used today: {formatPaiseAsInr(limits.daily_transferred_paise)} ·
                      Remaining: {formatPaiseAsInr(limits.daily_remaining_paise)}
                    </p>
                  </div>
                  <dd className="font-bold text-[#102342] tabular-nums">
                    {formatPaiseAsInr(limits.policy.daily_transfer_limit)}
                  </dd>
                </div>

                <div className="py-3 flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-xs sm:text-sm font-medium text-[#102342]/75">
                    Maximum wallet balance
                  </dt>
                  <dd className="font-bold text-[#102342] tabular-nums">
                    {formatPaiseAsInr(limits.policy.maximum_wallet_balance)}
                  </dd>
                </div>

                <div className="py-3 flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-xs sm:text-sm font-medium text-[#102342]/75">
                    Maximum recharge per transaction
                  </dt>
                  <dd className="font-bold text-[#102342] tabular-nums">
                    {formatPaiseAsInr(limits.policy.maximum_recharge)}
                  </dd>
                </div>

                <div className="py-3 last:pb-0 flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-xs sm:text-sm font-medium text-[#102342]/75">
                    Offline reserved-value limit
                  </dt>
                  <dd className="font-bold text-[#102342] tabular-nums">
                    {formatPaiseAsInr(limits.policy.maximum_offline_reservation)}
                  </dd>
                </div>
              </dl>

              <p className="text-xs text-[#102342]/65">
                These configurable development policy values are enforced before preparing
                payment intents and during recharges. They are NOT RBI-approved or production
                regulatory limits.
              </p>
            </section>
          )}

          {/* 4. WALLET ACTIVITY SUMMARY */}
          <section
            aria-label="Wallet activity summary"
            className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-7 space-y-4 shadow-xs"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#102342]/10">
              <div>
                <p className="text-xs font-semibold text-[#C47F05]">
                  Recorded Development Events Only
                </p>
                <h2 className="text-lg font-bold tracking-tight text-[#102342]">
                  Wallet Activity
                </h2>
              </div>
              <History
                className="w-5 h-5 text-[#102342]/70 shrink-0 mt-1"
                aria-hidden="true"
              />
            </div>

            {activities.length === 0 ? (
              <div className="rounded-2xl bg-[#F3E4C6]/65 border border-[#102342]/10 p-6 text-center space-y-2.5">
                <span className="w-11 h-11 rounded-2xl bg-[#102342]/10 text-[#102342] inline-flex items-center justify-center mx-auto">
                  <WalletIcon className="w-5 h-5" aria-hidden="true" />
                </span>
                <p className="text-sm font-bold text-[#102342]">
                  No wallet activity recorded yet
                </p>
                <p className="text-xs text-[#102342]/70 max-w-md mx-auto leading-relaxed">
                  VoicePay never fabricates transactions. Use Add Money to credit DEMO INR or
                  complete an approved DEMO payment to see real development records here.
                </p>
              </div>
            ) : (
              <ul aria-label="Wallet activity list" className="space-y-2.5">
                {activities.map((item) => {
                  const isCredit = item.direction === 'CREDIT';
                  const isDebit = item.direction === 'DEBIT';
                  const Icon = isCredit
                    ? ArrowDownLeft
                    : isDebit
                      ? ArrowUpRight
                      : RefreshCw;

                  return (
                    <li
                      key={item.activity_id}
                      className="rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/12 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span className="w-10 h-10 rounded-xl bg-[#102342] text-[#FFB020] flex items-center justify-center shrink-0">
                          <Icon className="w-4.5 h-4.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-sm font-bold text-[#102342]">
                            {item.description}
                          </p>
                          <p className="text-xs text-[#102342]/70">
                            {formatActivityTypeLabel(item.activity_type)} ·{' '}
                            {formatDateTime(item.created_at)}
                          </p>
                          <p
                            className="text-[11px] text-[#102342]/60 break-all"
                            style={{ fontFamily: 'var(--font-mono)' }}
                          >
                            Ref: {item.reference_id}
                          </p>
                        </div>
                      </div>

                      <div className="text-left sm:text-right shrink-0 space-y-0.5">
                        <p
                          className={`text-base font-bold tabular-nums ${
                            isCredit
                              ? 'text-[#15803D]'
                              : isDebit
                                ? 'text-[#102342]'
                                : 'text-[#C47F05]'
                          }`}
                        >
                          {isCredit ? '+' : isDebit ? '-' : ''}
                          {maskOrFormat(item.amount)}
                        </p>
                        <p className="text-xs font-semibold text-[#102342]/70">
                          {formatActivityStatusLabel(item.status)}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </motion.div>
  );
}
