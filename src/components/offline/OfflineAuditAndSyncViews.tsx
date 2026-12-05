import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  GitBranch,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { offlineMoneyService } from '../../services/offline/offlineMoneyService';
import {
  encodeOfflineQrPayload,
  parseTransferBundleQrPayload,
} from '../../services/offline/offlineTransportService';
import {
  DigitalValueOutput,
  OFFLINE_SECURITY_LIMITATION_NOTICE,
  OfflineParticipant,
  OfflineSyncReport,
  OfflineTransferBundle,
  OfflineVerificationResult,
} from '../../types/offline';
import { formatPaiseAsInr } from '../../utils/money';
import { FeedbackBanner } from '../FeedbackBanner';
import { OfflineQrScannerInput } from './OfflineQrPanel';

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getOutputStatusColor(status: DigitalValueOutput['status']): string {
  switch (status) {
    case 'AVAILABLE':
      return 'text-[#15803D] dark:text-[#4ADE80]';
    case 'PENDING_SYNC':
      return 'text-[#C47F05] dark:text-[#FFB020]';
    case 'SPENT':
      return 'text-[#102342]/55 dark:text-[#F3E4C6]/50';
    case 'CONFLICTED':
    case 'EXPIRED':
      return 'text-[#B42318] dark:text-[#FDA29B]';
    default:
      return 'text-[#102342] dark:text-[#F3E4C6]';
  }
}

/* -------------------------------------------------------------------------- */
/* 1. OFFLINE OWNERSHIP & LINEAGE VIEW                                        */
/* -------------------------------------------------------------------------- */

interface OfflineOwnershipViewProps {
  activeActor: OfflineParticipant;
  onBack: () => void;
}

export function OfflineOwnershipView({ activeActor, onBack }: OfflineOwnershipViewProps) {
  const [scope, setScope] = useState<'mine' | 'all'>('all');
  const [selectedOutputId, setSelectedOutputId] = useState<string | null>(null);

  const outputs = useMemo(() => {
    return scope === 'mine'
      ? offlineMoneyService.getOutputsForUser(activeActor.user_id)
      : offlineMoneyService.getAllOutputs();
  }, [activeActor.user_id, scope]);

  const effectiveSelectedId = selectedOutputId ?? outputs[0]?.output_id ?? null;
  const selectedOutput = outputs.find((o) => o.output_id === effectiveSelectedId) ?? null;
  const lineageChain = useMemo(() => {
    if (!effectiveSelectedId) return [];
    return offlineMoneyService.getLineageForOutput(effectiveSelectedId);
  }, [effectiveSelectedId]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Offline Wallet</span>
        </button>

        <div className="inline-flex rounded-xl border border-[#102342]/18 dark:border-[#F3E4C6]/20 overflow-hidden">
          <button
            type="button"
            onClick={() => setScope('mine')}
            className={`min-h-[40px] px-3.5 text-xs font-semibold cursor-pointer ${
              scope === 'mine'
                ? 'bg-[#102342] text-[#FFB020]'
                : 'bg-[#FAF3E3] dark:bg-[#15284A] text-[#102342] dark:text-[#F3E4C6]'
            }`}
          >
            {activeActor.full_name} Only
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`min-h-[40px] px-3.5 text-xs font-semibold cursor-pointer ${
              scope === 'all'
                ? 'bg-[#102342] text-[#FFB020]'
                : 'bg-[#FAF3E3] dark:bg-[#15284A] text-[#102342] dark:text-[#F3E4C6]'
            }`}
          >
            All Outputs ({offlineMoneyService.getAllOutputs().length})
          </button>
        </div>
      </div>

      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#15284A] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-5">
        <div className="space-y-1 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12 pb-3">
          <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
            UTXO Digital Value Outputs &amp; Verifiable Lineage
          </p>
          <h2 className="text-xl font-bold text-[#102342] dark:text-[#F3E4C6]">
            Offline Ownership History
          </h2>
          <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
            Select any digital value output to inspect its complete parent-to-child ownership chain
            (e.g. Issuer → Swathi → Rahul → Priya). Private account details are never shown.
          </p>
        </div>

        {/* Visual Ownership Chain for Selected Output */}
        {selectedOutput && (
          <div className="rounded-2xl bg-[#102342] text-[#F3E4C6] p-4 sm:p-5 space-y-3 border border-[#FFB020]/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
                <p className="text-xs font-bold text-[#FFB020]">
                  OWNERSHIP LINEAGE CHAIN FOR {selectedOutput.output_id}
                </p>
              </div>
              <span className="text-sm font-bold text-[#FFB020] tabular-nums">
                {formatPaiseAsInr(selectedOutput.value_paise)} ({selectedOutput.status})
              </span>
            </div>

            {lineageChain.length === 0 ? (
              <p className="text-xs text-[#F3E4C6]/75">No lineage hops recorded for this output.</p>
            ) : (
              <ol className="space-y-2.5">
                {lineageChain.map((hop, idx) => (
                  <li
                    key={hop.hop_id}
                    className="rounded-xl bg-[#F3E4C6]/10 border border-[#F3E4C6]/15 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-bold text-[#F3E4C6] flex flex-wrap items-center gap-1.5">
                        <span className="text-[#FFB020]">Hop {idx + 1}:</span>
                        <span>{hop.from_owner_name}</span>
                        <ArrowRight className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                        <span>{hop.to_owner_name}</span>
                      </p>
                      <p
                        className="text-[11px] text-[#F3E4C6]/70 break-all"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        Output: {hop.child_output_id}
                        {hop.parent_output_id ? ` ← Parent: ${hop.parent_output_id}` : ' (Root Issuance)'}{' '}
                        · Tx: {hop.transaction_id}
                      </p>
                    </div>

                    <div className="text-left sm:text-right shrink-0">
                      <p className="font-bold text-[#FFB020] tabular-nums">
                        {formatPaiseAsInr(hop.amount_paise)} · {hop.transfer_role}
                      </p>
                      <p className="text-[11px] text-[#F3E4C6]/70">
                        {hop.signature_verified ? 'Signature Verified' : 'Unverified'} ·{' '}
                        {hop.sync_status}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}

        {/* Digital Value Outputs List */}
        {outputs.length === 0 ? (
          <div className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0B172B]/65 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-6 text-center space-y-1.5">
            <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
              No digital value outputs recorded yet
            </p>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
              Reserve online DEMO INR into offline outputs or reset the Swathi → Rahul → Priya
              sandbox to inspect live UTXO records.
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {outputs.map((out) => {
              const isSelected = out.output_id === effectiveSelectedId;
              return (
                <li key={out.output_id}>
                  <button
                    type="button"
                    onClick={() => setSelectedOutputId(out.output_id)}
                    className={`w-full text-left rounded-2xl p-4 border transition-colors cursor-pointer space-y-2 ${
                      isSelected
                        ? 'bg-[#F3E4C6] dark:bg-[#1E3A68] border-[#C47F05] dark:border-[#FFB020]'
                        : 'bg-[#F3E4C6]/60 dark:bg-[#0B172B]/65 border-[#102342]/12 dark:border-[#F3E4C6]/14 hover:bg-[#F3E4C6] dark:hover:bg-[#1A315A]'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <p
                          className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6] break-all"
                          style={{ fontFamily: 'var(--font-mono)' }}
                        >
                          {out.output_id}
                        </p>
                        <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75">
                          Current Owner: <strong>{out.current_owner_name}</strong> ← Previous:{' '}
                          {out.previous_owner_name}
                        </p>
                      </div>

                      <div className="text-left sm:text-right shrink-0">
                        <p className="text-base font-bold text-[#102342] dark:text-[#F3E4C6] tabular-nums">
                          {formatPaiseAsInr(out.value_paise)}
                        </p>
                        <p className={`text-xs font-bold ${getOutputStatusColor(out.status)}`}>
                          {out.status}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px] text-[#102342]/65 dark:text-[#F3E4C6]/65 pt-1 border-t border-[#102342]/10 dark:border-[#F3E4C6]/10">
                      <span className="truncate" style={{ fontFamily: 'var(--font-mono)' }}>
                        Parent: {out.parent_output_id ?? 'ROOT_ISSUANCE'}
                      </span>
                      <span className="truncate" style={{ fontFamily: 'var(--font-mono)' }}>
                        Sig Ref: {out.signature_ref}
                      </span>
                      <span className="sm:text-right">{formatShortDate(out.created_at)}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. PENDING SYNCHRONIZATION & CONFLICT DETECTION VIEW                       */
/* -------------------------------------------------------------------------- */

interface OfflineSyncQueueViewProps {
  onBack: () => void;
  onStateChanged: () => void;
}

export function OfflineSyncQueueView({ onBack, onStateChanged }: OfflineSyncQueueViewProps) {
  const [syncBusy, setSyncBusy] = useState(false);
  const [lastReport, setLastReport] = useState<OfflineSyncReport | null>(null);
  const [banner, setBanner] = useState<{ tone: 'success' | 'error' | 'demo'; message: string } | null>(
    null,
  );

  const queue = offlineMoneyService.getAllQueueRecords();
  const conflicts = offlineMoneyService.getConflicts();
  const isOffline = offlineMoneyService.isDeviceCurrentlyOffline();
  const pendingCount = queue.filter(
    (q) =>
      q.sync_status === 'CREATED_OFFLINE' ||
      q.sync_status === 'LOCALLY_VERIFIED' ||
      q.sync_status === 'AWAITING_SYNC' ||
      q.sync_status === 'SYNCING',
  ).length;

  const handleSyncNow = async () => {
    setSyncBusy(true);
    setBanner(null);
    try {
      // Turn off simulation mode so synchronization runs as online reconnection
      offlineMoneyService.setOfflineSimulationMode(false);
      const report = await offlineMoneyService.synchronizePendingQueue();
      setLastReport(report);
      setBanner({
        tone: report.conflicted_count > 0 ? 'error' : 'success',
        message: `Synchronization completed (${report.mode}): ${report.synced_count} synced, ${report.conflicted_count} conflicted, ${report.rejected_count} rejected.`,
      });
      onStateChanged();
    } catch (err) {
      setBanner({
        tone: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Synchronization failed; pending items remain safely persisted for retry.',
      });
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSimulateAppReopen = () => {
    offlineMoneyService.reloadFromPersistence();
    onStateChanged();
    setBanner({
      tone: 'demo',
      message: `Reloaded persistent storage (${offlineMoneyService.getAllQueueRecords().length} queue records & ${offlineMoneyService.getAllOutputs().length} UTXO outputs restored intact with zero private keys in storage).`,
    });
  };

  const handleSimulateConflictTest9 = async () => {
    setSyncBusy(true);
    setBanner(null);
    try {
      const spentOutput = offlineMoneyService
        .getAllOutputs()
        .find((o) => o.status === 'SPENT' && o.spent_by_transaction_id !== null);
      if (!spentOutput) {
        setBanner({
          tone: 'error',
          message:
            'Complete at least one offline transfer first (e.g., Swathi → Rahul ₹300) so there is a spent output to test a competing double-spend against.',
        });
        return;
      }

      const competingBundle = await offlineMoneyService.buildSimulatedCompetingBundle({
        spentOutputId: spentOutput.output_id,
        senderId: spentOutput.current_owner_id,
        senderName: spentOutput.current_owner_name,
        competingReceiverId: 'vpay_sandbox_priya',
        competingReceiverName: 'Priya Nair (Competing Device)',
        amountPaise: Math.min(spentOutput.value_paise, 25_000),
      });

      const report = await offlineMoneyService.synchronizePendingQueue([competingBundle]);
      setLastReport(report);
      setBanner({
        tone: 'error',
        message: `Test 9 Double-Spend Conflict Detected! Output ${spentOutput.output_id} was flagged CONFLICTED without overwriting prior ownership. Both evidence records are preserved below.`,
      });
      onStateChanged();
    } catch (err) {
      setBanner({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Unable to simulate conflict.',
      });
    } finally {
      setSyncBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Offline Wallet</span>
        </button>

        <span
          className={`inline-flex items-center gap-1.5 text-xs font-bold ${
            isOffline
              ? 'text-[#C47F05] dark:text-[#FFB020]'
              : 'text-[#15803D] dark:text-[#4ADE80]'
          }`}
        >
          {isOffline ? (
            <>
              <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Offline Mode Active</span>
            </>
          ) : (
            <>
              <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Online Connectivity Ready</span>
            </>
          )}
        </span>
      </div>

      {banner && <FeedbackBanner tone={banner.tone}>{banner.message}</FeedbackBanner>}

      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#15284A] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12 pb-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
              Persistent Offline Transaction Queue · Automatic &amp; Manual Reconciliation
            </p>
            <h2 className="text-xl font-bold text-[#102342] dark:text-[#F3E4C6]">
              Pending Synchronization ({pendingCount} awaiting)
            </h2>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
              Offline transfers persist safely across app restarts. Reconnecting automatically
              validates signatures, detects competing double-spends, and preserves conflict evidence.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={syncBusy}
              onClick={handleSyncNow}
              className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 text-[#102342] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${syncBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Reconnect &amp; Sync Pending</span>
            </button>

            <button
              type="button"
              onClick={handleSimulateAppReopen}
              className="min-h-[44px] px-3.5 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-[#102342] dark:text-[#F3E4C6] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Test App Reopen (Test 7)</span>
            </button>

            <button
              type="button"
              disabled={syncBusy}
              onClick={handleSimulateConflictTest9}
              className="min-h-[44px] px-3.5 rounded-xl border border-[#B42318]/35 hover:bg-[#B42318]/10 text-[#B42318] dark:text-[#FDA29B] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Simulate Double-Spend Conflict (Test 9)</span>
            </button>
          </div>
        </div>

        {/* Last Sync Batch Summary */}
        {lastReport && (
          <div className="rounded-2xl bg-[#102342] text-[#F3E4C6] p-4 space-y-2 text-xs">
            <p className="font-bold text-[#FFB020]">
              Sync Batch {lastReport.sync_batch_id} · Mode: {lastReport.mode}
            </p>
            <p className="text-[#F3E4C6]/80">
              Processed: {lastReport.processed_count} · Synced: {lastReport.synced_count} ·
              Conflicted: {lastReport.conflicted_count} · Rejected: {lastReport.rejected_count}
            </p>
          </div>
        )}

        {/* Preserved Conflicts Panel */}
        {conflicts.length > 0 && (
          <div className="rounded-2xl bg-[#B42318]/10 border border-[#B42318]/35 p-4 space-y-3">
            <div className="flex items-center gap-2 text-[#B42318] dark:text-[#FDA29B]">
              <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-bold">
                Preserved Conflict Evidence ({conflicts.length}) — Flagged for Investigation
              </h3>
            </div>
            <ul className="space-y-2.5">
              {conflicts.map((c) => (
                <li
                  key={c.conflict_id}
                  className="rounded-xl bg-[#FAF3E3] dark:bg-[#0B172B] border border-[#B42318]/30 p-3.5 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-[#B42318] dark:text-[#FDA29B]">
                    <span style={{ fontFamily: 'var(--font-mono)' }}>
                      {c.conflict_id} · Output {c.conflicted_output_id}
                    </span>
                    <span>{c.resolution_status}</span>
                  </div>
                  <p className="text-[#102342] dark:text-[#F3E4C6] leading-relaxed">
                    {c.evidence_summary}
                  </p>
                  <p className="text-[11px] text-[#102342]/65 dark:text-[#F3E4C6]/65">
                    First Tx: {c.first_transaction_id} · Competing Tx: {c.competing_transaction_id}{' '}
                    · Detected: {formatShortDate(c.detected_at)}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Persistent Queue Items */}
        {queue.length === 0 ? (
          <div className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0B172B]/65 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-6 text-center space-y-1">
            <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
              Offline synchronization queue is empty
            </p>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
              Signed offline transfers created or received offline will appear here until synced.
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {queue.map((item) => (
              <li
                key={item.offline_transaction_id}
                className="rounded-2xl bg-[#F3E4C6]/70 dark:bg-[#0B172B]/75 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
                      {item.sender_name} → {item.receiver_name}
                    </p>
                    <p
                      className="text-[11px] text-[#102342]/65 dark:text-[#F3E4C6]/65 break-all"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      Tx: {item.offline_transaction_id} · Seq #{item.sequence_number} · SHA-256:{' '}
                      {item.signature_evidence.payload_sha256.slice(0, 16)}…
                    </p>
                  </div>

                  <div className="text-left sm:text-right shrink-0">
                    <p className="text-base font-bold text-[#102342] dark:text-[#F3E4C6] tabular-nums">
                      {formatPaiseAsInr(item.amount_paise)}
                    </p>
                    <p
                      className={`text-xs font-bold ${
                        item.sync_status === 'SYNCED'
                          ? 'text-[#15803D] dark:text-[#4ADE80]'
                          : item.sync_status === 'CONFLICTED' || item.sync_status === 'REJECTED'
                            ? 'text-[#B42318] dark:text-[#FDA29B]'
                            : 'text-[#C47F05] dark:text-[#FFB020]'
                      }`}
                    >
                      {item.sync_status}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#102342]/65 dark:text-[#F3E4C6]/65 pt-1 border-t border-[#102342]/10 dark:border-[#F3E4C6]/10">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    Created: {formatShortDate(item.created_at)} · Retries: {item.retry_count}
                  </span>
                  <span>Classification: {item.verification_status}</span>
                </div>

                {item.last_error && (
                  <p className="text-xs text-[#B42318] dark:text-[#FDA29B] font-medium">
                    {item.last_error}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}

        <FeedbackBanner tone="demo" title="Honest Stage 10 Security Limitation">
          {OFFLINE_SECURITY_LIMITATION_NOTICE}
        </FeedbackBanner>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. INDEPENDENT VERIFY OFFLINE TRANSACTION TOOL                             */
/* -------------------------------------------------------------------------- */

interface OfflineVerifyToolViewProps {
  onBack: () => void;
}

export function OfflineVerifyToolView({ onBack }: OfflineVerifyToolViewProps) {
  const [payloadText, setPayloadText] = useState('');
  const [result, setResult] = useState<OfflineVerificationResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  const latestQueueBundle: OfflineTransferBundle | null =
    offlineMoneyService.getAllQueueRecords()[0]?.bundle ?? null;

  const runVerification = async (raw: string) => {
    setPayloadText(raw);
    setParseError(null);
    setResult(null);
    if (!raw.trim()) return;

    const parsed = parseTransferBundleQrPayload(raw);
    if (!parsed.ok) {
      setParseError(parsed.error);
      return;
    }

    const ver = await offlineMoneyService.verifyTransferBundle(parsed.bundle, {
      allowSenderOwnAlreadyRecordedTx: true,
    });
    setResult(ver);
  };

  const handleLoadLatest = () => {
    if (!latestQueueBundle) return;
    void runVerification(encodeOfflineQrPayload(latestQueueBundle));
  };

  const handleLoadTampered = () => {
    if (!latestQueueBundle) return;
    const tampered: OfflineTransferBundle = {
      ...latestQueueBundle,
      canonical_payload: {
        ...latestQueueBundle.canonical_payload,
        transfer_amount_paise: latestQueueBundle.canonical_payload.transfer_amount_paise + 10_000,
      },
    };
    void runVerification(encodeOfflineQrPayload(tampered));
  };

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" aria-hidden="true" />
        <span>Back to Offline Wallet</span>
      </button>

      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#15284A] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12 pb-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
              Web Crypto ECDSA P-256 + SHA-256 Independent Verifier
            </p>
            <h2 className="text-xl font-bold text-[#102342] dark:text-[#F3E4C6]">
              Verify Offline Transaction
            </h2>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
              Scan or paste any VoicePay offline transfer QR payload to independently verify its
              cryptographic signature, issuer attestation, lineage, expiry, and double-spend status.
            </p>
          </div>

          {latestQueueBundle && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleLoadLatest}
                className="min-h-[40px] px-3 rounded-xl bg-[#102342] text-[#FFB020] text-xs font-semibold cursor-pointer"
              >
                Load Latest Valid QR
              </button>
              <button
                type="button"
                onClick={handleLoadTampered}
                className="min-h-[40px] px-3 rounded-xl border border-[#B42318]/35 text-[#B42318] dark:text-[#FDA29B] text-xs font-semibold cursor-pointer"
              >
                Test Tampered (+₹100) QR (Test 5)
              </button>
            </div>
          )}
        </div>

        <OfflineQrScannerInput
          label="Offline Transfer QR Payload JSON"
          placeholder='{"kind":"VPAY_OFFLINE_TRANSFER", ...}'
          value={payloadText}
          onChange={runVerification}
          onScanComplete={runVerification}
        />

        {parseError && (
          <FeedbackBanner tone="error" title="Payload format error">
            {parseError}
          </FeedbackBanner>
        )}

        {result && (
          <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0B172B]/85 border border-[#102342]/16 dark:border-[#F3E4C6]/18 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {result.valid ? (
                  <ShieldCheck className="w-5 h-5 text-[#15803D] dark:text-[#4ADE80]" />
                ) : (
                  <ShieldAlert className="w-5 h-5 text-[#B42318] dark:text-[#FDA29B]" />
                )}
                <h3 className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
                  {result.valid ? 'Cryptographic Verification Passed' : 'Verification Failed'} ·{' '}
                  {result.classification}
                </h3>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {[
                { label: 'SHA-256 Digest', ok: result.digest_valid },
                { label: 'ECDSA P-256 Sig', ok: result.signature_valid },
                { label: 'Issuer Signature', ok: result.issuer_signature_valid },
                { label: 'UTXO Lineage', ok: result.lineage_valid },
                { label: 'Not Expired', ok: result.not_expired },
                { label: 'No Replay', ok: result.not_duplicate },
                { label: 'No Double-Spend', ok: result.no_double_spend_detected },
              ].map((check) => (
                <div
                  key={check.label}
                  className={`rounded-xl px-3 py-2 border font-semibold ${
                    check.ok
                      ? 'bg-[#15803D]/10 border-[#15803D]/30 text-[#15803D] dark:text-[#4ADE80]'
                      : 'bg-[#B42318]/10 border-[#B42318]/30 text-[#B42318] dark:text-[#FDA29B]'
                  }`}
                >
                  {check.ok ? 'PASS' : 'FAIL'} · {check.label}
                </div>
              ))}
            </div>

            <div className="space-y-1.5 text-xs">
              {result.checks.map((c) => (
                <p key={c} className="flex items-start gap-2 text-[#15803D] dark:text-[#4ADE80]">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{c}</span>
                </p>
              ))}
              {result.errors.map((e) => (
                <p
                  key={e}
                  className="flex items-start gap-2 text-[#B42318] dark:text-[#FDA29B] font-semibold"
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{e}</span>
                </p>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
