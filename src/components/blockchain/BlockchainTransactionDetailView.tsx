import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Fuel,
  Hash,
  Loader2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { motion } from 'motion/react';
import { ApiClientError } from '../../services/api/apiClient';
import { voicepayBackendApi } from '../../services/api/voicepayBackendApi';
import {
  BlockchainAnchorRecord,
  BlockchainVerifyResponse,
  formatBlockchainStatusLabel,
  formatCategoryLabel,
  isSafeExplorerUrl,
} from '../../types/blockchain';

interface BlockchainTransactionDetailViewProps {
  record: BlockchainAnchorRecord;
  onBack: () => void;
  onRecordUpdated?: (updated: BlockchainAnchorRecord) => void;
}

function formatIsoTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Not available';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getStatusAccentClass(status: string): string {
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

export function BlockchainTransactionDetailView({
  record,
  onBack,
  onRecordUpdated,
}: BlockchainTransactionDetailViewProps) {
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<BlockchainVerifyResponse | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const handleCopy = async (label: string, value: string | null | undefined) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === label ? null : prev));
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted iframe contexts
    }
  };

  const handleVerifyOnChain = async () => {
    setIsVerifying(true);
    setVerifyError(null);
    try {
      const response = await voicepayBackendApi.verifyBlockchainTransaction(record.transaction_id);
      setVerifyResult(response);
      if (onRecordUpdated) {
        try {
          const refreshed = await voicepayBackendApi.getBlockchainTransaction(
            record.transaction_id,
          );
          onRecordUpdated(refreshed);
        } catch {
          // Keep existing record if refresh fails after verify
        }
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setVerifyError(err.detail);
      } else if (err instanceof Error) {
        setVerifyError(err.message);
      } else {
        setVerifyError('Unable to verify transaction on-chain right now.');
      }
    } finally {
      setIsVerifying(false);
    }
  };

  const effectiveStatus = verifyResult?.blockchain_status ?? record.blockchain_status;
  const effectiveConfirmations = verifyResult?.confirmation_count ?? record.confirmation_count;
  const effectiveBlockNumber = verifyResult?.block_number ?? record.block_number;
  const effectiveExplorerUrl = verifyResult?.explorer_url ?? record.explorer_url;
  const hasValidExplorer = isSafeExplorerUrl(effectiveExplorerUrl);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {/* Top Back Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 min-h-[44px] px-3 -ml-3 rounded-xl text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 active:scale-[0.98] transition-all cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Back to Blockchain Dashboard</span>
        </button>

        <button
          type="button"
          onClick={handleVerifyOnChain}
          disabled={isVerifying}
          className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-60 text-[#102342] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          {isVerifying ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          )}
          <span>{isVerifying ? 'Verifying On-Chain…' : 'Verify On-Chain Now'}</span>
        </button>
      </div>

      {/* Primary Summary Header Card */}
      <section className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-7 space-y-5 shadow-md border border-[#F3E4C6]/12">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <p className="text-xs font-semibold text-[#FFB020] uppercase tracking-wider">
              {formatCategoryLabel(record.transaction_category)} · On-Chain Anchor Record
            </p>
            <h1
              className="text-xl sm:text-2xl font-bold tracking-tight text-[#F3E4C6] break-all"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {record.transaction_id}
            </h1>
          </div>

          <div className="text-left sm:text-right shrink-0">
            <p className="text-xs text-[#F3E4C6]/65">Blockchain Status</p>
            <p className="text-base font-bold text-[#FFB020] mt-0.5">
              {formatBlockchainStatusLabel(effectiveStatus)}
            </p>
          </div>
        </div>

        {/* Key Network Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[#F3E4C6]/12">
          <div>
            <p className="text-xs text-[#F3E4C6]/65">Network</p>
            <p className="text-sm font-semibold text-[#F3E4C6] mt-0.5 truncate">
              {record.network_name}
            </p>
            <p
              className="text-xs text-[#F3E4C6]/60 tabular-nums mt-0.5"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              Chain ID: {record.chain_id ?? 'N/A'}
            </p>
          </div>

          <div>
            <p className="text-xs text-[#F3E4C6]/65">Block Number</p>
            <p
              className="text-sm font-semibold text-[#F3E4C6] tabular-nums mt-0.5"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {effectiveBlockNumber !== null ? `#${effectiveBlockNumber}` : 'Not mined yet'}
            </p>
          </div>

          <div>
            <p className="text-xs text-[#F3E4C6]/65">Confirmations</p>
            <p
              className="text-sm font-semibold text-[#F3E4C6] tabular-nums mt-0.5"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {effectiveConfirmations} / {record.confirmations_required}
            </p>
          </div>

          <div>
            <p className="text-xs text-[#F3E4C6]/65">Actual Network Fee</p>
            <p
              className="text-sm font-semibold text-[#F3E4C6] tabular-nums mt-0.5"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {record.actual_fee_native ?? 'Not settled'}
            </p>
            <p className="text-[11px] text-[#F3E4C6]/55 mt-0.5">Testnet / local EVM gas only</p>
          </div>
        </div>

        {hasValidExplorer && (
          <div className="pt-2">
            <a
              href={effectiveExplorerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl bg-[#F3E4C6]/12 hover:bg-[#F3E4C6]/18 text-[#F3E4C6] text-sm font-semibold transition-colors"
            >
              <span>Open in Block Explorer</span>
              <ExternalLink className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
            </a>
          </div>
        )}
      </section>

      {/* Live On-Chain Verification Result Banner */}
      {verifyResult && (
        <section
          role="status"
          className={`rounded-2xl p-5 border space-y-2 ${
            verifyResult.on_chain_verified
              ? 'bg-[#DCFCE7] dark:bg-[#052E16]/60 border-[#16A34A]/35 text-[#14532D] dark:text-[#BBF7D0]'
              : 'bg-[#FEF3C7] dark:bg-[#451A03]/60 border-[#D97706]/35 text-[#78350F] dark:text-[#FDE68A]'
          }`}
        >
          <div className="flex items-start gap-3">
            {verifyResult.on_chain_verified ? (
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="space-y-1 min-w-0">
              <p className="text-sm font-bold">
                {verifyResult.on_chain_verified
                  ? 'On-Chain Smart Contract Verification Passed'
                  : 'On-Chain Verification Not Confirmed'}
              </p>
              <p className="text-xs sm:text-sm leading-relaxed">{verifyResult.message}</p>
              <p
                className="text-xs opacity-85 tabular-nums"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                Contract status: {verifyResult.contract_status} · Registered:{' '}
                {verifyResult.is_registered ? 'Yes' : 'No'} · Latest block:{' '}
                {verifyResult.latest_block_number ?? 'N/A'}
              </p>
            </div>
          </div>
        </section>
      )}

      {verifyError && (
        <section
          role="alert"
          className="rounded-2xl p-4 bg-[#FEE2E2] dark:bg-[#450A0A]/60 border border-[#DC2626]/35 text-[#7F1D1D] dark:text-[#FECACA] flex items-start gap-3"
        >
          <XCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-sm space-y-0.5">
            <p className="font-bold">On-chain verification could not complete</p>
            <p className="text-xs sm:text-sm">{verifyError}</p>
          </div>
        </section>
      )}

      {/* Recorded Error Notice (if anchor failed/rejected) */}
      {record.error_message && (
        <section
          role="alert"
          className="rounded-2xl p-4 bg-[#FEE2E2] dark:bg-[#450A0A]/60 border border-[#DC2626]/35 text-[#7F1D1D] dark:text-[#FECACA] flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-sm space-y-0.5">
            <p className="font-bold">Submission Failure Notice</p>
            <p className="text-xs sm:text-sm">{record.error_message}</p>
          </div>
        </section>
      )}

      {/* Cryptographic Commitment & On-Chain Technical Details */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <Hash className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
          <h2 className="text-base sm:text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
            Privacy-Preserving Cryptographic Commitments
          </h2>
        </div>

        <p className="text-xs sm:text-sm text-[#102342]/75 dark:text-[#F3E4C6]/78 leading-relaxed">
          Only deterministic <code className="font-mono">bytes32</code> hashes are stored in{' '}
          <code className="font-mono">VoicePayRegistry.sol</code>. No names, mobile numbers, emails,
          bank accounts, or KYC information exist on-chain.
        </p>

        <dl className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12">
          {[
            {
              label: 'Blockchain Transaction Hash',
              value: record.blockchain_tx_hash ?? 'Not submitted on-chain',
              copyable: Boolean(record.blockchain_tx_hash),
              raw: record.blockchain_tx_hash,
            },
            {
              label: 'Smart Contract Address',
              value: record.contract_address ?? 'Not deployed / unconfigured',
              copyable: Boolean(record.contract_address),
              raw: record.contract_address,
            },
            {
              label: 'Canonical Transaction Hash (SHA-256)',
              value: record.canonical_transaction_hash,
              copyable: true,
              raw: record.canonical_transaction_hash,
            },
            {
              label: 'On-Chain Tx ID Commitment (bytes32)',
              value: record.tx_id_hash_bytes32,
              copyable: true,
              raw: record.tx_id_hash_bytes32,
            },
            {
              label: 'Payload Commitment Hash (bytes32)',
              value: record.payload_commitment_bytes32,
              copyable: true,
              raw: record.payload_commitment_bytes32,
            },
            {
              label: 'Hashed Sender Ref (bytes32)',
              value: record.sender_wallet_ref_hash,
              copyable: true,
              raw: record.sender_wallet_ref_hash,
            },
            {
              label: 'Hashed Receiver Ref (bytes32)',
              value: record.receiver_wallet_ref_hash,
              copyable: true,
              raw: record.receiver_wallet_ref_hash,
            },
          ].map((item) => (
            <div
              key={item.label}
              className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
            >
              <div className="min-w-0 space-y-0.5">
                <dt className="text-xs font-semibold text-[#102342]/65 dark:text-[#F3E4C6]/65">
                  {item.label}
                </dt>
                <dd
                  className="text-xs sm:text-sm text-[#102342] dark:text-[#F3E4C6] break-all"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {item.value}
                </dd>
              </div>
              {item.copyable && item.raw && (
                <button
                  type="button"
                  onClick={() => handleCopy(item.label, item.raw)}
                  className="self-start sm:self-center min-h-[38px] px-3 rounded-lg border border-[#102342]/15 dark:border-[#F3E4C6]/20 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedField === item.label ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#15803D] dark:text-[#4ADE80]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              )}
            </div>
          ))}
        </dl>
      </section>

      {/* Gas, Settlement & Lifecycle Audit Section */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Fuel className="w-4.5 h-4.5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
              Gas & Fee Accounting
            </h3>
          </div>
          <dl className="space-y-2 text-xs sm:text-sm">
            <div className="flex justify-between gap-2">
              <dt className="text-[#102342]/68 dark:text-[#F3E4C6]/68">Gas Used</dt>
              <dd
                className="font-semibold tabular-nums text-[#102342] dark:text-[#F3E4C6]"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {record.gas_used !== null ? record.gas_used.toLocaleString() : 'Not recorded'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#102342]/68 dark:text-[#F3E4C6]/68">Effective Gas Price (Wei)</dt>
              <dd
                className="font-semibold tabular-nums text-[#102342] dark:text-[#F3E4C6]"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {record.gas_price_wei ?? 'Not recorded'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#102342]/68 dark:text-[#F3E4C6]/68">Actual Fee ({record.native_symbol})</dt>
              <dd
                className="font-semibold tabular-nums text-[#102342] dark:text-[#F3E4C6]"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {record.actual_fee_native ?? 'Not settled'}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4.5 h-4.5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
              Verification & Timestamps
            </h3>
          </div>
          <dl className="space-y-2 text-xs sm:text-sm">
            <div className="flex justify-between gap-2">
              <dt className="text-[#102342]/68 dark:text-[#F3E4C6]/68">Verification State</dt>
              <dd className={`font-semibold ${getStatusAccentClass(effectiveStatus)}`}>
                {verifyResult?.verification_status ?? record.verification_status}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#102342]/68 dark:text-[#F3E4C6]/68">Block Timestamp</dt>
              <dd className="font-semibold tabular-nums text-[#102342] dark:text-[#F3E4C6] text-right">
                {formatIsoTimestamp(record.block_timestamp)}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#102342]/68 dark:text-[#F3E4C6]/68">Last Updated</dt>
              <dd className="font-semibold tabular-nums text-[#102342] dark:text-[#F3E4C6] text-right">
                {formatIsoTimestamp(record.updated_at)}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Honest Offline vs. On-Chain Clarification */}
      <section className="rounded-2xl bg-[#F3E4C6]/70 dark:bg-[#172E54]/55 border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-4 text-xs sm:text-sm text-[#102342]/80 dark:text-[#F3E4C6]/82 leading-relaxed">
        <strong className="font-semibold text-[#102342] dark:text-[#F3E4C6]">
          Offline Verification vs. On-Chain Confirmation:
        </strong>{' '}
        Stage 10–11 locally verified offline transfers remain usable immediately without waiting for
        blockchain confirmation. On-chain anchoring adds independent, immutable auditability when
        connectivity is available and never replaces Stage 11 double-spending detection.
      </section>
    </motion.div>
  );
}
