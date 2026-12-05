import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Blocks,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  Fuel,
  Info,
  Link2,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { motion } from 'motion/react';
import { ApiClientError, getConfiguredApiBaseUrl } from '../../services/api/apiClient';
import { voicepayBackendApi } from '../../services/api/voicepayBackendApi';
import { offlineMoneyService } from '../../services/offline/offlineMoneyService';
import { transactionHistoryService } from '../../services/transactions/transactionHistoryService';
import { VoicePayUser } from '../../types/auth';
import {
  BlockchainAnchorRecord,
  BlockchainContractInfo,
  BlockchainGasEstimate,
  BlockchainHistoryResponse,
  BlockchainNetworkStatus,
  BlockchainPublicConfig,
  formatBlockchainStatusLabel,
  formatCategoryLabel,
  isSafeExplorerUrl,
} from '../../types/blockchain';
import { BlockchainTransactionDetailView } from './BlockchainTransactionDetailView';

interface BlockchainDashboardScreenProps {
  user: VoicePayUser;
  onBackToHome: () => void;
}

const UNAVAILABLE_GAS_FALLBACK = 'Unable to retrieve gas estimate.';

function formatShortHash(hash: string | null | undefined): string {
  if (!hash) return 'Not submitted';
  if (hash.length <= 18) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-8)}`;
}

function getStatusTextClass(status: string): string {
  switch (status) {
    case 'CONFIRMED':
      return 'text-[#15803D] dark:text-[#4ADE80]';
    case 'PENDING_CONFIRMATION':
    case 'SUBMITTED':
      return 'text-[#B45309] dark:text-[#FFB020]';
    case 'FAILED':
    case 'REJECTED':
      return 'text-[#B91C1C] dark:text-[#F87171]';
    default:
      return 'text-[#102342]/75 dark:text-[#F3E4C6]/75';
  }
}

export function BlockchainDashboardScreen({
  user,
  onBackToHome,
}: BlockchainDashboardScreenProps) {
  const [networkStatus, setNetworkStatus] = useState<BlockchainNetworkStatus | null>(null);
  const [config, setConfig] = useState<BlockchainPublicConfig | null>(null);
  const [gasEstimate, setGasEstimate] = useState<BlockchainGasEstimate | null>(null);
  const [contractInfo, setContractInfo] = useState<BlockchainContractInfo | null>(null);
  const [history, setHistory] = useState<BlockchainHistoryResponse | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [selectedRecord, setSelectedRecord] = useState<BlockchainAnchorRecord | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Anchor submission state
  const [anchorTxId, setAnchorTxId] = useState('');
  const [isAnchoring, setIsAnchoring] = useState(false);
  const [anchorSuccessMessage, setAnchorSuccessMessage] = useState<string | null>(null);
  const [anchorChecks, setAnchorChecks] = useState<string[]>([]);
  const [anchorError, setAnchorError] = useState<string | null>(null);
  const [showSetupGuide, setShowSetupGuide] = useState(false);

  // Recent real local/offline transaction IDs for quick selection (user's own account only)
  const [recentCandidateIds, setRecentCandidateIds] = useState<
    Array<{ id: string; label: string }>
  >([]);

  const configuredApiUrl = getConfiguredApiBaseUrl();

  const loadLocalCandidates = useCallback(async () => {
    try {
      const candidates: Array<{ id: string; label: string }> = [];
      const offlineQueue = offlineMoneyService.getQueueForUser(user.id);
      for (const item of offlineQueue.slice(0, 4)) {
        candidates.push({
          id: item.offline_transaction_id,
          label: `Offline · ₹${(item.amount_paise / 100).toFixed(2)}`,
        });
      }
      const historyRes = await transactionHistoryService.getHistory(user.id);
      for (const item of historyRes.items.slice(0, 4)) {
        const rec = item.record;
        if (!candidates.some((c) => c.id === rec.transaction_id)) {
          candidates.push({
            id: rec.transaction_id,
            label: `${formatCategoryLabel(rec.transaction_type)} · ₹${(rec.amount_paise / 100).toFixed(2)}`,
          });
        }
      }
      setRecentCandidateIds(candidates.slice(0, 6));
    } catch {
      setRecentCandidateIds([]);
    }
  }, [user.id]);

  const fetchBlockchainState = useCallback(async () => {
    setIsLoading(true);
    setBackendError(null);

    try {
      const [statusRes, configRes, gasRes, contractRes] = await Promise.all([
        voicepayBackendApi.getBlockchainNetworkStatus(),
        voicepayBackendApi.getBlockchainConfig(),
        voicepayBackendApi.getBlockchainGasEstimate(),
        voicepayBackendApi.getBlockchainContractInfo(),
      ]);

      setNetworkStatus(statusRes);
      setConfig(configRes);
      setGasEstimate(gasRes);
      setContractInfo(contractRes);

      if (!statusRes.connected) {
        setShowSetupGuide(true);
      }

      // History requires an authenticated FastAPI JWT session; degrade honestly if local-only session
      try {
        const histRes = await voicepayBackendApi.getBlockchainHistory({ limit: 50 });
        setHistory(histRes);
      } catch (histErr) {
        if (histErr instanceof ApiClientError && histErr.status === 401) {
          setHistory(null);
        } else {
          setHistory(null);
        }
      }
    } catch (err) {
      setNetworkStatus(null);
      setConfig(null);
      setGasEstimate(null);
      setContractInfo(null);
      setHistory(null);
      setShowSetupGuide(true);

      if (err instanceof ApiClientError) {
        setBackendError(err.detail);
      } else if (err instanceof Error) {
        setBackendError(err.message);
      } else {
        setBackendError(
          'Unable to reach the VoicePay Python FastAPI backend for live blockchain status.',
        );
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBlockchainState();
    loadLocalCandidates();
  }, [fetchBlockchainState, loadLocalCandidates]);

  const handleAnchorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = anchorTxId.trim();
    if (!trimmed) {
      setAnchorError('Enter a verified VoicePay transaction ID to anchor on-chain.');
      return;
    }

    setIsAnchoring(true);
    setAnchorError(null);
    setAnchorSuccessMessage(null);
    setAnchorChecks([]);

    try {
      const idempotencyKey = `vp-anchor-${trimmed}-${Date.now()}`;
      const result = await voicepayBackendApi.anchorTransactionOnChain({
        transaction_id: trimmed,
        idempotency_key: idempotencyKey,
        wait_for_receipt: true,
      });

      setAnchorChecks(result.stage11_checks);
      setAnchorSuccessMessage(
        result.idempotent_replay
          ? `Idempotent replay: transaction ${trimmed} is already anchored (${formatBlockchainStatusLabel(result.record.blockchain_status)}).`
          : `Anchored ${trimmed} on ${result.record.network_name} (${formatBlockchainStatusLabel(result.record.blockchain_status)}).`,
      );
      setAnchorTxId('');
      await fetchBlockchainState();
      setSelectedRecord(result.record);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setAnchorError(err.detail);
      } else if (err instanceof Error) {
        setAnchorError(err.message);
      } else {
        setAnchorError('On-chain anchoring failed. No transaction hash was fabricated.');
      }
    } finally {
      setIsAnchoring(false);
    }
  };

  if (selectedRecord) {
    return (
      <BlockchainTransactionDetailView
        record={selectedRecord}
        onBack={() => setSelectedRecord(null)}
        onRecordUpdated={(updated) => {
          setSelectedRecord(updated);
          setHistory((prev) =>
            prev
              ? {
                  ...prev,
                  records: prev.records.map((item) =>
                    item.transaction_id === updated.transaction_id ? updated : item,
                  ),
                }
              : prev,
          );
        }}
      />
    );
  }

  const isConnected = Boolean(networkStatus?.connected);
  const connectionHeading = isLoading
    ? 'Checking EVM RPC…'
    : backendError
      ? 'Backend Disconnected'
      : networkStatus?.status_label === 'CONNECTED'
        ? 'Connected'
        : networkStatus?.status_label === 'DISCONNECTED'
          ? 'RPC Disconnected'
          : 'Not Configured';

  const summary = history?.summary ?? {
    total_records: 0,
    submitted_count: 0,
    pending_confirmation_count: 0,
    confirmed_count: 0,
    failed_or_rejected_count: 0,
  };

  const filteredRecords = (history?.records ?? []).filter((rec) =>
    statusFilter === 'ALL' ? true : rec.blockchain_status === statusFilter,
  );

  const hasValidContractExplorer = isSafeExplorerUrl(contractInfo?.explorer_address_url);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToHome}
          className="inline-flex items-center gap-2 min-h-[44px] px-3 -ml-3 rounded-xl text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 active:scale-[0.98] transition-all cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Back to Home</span>
        </button>

        <button
          type="button"
          onClick={fetchBlockchainState}
          disabled={isLoading}
          className="min-h-[44px] px-4 rounded-xl bg-[#102342] dark:bg-[#172E54] hover:bg-[#1B345E] disabled:opacity-60 text-[#F3E4C6] text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
        >
          <RefreshCw
            className={`w-4 h-4 text-[#FFB020] ${isLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh Live Status</span>
        </button>
      </div>

      {/* Hero Network Status Card */}
      <section className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-8 shadow-md border border-[#F3E4C6]/12 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            <span
              aria-hidden="true"
              className="w-12 h-12 rounded-2xl bg-[#FFB020] text-[#102342] flex items-center justify-center shrink-0"
            >
              <Blocks className="w-6 h-6" />
            </span>
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-semibold text-[#FFB020] uppercase tracking-wider">
                EVM On-Chain Anchoring & Verification
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F3E4C6]">
                Blockchain Verification
              </h1>
              <p className="text-xs sm:text-sm text-[#F3E4C6]/78 leading-relaxed max-w-2xl">
                Anchor privacy-preserving <code className="font-mono">bytes32</code> cryptographic
                commitments to <code className="font-mono">VoicePayRegistry.sol</code> via the
                Python FastAPI <code className="font-mono">Web3.py</code> service.
              </p>
            </div>
          </div>

          {/* Honest Connection Indicator */}
          <div className="shrink-0 sm:text-right space-y-1">
            <p className="text-xs text-[#F3E4C6]/65">Network Status</p>
            <div className="inline-flex items-center gap-2 text-sm font-bold">
              {isLoading ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#FFB020]" aria-hidden="true" />
              ) : isConnected ? (
                <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" aria-hidden="true" />
              ) : (
                <WifiOff className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
              )}
              <span className={isConnected ? 'text-[#4ADE80]' : 'text-[#FFB020]'}>
                {connectionHeading}
              </span>
            </div>
          </div>
        </div>

        {/* Network Metadata Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-5 border-t border-[#F3E4C6]/12">
          <div>
            <p className="text-xs text-[#F3E4C6]/65">Configured Network</p>
            <p className="text-sm font-semibold text-[#F3E4C6] mt-0.5 truncate">
              {networkStatus?.network_name ?? config?.network_name ?? 'Not configured'}
            </p>
            <p
              className="text-xs text-[#F3E4C6]/60 tabular-nums mt-0.5 truncate"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {networkStatus?.rpc_host_display ??
                (configuredApiUrl ? `API: ${configuredApiUrl}` : 'Local preview mode')}
            </p>
          </div>

          <div>
            <p className="text-xs text-[#F3E4C6]/65">Chain ID & Latest Block</p>
            <p
              className="text-sm font-semibold text-[#F3E4C6] tabular-nums mt-0.5"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {networkStatus?.chain_id !== null && networkStatus?.chain_id !== undefined
                ? `Chain ${networkStatus.chain_id}`
                : 'Not connected'}
            </p>
            <p
              className="text-xs text-[#F3E4C6]/60 tabular-nums mt-0.5"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              Block:{' '}
              {networkStatus?.latest_block_number !== null &&
              networkStatus?.latest_block_number !== undefined
                ? `#${networkStatus.latest_block_number}`
                : 'Unavailable'}
            </p>
          </div>

          <div>
            <p className="text-xs text-[#F3E4C6]/65">Contract Deployment</p>
            <p className="text-sm font-semibold text-[#F3E4C6] mt-0.5">
              {contractInfo?.deployed
                ? 'VoicePayRegistry Active'
                : networkStatus?.contract_address
                  ? 'Not Deployed on RPC'
                  : 'Not Configured'}
            </p>
            <p
              className="text-xs text-[#F3E4C6]/60 mt-0.5 truncate"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {formatShortHash(networkStatus?.contract_address ?? contractInfo?.contract_address)}
            </p>
          </div>

          <div>
            <p className="text-xs text-[#F3E4C6]/65">Relayer Wallet Status</p>
            <p className="text-sm font-semibold text-[#F3E4C6] mt-0.5">
              {networkStatus?.relayer_configured
                ? contractInfo?.relayer_authorized
                  ? 'Authorized Relayer'
                  : 'Configured (Check Auth)'
                : 'Signer Not Configured'}
            </p>
            <p
              className="text-xs text-[#F3E4C6]/60 mt-0.5 truncate"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {formatShortHash(networkStatus?.relayer_address)}
            </p>
          </div>
        </div>

        {/* Status Message */}
        {(backendError || networkStatus?.message) && (
          <div className="rounded-2xl bg-[#F3E4C6]/8 border border-[#F3E4C6]/15 px-4 py-3 text-xs sm:text-sm text-[#F3E4C6]/88 leading-relaxed">
            {backendError ?? networkStatus?.message}
          </div>
        )}
      </section>

      {/* Honest Counts & Live Gas Estimate Row */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Gas Estimate Panel */}
        <div className="lg:col-span-5 rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Fuel className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
              <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
                On-Chain Gas Estimate
              </h2>
            </div>
            <span className="text-xs font-semibold text-[#102342]/65 dark:text-[#F3E4C6]/65">
              {gasEstimate?.available ? 'Live RPC' : 'Unavailable'}
            </span>
          </div>

          {gasEstimate?.available ? (
            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-[#102342]/70 dark:text-[#F3E4C6]/72">Estimated Gas Units</dt>
                <dd
                  className="font-bold tabular-nums text-[#102342] dark:text-[#F3E4C6]"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {gasEstimate.estimated_gas_units?.toLocaleString() ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#102342]/70 dark:text-[#F3E4C6]/72">Current Gas Price</dt>
                <dd
                  className="font-bold tabular-nums text-[#102342] dark:text-[#F3E4C6]"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {gasEstimate.gas_price_gwei ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2 pt-2 border-t border-[#102342]/10 dark:border-[#F3E4C6]/12">
                <dt className="font-semibold text-[#102342] dark:text-[#F3E4C6]">
                  Estimated On-Chain Fee
                </dt>
                <dd
                  className="font-bold tabular-nums text-[#C47F05] dark:text-[#FFB020]"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {gasEstimate.estimated_fee_native ?? '—'}
                </dd>
              </div>
            </dl>
          ) : (
            <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0A1628]/70 border border-[#102342]/10 dark:border-[#F3E4C6]/12 p-4 space-y-1.5">
              <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
                {gasEstimate?.message || UNAVAILABLE_GAS_FALLBACK}
              </p>
              <p className="text-xs text-[#102342]/72 dark:text-[#F3E4C6]/72 leading-relaxed">
                VoicePay never fabricates gas prices or transaction fees when the EVM RPC is
                offline or unconfigured.
              </p>
            </div>
          )}

          <p className="text-xs text-[#102342]/72 dark:text-[#F3E4C6]/72 leading-relaxed">
            Local QR, Bluetooth, and NFC offline transfers never incur blockchain gas fees. Gas
            applies only when submitting an on-chain commitment, using testnet or local Hardhat
            tokens (never real INR).
          </p>
        </div>

        {/* Ledger Counts & Smart Contract Overview */}
        <div className="lg:col-span-7 rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Link2 className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
                <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
                  Your On-Chain Anchor Summary
                </h2>
              </div>
              {hasValidContractExplorer && (
                <a
                  href={contractInfo?.explorer_address_url ?? undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020] hover:underline inline-flex items-center gap-1"
                >
                  <span>Contract Explorer</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/65 p-3.5 border border-[#102342]/8 dark:border-[#F3E4C6]/10">
                <p className="text-xs text-[#102342]/68 dark:text-[#F3E4C6]/68">Submitted</p>
                <p
                  className="text-2xl font-bold tabular-nums text-[#102342] dark:text-[#F3E4C6] mt-1"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {summary.submitted_count}
                </p>
              </div>
              <div className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/65 p-3.5 border border-[#102342]/8 dark:border-[#F3E4C6]/10">
                <p className="text-xs text-[#102342]/68 dark:text-[#F3E4C6]/68">Pending Confirm.</p>
                <p
                  className="text-2xl font-bold tabular-nums text-[#B45309] dark:text-[#FFB020] mt-1"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {summary.pending_confirmation_count}
                </p>
              </div>
              <div className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/65 p-3.5 border border-[#102342]/8 dark:border-[#F3E4C6]/10">
                <p className="text-xs text-[#102342]/68 dark:text-[#F3E4C6]/68">Confirmed</p>
                <p
                  className="text-2xl font-bold tabular-nums text-[#15803D] dark:text-[#4ADE80] mt-1"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {summary.confirmed_count}
                </p>
              </div>
              <div className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/65 p-3.5 border border-[#102342]/8 dark:border-[#F3E4C6]/10">
                <p className="text-xs text-[#102342]/68 dark:text-[#F3E4C6]/68">Failed / Rejected</p>
                <p
                  className="text-2xl font-bold tabular-nums text-[#B91C1C] dark:text-[#F87171] mt-1"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {summary.failed_or_rejected_count}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#102342]/10 dark:border-[#F3E4C6]/12 text-xs text-[#102342]/72 dark:text-[#F3E4C6]/72">
            <span>
              Registry commitments on-chain:{' '}
              <strong
                className="text-[#102342] dark:text-[#F3E4C6] tabular-nums"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {contractInfo?.total_commitments !== null &&
                contractInfo?.total_commitments !== undefined
                  ? contractInfo.total_commitments
                  : 'Unavailable'}
              </strong>
            </span>
            <span>
              Required confirmations:{' '}
              <strong
                className="text-[#102342] dark:text-[#F3E4C6] tabular-nums"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {networkStatus?.confirmations_required ?? config?.confirmations_required ?? '—'}
              </strong>
            </span>
          </div>
        </div>
      </section>

      {/* Offline Status vs. Blockchain Confirmation Clarity Banner */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 flex items-start gap-3.5">
        <Info
          className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020] shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="space-y-1 text-xs sm:text-sm text-[#102342]/82 dark:text-[#F3E4C6]/84 leading-relaxed">
          <p className="font-bold text-[#102342] dark:text-[#F3E4C6]">
            Offline Transfer Verification Remains Independent of Blockchain Confirmation
          </p>
          <p>
            Locally verified Stage 10–11 offline transfers can be received and held immediately
            without waiting for blockchain confirmation. Anchoring to{' '}
            <code className="font-mono">VoicePayRegistry</code> runs only after Stage 11 Ed25519
            signature, ownership lineage, value conservation, and conflict checks succeed.
            Blockchain anchoring provides tamper-evident auditability—it complements, and does not
            replace, Stage 11 double-spending detection.
          </p>
        </div>
      </section>

      {/* Submit Eligible Verified Transaction for On-Chain Anchoring */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="text-base sm:text-lg font-bold text-[#102342] dark:text-[#F3E4C6] flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
            <span>Anchor a Verified Transaction On-Chain</span>
          </h2>
          <p className="text-xs sm:text-sm text-[#102342]/75 dark:text-[#F3E4C6]/75">
            Supports verified Offline Transfers, Bank-to-Wallet, Wallet-to-Wallet, and
            Wallet-to-Bank transactions belonging to your account.
          </p>
        </div>

        <form onSubmit={handleAnchorSubmit} className="flex flex-col sm:flex-row gap-3">
          <label htmlFor="anchor-tx-id-input" className="sr-only">
            VoicePay Transaction ID
          </label>
          <input
            id="anchor-tx-id-input"
            type="text"
            value={anchorTxId}
            onChange={(e) => setAnchorTxId(e.target.value)}
            placeholder="Enter VoicePay transaction ID (e.g. off_tx_... or tx_...)"
            className="flex-1 min-h-[48px] px-4 rounded-xl bg-[#FFFDF8] dark:bg-[#0A1628] border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6] placeholder:text-[#102342]/45 dark:placeholder:text-[#F3E4C6]/45 focus:outline-2 focus:outline-[#FFB020]"
            style={{ fontFamily: 'var(--font-mono)' }}
          />
          <button
            type="submit"
            disabled={isAnchoring || !anchorTxId.trim()}
            className="min-h-[48px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isAnchoring ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{isAnchoring ? 'Verifying & Anchoring…' : 'Verify & Anchor'}</span>
          </button>
        </form>

        {/* Quick-Pick From User's Own Recent Transactions */}
        {recentCandidateIds.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#102342]/65 dark:text-[#F3E4C6]/65">
              Quick-fill from your recent account transactions:
            </p>
            <div className="flex flex-wrap gap-2">
              {recentCandidateIds.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setAnchorTxId(item.id);
                    setAnchorError(null);
                  }}
                  className="min-h-[36px] px-3 rounded-lg bg-[#F3E4C6]/80 dark:bg-[#0A1628]/80 hover:bg-[#FFB020]/25 border border-[#102342]/12 dark:border-[#F3E4C6]/15 text-xs text-[#102342] dark:text-[#F3E4C6] font-medium cursor-pointer transition-colors"
                >
                  <span style={{ fontFamily: 'var(--font-mono)' }}>
                    {item.id.length > 16 ? `${item.id.slice(0, 14)}…` : item.id}
                  </span>{' '}
                  <span className="opacity-70">({item.label})</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {anchorSuccessMessage && (
          <div
            role="status"
            className="rounded-2xl p-4 bg-[#DCFCE7] dark:bg-[#052E16]/60 border border-[#16A34A]/35 text-[#14532D] dark:text-[#BBF7D0] space-y-2"
          >
            <div className="flex items-start gap-2.5 text-sm font-semibold">
              <CheckCircle2 className="w-4.5 h-4.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{anchorSuccessMessage}</span>
            </div>
            {anchorChecks.length > 0 && (
              <ul className="pl-7 space-y-1 text-xs list-disc">
                {anchorChecks.map((check) => (
                  <li key={check}>{check}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {anchorError && (
          <div
            role="alert"
            className="rounded-2xl p-4 bg-[#FEE2E2] dark:bg-[#450A0A]/60 border border-[#DC2626]/35 text-[#7F1D1D] dark:text-[#FECACA] flex items-start gap-2.5 text-xs sm:text-sm"
          >
            <XCircle className="w-4.5 h-4.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{anchorError}</span>
          </div>
        )}
      </section>

      {/* Blockchain Transaction History */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
              On-Chain Anchor History
            </h2>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
              Select any record to inspect commitments, gas metrics, and run live smart contract
              verification.
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter anchor status">
            {['ALL', 'CONFIRMED', 'PENDING_CONFIRMATION', 'SUBMITTED', 'FAILED'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  statusFilter === st
                    ? 'bg-[#102342] text-[#F3E4C6] dark:bg-[#FFB020] dark:text-[#102342]'
                    : 'bg-[#F3E4C6]/75 dark:bg-[#0A1628]/75 text-[#102342]/80 dark:text-[#F3E4C6]/80 hover:bg-[#102342]/12 dark:hover:bg-[#F3E4C6]/12'
                }`}
              >
                {st === 'ALL' ? 'All' : formatBlockchainStatusLabel(st)}
              </button>
            ))}
          </div>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#102342]/20 dark:border-[#F3E4C6]/20 p-6 text-center space-y-2">
            <Clock
              className="w-6 h-6 text-[#102342]/45 dark:text-[#F3E4C6]/45 mx-auto"
              aria-hidden="true"
            />
            <p className="text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]">
              No on-chain anchor records yet
            </p>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70 max-w-md mx-auto leading-relaxed">
              {isConnected
                ? 'Submit a verified offline or online transaction above to anchor its cryptographic commitment on-chain.'
                : 'Connect the Python FastAPI backend to a local Hardhat node or EVM testnet to anchor and inspect live on-chain records.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12 rounded-2xl border border-[#102342]/12 dark:border-[#F3E4C6]/15 overflow-hidden bg-[#FFFDF8] dark:bg-[#0A1628]/65">
            {filteredRecords.map((rec) => (
              <button
                key={rec.id}
                type="button"
                onClick={() => setSelectedRecord(rec)}
                className="w-full p-4 text-left hover:bg-[#F3E4C6]/55 dark:hover:bg-[#172E54]/60 transition-colors flex items-center justify-between gap-4 cursor-pointer"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    <span
                      className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6] truncate"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {rec.transaction_id}
                    </span>
                    <span className="text-xs text-[#102342]/60 dark:text-[#F3E4C6]/60">
                      · {formatCategoryLabel(rec.transaction_category)}
                    </span>
                  </div>
                  <p
                    className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70 truncate"
                    style={{ fontFamily: 'var(--font-mono)' }}
                  >
                    Tx: {formatShortHash(rec.blockchain_tx_hash)} · Block:{' '}
                    {rec.block_number !== null ? `#${rec.block_number}` : 'Pending'} ·{' '}
                    {rec.confirmation_count}/{rec.confirmations_required} conf.
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right">
                    <p className={`text-xs font-bold ${getStatusTextClass(rec.blockchain_status)}`}>
                      {formatBlockchainStatusLabel(rec.blockchain_status)}
                    </p>
                    <p
                      className="text-[11px] text-[#102342]/60 dark:text-[#F3E4C6]/60 tabular-nums"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {rec.actual_fee_native ?? rec.network_name}
                    </p>
                  </div>
                  <ChevronRight
                    className="w-4 h-4 text-[#102342]/50 dark:text-[#F3E4C6]/50"
                    aria-hidden="true"
                  />
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Local Hardhat / Testnet Setup Instructions */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Terminal className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
              Local Hardhat & Testnet Connection Guide
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setShowSetupGuide((prev) => !prev)}
            className="min-h-[38px] px-3 rounded-lg border border-[#102342]/15 dark:border-[#F3E4C6]/20 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
          >
            {showSetupGuide ? 'Hide Commands' : 'Show Commands'}
          </button>
        </div>

        {showSetupGuide && (
          <div className="space-y-3 text-xs sm:text-sm text-[#102342]/82 dark:text-[#F3E4C6]/82">
            {!isConnected && (
              <div className="rounded-xl bg-[#FEF3C7] dark:bg-[#451A03]/55 border border-[#D97706]/35 p-3.5 text-[#78350F] dark:text-[#FDE68A] flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Live blockchain RPC is currently disconnected or not configured. Follow these
                  steps locally (also documented in <code className="font-mono">BLOCKCHAIN_SETUP.md</code>
                  ) to connect a real Hardhat EVM node or testnet:
                </span>
              </div>
            )}

            <ol className="space-y-2.5 list-decimal pl-5">
              <li>
                Compile & test the Solidity registry:{' '}
                <code className="font-mono bg-[#102342]/8 dark:bg-[#0A1628] px-1.5 py-0.5 rounded">
                  npx hardhat compile && node --test test/VoicePayRegistry.test.js
                </code>
              </li>
              <li>
                Start a local EVM node:{' '}
                <code className="font-mono bg-[#102342]/8 dark:bg-[#0A1628] px-1.5 py-0.5 rounded">
                  npx hardhat node
                </code>
              </li>
              <li>
                Deploy <code className="font-mono">VoicePayRegistry.sol</code>:{' '}
                <code className="font-mono bg-[#102342]/8 dark:bg-[#0A1628] px-1.5 py-0.5 rounded">
                  npx hardhat run scripts/deploy.js --network localhost
                </code>
              </li>
              <li>
                Set <code className="font-mono">BLOCKCHAIN_ENABLED=true</code>,{' '}
                <code className="font-mono">BLOCKCHAIN_RPC_URL</code>,{' '}
                <code className="font-mono">BLOCKCHAIN_CONTRACT_ADDRESS</code>, and{' '}
                <code className="font-mono">BLOCKCHAIN_SIGNER_PRIVATE_KEY</code> in{' '}
                <code className="font-mono">backend/.env</code>, then run{' '}
                <code className="font-mono bg-[#102342]/8 dark:bg-[#0A1628] px-1.5 py-0.5 rounded">
                  uvicorn app.main:app --reload
                </code>
                .
              </li>
              <li>
                Set <code className="font-mono">VITE_API_BASE_URL=http://127.0.0.1:8000</code> in
                frontend <code className="font-mono">.env.local</code> and click{' '}
                <strong>Refresh Live Status</strong>.
              </li>
            </ol>
          </div>
        )}
      </section>
    </motion.div>
  );
}
