import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import { offlineMoneyService } from '../../services/offline/offlineMoneyService';
import {
  DeviceSecurityPosture,
  OFFLINE_DEMO_VALUE_DISCLAIMER,
  OFFLINE_SECURITY_LIMITATION_NOTICE,
  OfflineParticipant,
  OfflineQueueRecord,
} from '../../types/offline';
import { formatPaiseAsInr } from '../../utils/money';
import { FeedbackBanner } from '../FeedbackBanner';

interface OfflineSecurityDashboardViewProps {
  activeActor: OfflineParticipant;
  onBack: () => void;
  onStateChanged: () => void;
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Not yet synchronized';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatSyncOutcomeLabel(item: OfflineQueueRecord): string {
  if (item.sync_status === 'SYNCED') return 'Verified';
  if (item.sync_status === 'CONFLICTED') return 'Conflict detected';
  if (item.sync_status === 'REJECTED') return 'Rejected';
  return 'Pending';
}

export function OfflineSecurityDashboardView({
  activeActor,
  onBack,
  onStateChanged,
}: OfflineSecurityDashboardViewProps) {
  const [posture, setPosture] = useState<DeviceSecurityPosture | null>(null);
  const [queueRecords, setQueueRecords] = useState<OfflineQueueRecord[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    tone: 'success' | 'error' | 'demo';
    message: string;
  } | null>(null);

  const loadPosture = useCallback(async () => {
    const nextPosture = await offlineMoneyService.getDeviceSecurityPosture(
      activeActor.user_id,
      activeActor.full_name,
    );
    setPosture(nextPosture);
    setQueueRecords(offlineMoneyService.getAllQueueRecords());
  }, [activeActor.full_name, activeActor.user_id]);

  useEffect(() => {
    void loadPosture();
    return offlineMoneyService.subscribe(() => {
      void loadPosture();
    });
  }, [loadPosture]);

  const handleRotateKey = async () => {
    setBusyAction('rotate');
    setBanner(null);
    try {
      const nextIdentity = await offlineMoneyService.rotateUserKey(activeActor.user_id);
      await loadPosture();
      onStateChanged();
      setBanner({
        tone: 'success',
        message: `Rotated ${activeActor.full_name}'s signing key to version v${nextIdentity.keyVersion} (${nextIdentity.algorithm}). New public fingerprint: ${nextIdentity.fingerprint.slice(0, 16)}…. Prior outputs and audit records remain preserved.`,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Unable to rotate cryptographic key.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleRevocation = async () => {
    if (!posture) return;
    setBusyAction('revoke');
    setBanner(null);
    try {
      const nextRevoked = !posture.device_revoked;
      offlineMoneyService.setDeviceRevoked(activeActor.user_id, nextRevoked);
      await loadPosture();
      onStateChanged();
      setBanner({
        tone: nextRevoked ? 'error' : 'success',
        message: nextRevoked
          ? `Device ${posture.device_id} revoked. All offline signing, transfers, and receiver acknowledgements for ${activeActor.full_name} are now blocked.`
          : `Device ${posture.device_id} restored to active key status.`,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestRollbackDetection = async () => {
    if (!posture) return;
    setBusyAction('rollback');
    setBanner(null);
    try {
      // Present sequence #0 (always <= watermark) to verify monotonic rollback detection live
      const res = offlineMoneyService.checkDoubleSpendAndRollback({
        userId: activeActor.user_id,
        outputIds: [],
        sequenceNumber: 0,
      });
      await loadPosture();
      onStateChanged();
      setBanner({
        tone: res.rollbackDetected ? 'error' : 'demo',
        message: `Rollback check executed: ${res.message}`,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const spendPercent = posture
    ? Math.min(
        100,
        Math.round((posture.offline_spent_since_sync_paise / posture.max_offline_spend_paise) * 100),
      )
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Offline Wallet</span>
        </button>

        <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
          STAGE 11 · CRYPTOGRAPHIC SECURITY & DOUBLE-SPEND AUDIT
        </p>
      </div>

      {banner && <FeedbackBanner tone={banner.tone}>{banner.message}</FeedbackBanner>}

      {/* 1. CRYPTOGRAPHIC & HARDWARE PROTECTION HEADER CARD */}
      <section
        aria-label="Offline Security Dashboard Overview"
        className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-7 space-y-5 shadow-md border border-[#FFB020]/30"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#F3E4C6]/14 pb-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#FFB020]">
              {posture?.crypto_version ?? 'VPAY-CRYPTO-2.0'} · {activeActor.full_name}
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F3E4C6] flex items-center gap-2.5">
              <ShieldCheck className="w-6 h-6 text-[#FFB020] shrink-0" aria-hidden="true" />
              <span>Offline Security Dashboard</span>
            </h1>
            <p className="text-xs text-[#F3E4C6]/75 max-w-2xl leading-relaxed">
              Real cryptographic signature verification, SHA-256 hash-linked transfer records,
              atomic spent-output locking, replay nonce tracking, and sequence rollback detection.
              Private keys are non-extractable and never displayed or exported.
            </p>
          </div>

          <div className="text-left sm:text-right space-y-0.5">
            <p className="text-[11px] text-[#F3E4C6]/65">Last Synchronization</p>
            <p className="text-xs font-bold text-[#FFB020]">
              {posture?.last_sync_status ?? 'LOADING'}
            </p>
            <p className="text-[11px] text-[#F3E4C6]/70">
              {formatTimestamp(posture?.last_sync_at ?? null)}
            </p>
          </div>
        </div>

        {/* Cryptographic Verification, Device Key Status & Hardware Protection Row */}
        {posture && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {/* Cryptographic Verification Status */}
            <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/16 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#FFB020]">
                <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Cryptographic Verification</span>
              </div>
              <p className="text-base font-bold text-[#F3E4C6]">
                {posture.active_algorithm} + SHA-256
              </p>
              <p className="text-xs text-[#F3E4C6]/75 leading-relaxed">
                Canonical deterministic JSON hashing with versioned digital signature verification.
              </p>
            </div>

            {/* Device Key Status (Public Fingerprint Only) */}
            <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/16 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#FFB020]">
                <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Device Key Status</span>
              </div>
              <p className="text-base font-bold text-[#F3E4C6]">
                {posture.device_revoked ? 'REVOKED' : `ACTIVE (Key v${posture.key_version})`}
              </p>
              <p
                className="text-[11px] text-[#F3E4C6]/75 break-all"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                Public Fingerprint: {posture.public_key_fingerprint.slice(0, 24)}…
              </p>
            </div>

            {/* Offline Wallet Protection Status (Honest Hardware Disclosure) */}
            <div className="rounded-2xl bg-[#F3E4C6]/10 border border-[#FFB020]/35 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#FFB020]">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Offline Protection Status</span>
              </div>
              <p className="text-sm font-bold text-[#F3E4C6]">
                Hardware protection unavailable
              </p>
              <p className="text-xs text-[#F3E4C6]/75 leading-relaxed">
                Mode: <strong className="text-[#FFB020]">{posture.protection_mode}</strong> —
                enforces offline spend caps, monotonic sequence checks, and sync conflict audits.
              </p>
            </div>
          </div>
        )}

        {/* Key Management & Rollback Test Controls */}
        {posture && (
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleRotateKey}
              className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 text-[#102342] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Rotate Device Signing Key</span>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleToggleRevocation}
              className={`min-h-[44px] px-4 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 ${
                posture.device_revoked
                  ? 'bg-[#15803D] border-[#15803D] text-[#F3E4C6] hover:bg-[#166534]'
                  : 'bg-[#F3E4C6]/12 border-[#F3E4C6]/25 text-[#F3E4C6] hover:bg-[#F3E4C6]/20'
              }`}
            >
              <ShieldOff className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
              <span>
                {posture.device_revoked ? 'Restore Device Status' : 'Revoke Device (Test Block)'}
              </span>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleTestRollbackDetection}
              className="min-h-[44px] px-4 rounded-xl bg-[#F3E4C6]/12 hover:bg-[#F3E4C6]/20 border border-[#F3E4C6]/25 text-[#F3E4C6] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <ShieldAlert className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
              <span>Test Sequence Rollback Detection</span>
            </button>
          </div>
        )}
      </section>

      {/* 2. BALANCES, OWNERSHIP & SECURITY COUNTERS */}
      {posture && (
        <section
          aria-label="Offline Security Counters and Balances"
          className="rounded-3xl bg-[#FAF3E3] dark:bg-[#15284A] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-5"
        >
          <div className="space-y-0.5 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12 pb-3">
            <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
              Verified Ledger & Risk-Limited Software Mode Telemetry
            </p>
            <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
              Offline Balances & Double-Spend Protections
            </h2>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0B172B]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 space-y-1">
              <p className="text-xs font-semibold text-[#102342]/70 dark:text-[#F3E4C6]/70">
                Available Offline Balance
              </p>
              <p className="text-xl font-bold text-[#102342] dark:text-[#F3E4C6] tabular-nums">
                {formatPaiseAsInr(posture.available_offline_paise)}
              </p>
            </div>
            <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0B172B]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 space-y-1">
              <p className="text-xs font-semibold text-[#102342]/70 dark:text-[#F3E4C6]/70">
                Reserved Offline Balance
              </p>
              <p className="text-xl font-bold text-[#102342] dark:text-[#F3E4C6] tabular-nums">
                {formatPaiseAsInr(posture.reserved_offline_paise)}
              </p>
            </div>
            <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0B172B]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 space-y-1">
              <p className="text-xs font-semibold text-[#102342]/70 dark:text-[#F3E4C6]/70">
                Pending Sync Balance
              </p>
              <p className="text-xl font-bold text-[#102342] dark:text-[#F3E4C6] tabular-nums">
                {formatPaiseAsInr(posture.pending_sync_paise)}
              </p>
            </div>
            <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0B172B]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 space-y-1">
              <p className="text-xs font-semibold text-[#102342]/70 dark:text-[#F3E4C6]/70">
                Verified Ownership Records
              </p>
              <p className="text-xl font-bold text-[#15803D] dark:text-[#4ADE80] tabular-nums">
                {posture.verified_ownership_records}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0B172B]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#102342]/75 dark:text-[#F3E4C6]/75">
                Rejected Transactions
              </span>
              <span className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6] tabular-nums">
                {posture.rejected_transactions}
              </span>
            </div>
            <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0B172B]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#102342]/75 dark:text-[#F3E4C6]/75">
                Conflicting Transactions
              </span>
              <span
                className={`text-lg font-bold tabular-nums ${
                  posture.conflicting_transactions > 0
                    ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                    : 'text-[#102342] dark:text-[#F3E4C6]'
                }`}
              >
                {posture.conflicting_transactions}
              </span>
            </div>
            <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0B172B]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#102342]/75 dark:text-[#F3E4C6]/75">
                Rollback Anomalies Flagged
              </span>
              <span
                className={`text-lg font-bold tabular-nums ${
                  posture.rollback_detected_count > 0
                    ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                    : 'text-[#102342] dark:text-[#F3E4C6]'
                }`}
              >
                {posture.rollback_detected_count}
              </span>
            </div>
          </div>

          {/* Risk-Limited Offline Spending Cap Bar */}
          <div className="rounded-2xl bg-[#102342]/6 dark:bg-[#0B172B]/75 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[#102342] dark:text-[#F3E4C6]">
                Risk-Limited Software Mode Offline Cap (Resets on Sync)
              </span>
              <span className="font-semibold text-[#102342]/80 dark:text-[#F3E4C6]/80 tabular-nums">
                {formatPaiseAsInr(posture.offline_spent_since_sync_paise)} /{' '}
                {formatPaiseAsInr(posture.max_offline_spend_paise)} ·{' '}
                {posture.offline_tx_since_sync} / {posture.max_offline_tx_before_sync} tx
              </span>
            </div>
            <div
              className="w-full h-2.5 rounded-full bg-[#102342]/15 dark:bg-[#F3E4C6]/15 overflow-hidden"
              role="progressbar"
              aria-valuenow={spendPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="h-full bg-[#FFB020] transition-all duration-300"
                style={{ width: `${spendPercent}%` }}
              />
            </div>
          </div>
        </section>
      )}

      {/* 3. TRANSACTION CRYPTOGRAPHIC AUDIT TRAIL */}
      <section
        aria-label="Offline Transaction Cryptographic Details"
        className="rounded-3xl bg-[#FAF3E3] dark:bg-[#15284A] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4"
      >
        <div className="space-y-0.5 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12 pb-3">
          <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
            Hash-Linked Cryptographic Evidence (SHA-256 Chain)
          </p>
          <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
            Offline Transaction Security Records ({queueRecords.length})
          </h2>
        </div>

        {queueRecords.length === 0 ? (
          <div className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0B172B]/65 border border-[#102342]/10 dark:border-[#F3E4C6]/12 p-6 text-center space-y-1.5">
            <CheckCircle2
              className="w-6 h-6 text-[#102342]/60 dark:text-[#F3E4C6]/60 mx-auto"
              aria-hidden="true"
            />
            <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
              No offline cryptographic transfers recorded yet
            </p>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70 max-w-md mx-auto">
              Send an offline transfer (for example, Swathi → Rahul → Priya) to inspect its
              Ed25519/ECDSA signature status, hash chain, replay check, and sync verification here.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {queueRecords.map((item) => {
              const syncOutcome = formatSyncOutcomeLabel(item);
              const isRejected = item.sync_status === 'REJECTED';
              const isConflict = item.sync_status === 'CONFLICTED';

              return (
                <li
                  key={item.offline_transaction_id}
                  className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0B172B]/70 border border-[#102342]/14 dark:border-[#F3E4C6]/14 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
                        {item.sender_name} → {item.receiver_name} ·{' '}
                        <span className="tabular-nums">
                          {formatPaiseAsInr(item.amount_paise)}
                        </span>
                      </p>
                      <p
                        className="text-[11px] text-[#102342]/70 dark:text-[#F3E4C6]/70 break-all"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        Tx: {item.offline_transaction_id} · Input Output:{' '}
                        {item.input_output_ids.join(', ')}
                      </p>
                    </div>

                    <div className="text-left sm:text-right">
                      <p
                        className={`text-xs font-bold ${
                          isConflict || isRejected
                            ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                            : item.sync_status === 'SYNCED'
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : 'text-[#C47F05] dark:text-[#FFB020]'
                        }`}
                      >
                        Sync Status: {syncOutcome}
                      </p>
                      <p className="text-[11px] text-[#102342]/65 dark:text-[#F3E4C6]/65">
                        State: {item.state_machine_status ?? item.sync_status} · Seq #
                        {item.sequence_number}
                      </p>
                    </div>
                  </div>

                  {/* Hash Chain & Cryptographic Verification Matrix */}
                  <dl className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs pt-2 border-t border-[#102342]/10 dark:border-[#F3E4C6]/12">
                    <div>
                      <dt className="text-[11px] font-semibold text-[#102342]/65 dark:text-[#F3E4C6]/65">
                        Transaction Hash (SHA-256)
                      </dt>
                      <dd
                        className="text-[11px] text-[#102342] dark:text-[#F3E4C6] break-all"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {item.signature_evidence.payload_sha256}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-semibold text-[#102342]/65 dark:text-[#F3E4C6]/65">
                        Previous Transaction Hash
                      </dt>
                      <dd
                        className="text-[11px] text-[#102342] dark:text-[#F3E4C6] break-all"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {item.signature_evidence.previous_transaction_hash ?? 'GENESIS'}
                      </dd>
                    </div>
                  </dl>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
                    <div className="rounded-xl bg-[#FAF3E3] dark:bg-[#15284A] px-3 py-2 border border-[#102342]/10 dark:border-[#F3E4C6]/10">
                      <p className="text-[#102342]/65 dark:text-[#F3E4C6]/65">Signature</p>
                      <p className="font-bold text-[#102342] dark:text-[#F3E4C6]">
                        {isRejected ? 'Rejected' : `Verified (${item.signature_evidence.algorithm})`}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#FAF3E3] dark:bg-[#15284A] px-3 py-2 border border-[#102342]/10 dark:border-[#F3E4C6]/10">
                      <p className="text-[#102342]/65 dark:text-[#F3E4C6]/65">Ownership</p>
                      <p className="font-bold text-[#102342] dark:text-[#F3E4C6]">
                        {isConflict ? 'Conflict detected' : isRejected ? 'Rejected' : 'Verified'}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#FAF3E3] dark:bg-[#15284A] px-3 py-2 border border-[#102342]/10 dark:border-[#F3E4C6]/10">
                      <p className="text-[#102342]/65 dark:text-[#F3E4C6]/65">Replay Check</p>
                      <p className="font-bold text-[#102342] dark:text-[#F3E4C6]">
                        {isRejected ? 'Failed' : 'Verified (Nonce + Seq)'}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#FAF3E3] dark:bg-[#15284A] px-3 py-2 border border-[#102342]/10 dark:border-[#F3E4C6]/10">
                      <p className="text-[#102342]/65 dark:text-[#F3E4C6]/65">Receiver Ack</p>
                      <p className="font-bold text-[#102342] dark:text-[#F3E4C6]">
                        {item.signature_evidence.receiver_acknowledgement_b64
                          ? 'Signed & Verified'
                          : 'Awaiting receiver'}
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <FeedbackBanner tone="demo" title="Honest Offline Security Boundaries">
        <div className="space-y-1.5">
          <p>{OFFLINE_SECURITY_LIMITATION_NOTICE}</p>
          <p>{OFFLINE_DEMO_VALUE_DISCLAIMER}</p>
        </div>
      </FeedbackBanner>
    </div>
  );
}
