/**
 * Stage 10 Transferable Offline Digital Money Engine & Synchronization Service
 * ----------------------------------------------------------------------------
 * - UTXO-inspired individual digital value output accounting (integer paise).
 * - Multi-hop offline ownership chains: Issuer -> Swathi -> Rahul -> Priya
 *   (received outputs are themselves transferable offline before synchronization!).
 * - Real Web Crypto ECDSA P-256 + SHA-256 signatures over canonical 9-field payloads.
 * - Independent receiver verification (never trusts sender's UI).
 * - Local double-spend prevention, replay protection, tamper detection, expiry checks,
 *   and synchronization conflict detection preserving competing evidence without overwrite.
 * - Persistent offline ledger & sync queue in `localStorage` containing ONLY non-secret
 *   public outputs, signed evidence, lineage, and queue metadata (NEVER private keys!).
 * - Automatic connectivity listener (`window.addEventListener('online')`) with backoff retry.
 * - Integrates atomically with `walletService` (reserving from online demo wallet deducts
 *   online available balance and creates UTXO outputs with zero double-counting).
 */

import {
  CanonicalOfflineTransferPayload,
  ChangeOutputSpec,
  DeviceSecurityPosture,
  DigitalValueOutput,
  OFFLINE_ISSUER_ID,
  OFFLINE_PROTOCOL_VERSION,
  OFFLINE_SECURITY_LIMITATION_NOTICE,
  OfflineConflictRecord,
  OfflineOwnershipHop,
  OfflineParticipant,
  OfflineQueueRecord,
  OfflineSyncItemResult,
  OfflineSyncReport,
  OfflineTransferBundle,
  OfflineVerificationResult,
  OfflineWalletSummary,
  ReceiverQrPayload,
  STAGE11_CRYPTO_VERSION,
} from '../../types/offline';
import { isValidPositivePaise } from '../../utils/money';
import { isBackendApiConfigured } from '../api/apiClient';
import { voicepayBackendApi } from '../api/voicepayBackendApi';
import { generateRandomToken } from '../crypto';
import {
  DEMO_TRANSACTION_DISCLAIMER,
  transactionHistoryService,
} from '../transactions/transactionHistoryService';
import { walletService } from '../wallet/walletService';
import {
  canonicalizeJson,
  offlineKeyProvider,
  PublicKeyIdentity,
  sha256Hex,
  signIssuerOutputRecord,
  verifyIssuerOutputRecord,
  verifySignatureVersioned,
} from './offlineCryptoService';

export const OFFLINE_LEDGER_STORAGE_KEY = 'voicepay_stage10_offline_ledger_v1';
export const MAX_OFFLINE_SPEND_PAISE = 500_000; // ₹5,000.00 risk-limited software cap before sync
export const MAX_OFFLINE_TX_BEFORE_SYNC = 10;

export const SANDBOX_USERS = {
  swathi: {
    user_id: 'vpay_sandbox_swathi',
    full_name: 'Swathi Rao',
    masked_mobile: '+91 98••• ••101',
    role_label: 'Sandbox User A (Starts with ₹1,000 offline)',
    is_sandbox_persona: true,
  },
  rahul: {
    user_id: 'vpay_sandbox_rahul',
    full_name: 'Rahul Sharma',
    masked_mobile: '+91 98••• ••102',
    role_label: 'Sandbox User B (Starts with ₹0 offline)',
    is_sandbox_persona: true,
  },
  priya: {
    user_id: 'vpay_sandbox_priya',
    full_name: 'Priya Nair',
    masked_mobile: '+91 98••• ••103',
    role_label: 'Sandbox User C (Starts with ₹0 offline)',
    is_sandbox_persona: true,
  },
} as const satisfies Record<string, OfflineParticipant>;

interface PersistedOfflineState {
  version: number;
  issuerPublicKeyJwk: string | null;
  outputs: DigitalValueOutput[];
  lineageHops: OfflineOwnershipHop[];
  queue: OfflineQueueRecord[];
  conflicts: OfflineConflictRecord[];
  sequenceByUser: Record<string, number>;
  highestSequenceByUser: Record<string, number>;
  acceptedTxIds: string[];
  spentOutputs: Record<string, string>;
  consumedChallenges: string[];
  previousTxHashByUser: Record<string, string>;
  revokedUserIds: string[];
  offlineSpentSinceSyncByUser: Record<string, number>;
  offlineTxSinceSyncByUser: Record<string, number>;
  rollbackDetectedCount: number;
  lastSyncAt: string | null;
  lastSyncStatus: string;
  offlineSimulationMode: boolean;
}

function createEmptyState(): PersistedOfflineState {
  return {
    version: 2,
    issuerPublicKeyJwk: null,
    outputs: [],
    lineageHops: [],
    queue: [],
    conflicts: [],
    sequenceByUser: {},
    highestSequenceByUser: {},
    acceptedTxIds: [],
    spentOutputs: {},
    consumedChallenges: [],
    previousTxHashByUser: {},
    revokedUserIds: [],
    offlineSpentSinceSyncByUser: {},
    offlineTxSinceSyncByUser: {},
    rollbackDetectedCount: 0,
    lastSyncAt: null,
    lastSyncStatus: 'NEVER_SYNCED',
    offlineSimulationMode: true,
  };
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage unavailable (private browsing / Node test runtime)
  }
  return null;
}

class OfflineMoneyService {
  private state: PersistedOfflineState;
  private readonly listeners = new Set<() => void>();
  private connectivityBound = false;

  constructor() {
    this.state = this.loadState();
    this.bindConnectivityEvents();
  }

  private bindConnectivityEvents(): void {
    if (this.connectivityBound || typeof window === 'undefined') return;
    this.connectivityBound = true;
    window.addEventListener('online', () => {
      // Auto-sync when connectivity returns and simulation mode is off
      if (!this.state.offlineSimulationMode) {
        this.synchronizePendingQueue().catch(() => {
          // Pending items remain safely persisted for retry
        });
      }
      this.notify();
    });
    window.addEventListener('offline', () => {
      this.notify();
    });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Isolate UI subscriber errors
      }
    }
  }

  private loadState(): PersistedOfflineState {
    const storage = getSafeStorage();
    if (!storage) return createEmptyState();
    try {
      const raw = storage.getItem(OFFLINE_LEDGER_STORAGE_KEY);
      if (!raw) return createEmptyState();
      const parsed = JSON.parse(raw) as Partial<PersistedOfflineState>;
      const outputs = Array.isArray(parsed.outputs) ? parsed.outputs : [];
      // Backfill spentOutputs registry non-destructively from existing Stage 10 outputs
      const spentOutputs: Record<string, string> = { ...(parsed.spentOutputs ?? {}) };
      for (const out of outputs) {
        if (out.spent_by_transaction_id && !spentOutputs[out.output_id]) {
          spentOutputs[out.output_id] = out.spent_by_transaction_id;
        }
      }
      return {
        ...createEmptyState(),
        ...parsed,
        version: 2,
        outputs,
        lineageHops: Array.isArray(parsed.lineageHops) ? parsed.lineageHops : [],
        queue: Array.isArray(parsed.queue) ? parsed.queue : [],
        conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : [],
        sequenceByUser: parsed.sequenceByUser ?? {},
        highestSequenceByUser: parsed.highestSequenceByUser ?? { ...(parsed.sequenceByUser ?? {}) },
        acceptedTxIds: Array.isArray(parsed.acceptedTxIds) ? parsed.acceptedTxIds : [],
        spentOutputs,
        consumedChallenges: Array.isArray(parsed.consumedChallenges)
          ? parsed.consumedChallenges
          : [],
        previousTxHashByUser: parsed.previousTxHashByUser ?? {},
        revokedUserIds: Array.isArray(parsed.revokedUserIds) ? parsed.revokedUserIds : [],
        offlineSpentSinceSyncByUser: parsed.offlineSpentSinceSyncByUser ?? {},
        offlineTxSinceSyncByUser: parsed.offlineTxSinceSyncByUser ?? {},
        rollbackDetectedCount:
          typeof parsed.rollbackDetectedCount === 'number' ? parsed.rollbackDetectedCount : 0,
      };
    } catch {
      return createEmptyState();
    }
  }

  private persistState(): void {
    const storage = getSafeStorage();
    if (!storage) return;
    try {
      // Strictly non-secret public ledger state (ZERO private keys, passwords, or tokens)
      storage.setItem(OFFLINE_LEDGER_STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota errors
    }
  }

  /**
   * Simulates closing and reopening the application by reloading state purely from persistent storage.
   */
  reloadFromPersistence(): void {
    this.state = this.loadState();
    this.notify();
  }

  isOfflineSimulationMode(): boolean {
    return this.state.offlineSimulationMode;
  }

  setOfflineSimulationMode(enabled: boolean): void {
    this.state.offlineSimulationMode = enabled;
    this.persistState();
    this.notify();
  }

  isDeviceCurrentlyOffline(): boolean {
    if (this.state.offlineSimulationMode) return true;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    return false;
  }

  getSandboxParticipants(): OfflineParticipant[] {
    return [SANDBOX_USERS.swathi, SANDBOX_USERS.rahul, SANDBOX_USERS.priya];
  }

  /**
   * Initializes/resets the repeatable Swathi (₹1,000) / Rahul (₹0) / Priya (₹0) demo environment.
   */
  async resetAndSeedSwathiRahulPriyaSandbox(): Promise<DigitalValueOutput> {
    const sandboxIds = new Set<string>([
      SANDBOX_USERS.swathi.user_id,
      SANDBOX_USERS.rahul.user_id,
      SANDBOX_USERS.priya.user_id,
    ]);

    // Remove only prior sandbox records so real user outputs remain untouched
    const removedSandboxOutputIds = new Set(
      this.state.outputs
        .filter((o) => sandboxIds.has(o.current_owner_id) || sandboxIds.has(o.previous_owner_id ?? ''))
        .map((o) => o.output_id),
    );
    this.state.outputs = this.state.outputs.filter(
      (o) => !sandboxIds.has(o.current_owner_id) && !sandboxIds.has(o.previous_owner_id ?? ''),
    );
    for (const oid of removedSandboxOutputIds) {
      delete this.state.spentOutputs[oid];
    }
    this.state.lineageHops = this.state.lineageHops.filter(
      (h) => !sandboxIds.has(h.from_owner_id) && !sandboxIds.has(h.to_owner_id),
    );
    this.state.queue = this.state.queue.filter(
      (q) => !sandboxIds.has(q.sender_id) && !sandboxIds.has(q.receiver_id),
    );
    this.state.conflicts = [];
    this.state.revokedUserIds = this.state.revokedUserIds.filter((id) => !sandboxIds.has(id));
    for (const sid of sandboxIds) {
      this.state.sequenceByUser[sid] = 0;
      this.state.highestSequenceByUser[sid] = 0;
      this.state.offlineSpentSinceSyncByUser[sid] = 0;
      this.state.offlineTxSinceSyncByUser[sid] = 0;
      delete this.state.previousTxHashByUser[sid];
    }
    this.state.rollbackDetectedCount = 0;

    // Mint Swathi's initial ₹1,000.00 (100,000 paise) root digital value output
    const rootOutput = await this.mintIssuedOutputInternal({
      ownerId: SANDBOX_USERS.swathi.user_id,
      ownerName: SANDBOX_USERS.swathi.full_name,
      amountPaise: 100_000,
      sourceRef: 'SANDBOX_DEMO_ISSUANCE:SWATHI_1000',
    });

    this.state.offlineSimulationMode = true;
    this.persistState();
    this.notify();
    return rootOutput;
  }

  private async mintIssuedOutputInternal(params: {
    ownerId: string;
    ownerName: string;
    amountPaise: number;
    sourceRef: string;
  }): Promise<DigitalValueOutput> {
    const ownerIdentity = await offlineKeyProvider.getOrCreateIdentity(params.ownerId);
    const creationTxId = `VPAY-ORSV-${generateRandomToken(6).toUpperCase()}`;
    const outputId = `DVO-${generateRandomToken(6).toUpperCase()}-1`;

    const { issuerPublicKeyJwk, issuerSignatureB64 } = await signIssuerOutputRecord({
      output_id: outputId,
      value_paise: params.amountPaise,
      owner_id: params.ownerId,
      creation_transaction_id: creationTxId,
    });
    this.state.issuerPublicKeyJwk = issuerPublicKeyJwk;

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const sigRef = `SIG-ISS-${generateRandomToken(5).toUpperCase()}`;

    const output: DigitalValueOutput = {
      output_id: outputId,
      value_paise: params.amountPaise,
      currency: 'INR',
      issuer_id: OFFLINE_ISSUER_ID,
      current_owner_id: params.ownerId,
      current_owner_name: params.ownerName,
      previous_owner_id: null,
      previous_owner_name: 'VoicePay Demo Offline Issuer',
      parent_output_id: null,
      creation_transaction_id: creationTxId,
      spent_by_transaction_id: null,
      previous_ownership_ref: params.sourceRef,
      public_key_ref: ownerIdentity.keyRefId,
      signature_ref: sigRef,
      issuer_signature_b64: issuerSignatureB64,
      created_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
      status: 'AVAILABLE',
      is_demo_value: true,
    };

    const hop: OfflineOwnershipHop = {
      hop_id: `hop_${generateRandomToken(6)}`,
      transaction_id: creationTxId,
      parent_output_id: null,
      child_output_id: outputId,
      from_owner_id: OFFLINE_ISSUER_ID,
      from_owner_name: 'VoicePay Demo Offline Issuer',
      to_owner_id: params.ownerId,
      to_owner_name: params.ownerName,
      transfer_role: 'ISSUANCE',
      amount_paise: params.amountPaise,
      signature_verified: true,
      sync_status: 'SYNCED',
      timestamp: now.toISOString(),
    };

    this.state.outputs.unshift(output);
    this.state.lineageHops.push(hop);
    return output;
  }

  /**
   * Atomically reserves funds from the authenticated user's online DEMO wallet into UTXO digital value outputs.
   * Ensures zero double-counting: online available balance drops by exact amountPaise.
   */
  async reserveFromOnlineWallet(params: {
    userId: string;
    userName: string;
    amountPaise: number;
  }): Promise<{ output: DigitalValueOutput; remainingOnlinePaise: number }> {
    if (!isValidPositivePaise(params.amountPaise)) {
      throw new Error('Reservation amount must be a positive INR value.');
    }

    // Reserve atomically from Stage 6 walletService (deducts available_balance -> reserved_offline_balance)
    const updatedWallet = await walletService.reserveOfflineValue(
      params.userId,
      params.amountPaise,
    );

    const output = await this.mintIssuedOutputInternal({
      ownerId: params.userId,
      ownerName: params.userName,
      amountPaise: params.amountPaise,
      sourceRef: `ONLINE_WALLET_RESERVATION:${updatedWallet.wallet_id ?? 'DEMO_WALLET'}`,
    });

    this.persistState();
    this.notify();
    return {
      output,
      remainingOnlinePaise: updatedWallet.available_balance,
    };
  }

  getOfflineWalletSummary(userId: string, userName: string): OfflineWalletSummary {
    const owned = this.state.outputs.filter((o) => o.current_owner_id === userId);
    const nowMs = Date.now();

    let availableOff = 0;
    let reservedOff = 0;
    let pendingOff = 0;
    let conflictedOff = 0;

    for (const out of owned) {
      if (out.status === 'AVAILABLE' && new Date(out.expires_at).getTime() < nowMs) {
        out.status = 'EXPIRED';
      }
      if (out.status === 'AVAILABLE') availableOff += out.value_paise;
      else if (out.status === 'RESERVED') reservedOff += out.value_paise;
      else if (out.status === 'PENDING_SYNC') pendingOff += out.value_paise;
      else if (out.status === 'CONFLICTED') conflictedOff += out.value_paise;
    }

    const userQueue = this.state.queue.filter(
      (q) => q.sender_id === userId || q.receiver_id === userId,
    );
    const pendingCount = userQueue.filter(
      (q) =>
        q.sync_status === 'CREATED_OFFLINE' ||
        q.sync_status === 'LOCALLY_VERIFIED' ||
        q.sync_status === 'AWAITING_SYNC' ||
        q.sync_status === 'SYNCING',
    ).length;

    return {
      user_id: userId,
      user_name: userName,
      total_offline_value_paise: availableOff + reservedOff + pendingOff,
      available_offline_value_paise: availableOff + pendingOff,
      reserved_offline_value_paise: availableOff + reservedOff,
      pending_sync_value_paise: pendingOff,
      conflicted_value_paise: conflictedOff,
      offline_transfer_count: userQueue.length,
      pending_sync_count: pendingCount,
      conflict_count: this.state.conflicts.length,
      last_sync_status: this.state.lastSyncStatus,
      last_sync_at: this.state.lastSyncAt,
    };
  }

  getOutputsForUser(userId: string): DigitalValueOutput[] {
    return this.state.outputs
      .filter((o) => o.current_owner_id === userId)
      .map((o) => ({ ...o }));
  }

  getAllOutputs(): DigitalValueOutput[] {
    return this.state.outputs.map((o) => ({ ...o }));
  }

  getQueueForUser(userId: string): OfflineQueueRecord[] {
    return this.state.queue
      .filter((q) => q.sender_id === userId || q.receiver_id === userId)
      .map((q) => ({ ...q }));
  }

  getAllQueueRecords(): OfflineQueueRecord[] {
    return this.state.queue.map((q) => ({ ...q }));
  }

  getConflicts(): OfflineConflictRecord[] {
    return this.state.conflicts.map((c) => ({ ...c }));
  }

  /**
   * Traces the full ownership lineage chain from root Issuer -> ... -> current output!
   */
  getLineageForOutput(outputId: string): OfflineOwnershipHop[] {
    const chain: OfflineOwnershipHop[] = [];
    const visited = new Set<string>();
    let cursor: string | null = outputId;

    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const hop = this.state.lineageHops.find((h) => h.child_output_id === cursor);
      if (!hop) break;
      chain.unshift({ ...hop });
      cursor = hop.parent_output_id;
    }
    return chain;
  }

  /**
   * Receiver Step: generate a fresh non-secret Receiver Challenge QR payload.
   */
  async createReceiverChallengeQr(
    receiverId: string,
    receiverName: string,
  ): Promise<ReceiverQrPayload> {
    const identity = await offlineKeyProvider.getOrCreateIdentity(receiverId);
    const now = new Date();
    const expires = new Date(now.getTime() + 15 * 60 * 1000);

    return {
      kind: 'VPAY_OFFLINE_RECEIVER_CHALLENGE',
      protocol_version: OFFLINE_PROTOCOL_VERSION,
      receiver_id: receiverId,
      receiver_name: receiverName,
      receiver_key_ref: identity.keyRefId,
      receiver_public_key_jwk: identity.publicKeyJwkJson,
      challenge: `chal_${generateRandomToken(12)}`,
      issued_at: now.toISOString(),
      expires_at: expires.toISOString(),
    };
  }

  /**
   * Sender Step: select sufficient transferable outputs (`AVAILABLE` or `PENDING_SYNC`)
   * and prepare the canonical 9-field payload for explicit review & authorization.
   */
  async prepareOfflineTransfer(params: {
    senderId: string;
    senderName: string;
    receiverId: string;
    receiverName: string;
    amountPaise: number;
    receiverChallenge?: string;
    note?: string;
  }): Promise<{
    canonicalPayload: CanonicalOfflineTransferPayload;
    payloadSha256: string;
    selectedInputs: DigitalValueOutput[];
    receiverOutputId: string;
    changeAmountPaise: number;
  }> {
    if (!this.isDeviceCurrentlyOffline()) {
      throw new Error(
        'Device is online and Offline Simulation Mode is off. Enable Offline Mode or Offline Simulation Mode to create an offline transfer.',
      );
    }
    if (this.state.revokedUserIds.includes(params.senderId)) {
      throw new Error(
        'Sender device is revoked. Offline transfers and signing are blocked until the device is restored or a new key is registered.',
      );
    }
    if (params.senderId === params.receiverId) {
      throw new Error('Cannot send offline digital value to yourself.');
    }
    if (!isValidPositivePaise(params.amountPaise)) {
      throw new Error('Transfer amount must be a positive INR amount.');
    }

    const spentSinceSync = this.state.offlineSpentSinceSyncByUser[params.senderId] ?? 0;
    const txSinceSync = this.state.offlineTxSinceSyncByUser[params.senderId] ?? 0;
    if (spentSinceSync + params.amountPaise > MAX_OFFLINE_SPEND_PAISE) {
      throw new Error(
        `Risk-limited offline spending cap exceeded (₹${(spentSinceSync / 100).toFixed(2)} + ₹${(params.amountPaise / 100).toFixed(2)} > ₹${(MAX_OFFLINE_SPEND_PAISE / 100).toFixed(2)}). Synchronize online to reset your offline cap.`,
      );
    }
    if (txSinceSync >= MAX_OFFLINE_TX_BEFORE_SYNC) {
      throw new Error(
        `Offline transaction count limit reached (${MAX_OFFLINE_TX_BEFORE_SYNC} transfers before sync). Synchronize online before sending more offline value.`,
      );
    }

    const trimmedChallenge = params.receiverChallenge?.trim();
    if (trimmedChallenge && this.state.consumedChallenges.includes(trimmedChallenge)) {
      throw new Error(
        `Replay attack blocked: receiver challenge nonce ${trimmedChallenge} has already been consumed.`,
      );
    }

    const nowMs = Date.now();
    // Both AVAILABLE and PENDING_SYNC received outputs are transferable offline (Swathi -> Rahul -> Priya!)
    const spendable = this.state.outputs
      .filter(
        (o) =>
          o.current_owner_id === params.senderId &&
          (o.status === 'AVAILABLE' || o.status === 'PENDING_SYNC') &&
          o.spent_by_transaction_id === null &&
          new Date(o.expires_at).getTime() >= nowMs,
      )
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    const selected: DigitalValueOutput[] = [];
    let sum = 0;
    for (const out of spendable) {
      selected.push(out);
      sum += out.value_paise;
      if (sum >= params.amountPaise) break;
    }

    if (sum < params.amountPaise) {
      throw new Error(
        `Insufficient offline digital value. Owned transferable value: ₹${(sum / 100).toFixed(2)}, requested: ₹${(params.amountPaise / 100).toFixed(2)}.`,
      );
    }

    const nextSeq = (this.state.sequenceByUser[params.senderId] ?? 0) + 1;
    const txId = `VPAY-OFF-${generateRandomToken(6).toUpperCase()}`;
    const receiverOutputId = `DVO-${generateRandomToken(6).toUpperCase()}-R`;
    const changeAmount = sum - params.amountPaise;
    const changeOutput: ChangeOutputSpec | null =
      changeAmount > 0
        ? {
            output_id: `DVO-${generateRandomToken(6).toUpperCase()}-C`,
            owner_id: params.senderId,
            amount_paise: changeAmount,
          }
        : null;

    const canonicalPayload: CanonicalOfflineTransferPayload = {
      protocol_version: OFFLINE_PROTOCOL_VERSION,
      transaction_id: txId,
      previous_output_ids: selected.map((o) => o.output_id),
      sender_id: params.senderId,
      receiver_id: params.receiverId,
      transfer_amount_paise: params.amountPaise,
      change_output: changeOutput,
      sequence_number: nextSeq,
      receiver_challenge: params.receiverChallenge?.trim() || `chal_${generateRandomToken(12)}`,
    };

    const payloadSha256 = await sha256Hex(canonicalizeJson(canonicalPayload));

    return {
      canonicalPayload,
      payloadSha256,
      selectedInputs: selected.map((o) => ({ ...o })),
      receiverOutputId,
      changeAmountPaise: changeAmount,
    };
  }

  /**
   * Sender Commit: signs canonical 9-field payload with ECDSA P-256, consumes inputs once (SPENT),
   * creates sender change output, enqueues signed evidence, and returns QR-ready OfflineTransferBundle.
   * NOTE: Receiver's output is credited only after the Receiver independently verifies and accepts
   * the bundle (or via explicit `receiveAndAcceptBundle`).
   */
  async commitOfflineTransfer(params: {
    canonicalPayload: CanonicalOfflineTransferPayload;
    receiverOutputId: string;
    senderName: string;
    receiverName: string;
    note?: string;
    /** If true, creates the signed bundle WITHOUT mutating local input state (used for Test 9 conflict simulation) */
    simulateRogueCompetingSpend?: boolean;
  }): Promise<OfflineTransferBundle> {
    const cp = params.canonicalPayload;

    // Revoked device, duplicate transaction ID & challenge replay guards
    if (!params.simulateRogueCompetingSpend) {
      if (this.state.revokedUserIds.includes(cp.sender_id)) {
        throw new Error(
          'Revoked device cannot sign or commit offline transfers (Stage 11 device revocation policy).',
        );
      }
      if (this.state.acceptedTxIds.includes(cp.transaction_id)) {
        throw new Error(`Duplicate transaction ID ${cp.transaction_id} rejected (replay prevented).`);
      }
      if (this.state.consumedChallenges.includes(cp.receiver_challenge)) {
        throw new Error(
          `Replay protection triggered: challenge nonce ${cp.receiver_challenge} was already used.`,
        );
      }
    }

    const inputs = cp.previous_output_ids.map((id) =>
      this.state.outputs.find((o) => o.output_id === id),
    );
    if (inputs.some((item) => !item)) {
      throw new Error('Referenced input digital value output was not found.');
    }
    const validInputs = inputs as DigitalValueOutput[];

    if (!params.simulateRogueCompetingSpend) {
      for (const inp of validInputs) {
        if (inp.current_owner_id !== cp.sender_id) {
          throw new Error(`Output ${inp.output_id} is not owned by the sender.`);
        }
        const alreadySpentBy = this.state.spentOutputs[inp.output_id] ?? inp.spent_by_transaction_id;
        if (inp.status === 'SPENT' || alreadySpentBy !== null && alreadySpentBy !== undefined) {
          throw new Error(
            `Double-spend blocked locally: output ${inp.output_id} was already consumed by ${alreadySpentBy ?? 'prior transaction'}.`,
          );
        }
        if (inp.status !== 'AVAILABLE' && inp.status !== 'PENDING_SYNC') {
          throw new Error(`Output ${inp.output_id} is not spendable (${inp.status}).`);
        }
      }

      const prevSeq = this.state.sequenceByUser[cp.sender_id] ?? 0;
      const highestSeq = this.state.highestSequenceByUser[cp.sender_id] ?? prevSeq;
      if (cp.sequence_number <= Math.max(prevSeq, highestSeq)) {
        this.state.rollbackDetectedCount += 1;
        this.persistState();
        this.notify();
        throw new Error(
          `Rollback / replay detected: sequence number ${cp.sequence_number} must exceed watermark ${Math.max(prevSeq, highestSeq)}.`,
        );
      }
    }

    const inputSum = validInputs.reduce((acc, o) => acc + o.value_paise, 0);
    const changePaise = cp.change_output?.amount_paise ?? 0;
    if (cp.transfer_amount_paise + changePaise !== inputSum) {
      throw new Error('Conservation of digital value check failed.');
    }

    const senderIdentity = await offlineKeyProvider.getOrCreateIdentity(cp.sender_id);
    const issuerIdentity = await offlineKeyProvider.getOrCreateIdentity(
      `issuer:${OFFLINE_ISSUER_ID}`,
    );
    this.state.issuerPublicKeyJwk = issuerIdentity.publicKeyJwkJson;

    const canonicalStr = canonicalizeJson(cp);
    const payloadSha256 = await sha256Hex(canonicalStr);
    const previousTransactionHash = this.state.previousTxHashByUser[cp.sender_id] ?? 'GENESIS';
    const senderSignatureB64 = await offlineKeyProvider.signCanonical(
      cp.sender_id,
      canonicalStr,
    );

    const parentIssuerSigs: Record<string, string> = {};
    for (const inp of validInputs) {
      parentIssuerSigs[inp.output_id] = inp.issuer_signature_b64;
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 48 * 60 * 60 * 1000);
    const outputExpiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const bundle: OfflineTransferBundle = {
      kind: 'VPAY_OFFLINE_TRANSFER',
      protocol_version: cp.protocol_version,
      transaction_id: cp.transaction_id,
      canonical_payload: cp,
      payload_sha256: payloadSha256,
      receiver_output_id: params.receiverOutputId,
      sender_name: params.senderName,
      receiver_name: params.receiverName,
      sender_key_ref: senderIdentity.keyRefId,
      sender_public_key_jwk: senderIdentity.publicKeyJwkJson,
      sender_signature_b64: senderSignatureB64,
      issuer_public_key_jwk: issuerIdentity.publicKeyJwkJson,
      parent_issuer_signatures: parentIssuerSigs,
      signature_algorithm: senderIdentity.algorithm,
      crypto_version: STAGE11_CRYPTO_VERSION,
      previous_transaction_hash: previousTransactionHash,
      state_machine_status: 'PENDING_SYNC',
      receiver_acknowledgement_b64: null,
      verification_classification: 'LOCALLY_VALIDATED',
      sync_status: 'AWAITING_SYNC',
      created_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
      note: params.note?.trim() || null,
    };

    if (params.simulateRogueCompetingSpend) {
      return bundle;
    }

    // 1. Mark all consumed input outputs as SPENT atomically + lock in spentOutputs registry
    const primaryParent = validInputs[0];
    for (const inp of validInputs) {
      inp.status = 'SPENT';
      inp.spent_by_transaction_id = cp.transaction_id;
      this.state.spentOutputs[inp.output_id] = cp.transaction_id;
    }

    const createdOutputIds: string[] = [params.receiverOutputId];

    // 2. Create sender change output immediately if change > 0
    if (cp.change_output && changePaise > 0) {
      const { issuerSignatureB64: changeIssuerSig } = await signIssuerOutputRecord({
        output_id: cp.change_output.output_id,
        value_paise: changePaise,
        owner_id: cp.sender_id,
        creation_transaction_id: cp.transaction_id,
      });

      const changeOut: DigitalValueOutput = {
        output_id: cp.change_output.output_id,
        value_paise: changePaise,
        currency: 'INR',
        issuer_id: OFFLINE_ISSUER_ID,
        current_owner_id: cp.sender_id,
        current_owner_name: params.senderName,
        previous_owner_id: cp.sender_id,
        previous_owner_name: params.senderName,
        parent_output_id: primaryParent.output_id,
        creation_transaction_id: cp.transaction_id,
        spent_by_transaction_id: null,
        previous_ownership_ref: `CHANGE:${cp.transaction_id}`,
        public_key_ref: senderIdentity.keyRefId,
        signature_ref: `SIG-TX-${payloadSha256.slice(0, 12).toUpperCase()}`,
        issuer_signature_b64: changeIssuerSig,
        created_at: now.toISOString(),
        expires_at: outputExpiresAt.toISOString(),
        status: 'AVAILABLE',
        is_demo_value: true,
      };
      this.state.outputs.unshift(changeOut);
      createdOutputIds.push(changeOut.output_id);

      this.state.lineageHops.push({
        hop_id: `hop_${generateRandomToken(6)}`,
        transaction_id: cp.transaction_id,
        parent_output_id: primaryParent.output_id,
        child_output_id: changeOut.output_id,
        from_owner_id: cp.sender_id,
        from_owner_name: params.senderName,
        to_owner_id: cp.sender_id,
        to_owner_name: params.senderName,
        transfer_role: 'CHANGE',
        amount_paise: changePaise,
        signature_verified: true,
        sync_status: 'AWAITING_SYNC',
        timestamp: now.toISOString(),
      });
    }

    // 3. Advance sender monotonic sequence, hash chain, replay set, risk caps & enqueue evidence
    this.state.sequenceByUser[cp.sender_id] = cp.sequence_number;
    this.state.highestSequenceByUser[cp.sender_id] = Math.max(
      this.state.highestSequenceByUser[cp.sender_id] ?? 0,
      cp.sequence_number,
    );
    this.state.previousTxHashByUser[cp.sender_id] = payloadSha256;
    this.state.acceptedTxIds.push(cp.transaction_id);
    if (!this.state.consumedChallenges.includes(cp.receiver_challenge)) {
      this.state.consumedChallenges.push(cp.receiver_challenge);
    }
    this.state.offlineSpentSinceSyncByUser[cp.sender_id] =
      (this.state.offlineSpentSinceSyncByUser[cp.sender_id] ?? 0) + cp.transfer_amount_paise;
    this.state.offlineTxSinceSyncByUser[cp.sender_id] =
      (this.state.offlineTxSinceSyncByUser[cp.sender_id] ?? 0) + 1;

    const queueItem: OfflineQueueRecord = {
      offline_transaction_id: cp.transaction_id,
      sender_id: cp.sender_id,
      sender_name: params.senderName,
      receiver_id: cp.receiver_id,
      receiver_name: params.receiverName,
      input_output_ids: [...cp.previous_output_ids],
      created_output_ids: createdOutputIds,
      amount_paise: cp.transfer_amount_paise,
      created_at: now.toISOString(),
      sequence_number: cp.sequence_number,
      signature_evidence: {
        payload_sha256: payloadSha256,
        previous_transaction_hash: previousTransactionHash,
        sender_key_ref: senderIdentity.keyRefId,
        sender_signature_b64: senderSignatureB64,
        receiver_acknowledgement_b64: null,
        algorithm: senderIdentity.algorithm,
      },
      bundle,
      state_machine_status: 'PENDING_SYNC',
      verification_status: 'LOCALLY_VALIDATED',
      sync_status: 'AWAITING_SYNC',
      retry_count: 0,
      last_sync_attempt_at: null,
      last_error: null,
    };
    this.state.queue.unshift(queueItem);

    // Record in Stage 7 Transaction History as OFFLINE (AWAITING_SYNCHRONIZATION)
    transactionHistoryService.recordTransaction({
      transaction_id: cp.transaction_id,
      reference_id: cp.transaction_id,
      intent_id: null,
      transaction_type: 'WALLET_TO_WALLET',
      amount_paise: cp.transfer_amount_paise,
      fee_paise: 0,
      currency: 'INR',
      status: 'PENDING',
      payment_mode: 'OFFLINE',
      online_stage: null,
      offline_stage: 'AWAITING_SYNCHRONIZATION',
      sender_user_id: cp.sender_id,
      sender_name: params.senderName,
      sender_mobile_masked: null,
      receiver_user_id: cp.receiver_id,
      receiver_name: params.receiverName,
      receiver_mobile_masked: null,
      receiver_contact_id: null,
      source_account: {
        kind: 'WALLET',
        label: 'VoicePay Offline Digital Value (DEMO)',
        walletId: primaryParent.output_id,
        maskedAccountNumber: null,
      },
      destination_account: {
        kind: 'WALLET',
        label: `${params.receiverName} Offline Value (DEMO)`,
        walletId: params.receiverOutputId,
        maskedAccountNumber: null,
      },
      note: params.note?.trim() || 'Offline transferable digital value payment',
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
      is_demo_transaction: true,
      demo_label: DEMO_TRANSACTION_DISCLAIMER,
      blockchain_details: null,
    });

    this.persistState();
    this.notify();
    return bundle;
  }

  /**
   * Independent Cryptographic & Lineage Verifier (used by Receiver, Verify Tool, and Sync Engine).
   * Never trusts the sender's screen!
   */
  async verifyTransferBundle(
    bundle: OfflineTransferBundle,
    options: { allowSenderOwnAlreadyRecordedTx?: boolean } = {},
  ): Promise<OfflineVerificationResult> {
    const checks: string[] = [];
    const errors: string[] = [];
    const cp = bundle.canonical_payload;

    // 1. Canonical JSON + SHA-256 integrity
    const canonicalStr = canonicalizeJson(cp);
    const computedHash = await sha256Hex(canonicalStr);
    const digestValid = computedHash === bundle.payload_sha256;
    if (digestValid) {
      checks.push('Canonical 9-field SHA-256 payload digest verified.');
    } else {
      errors.push(
        'SHA-256 digest mismatch — one or more transfer fields were modified after signing.',
      );
    }

    // 2. Real Web Crypto versioned signature verification (Ed25519 primary, ECDSA P-256 fallback)
    const sigAlgo = bundle.signature_algorithm ?? 'ECDSA_P256_SHA256';
    const signatureValid =
      digestValid &&
      (await verifySignatureVersioned(
        sigAlgo,
        bundle.sender_public_key_jwk,
        canonicalStr,
        bundle.sender_signature_b64,
      ));
    if (signatureValid) {
      checks.push(`Sender ${sigAlgo} digital signature verified.`);
    } else {
      errors.push(
        `${sigAlgo} signature verification FAILED — transaction payload is altered or forged.`,
      );
    }

    // 3. Expiry check
    const notExpired = new Date(bundle.expires_at).getTime() >= Date.now();
    if (notExpired) {
      checks.push('Transaction timestamp is within its validity window.');
    } else {
      errors.push('Offline transfer bundle has expired.');
    }

    // 4. Duplicate / replay check on receiver side
    const alreadyReceivedOutput = this.state.outputs.some(
      (o) => o.output_id === bundle.receiver_output_id,
    );
    const alreadyAcceptedTx = this.state.acceptedTxIds.includes(bundle.transaction_id);
    const notDuplicate =
      !alreadyReceivedOutput &&
      (!alreadyAcceptedTx || Boolean(options.allowSenderOwnAlreadyRecordedTx));

    if (notDuplicate) {
      checks.push('Transaction ID uniqueness & replay protection check passed.');
    } else {
      errors.push(
        `Duplicate transaction ID (${bundle.transaction_id}) detected — replay attack rejected.`,
      );
    }

    // 5. Parent output lineage, issuer signature, and competing double-spend check
    let lineageValid = true;
    let issuerSignatureValid = true;
    let noDoubleSpendDetected = true;

    const issuerPub = this.state.issuerPublicKeyJwk ?? bundle.issuer_public_key_jwk;
    for (const parentId of cp.previous_output_ids) {
      const parentOut = this.state.outputs.find((o) => o.output_id === parentId);
      if (!parentOut) {
        lineageValid = false;
        errors.push(`Parent output ${parentId} not found in verifiable ownership ledger.`);
        continue;
      }

      const issSig =
        bundle.parent_issuer_signatures[parentId] ?? parentOut.issuer_signature_b64;
      const issOk = await verifyIssuerOutputRecord(
        issuerPub,
        {
          output_id: parentOut.output_id,
          value_paise: parentOut.value_paise,
          owner_id: parentOut.current_owner_id,
          creation_transaction_id: parentOut.creation_transaction_id,
        },
        issSig,
      );
      if (!issOk) {
        issuerSignatureValid = false;
        errors.push(`Issuer cryptographic signature invalid on parent output ${parentId}.`);
      }

      const spentByTx = this.state.spentOutputs[parentId] ?? parentOut.spent_by_transaction_id;
      if (spentByTx !== null && spentByTx !== undefined && spentByTx !== bundle.transaction_id) {
        noDoubleSpendDetected = false;
        errors.push(
          `CONFLICT: Input output ${parentId} was already spent by competing transaction ${spentByTx}.`,
        );
      }
    }

    if (lineageValid && issuerSignatureValid) {
      checks.push('Issuer signature and parent UTXO ownership lineage verified.');
    }
    if (noDoubleSpendDetected) {
      checks.push('No competing double-spend detected across referenced inputs.');
    }

    const valid = Boolean(
      digestValid &&
        signatureValid &&
        issuerSignatureValid &&
        lineageValid &&
        notExpired &&
        notDuplicate &&
        noDoubleSpendDetected,
    );

    const classification = !noDoubleSpendDetected
      ? 'CONFLICTED'
      : !valid
        ? 'REJECTED'
        : 'AWAITING_SYNCHRONIZATION';

    return {
      valid,
      digest_valid: digestValid,
      signature_valid: signatureValid,
      issuer_signature_valid: issuerSignatureValid,
      lineage_valid: lineageValid,
      not_expired: notExpired,
      not_duplicate: notDuplicate,
      no_double_spend_detected: noDoubleSpendDetected,
      classification,
      checks,
      errors,
      security_limitation_notice: OFFLINE_SECURITY_LIMITATION_NOTICE,
    };
  }

  /**
   * Receiver Step: independently verifies the received QR/transfer bundle and—only if valid—
   * saves the receiver's new transferable digital value output (marked PENDING_SYNC / AWAITING_SYNC).
   */
  async receiveAndAcceptBundle(params: {
    receiverId: string;
    receiverName: string;
    bundle: OfflineTransferBundle;
  }): Promise<{
    accepted: boolean;
    verification: OfflineVerificationResult;
    receivedOutput: DigitalValueOutput | null;
    message: string;
  }> {
    const { bundle } = params;
    if (bundle.canonical_payload.receiver_id !== params.receiverId) {
      return {
        accepted: false,
        verification: {
          valid: false,
          digest_valid: false,
          signature_valid: false,
          issuer_signature_valid: false,
          lineage_valid: false,
          not_expired: true,
          not_duplicate: true,
          no_double_spend_detected: true,
          classification: 'REJECTED',
          checks: [],
          errors: [
            `This transfer is addressed to ${bundle.receiver_name}, not ${params.receiverName}.`,
          ],
          security_limitation_notice: OFFLINE_SECURITY_LIMITATION_NOTICE,
        },
        receivedOutput: null,
        message: `Recipient mismatch: transfer belongs to ${bundle.receiver_name}.`,
      };
    }

    // Same-browser sandbox transfers already have the sender's tx_id in acceptedTxIds; check receiver_output_id uniqueness!
    const verification = await this.verifyTransferBundle(bundle, {
      allowSenderOwnAlreadyRecordedTx: true,
    });

    if (!verification.no_double_spend_detected) {
      this.recordConflict(bundle);
      this.persistState();
      this.notify();
      return {
        accepted: false,
        verification,
        receivedOutput: null,
        message: 'Competing double-spend detected! Rejected and flagged for investigation.',
      };
    }

    if (!verification.valid) {
      return {
        accepted: false,
        verification,
        receivedOutput: null,
        message: verification.errors[0] ?? 'Independent verification failed.',
      };
    }

    if (this.state.revokedUserIds.includes(params.receiverId)) {
      return {
        accepted: false,
        verification: {
          valid: false,
          digest_valid: false,
          signature_valid: false,
          issuer_signature_valid: false,
          lineage_valid: false,
          not_expired: true,
          not_duplicate: true,
          no_double_spend_detected: true,
          classification: 'REJECTED',
          checks: [],
          errors: [
            'Receiver device is revoked and cannot sign transfer acknowledgements or receive offline value.',
          ],
          security_limitation_notice: OFFLINE_SECURITY_LIMITATION_NOTICE,
        },
        receivedOutput: null,
        message: 'Receiver device is revoked.',
      };
    }

    const receiverIdentity = await offlineKeyProvider.getOrCreateIdentity(params.receiverId);
    const ackPayload = canonicalizeJson({
      acknowledgement: 'RECEIVER_VERIFIED_AND_ACCEPTED',
      payload_sha256: bundle.payload_sha256,
      receiver_id: params.receiverId,
      transaction_id: bundle.transaction_id,
    });
    const receiverAckB64 = await offlineKeyProvider.signCanonical(params.receiverId, ackPayload);

    const { issuerSignatureB64 } = await signIssuerOutputRecord({
      output_id: bundle.receiver_output_id,
      value_paise: bundle.canonical_payload.transfer_amount_paise,
      owner_id: params.receiverId,
      creation_transaction_id: bundle.transaction_id,
    });

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const primaryParentId = bundle.canonical_payload.previous_output_ids[0];

    const receivedOutput: DigitalValueOutput = {
      output_id: bundle.receiver_output_id,
      value_paise: bundle.canonical_payload.transfer_amount_paise,
      currency: 'INR',
      issuer_id: OFFLINE_ISSUER_ID,
      current_owner_id: params.receiverId,
      current_owner_name: params.receiverName,
      previous_owner_id: bundle.canonical_payload.sender_id,
      previous_owner_name: bundle.sender_name,
      parent_output_id: primaryParentId,
      creation_transaction_id: bundle.transaction_id,
      spent_by_transaction_id: null,
      previous_ownership_ref: `TX:${bundle.transaction_id}:FROM:${bundle.sender_name}`,
      public_key_ref: receiverIdentity.keyRefId,
      signature_ref: `SIG-TX-${bundle.payload_sha256.slice(0, 12).toUpperCase()}`,
      issuer_signature_b64: issuerSignatureB64,
      created_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
      status: 'PENDING_SYNC',
      is_demo_value: true,
    };

    this.state.outputs.unshift(receivedOutput);
    this.state.lineageHops.push({
      hop_id: `hop_${generateRandomToken(6)}`,
      transaction_id: bundle.transaction_id,
      parent_output_id: primaryParentId,
      child_output_id: receivedOutput.output_id,
      from_owner_id: bundle.canonical_payload.sender_id,
      from_owner_name: bundle.sender_name,
      to_owner_id: params.receiverId,
      to_owner_name: params.receiverName,
      transfer_role: 'PAYMENT',
      amount_paise: bundle.canonical_payload.transfer_amount_paise,
      signature_verified: true,
      sync_status: 'AWAITING_SYNC',
      timestamp: now.toISOString(),
    });

    // Attach signed receiver acknowledgement to existing or newly imported queue item
    const existingQueue = this.state.queue.find(
      (q) => q.offline_transaction_id === bundle.transaction_id,
    );
    if (existingQueue) {
      existingQueue.signature_evidence.receiver_acknowledgement_b64 = receiverAckB64;
      existingQueue.bundle.receiver_acknowledgement_b64 = receiverAckB64;
      existingQueue.bundle.state_machine_status = 'ACKNOWLEDGED';
      existingQueue.state_machine_status = 'PENDING_SYNC';
    } else {
      const ackedBundle: OfflineTransferBundle = {
        ...bundle,
        receiver_acknowledgement_b64: receiverAckB64,
        state_machine_status: 'ACKNOWLEDGED',
      };
      this.state.queue.unshift({
        offline_transaction_id: bundle.transaction_id,
        sender_id: bundle.canonical_payload.sender_id,
        sender_name: bundle.sender_name,
        receiver_id: params.receiverId,
        receiver_name: params.receiverName,
        input_output_ids: [...bundle.canonical_payload.previous_output_ids],
        created_output_ids: [receivedOutput.output_id],
        amount_paise: bundle.canonical_payload.transfer_amount_paise,
        created_at: bundle.created_at,
        sequence_number: bundle.canonical_payload.sequence_number,
        signature_evidence: {
          payload_sha256: bundle.payload_sha256,
          previous_transaction_hash: bundle.previous_transaction_hash ?? 'GENESIS',
          sender_key_ref: bundle.sender_key_ref,
          sender_signature_b64: bundle.sender_signature_b64,
          receiver_acknowledgement_b64: receiverAckB64,
          algorithm: bundle.signature_algorithm ?? 'ECDSA_P256_SHA256',
        },
        bundle: ackedBundle,
        state_machine_status: 'PENDING_SYNC',
        verification_status: 'AWAITING_SYNCHRONIZATION',
        sync_status: 'AWAITING_SYNC',
        retry_count: 0,
        last_sync_attempt_at: null,
        last_error: null,
      });
    }

    this.persistState();
    this.notify();
    return {
      accepted: true,
      verification,
      receivedOutput: { ...receivedOutput },
      message: `Independently verified, acknowledged with ${receiverIdentity.algorithm}, and received ₹${(receivedOutput.value_paise / 100).toFixed(2)} offline (awaiting synchronization). You can now transfer this value to another user offline.`,
    };
  }

  private recordConflict(competingBundle: OfflineTransferBundle): OfflineConflictRecord {
    const cp = competingBundle.canonical_payload;
    let conflictedOutputId = cp.previous_output_ids[0];
    let firstTxId = 'UNKNOWN_PRIOR_TX';
    let firstReceiverName = 'Prior Recipient';

    for (const pid of cp.previous_output_ids) {
      const parentOut = this.state.outputs.find((o) => o.output_id === pid);
      const spentByTx = this.state.spentOutputs[pid] ?? parentOut?.spent_by_transaction_id;
      if (spentByTx) {
        conflictedOutputId = pid;
        firstTxId = spentByTx;
        const priorQueue = this.state.queue.find(
          (q) => q.offline_transaction_id === firstTxId,
        );
        if (priorQueue) {
          firstReceiverName = priorQueue.receiver_name;
          priorQueue.sync_status = 'CONFLICTED';
          priorQueue.state_machine_status = 'CONFLICTED';
          priorQueue.verification_status = 'CONFLICTED';
        }
        break;
      }
    }

    const existing = this.state.conflicts.find(
      (c) =>
        c.conflicted_output_id === conflictedOutputId &&
        c.competing_transaction_id === competingBundle.transaction_id,
    );
    if (existing) return existing;

    const conflict: OfflineConflictRecord = {
      conflict_id: `CONF-${generateRandomToken(5).toUpperCase()}`,
      conflicted_output_id: conflictedOutputId,
      first_transaction_id: firstTxId,
      competing_transaction_id: competingBundle.transaction_id,
      conflict_type: 'DOUBLE_SPEND_ATTEMPT',
      resolution_status: 'FLAGGED_FOR_INVESTIGATION',
      detected_at: new Date().toISOString(),
      first_receiver_name: firstReceiverName,
      competing_receiver_name: competingBundle.receiver_name,
      competing_amount_paise: cp.transfer_amount_paise,
      evidence_summary: `Output ${conflictedOutputId} was already spent by ${firstTxId} (to ${firstReceiverName}), then presented again in competing transaction ${competingBundle.transaction_id} (to ${competingBundle.receiver_name}). Ownership was NOT silently overwritten.`,
    };

    this.state.conflicts.unshift(conflict);
    return conflict;
  }

  /**
   * Automatic & Manual Synchronization Engine:
   * - Validates pending offline queue items and optional competing bundles.
   * - Uses exponential backoff retry if FastAPI backend is configured and temporarily unreachable.
   * - Never loses pending records on network errors.
   * - Flags competing double-spend attempts as CONFLICTED without overwriting ownership.
   */
  async synchronizePendingQueue(
    additionalBundles: OfflineTransferBundle[] = [],
  ): Promise<OfflineSyncReport> {
    const batchId = `SYNC-${generateRandomToken(5).toUpperCase()}`;
    const nowIso = new Date().toISOString();
    const items: OfflineSyncItemResult[] = [];
    const conflictsDetected: OfflineConflictRecord[] = [];
    let syncedCount = 0;
    let conflictedCount = 0;
    let rejectedCount = 0;

    // If FastAPI backend is explicitly configured, attempt server sync with 2 retries (backoff)
    if (isBackendApiConfigured() && additionalBundles.length === 0) {
      let lastErr: Error | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const res = await voicepayBackendApi.syncOffline({});
          this.state.lastSyncAt = res.completed_at;
          this.state.lastSyncStatus =
            res.conflicted_count > 0 ? 'CONFLICTED' : 'SYNCED';
          this.persistState();
          this.notify();
          return {
            sync_batch_id: res.sync_batch_id,
            mode: 'FASTAPI_BACKEND',
            processed_count: res.processed_count,
            synced_count: res.synced_count,
            conflicted_count: res.conflicted_count,
            rejected_count: res.rejected_count,
            items: res.items,
            conflicts_detected: [],
            completed_at: res.completed_at,
          };
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error('Sync network failure');
          await new Promise((r) => globalThis.setTimeout(r, 250 * (attempt + 1)));
        }
      }
      // Preserve pending queue untouched on network error and surface honest error!
      for (const q of this.state.queue) {
        if (q.sync_status === 'AWAITING_SYNC') {
          q.retry_count += 1;
          q.last_sync_attempt_at = nowIso;
          q.last_error = lastErr?.message ?? 'Backend unreachable during sync.';
        }
      }
      this.state.lastSyncAt = nowIso;
      this.state.lastSyncStatus = 'NETWORK_RETRY_PENDING';
      this.persistState();
      this.notify();
      throw lastErr ?? new Error('Unable to reach FastAPI backend for synchronization.');
    }

    // 1. Validate any extra uploaded bundles first (e.g., Test 9 simulated competing transaction!)
    for (const bundle of additionalBundles) {
      const ver = await this.verifyTransferBundle(bundle, {
        allowSenderOwnAlreadyRecordedTx: false,
      });
      if (!ver.no_double_spend_detected) {
        const conflict = this.recordConflict(bundle);
        conflictsDetected.push(conflict);
        conflictedCount += 1;
        items.push({
          transaction_id: bundle.transaction_id,
          outcome: 'CONFLICTED',
          detail: conflict.evidence_summary,
        });
        continue;
      }
      if (!ver.valid) {
        rejectedCount += 1;
        items.push({
          transaction_id: bundle.transaction_id,
          outcome: 'REJECTED',
          detail: ver.errors.join(' '),
        });
        continue;
      }
      syncedCount += 1;
      items.push({
        transaction_id: bundle.transaction_id,
        outcome: 'SYNCED',
        detail: 'Uploaded offline bundle verified cleanly.',
      });
    }

    // 2. Validate every pending item in the persistent queue
    const pendingItems = this.state.queue.filter(
      (q) =>
        q.sync_status === 'CREATED_OFFLINE' ||
        q.sync_status === 'LOCALLY_VERIFIED' ||
        q.sync_status === 'AWAITING_SYNC' ||
        q.sync_status === 'SYNCING',
    );

    for (const qItem of pendingItems) {
      qItem.retry_count += 1;
      qItem.last_sync_attempt_at = nowIso;

      const ver = await this.verifyTransferBundle(qItem.bundle, {
        allowSenderOwnAlreadyRecordedTx: true,
      });

      if (!ver.no_double_spend_detected) {
        const conflict = this.recordConflict(qItem.bundle);
        conflictsDetected.push(conflict);
        qItem.sync_status = 'CONFLICTED';
        qItem.state_machine_status = 'CONFLICTED';
        qItem.verification_status = 'CONFLICTED';
        qItem.last_error = conflict.evidence_summary;
        conflictedCount += 1;
        items.push({
          transaction_id: qItem.offline_transaction_id,
          outcome: 'CONFLICTED',
          detail: conflict.evidence_summary,
        });
        continue;
      }

      if (!ver.signature_valid || !ver.issuer_signature_valid || !ver.lineage_valid) {
        qItem.sync_status = 'REJECTED';
        qItem.state_machine_status = 'REJECTED';
        qItem.verification_status = 'REJECTED';
        qItem.last_error = ver.errors.join(' ');
        rejectedCount += 1;
        items.push({
          transaction_id: qItem.offline_transaction_id,
          outcome: 'REJECTED',
          detail: ver.errors.join(' '),
        });
        continue;
      }

      // Passed independent validation -> promote queue item and unspent receiver output to SYNCED/AVAILABLE
      qItem.sync_status = 'SYNCED';
      qItem.state_machine_status = 'SYNCED';
      qItem.verification_status = 'AWAITING_TRUSTED_DEVICE_SECURITY_VERIFICATION';
      qItem.last_error = null;

      // Reset sender's risk-limited offline spend counters once synchronized cleanly
      this.state.offlineSpentSinceSyncByUser[qItem.sender_id] = 0;
      this.state.offlineTxSinceSyncByUser[qItem.sender_id] = 0;

      for (const createdId of qItem.created_output_ids) {
        const out = this.state.outputs.find((o) => o.output_id === createdId);
        if (out && out.status === 'PENDING_SYNC') {
          out.status = 'AVAILABLE';
        }
      }
      for (const hop of this.state.lineageHops) {
        if (hop.transaction_id === qItem.offline_transaction_id) {
          hop.sync_status = 'SYNCED';
        }
      }

      syncedCount += 1;
      items.push({
        transaction_id: qItem.offline_transaction_id,
        outcome: 'SYNCED',
        detail: `${qItem.signature_evidence.algorithm} sender signature, issuer signature, and UTXO lineage verified cleanly.`,
      });
    }

    this.state.lastSyncAt = nowIso;
    this.state.lastSyncStatus =
      conflictedCount > 0
        ? 'CONFLICTED'
        : rejectedCount > 0
          ? 'COMPLETED_WITH_REJECTIONS'
          : 'SYNCED';

    this.persistState();
    this.notify();

    return {
      sync_batch_id: batchId,
      mode: 'LOCAL_SIMULATED_SYNC_VALIDATOR',
      processed_count: items.length,
      synced_count: syncedCount,
      conflicted_count: conflictedCount,
      rejected_count: rejectedCount,
      items,
      conflicts_detected: conflictsDetected,
      completed_at: nowIso,
    };
  }

  /**
   * Stage 11: Rotate the user's non-extractable signing keypair (preserves prior outputs & history).
   */
  async rotateUserKey(userId: string): Promise<PublicKeyIdentity> {
    const nextIdentity = await offlineKeyProvider.rotateIdentity(userId);
    this.notify();
    return nextIdentity;
  }

  /**
   * Stage 11: Revoke or restore a user's offline signing device.
   */
  setDeviceRevoked(userId: string, revoked: boolean): void {
    const exists = this.state.revokedUserIds.includes(userId);
    if (revoked && !exists) {
      this.state.revokedUserIds.push(userId);
    } else if (!revoked && exists) {
      this.state.revokedUserIds = this.state.revokedUserIds.filter((id) => id !== userId);
    }
    this.persistState();
    this.notify();
  }

  isDeviceRevoked(userId: string): boolean {
    return this.state.revokedUserIds.includes(userId);
  }

  /**
   * Stage 11: Explicit Double-Spend & Sequence Rollback Anomaly Checker.
   */
  checkDoubleSpendAndRollback(params: {
    userId: string;
    outputIds: string[];
    sequenceNumber: number;
  }): {
    safeToSpend: boolean;
    doubleSpendDetected: boolean;
    rollbackDetected: boolean;
    conflictingOutputs: string[];
    message: string;
  } {
    const conflictingOutputs: string[] = [];
    for (const oid of params.outputIds) {
      const out = this.state.outputs.find((o) => o.output_id === oid);
      if (this.state.spentOutputs[oid] || out?.status === 'SPENT' || out?.spent_by_transaction_id) {
        conflictingOutputs.push(oid);
      }
    }

    const watermark = Math.max(
      this.state.sequenceByUser[params.userId] ?? 0,
      this.state.highestSequenceByUser[params.userId] ?? 0,
    );
    const rollbackDetected = params.sequenceNumber <= watermark;
    if (rollbackDetected) {
      this.state.rollbackDetectedCount += 1;
      this.persistState();
      this.notify();
    }

    const doubleSpendDetected = conflictingOutputs.length > 0;
    const safeToSpend = !doubleSpendDetected && !rollbackDetected;
    const reasons: string[] = [];
    if (doubleSpendDetected) {
      reasons.push(`Already-spent output(s): ${conflictingOutputs.join(', ')}`);
    }
    if (rollbackDetected) {
      reasons.push(
        `Sequence rollback anomaly detected (presented #${params.sequenceNumber} <= watermark #${watermark})`,
      );
    }

    return {
      safeToSpend,
      doubleSpendDetected,
      rollbackDetected,
      conflictingOutputs,
      message: safeToSpend
        ? 'All referenced outputs are unspent and sequence watermark is monotonic.'
        : reasons.join(' · '),
    };
  }

  /**
   * Stage 11: Real Device & Cryptographic Security Posture for the Offline Security Dashboard.
   */
  async getDeviceSecurityPosture(
    userId: string,
    userName: string,
  ): Promise<DeviceSecurityPosture> {
    const identity = await offlineKeyProvider.getOrCreateIdentity(userId);
    const summary = this.getOfflineWalletSummary(userId, userName);
    const userQueue = this.getQueueForUser(userId);
    const ownedVerifiedOutputs = this.state.outputs.filter(
      (o) =>
        o.current_owner_id === userId &&
        (o.status === 'AVAILABLE' || o.status === 'PENDING_SYNC' || o.status === 'RESERVED'),
    );

    const rejectedCount = userQueue.filter(
      (q) => q.sync_status === 'REJECTED' || q.state_machine_status === 'REJECTED',
    ).length;

    return {
      user_id: userId,
      user_name: userName,
      device_id: `dev_${userId.slice(-10)}`,
      crypto_version: STAGE11_CRYPTO_VERSION,
      active_algorithm: identity.algorithm,
      key_id: identity.keyRefId,
      key_version: identity.keyVersion,
      public_key_fingerprint: identity.fingerprint,
      hardware_protection_available: false,
      protection_mode: 'RISK_LIMITED_SOFTWARE_MODE',
      storage_tier_label: identity.storageTier,
      device_revoked: this.isDeviceRevoked(userId),
      available_offline_paise: summary.available_offline_value_paise,
      reserved_offline_paise: summary.reserved_offline_value_paise,
      pending_sync_paise: summary.pending_sync_value_paise,
      offline_spent_since_sync_paise: this.state.offlineSpentSinceSyncByUser[userId] ?? 0,
      max_offline_spend_paise: MAX_OFFLINE_SPEND_PAISE,
      offline_tx_since_sync: this.state.offlineTxSinceSyncByUser[userId] ?? 0,
      max_offline_tx_before_sync: MAX_OFFLINE_TX_BEFORE_SYNC,
      verified_ownership_records: ownedVerifiedOutputs.length,
      rejected_transactions: rejectedCount,
      conflicting_transactions: this.state.conflicts.length,
      rollback_detected_count: this.state.rollbackDetectedCount,
      last_sync_at: this.state.lastSyncAt,
      last_sync_status: this.state.lastSyncStatus,
    };
  }

  /**
   * Helper for Test 9: builds a cryptographically signed competing spend against an ALREADY SPENT
   * output (simulating a cloned/rolled-back disconnected device) to prove conflict detection works.
   */
  async buildSimulatedCompetingBundle(params: {
    spentOutputId: string;
    senderId: string;
    senderName: string;
    competingReceiverId: string;
    competingReceiverName: string;
    amountPaise: number;
  }): Promise<OfflineTransferBundle> {
    const spentOut = this.state.outputs.find((o) => o.output_id === params.spentOutputId);
    if (!spentOut) {
      throw new Error('Selected output was not found for conflict simulation.');
    }
    const changePaise = spentOut.value_paise - params.amountPaise;
    if (changePaise < 0) {
      throw new Error('Competing amount exceeds the spent output value.');
    }

    const cp: CanonicalOfflineTransferPayload = {
      protocol_version: OFFLINE_PROTOCOL_VERSION,
      transaction_id: `VPAY-OFF-COMP-${generateRandomToken(5).toUpperCase()}`,
      previous_output_ids: [spentOut.output_id],
      sender_id: params.senderId,
      receiver_id: params.competingReceiverId,
      transfer_amount_paise: params.amountPaise,
      change_output:
        changePaise > 0
          ? {
              output_id: `DVO-COMP-${generateRandomToken(4).toUpperCase()}-C`,
              owner_id: params.senderId,
              amount_paise: changePaise,
            }
          : null,
      sequence_number: 999,
      receiver_challenge: `chal_conflict_sim_${generateRandomToken(8)}`,
    };

    return this.commitOfflineTransfer({
      canonicalPayload: cp,
      receiverOutputId: `DVO-COMP-${generateRandomToken(4).toUpperCase()}-R`,
      senderName: params.senderName,
      receiverName: params.competingReceiverName,
      note: 'Simulated competing offline spend (Test 9)',
      simulateRogueCompetingSpend: true,
    });
  }
}

export const offlineMoneyService = new OfflineMoneyService();
