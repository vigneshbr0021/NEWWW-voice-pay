import { PAYMENT_POLICY_CONFIG, SymbolOption } from '../../types/payment';
import {
  hashPasswordForDevAdapter,
  verifyPasswordForDevAdapter,
} from '../crypto';

/**
 * STAGE 4 SIMULATED PRIVATE SYMBOL SEQUENCE AUTHENTICATION
 * --------------------------------------------------------
 * - Stores ONLY a salted PBKDF2-SHA-256 hash in memory (never plaintext, never localStorage).
 * - Never displays the saved sequence after setup.
 * - Enforces attempt rate limiting and temporary lockout after repeated failures.
 * - Clearly labelled as simulated frontend-only development verification until
 *   the FastAPI backend stores and verifies credentials server-side.
 */

export const SYMBOL_PALETTE: readonly SymbolOption[] = [
  { id: 'moon', glyph: '🌙', label: 'Crescent Moon' },
  { id: 'gem', glyph: '💎', label: 'Diamond' },
  { id: 'bolt', glyph: '⚡', label: 'Lightning' },
  { id: 'clover', glyph: '🍀', label: 'Four Leaf Clover' },
  { id: 'star', glyph: '⭐', label: 'Star' },
  { id: 'shield', glyph: '🛡️', label: 'Shield' },
  { id: 'key', glyph: '🔑', label: 'Key' },
  { id: 'wave', glyph: '🌊', label: 'Ocean Wave' },
  { id: 'compass', glyph: '🧭', label: 'Compass' },
  { id: 'flame', glyph: '🔥', label: 'Flame' },
  { id: 'note', glyph: '🎵', label: 'Music Note' },
  { id: 'leaf', glyph: '🌿', label: 'Leaf' },
];

export interface SymbolAuthStatus {
  isConfigured: boolean;
  failedAttempts: number;
  maxAttempts: number;
  lockedUntilMs: number | null;
  remainingLockSeconds: number;
}

export interface SymbolVerifyResult {
  verified: boolean;
  message: string;
  status: SymbolAuthStatus;
}

interface StoredSymbolCredential {
  hashHex: string;
  saltHex: string;
  configuredAt: string;
  failedAttempts: number;
  lockedUntilMs: number | null;
}

const VALID_SYMBOL_IDS = new Set(SYMBOL_PALETTE.map((item) => item.id));

class DevSymbolAuthService {
  readonly isSimulatedDevelopmentVerification = true;
  private readonly store = new Map<string, StoredSymbolCredential>();

  getStatus(userId: string): SymbolAuthStatus {
    const record = this.store.get(userId);
    if (!record) {
      return {
        isConfigured: false,
        failedAttempts: 0,
        maxAttempts: PAYMENT_POLICY_CONFIG.maxSymbolFailedAttempts,
        lockedUntilMs: null,
        remainingLockSeconds: 0,
      };
    }

    const now = Date.now();
    if (record.lockedUntilMs && now >= record.lockedUntilMs) {
      // Lockout window elapsed -> reset lock and attempts
      record.lockedUntilMs = null;
      record.failedAttempts = 0;
    }

    const remainingLockSeconds = record.lockedUntilMs
      ? Math.max(0, Math.ceil((record.lockedUntilMs - now) / 1000))
      : 0;

    return {
      isConfigured: true,
      failedAttempts: record.failedAttempts,
      maxAttempts: PAYMENT_POLICY_CONFIG.maxSymbolFailedAttempts,
      lockedUntilMs: record.lockedUntilMs,
      remainingLockSeconds,
    };
  }

  validateSequenceFormat(symbolIds: string[]): string | null {
    if (symbolIds.length !== PAYMENT_POLICY_CONFIG.symbolSequenceLength) {
      return `Select exactly ${PAYMENT_POLICY_CONFIG.symbolSequenceLength} symbols in order.`;
    }
    for (const id of symbolIds) {
      if (!VALID_SYMBOL_IDS.has(id)) {
        return 'Selected sequence contains an invalid symbol.';
      }
    }
    return null;
  }

  async setInitialSequence(
    userId: string,
    sequence: string[],
    confirmSequence: string[],
  ): Promise<{ ok: boolean; error?: string; status: SymbolAuthStatus }> {
    const formatError = this.validateSequenceFormat(sequence);
    if (formatError) {
      return { ok: false, error: formatError, status: this.getStatus(userId) };
    }

    if (sequence.join(':') !== confirmSequence.join(':')) {
      return {
        ok: false,
        error: 'The two symbol sequences do not match. Please enter the same order.',
        status: this.getStatus(userId),
      };
    }

    const serialized = sequence.join(':');
    const { hashHex, saltHex } = await hashPasswordForDevAdapter(serialized);

    this.store.set(userId, {
      hashHex,
      saltHex,
      configuredAt: new Date().toISOString(),
      failedAttempts: 0,
      lockedUntilMs: null,
    });

    return { ok: true, status: this.getStatus(userId) };
  }

  async changeSequence(
    userId: string,
    currentSequence: string[],
    nextSequence: string[],
    confirmNextSequence: string[],
  ): Promise<{ ok: boolean; error?: string; status: SymbolAuthStatus }> {
    const currentCheck = await this.verifySequence(userId, currentSequence);
    if (!currentCheck.verified) {
      return {
        ok: false,
        error: currentCheck.message,
        status: currentCheck.status,
      };
    }

    return this.setInitialSequence(userId, nextSequence, confirmNextSequence);
  }

  async verifySequence(
    userId: string,
    submittedSequence: string[],
  ): Promise<SymbolVerifyResult> {
    const status = this.getStatus(userId);
    const record = this.store.get(userId);

    if (!record) {
      return {
        verified: false,
        message: 'No private symbol sequence is configured yet. Please set one first.',
        status,
      };
    }

    if (status.remainingLockSeconds > 0) {
      return {
        verified: false,
        message: `Too many failed symbol attempts. Please wait ${status.remainingLockSeconds}s before trying again.`,
        status,
      };
    }

    const formatError = this.validateSequenceFormat(submittedSequence);
    if (formatError) {
      return {
        verified: false,
        message: formatError,
        status,
      };
    }

    const isMatch = await verifyPasswordForDevAdapter(
      submittedSequence.join(':'),
      record.hashHex,
      record.saltHex,
    );

    if (isMatch) {
      record.failedAttempts = 0;
      record.lockedUntilMs = null;
      return {
        verified: true,
        message: 'Private symbol sequence verified (development mode).',
        status: this.getStatus(userId),
      };
    }

    record.failedAttempts += 1;
    const remaining =
      PAYMENT_POLICY_CONFIG.maxSymbolFailedAttempts - record.failedAttempts;

    if (remaining <= 0) {
      record.lockedUntilMs = Date.now() + PAYMENT_POLICY_CONFIG.symbolLockoutDurationMs;
      const updatedStatus = this.getStatus(userId);
      return {
        verified: false,
        message: `Symbol sequence did not match. Temporarily locked for ${updatedStatus.remainingLockSeconds}s after repeated failed attempts.`,
        status: updatedStatus,
      };
    }

    return {
      verified: false,
      message: `Symbol sequence did not match. ${remaining} ${
        remaining === 1 ? 'attempt' : 'attempts'
      } remaining before temporary lockout.`,
      status: this.getStatus(userId),
    };
  }
}

export const symbolAuthService = new DevSymbolAuthService();
