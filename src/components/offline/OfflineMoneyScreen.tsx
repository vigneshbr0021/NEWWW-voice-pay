import React, { useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  GitBranch,
  Layers,
  Lock,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  offlineMoneyService,
  SANDBOX_USERS,
} from '../../services/offline/offlineMoneyService';
import { VoicePayUser } from '../../types/auth';
import {
  OFFLINE_DEMO_VALUE_DISCLAIMER,
  OFFLINE_SECURITY_LIMITATION_NOTICE,
  OfflineParticipant,
  OfflineTransferBundle,
} from '../../types/offline';
import { Wallet } from '../../types/wallet';
import { formatPaiseAsInr, parseRupeeInputToPaise } from '../../utils/money';
import { FeedbackBanner } from '../FeedbackBanner';
import {
  OfflineOwnershipView,
  OfflineSyncQueueView,
  OfflineVerifyToolView,
} from './OfflineAuditAndSyncViews';
import { OfflineSecurityDashboardView } from './OfflineSecurityDashboardView';
import { OfflineReceiveView, OfflineSendView } from './OfflineSendReceiveViews';

export type OfflineHubTab =
  | 'dashboard'
  | 'send'
  | 'receive'
  | 'ownership'
  | 'sync'
  | 'verify'
  | 'security';

interface OfflineMoneyScreenProps {
  user: VoicePayUser;
  onlineWallet: Wallet;
  initialTab?: OfflineHubTab;
  onBackToWallet: () => void;
  onOnlineWalletChanged: () => void;
}

export function OfflineMoneyScreen({
  user,
  onlineWallet,
  initialTab = 'dashboard',
  onBackToWallet,
  onOnlineWalletChanged,
}: OfflineMoneyScreenProps) {
  const [tab, setTab] = useState<OfflineHubTab>(initialTab);
  const [, setTick] = useState(0);
  const [latestSentBundle, setLatestSentBundle] = useState<OfflineTransferBundle | null>(null);

  const loggedInParticipant: OfflineParticipant = {
    user_id: user.id,
    full_name: user.fullName,
    masked_mobile: user.mobileNumber ? `+91 •••••${user.mobileNumber.slice(-4)}` : 'My Account',
    role_label: 'Your Authenticated VoicePay Account',
    is_sandbox_persona: false,
  };

  const [activeActorId, setActiveActorId] = useState<string>(user.id);
  const [reserveAmountInput, setReserveAmountInput] = useState('1000');
  const [reserveBusy, setReserveBusy] = useState(false);
  const [dashboardBanner, setDashboardBanner] = useState<{
    tone: 'success' | 'error' | 'demo';
    message: string;
  } | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    return offlineMoneyService.subscribe(() => setTick((n) => n + 1));
  }, []);

  const allPersonas: OfflineParticipant[] = [
    loggedInParticipant,
    SANDBOX_USERS.swathi,
    SANDBOX_USERS.rahul,
    SANDBOX_USERS.priya,
  ];

  const activeActor =
    allPersonas.find((p) => p.user_id === activeActorId) ?? loggedInParticipant;

  const summary = offlineMoneyService.getOfflineWalletSummary(
    activeActor.user_id,
    activeActor.full_name,
  );
  const swathiSummary = offlineMoneyService.getOfflineWalletSummary(
    SANDBOX_USERS.swathi.user_id,
    SANDBOX_USERS.swathi.full_name,
  );
  const rahulSummary = offlineMoneyService.getOfflineWalletSummary(
    SANDBOX_USERS.rahul.user_id,
    SANDBOX_USERS.rahul.full_name,
  );
  const priyaSummary = offlineMoneyService.getOfflineWalletSummary(
    SANDBOX_USERS.priya.user_id,
    SANDBOX_USERS.priya.full_name,
  );
  const sandboxConservedTotal =
    swathiSummary.total_offline_value_paise +
    rahulSummary.total_offline_value_paise +
    priyaSummary.total_offline_value_paise;

  const isOffline = offlineMoneyService.isDeviceCurrentlyOffline();
  const simMode = offlineMoneyService.isOfflineSimulationMode();

  const handleToggleOfflineSim = () => {
    offlineMoneyService.setOfflineSimulationMode(!simMode);
    setTick((n) => n + 1);
  };

  const handleSeedSwathiSandbox = async () => {
    setDashboardBanner(null);
    await offlineMoneyService.resetAndSeedSwathiRahulPriyaSandbox();
    setActiveActorId(SANDBOX_USERS.swathi.user_id);
    setLatestSentBundle(null);
    setDashboardBanner({
      tone: 'success',
      message:
        'Swathi → Rahul → Priya Sandbox initialized: Swathi owns ₹1,000.00 offline, Rahul ₹0.00, Priya ₹0.00 (Offline Simulation Mode ON). Use Send Offline Money as Swathi to transfer ₹300 to Rahul, then switch persona to Rahul to Receive & transfer ₹100 to Priya!',
    });
  };

  const handleReserveOnlineToOffline = async () => {
    if (reserveBusy) return;
    setDashboardBanner(null);
    const parsed = parseRupeeInputToPaise(reserveAmountInput);
    if (!parsed.ok) {
      setDashboardBanner({ tone: 'error', message: parsed.error });
      return;
    }
    setReserveBusy(true);
    try {
      const res = await offlineMoneyService.reserveFromOnlineWallet({
        userId: user.id,
        userName: user.fullName,
        amountPaise: parsed.paise,
      });
      onOnlineWalletChanged();
      setDashboardBanner({
        tone: 'success',
        message: `Reserved ${formatPaiseAsInr(parsed.paise)} atomically into Offline Digital Value Output ${res.output.output_id}. Online Available Balance is now ${formatPaiseAsInr(res.remainingOnlinePaise)} (zero double-counting).`,
      });
    } catch (err) {
      setDashboardBanner({
        tone: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to reserve funds from online demo wallet.',
      });
    } finally {
      setReserveBusy(false);
    }
  };

  if (tab === 'send') {
    return (
      <OfflineSendView
        activeActor={activeActor}
        loggedInUserParticipant={loggedInParticipant}
        onBack={() => setTab('dashboard')}
        onTransferCommitted={(bundle) => {
          setLatestSentBundle(bundle);
          setTick((n) => n + 1);
        }}
      />
    );
  }

  if (tab === 'receive') {
    return (
      <OfflineReceiveView
        activeActor={activeActor}
        latestSentBundle={latestSentBundle}
        onBack={() => setTab('dashboard')}
        onReceivedSuccess={() => setTick((n) => n + 1)}
      />
    );
  }

  if (tab === 'ownership') {
    return (
      <OfflineOwnershipView
        activeActor={activeActor}
        onBack={() => setTab('dashboard')}
      />
    );
  }

  if (tab === 'sync') {
    return (
      <OfflineSyncQueueView
        onBack={() => setTab('dashboard')}
        onStateChanged={() => setTick((n) => n + 1)}
      />
    );
  }

  if (tab === 'verify') {
    return <OfflineVerifyToolView onBack={() => setTab('dashboard')} />;
  }

  if (tab === 'security') {
    return (
      <OfflineSecurityDashboardView
        activeActor={activeActor}
        onBack={() => setTab('dashboard')}
        onStateChanged={() => setTick((n) => n + 1)}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToWallet}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Online Wallet</span>
        </button>

        <button
          type="button"
          onClick={handleToggleOfflineSim}
          aria-pressed={simMode}
          className={`min-h-[44px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 border cursor-pointer transition-colors ${
            isOffline
              ? 'bg-[#102342] border-[#FFB020]/45 text-[#FFB020]'
              : 'bg-[#FAF3E3] dark:bg-[#15284A] border-[#102342]/20 dark:border-[#F3E4C6]/20 text-[#102342] dark:text-[#F3E4C6]'
          }`}
        >
          {isOffline ? (
            <>
              <WifiOff className="w-4 h-4" aria-hidden="true" />
              <span>Offline Simulation: ON (Switch Online)</span>
            </>
          ) : (
            <>
              <Wifi className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
              <span>Online Mode (Enable Offline Simulation)</span>
            </>
          )}
        </button>
      </div>

      {dashboardBanner && (
        <FeedbackBanner tone={dashboardBanner.tone}>{dashboardBanner.message}</FeedbackBanner>
      )}

      {/* 1. OFFLINE WALLET DASHBOARD CARD (STRICTLY SEPARATED FROM ONLINE WALLET) */}
      <section
        aria-label="Offline Digital Money Wallet Dashboard"
        className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-7 space-y-6 shadow-md border border-[#FFB020]/25"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#FFB020]">
              STAGE 10–11 TRANSFERABLE OFFLINE DIGITAL MONEY · ED25519 & DOUBLE-SPEND PROTECTION
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F3E4C6]">
              Offline Wallet — {activeActor.full_name}
            </h1>
            <p className="text-xs text-[#F3E4C6]/75">
              Separate from Online Wallet Balance (Online Available:{' '}
              <strong className="text-[#F3E4C6] tabular-nums">
                {formatPaiseAsInr(onlineWallet.available_balance)}
              </strong>
              ). Individual UTXO outputs prevent double-counting.
            </p>
          </div>

          <div className="text-left sm:text-right">
            <p className="text-[11px] text-[#F3E4C6]/70">Last Synchronization Status</p>
            <p className="text-xs font-bold text-[#FFB020]">{summary.last_sync_status}</p>
            <p className="text-[11px] text-[#F3E4C6]/65 tabular-nums">
              Offline Transfers: {summary.offline_transfer_count} · Pending Sync:{' '}
              {summary.pending_sync_count}
            </p>
          </div>
        </div>

        {/* 4 Required Offline Value Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/14 p-4 space-y-1">
            <p className="text-[11px] font-semibold text-[#F3E4C6]/70">Total Offline Value</p>
            <p className="text-2xl font-bold text-[#FFB020] tabular-nums">
              {formatPaiseAsInr(summary.total_offline_value_paise)}
            </p>
          </div>
          <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/14 p-4 space-y-1">
            <p className="text-[11px] font-semibold text-[#F3E4C6]/70">
              Available Offline (Spendable)
            </p>
            <p className="text-2xl font-bold text-[#F3E4C6] tabular-nums">
              {formatPaiseAsInr(summary.available_offline_value_paise)}
            </p>
          </div>
          <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/14 p-4 space-y-1">
            <p className="text-[11px] font-semibold text-[#F3E4C6]/70">Reserved Offline Value</p>
            <p className="text-2xl font-bold text-[#F3E4C6] tabular-nums">
              {formatPaiseAsInr(summary.reserved_offline_value_paise)}
            </p>
          </div>
          <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/14 p-4 space-y-1">
            <p className="text-[11px] font-semibold text-[#F3E4C6]/70">Pending Sync Value</p>
            <p className="text-2xl font-bold text-[#F3E4C6] tabular-nums">
              {formatPaiseAsInr(summary.pending_sync_value_paise)}
            </p>
          </div>
        </div>

        {/* 6 Primary Stage 10-11 Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => setTab('send')}
            className="min-h-[48px] px-3.5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Send Offline Money</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('receive')}
            className="min-h-[48px] px-3.5 rounded-xl bg-[#F3E4C6]/14 hover:bg-[#F3E4C6]/22 border border-[#F3E4C6]/22 text-[#F3E4C6] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <ArrowDownLeft className="w-4 h-4 text-[#FFB020] shrink-0" aria-hidden="true" />
            <span>Receive Offline Money</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('ownership')}
            className="min-h-[48px] px-3.5 rounded-xl bg-[#F3E4C6]/14 hover:bg-[#F3E4C6]/22 border border-[#F3E4C6]/22 text-[#F3E4C6] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <GitBranch className="w-4 h-4 text-[#FFB020] shrink-0" aria-hidden="true" />
            <span>View Offline Ownership</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('sync')}
            className="min-h-[48px] px-3.5 rounded-xl bg-[#F3E4C6]/14 hover:bg-[#F3E4C6]/22 border border-[#F3E4C6]/22 text-[#F3E4C6] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4 text-[#FFB020] shrink-0" aria-hidden="true" />
            <span>Pending Sync ({summary.pending_sync_count})</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('verify')}
            className="min-h-[48px] px-3.5 rounded-xl bg-[#F3E4C6]/14 hover:bg-[#F3E4C6]/22 border border-[#F3E4C6]/22 text-[#F3E4C6] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 text-[#FFB020] shrink-0" aria-hidden="true" />
            <span>Verify Offline Tx</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('security')}
            className="min-h-[48px] px-3.5 rounded-xl bg-[#F3E4C6]/14 hover:bg-[#F3E4C6]/22 border border-[#FFB020]/35 text-[#F3E4C6] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Lock className="w-4 h-4 text-[#FFB020] shrink-0" aria-hidden="true" />
            <span>Security Dashboard</span>
          </button>
        </div>
      </section>

      {/* 2. SWATHI -> RAHUL -> PRIYA MULTI-HOP INTERACTIVE SANDBOX */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#15284A] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12 pb-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
              Multi-Hop Transferability Testbed (Swathi → Rahul → Priya)
            </p>
            <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6] flex items-center gap-2">
              <Users className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
              <span>Active Offline Wallet Persona</span>
            </h2>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
              Switch personas on one device to demonstrate multi-hop offline transfers, independent
              receiver QR verification, and value conservation (Total Sandbox Value:{' '}
              <strong className="tabular-nums">{formatPaiseAsInr(sandboxConservedTotal)}</strong>).
            </p>
          </div>

          <button
            type="button"
            onClick={handleSeedSwathiSandbox}
            className="min-h-[44px] px-4 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#FFB020] text-xs font-bold inline-flex items-center gap-2 cursor-pointer shrink-0"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>Reset Swathi ₹1,000 / Rahul ₹0 / Priya ₹0</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {allPersonas.map((persona) => {
            const pSum = offlineMoneyService.getOfflineWalletSummary(
              persona.user_id,
              persona.full_name,
            );
            const selected = persona.user_id === activeActor.user_id;
            return (
              <button
                key={persona.user_id}
                type="button"
                onClick={() => setActiveActorId(persona.user_id)}
                className={`text-left rounded-2xl p-3.5 border transition-colors cursor-pointer space-y-1 ${
                  selected
                    ? 'bg-[#102342] text-[#F3E4C6] border-[#FFB020]'
                    : 'bg-[#F3E4C6]/65 dark:bg-[#0B172B]/65 text-[#102342] dark:text-[#F3E4C6] border-[#102342]/14 dark:border-[#F3E4C6]/14 hover:bg-[#F3E4C6] dark:hover:bg-[#1A315A]'
                }`}
              >
                <p className="text-xs font-bold truncate">{persona.full_name}</p>
                <p
                  className={`text-lg font-bold tabular-nums ${
                    selected ? 'text-[#FFB020]' : 'text-[#102342] dark:text-[#F3E4C6]'
                  }`}
                >
                  {formatPaiseAsInr(pSum.total_offline_value_paise)}
                </p>
                <p
                  className={`text-[11px] truncate ${
                    selected
                      ? 'text-[#F3E4C6]/75'
                      : 'text-[#102342]/65 dark:text-[#F3E4C6]/65'
                  }`}
                >
                  {persona.is_sandbox_persona ? 'Sandbox User' : 'My Account'} · Pending:{' '}
                  {formatPaiseAsInr(pSum.pending_sync_value_paise)}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. ATOMIC ONLINE DEMO WALLET -> OFFLINE DIGITAL VALUE RESERVATION */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#15284A] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4">
        <div className="space-y-0.5">
          <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
            Atomic Online-to-Offline Value Allocation (Zero Double-Counting)
          </p>
          <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6] flex items-center gap-2">
            <Layers className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
            <span>Reserve Online DEMO INR into Offline Outputs</span>
          </h2>
          <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
            Reserving deducts exact paise from your Online Available Balance (
            <strong className="tabular-nums">
              {formatPaiseAsInr(onlineWallet.available_balance)}
            </strong>
            ) and issues a signed, transferable offline digital value output owned by{' '}
            <strong>{user.fullName}</strong>.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
          <div className="flex-1 space-y-1">
            <label
              htmlFor="stage10-reserve-amount"
              className="block text-xs font-bold text-[#102342] dark:text-[#F3E4C6]"
            >
              Reserve Amount (Simulated INR)
            </label>
            <input
              id="stage10-reserve-amount"
              type="text"
              inputMode="decimal"
              value={reserveAmountInput}
              onChange={(e) => setReserveAmountInput(e.target.value)}
              disabled={reserveBusy}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F3E4C6]/75 dark:bg-[#0B172B] border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm font-bold tabular-nums text-[#102342] dark:text-[#F3E4C6]"
            />
          </div>
          <button
            type="button"
            disabled={reserveBusy || onlineWallet.available_balance <= 0}
            onClick={handleReserveOnlineToOffline}
            className="min-h-[44px] px-5 rounded-xl bg-[#102342] hover:bg-[#1B345E] dark:bg-[#FFB020] dark:hover:bg-[#ECA014] disabled:opacity-50 text-[#F3E4C6] dark:text-[#102342] text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            Reserve into Signed Offline Output
          </button>
        </div>
      </section>

      {/* Honest Disclaimers */}
      <FeedbackBanner tone="demo" title="Simulated Development Value & Security Boundaries">
        <div className="space-y-1.5">
          <p>{OFFLINE_DEMO_VALUE_DISCLAIMER}</p>
          <p>{OFFLINE_SECURITY_LIMITATION_NOTICE}</p>
        </div>
      </FeedbackBanner>
    </div>
  );
}
