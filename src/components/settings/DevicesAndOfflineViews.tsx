import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Laptop,
  Plus,
  Smartphone,
  Tablet,
  Trash2,
  Wallet,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSettings } from '../../context/SettingsContext';
import type { TransactionAuthorizationProof } from '../../types/security';
import { securityEventsService } from '../../services/security/securityEventsService';
import {
  MAX_REGISTERED_DEVICES_PER_ACCOUNT,
} from '../../services/settings/settingsService';
import {
  formatLifecycleStageLabel,
  formatTransactionStatusLabel,
  transactionHistoryService,
} from '../../services/transactions/transactionHistoryService';
import { walletService } from '../../services/wallet/walletService';
import { VoicePayUser } from '../../types/auth';
import { RegisteredDeviceRecord } from '../../types/settings';
import { UserScopedTransactionView } from '../../types/transaction';
import { Wallet as WalletModel } from '../../types/wallet';
import { formatPaiseAsInr } from '../../utils/money';
import { FeedbackBanner } from '../FeedbackBanner';
import { TransactionBiometricGate } from '../payment/TransactionBiometricGate';
import { SettingsSubHeader, SettingsToggleRow } from './SettingsToggleRow';

function formatDeviceTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getDeviceIcon(type: RegisteredDeviceRecord['device_type']) {
  if (type === 'Mobile Device') return Smartphone;
  if (type === 'Tablet') return Tablet;
  return Laptop;
}

interface DeviceManagementViewProps {
  onBack: () => void;
  onCurrentDeviceRevoked: () => Promise<void>;
}

export function DeviceManagementView({
  onBack,
  onCurrentDeviceRevoked,
}: DeviceManagementViewProps) {
  const { session } = useAuth();
  const { devices, registerDemoDevice, revokeDevice, t } = useSettings();

  const [pendingRevoke, setPendingRevoke] = useState<RegisteredDeviceRecord | null>(
    null,
  );
  const [revokeAuthProof, setRevokeAuthProof] =
    useState<TransactionAuthorizationProof | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [newDeviceName, setNewDeviceName] = useState('');
  const [newDeviceType, setNewDeviceType] =
    useState<RegisteredDeviceRecord['device_type']>('Mobile Device');

  const activeDevices = devices.filter((d) => d.registration_status === 'ACTIVE_DEMO');
  const canRegisterMore = activeDevices.length < MAX_REGISTERED_DEVICES_PER_ACCOUNT;

  const handleConfirmRevoke = async () => {
    if (!pendingRevoke) return;
    if (session?.user && !revokeAuthProof) {
      setFeedback({
        tone: 'error',
        text: 'Complete biometric passkey or password verification before revoking a device.',
      });
      return;
    }
    const target = pendingRevoke;
    const result = revokeDevice(target.device_id);
    setPendingRevoke(null);
    setRevokeAuthProof(null);

    if (!result.ok) {
      setFeedback({
        tone: 'error',
        text: result.error ?? 'Could not revoke the selected device.',
      });
      return;
    }

    securityEventsService.recordEvent({
      userId: session?.user.id ?? null,
      kind: 'DEVICE_REVOKED',
      outcome: 'INFO',
      summary: `Revoked device "${target.device_name}".`,
      deviceLabel: target.device_name,
    });

    if (result.revokedCurrentDevice) {
      await onCurrentDeviceRevoked();
      return;
    }

    setFeedback({
      tone: 'success',
      text: `${target.device_name} was revoked from demo account access.`,
    });
  };

  const handleAddDemoDevice = (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);
    const res = registerDemoDevice(newDeviceName, newDeviceType);
    if (!res.ok) {
      setFeedback({ tone: 'error', text: res.error });
      return;
    }
    setNewDeviceName('');
    setFeedback({
      tone: 'success',
      text: `${res.device.device_name} added (${activeDevices.length + 1} of ${MAX_REGISTERED_DEVICES_PER_ACCOUNT} demo slots active).`,
    });
  };

  return (
    <div className="space-y-6">
      <SettingsSubHeader
        kicker={`Maximum ${MAX_REGISTERED_DEVICES_PER_ACCOUNT} Registered Devices per Account`}
        title={t('settings.section.devices')}
        subtitle={t('settings.section.devicesDesc')}
        onBack={onBack}
      />

      <FeedbackBanner tone="demo" title="Demo device records — no hardware attestation">
        These are clearly labelled development demo device records prepared for future
        FastAPI endpoints (`GET /devices`, `POST /devices/register`, `DELETE
        /devices/&#123;device_id&#125;`). No real hardware attestation, Secure Enclave check,
        or OS-level device binding has occurred in this frontend prototype.
      </FeedbackBanner>

      {feedback && <FeedbackBanner tone={feedback.tone}>{feedback.text}</FeedbackBanner>}

      {/* Registered Devices List */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12">
          <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
            Registered Demo Devices
          </h2>
          <span className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020] tabular-nums">
            {activeDevices.length} / {MAX_REGISTERED_DEVICES_PER_ACCOUNT} active slots used
          </span>
        </div>

        <ul className="space-y-3">
          {devices.map((device) => {
            const Icon = getDeviceIcon(device.device_type);
            const isRevoked = device.registration_status === 'REVOKED';
            return (
              <li
                key={device.device_id}
                className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  isRevoked
                    ? 'bg-[#F3E4C6]/40 dark:bg-[#0A1628]/45 border-[#102342]/10 dark:border-[#F3E4C6]/10 opacity-75'
                    : 'bg-[#F3E4C6]/75 dark:bg-[#0A1628]/75 border-[#102342]/14 dark:border-[#F3E4C6]/16'
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <span className="w-10 h-10 rounded-xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6] break-words">
                      {device.device_name}
                    </p>
                    <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75">
                      {device.device_type} · Last active {formatDeviceTime(device.last_active_at)}
                    </p>
                    <p className="text-xs font-semibold">
                      <span
                        className={
                          isRevoked
                            ? 'text-[#B91C1C] dark:text-[#F87171]'
                            : 'text-[#15803D] dark:text-[#4ADE80]'
                        }
                      >
                        {isRevoked ? 'Revoked' : 'Registered (DEMO)'}
                      </span>
                      {device.is_current_device && !isRevoked && (
                        <span className="text-[#C47F05] dark:text-[#FFB020]">
                          {' '}
                          · Current Device
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                {!isRevoked && (
                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      setPendingRevoke(device);
                    }}
                    className="min-h-[44px] px-4 rounded-xl border border-[#B91C1C]/35 dark:border-[#F87171]/40 text-[#B91C1C] dark:text-[#FCA5A5] hover:bg-[#B91C1C]/10 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Revoke Device</span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>

        {/* Revoke Confirmation Inline Card */}
        {pendingRevoke && (
          <div
            role="alertdialog"
            aria-label="Confirm device revocation"
            className="rounded-2xl bg-[#FFF7ED] dark:bg-[#172E54] border border-[#FFB020] p-4 sm:p-5 space-y-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
                  Confirm revoking {pendingRevoke.device_name}?
                </p>
                <p className="text-xs text-[#102342]/80 dark:text-[#F3E4C6]/82 leading-relaxed">
                  {pendingRevoke.is_current_device
                    ? 'This is your current device. Revoking it will immediately end your session and you will need to sign in again.'
                    : 'This demo device will lose active access until registered again.'}
                </p>
              </div>
            </div>
            {session?.user && (
              <TransactionBiometricGate
                user={session.user}
                bindingContext={{
                  actionType: 'REVOKE_DEVICE',
                  amountPaise: 0,
                  currency: 'INR',
                  destinationRef: pendingRevoke.device_id,
                  idempotencyOrIntentKey: pendingRevoke.device_id,
                }}
                actionSummary={`Revoke device "${pendingRevoke.device_name}"`}
                onAuthorized={(proof) => setRevokeAuthProof(proof)}
                onAuthorizationInvalidated={() => setRevokeAuthProof(null)}
              />
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingRevoke(null);
                  setRevokeAuthProof(null);
                }}
                className="min-h-[42px] px-4 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(session?.user) && !revokeAuthProof}
                onClick={handleConfirmRevoke}
                className="min-h-[42px] px-4 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {pendingRevoke.is_current_device
                  ? 'Revoke & Sign Out'
                  : 'Confirm Revoke'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Add Demo Device Form (enforces max 2 active devices) */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-4 shadow-xs">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
            Register a Demo Device
          </h2>
          <p className="text-xs text-[#102342]/72 dark:text-[#F3E4C6]/72">
            VoicePay enforces a strict maximum of {MAX_REGISTERED_DEVICES_PER_ACCOUNT} active
            registered devices per account.
          </p>
        </div>

        <form onSubmit={handleAddDemoDevice} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-6">
            <label htmlFor="demo-device-name" className="sr-only">
              Demo device name
            </label>
            <input
              id="demo-device-name"
              type="text"
              value={newDeviceName}
              onChange={(e) => setNewDeviceName(e.target.value)}
              disabled={!canRegisterMore}
              placeholder={
                canRegisterMore
                  ? 'e.g., Pixel 9 Personal'
                  : 'Revoke a device first (2/2 limit reached)'
              }
              className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/75 border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6] placeholder:text-[#102342]/45 dark:placeholder:text-[#F3E4C6]/45 disabled:opacity-55"
            />
          </div>
          <div className="sm:col-span-3">
            <label htmlFor="demo-device-type" className="sr-only">
              Device type
            </label>
            <select
              id="demo-device-type"
              value={newDeviceType}
              onChange={(e) =>
                setNewDeviceType(e.target.value as RegisteredDeviceRecord['device_type'])
              }
              disabled={!canRegisterMore}
              className="w-full min-h-[46px] px-3 rounded-xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/75 border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6] disabled:opacity-55"
            >
              <option value="Mobile Device">Mobile Device</option>
              <option value="Tablet">Tablet</option>
              <option value="Web Browser">Web Browser</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={!canRegisterMore || !newDeviceName.trim()}
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 text-[#102342] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add Demo</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

interface OfflinePreferencesViewProps {
  user: VoicePayUser;
  onBack: () => void;
  onOpenWallet: () => void;
  onOpenTransactions: () => void;
}

export function OfflinePreferencesView({
  user,
  onBack,
  onOpenWallet,
  onOpenTransactions,
}: OfflinePreferencesViewProps) {
  const { settings, updateOfflinePreferences, t } = useSettings();
  const [wallet, setWallet] = useState<WalletModel>(() =>
    walletService.getWalletSnapshot(user.id),
  );
  const [pendingOfflineItems, setPendingOfflineItems] = useState<
    UserScopedTransactionView[]
  >([]);

  useEffect(() => {
    const loadOfflineState = async () => {
      setWallet(walletService.getWalletSnapshot(user.id));
      const history = await transactionHistoryService.getHistory(user.id, {
        payment_mode: 'OFFLINE',
      });
      setPendingOfflineItems(history.items);
    };

    loadOfflineState();
    const unsubWallet = walletService.subscribe((uid) => {
      if (uid === user.id) setWallet(walletService.getWalletSnapshot(user.id));
    });
    const unsubTx = transactionHistoryService.subscribe(() => {
      loadOfflineState();
    });
    return () => {
      unsubWallet();
      unsubTx();
    };
  }, [user.id]);

  const off = settings.offline;
  const showBalance = settings.privacySecurity.showWalletBalance;

  return (
    <div className="space-y-6">
      <SettingsSubHeader
        kicker="Offline Synchronization Controls"
        title={t('settings.section.offline')}
        subtitle={t('settings.section.offlineDesc')}
        onBack={onBack}
      />

      {/* Mandatory Offline Explanation */}
      <FeedbackBanner tone="demo" title="Important offline payment notice">
        Offline transactions may remain pending until the device reconnects and the
        transaction evidence is verified. Offline payments are not guaranteed to be accepted
        in every situation.
      </FeedbackBanner>

      {/* Reserved Offline Balance & Pending Count Summary */}
      <section className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-5 sm:p-6 space-y-4 shadow-md border border-[#F3E4C6]/12">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-[#F3E4C6]/8 border border-[#F3E4C6]/14 p-4 space-y-1">
            <p className="text-xs text-[#F3E4C6]/70 inline-flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
              Reserved Offline Balance (DEMO)
            </p>
            <p className="text-2xl font-bold text-[#FFB020] tabular-nums">
              {showBalance ? formatPaiseAsInr(wallet.reserved_offline_balance) : '₹•••••'}
            </p>
            <p className="text-xs text-[#F3E4C6]/70 tabular-nums">
              Pending sync balance:{' '}
              {showBalance ? formatPaiseAsInr(wallet.pending_sync_balance) : '₹•••••'}
            </p>
          </div>

          <div className="rounded-2xl bg-[#F3E4C6]/8 border border-[#F3E4C6]/14 p-4 space-y-1">
            <p className="text-xs text-[#F3E4C6]/70 inline-flex items-center gap-1.5">
              <WifiOff className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
              Pending Offline Transactions
            </p>
            <p className="text-2xl font-bold text-[#F3E4C6] tabular-nums">
              {pendingOfflineItems.length}
            </p>
            <p className="text-xs text-[#F3E4C6]/70">
              Recorded offline-mode entries awaiting reconciliation
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={onOpenWallet}
            className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] text-xs font-semibold transition-colors cursor-pointer"
          >
            Manage Reserved Balance in Wallet
          </button>
          <button
            type="button"
            onClick={onOpenTransactions}
            className="min-h-[44px] px-4 rounded-xl border border-[#F3E4C6]/25 hover:bg-[#F3E4C6]/10 text-[#F3E4C6] text-xs font-semibold transition-colors cursor-pointer"
          >
            View Offline Records in History
          </button>
        </div>
      </section>

      {/* 6 Offline Preference Toggles */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12 shadow-xs">
        <SettingsToggleRow
          id="offline-enable-attempts"
          label="Enable offline payment attempts"
          description="Allow preparing offline-mode transfer records when internet connectivity is unavailable (offline cryptographic protocol will be built in a later stage)."
          checked={off.enableOfflinePaymentAttempts}
          onChange={(val) => updateOfflinePreferences('enableOfflinePaymentAttempts', val)}
        />
        <SettingsToggleRow
          id="offline-auto-sync"
          label="Automatic synchronization when internet returns"
          description="Queue eligible pending offline records for automatic validation once connectivity resumes."
          checked={off.autoSyncWhenOnline}
          onChange={(val) => updateOfflinePreferences('autoSyncWhenOnline', val)}
        />
        <SettingsToggleRow
          id="offline-notify-created"
          label="Notify when an offline transfer is created"
          description="Display an in-app confirmation whenever a new offline transfer record is created."
          checked={off.notifyOfflineCreated}
          onChange={(val) => updateOfflinePreferences('notifyOfflineCreated', val)}
        />
        <SettingsToggleRow
          id="offline-notify-received"
          label="Notify when an offline transfer is received"
          description="Display an in-app notice when an offline transfer is logged to your account."
          checked={off.notifyOfflineReceived}
          onChange={(val) => updateOfflinePreferences('notifyOfflineReceived', val)}
        />
        <SettingsToggleRow
          id="offline-notify-sync-start"
          label="Notify when synchronization starts"
          description="Alert when VoicePay begins uploading pending offline records for verification."
          checked={off.notifySyncStarts}
          onChange={(val) => updateOfflinePreferences('notifySyncStarts', val)}
        />
        <SettingsToggleRow
          id="offline-notify-sync-outcome"
          label="Notify when synchronization succeeds or fails"
          description="Alert whether pending offline transactions settled cleanly or detected a conflict."
          checked={off.notifySyncOutcome}
          onChange={(val) => updateOfflinePreferences('notifySyncOutcome', val)}
        />
      </section>

      {/* Pending Offline Transactions List */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-4 shadow-xs">
        <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
          Recorded Offline Transactions
        </h2>
        {pendingOfflineItems.length === 0 ? (
          <p className="text-xs sm:text-sm text-[#102342]/72 dark:text-[#F3E4C6]/72">
            No offline transactions recorded on your account yet. VoicePay never fabricates
            offline records.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {pendingOfflineItems.map((view) => (
              <li
                key={view.record.transaction_id}
                className="rounded-2xl bg-[#F3E4C6]/70 dark:bg-[#0A1628]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
                    {view.description}
                  </p>
                  <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
                    {formatTransactionStatusLabel(view.record.status)} ·{' '}
                    {formatLifecycleStageLabel(view.record)}
                  </p>
                </div>
                <p className="text-sm font-bold text-[#102342] dark:text-[#FFB020] tabular-nums">
                  {formatPaiseAsInr(view.record.amount_paise)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
