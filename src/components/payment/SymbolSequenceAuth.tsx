import React, { useEffect, useState } from 'react';
import { CheckCircle2, Delete, Loader2, Lock, RefreshCw } from 'lucide-react';
import {
  SYMBOL_PALETTE,
  SymbolAuthStatus,
  symbolAuthService,
} from '../../services/payment/symbolAuthService';
import { PAYMENT_POLICY_CONFIG } from '../../types/payment';
import { FeedbackBanner } from '../FeedbackBanner';

interface SymbolSequenceAuthProps {
  userId: string;
  isVerified: boolean;
  onVerified: () => void;
  onAuthFailure?: (message: string) => void;
}

type Mode = 'setup_first' | 'setup_confirm' | 'verify' | 'change_current' | 'change_new' | 'change_confirm';

const SEQ_LEN = PAYMENT_POLICY_CONFIG.symbolSequenceLength;

export function SymbolSequenceAuth({
  userId,
  isVerified,
  onVerified,
  onAuthFailure,
}: SymbolSequenceAuthProps) {
  const [status, setStatus] = useState<SymbolAuthStatus>(() =>
    symbolAuthService.getStatus(userId),
  );
  const [mode, setMode] = useState<Mode>(() =>
    symbolAuthService.getStatus(userId).isConfigured ? 'verify' : 'setup_first',
  );

  const [entered, setEntered] = useState<string[]>([]);
  const [firstDraft, setFirstDraft] = useState<string[]>([]);
  const [currentDraft, setCurrentDraft] = useState<string[]>([]);

  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  // Tick temporary lockout countdown smoothly
  useEffect(() => {
    if (status.remainingLockSeconds <= 0) return;
    const timer = window.setInterval(() => {
      const refreshed = symbolAuthService.getStatus(userId);
      setStatus(refreshed);
      if (refreshed.remainingLockSeconds <= 0) {
        window.clearInterval(timer);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [status.remainingLockSeconds, userId]);

  const isLocked = status.remainingLockSeconds > 0;

  const handleSymbolTap = (symbolId: string) => {
    if (isBusy || isLocked || isVerified) return;
    if (entered.length >= SEQ_LEN) return;
    setError(null);
    setEntered((prev) => [...prev, symbolId]);
  };

  const handleBackspace = () => {
    if (isBusy || entered.length === 0) return;
    setError(null);
    setEntered((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    if (isBusy) return;
    setError(null);
    setEntered([]);
  };

  const handlePrimaryAction = async () => {
    if (isBusy || isLocked) return;

    if (entered.length !== SEQ_LEN) {
      setError(`Please select ${SEQ_LEN} symbols in order.`);
      return;
    }

    setError(null);
    setInfo(null);

    if (mode === 'setup_first') {
      setFirstDraft(entered);
      setEntered([]);
      setMode('setup_confirm');
      setInfo('Re-enter the exact same 4-symbol sequence to confirm.');
      return;
    }

    if (mode === 'setup_confirm') {
      setIsBusy(true);
      try {
        const res = await symbolAuthService.setInitialSequence(userId, firstDraft, entered);
        setStatus(res.status);
        setFirstDraft([]);
        setEntered([]);
        if (!res.ok) {
          setError(res.error ?? 'Could not save symbol sequence.');
          setMode('setup_first');
          return;
        }
        setMode('verify');
        setInfo(
          'Private symbol sequence saved as a salted hash (never shown again). Enter it now to authorize this payment.',
        );
      } finally {
        setIsBusy(false);
      }
      return;
    }

    if (mode === 'change_current') {
      setIsBusy(true);
      try {
        const check = await symbolAuthService.verifySequence(userId, entered);
        setStatus(check.status);
        if (!check.verified) {
          setEntered([]);
          setError(check.message);
          return;
        }
        setCurrentDraft(entered);
        setEntered([]);
        setMode('change_new');
        setInfo('Current sequence verified. Choose your new 4-symbol sequence.');
      } finally {
        setIsBusy(false);
      }
      return;
    }

    if (mode === 'change_new') {
      setFirstDraft(entered);
      setEntered([]);
      setMode('change_confirm');
      setInfo('Confirm your new 4-symbol sequence in the same order.');
      return;
    }

    if (mode === 'change_confirm') {
      setIsBusy(true);
      try {
        const res = await symbolAuthService.changeSequence(
          userId,
          currentDraft,
          firstDraft,
          entered,
        );
        setStatus(res.status);
        setCurrentDraft([]);
        setFirstDraft([]);
        setEntered([]);
        if (!res.ok) {
          setError(res.error ?? 'Could not update symbol sequence.');
          setMode('verify');
          return;
        }
        setMode('verify');
        setInfo('Symbol sequence updated. Enter your new sequence to verify.');
      } finally {
        setIsBusy(false);
      }
      return;
    }

    // Verify mode
    setIsBusy(true);
    try {
      const result = await symbolAuthService.verifySequence(userId, entered);
      setStatus(result.status);
      setEntered([]);

      if (!result.verified) {
        setError(result.message);
        onAuthFailure?.(result.message);
        return;
      }

      setInfo(result.message);
      onVerified();
    } finally {
      setIsBusy(false);
    }
  };

  if (isVerified) {
    return (
      <div className="rounded-2xl bg-[#F0FDF4] border border-[#15803D]/25 px-4 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 className="w-5 h-5 text-[#15803D] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#14532D]">
              Private symbol sequence verified
            </p>
            <p className="text-xs text-[#14532D]/80">
              Simulated local verification complete for this payment intent.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const modeTitle: Record<Mode, string> = {
    setup_first: 'Set your private 4-symbol sequence',
    setup_confirm: 'Confirm your 4-symbol sequence',
    verify: 'Enter your private 4-symbol sequence',
    change_current: 'Enter current symbol sequence',
    change_new: 'Choose a new 4-symbol sequence',
    change_confirm: 'Confirm new 4-symbol sequence',
  };

  const buttonLabel: Record<Mode, string> = {
    setup_first: 'Continue',
    setup_confirm: 'Save Symbol Sequence',
    verify: 'Verify Symbol Sequence',
    change_current: 'Verify Current Sequence',
    change_new: 'Continue',
    change_confirm: 'Update Symbol Sequence',
  };

  return (
    <div className="rounded-2xl bg-[#F3E4C6]/65 border border-[#102342]/14 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-sm font-bold text-[#102342]">{modeTitle[mode]}</p>
          <p className="text-xs text-[#102342]/70">
            Simulated local verification (Stage 4 development mode — not production security).
          </p>
        </div>

        {status.isConfigured && mode === 'verify' && (
          <button
            type="button"
            disabled={isLocked || isBusy}
            onClick={() => {
              setError(null);
              setInfo(null);
              setEntered([]);
              setMode('change_current');
            }}
            className="min-h-[38px] px-2.5 rounded-lg text-xs font-semibold text-[#102342] hover:bg-[#102342]/8 inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Change sequence</span>
          </button>
        )}

        {(mode === 'change_current' || mode === 'change_new' || mode === 'change_confirm') && (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setInfo(null);
              setEntered([]);
              setCurrentDraft([]);
              setFirstDraft([]);
              setMode('verify');
            }}
            className="min-h-[38px] px-2.5 rounded-lg text-xs font-semibold text-[#102342] hover:bg-[#102342]/8 cursor-pointer"
          >
            Cancel change
          </button>
        )}
      </div>

      {isLocked && (
        <FeedbackBanner tone="error" title="Temporarily locked">
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Too many failed attempts. Try again in {status.remainingLockSeconds}s.
          </span>
        </FeedbackBanner>
      )}

      {!isLocked && error && <FeedbackBanner tone="error">{error}</FeedbackBanner>}
      {info && <FeedbackBanner tone="info">{info}</FeedbackBanner>}

      {/* 4-slot Masked Progress Indicator */}
      <div className="flex items-center justify-between gap-2">
        <div
          className="flex items-center gap-2"
          aria-label={`${entered.length} of ${SEQ_LEN} symbols entered`}
        >
          {Array.from({ length: SEQ_LEN }, (_, idx) => {
            const filled = idx < entered.length;
            return (
              <span
                key={idx}
                className={`w-11 h-11 rounded-xl border flex items-center justify-center text-lg font-bold transition-colors ${
                  filled
                    ? 'bg-[#102342] border-[#102342] text-[#FFB020]'
                    : 'bg-[#FAF3E3] border-[#102342]/20 text-[#102342]/30'
                }`}
              >
                {filled ? '•' : idx + 1}
              </span>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleBackspace}
            disabled={entered.length === 0 || isBusy || isLocked}
            aria-label="Remove last symbol"
            className="min-h-[42px] min-w-[42px] rounded-xl border border-[#102342]/18 bg-[#FAF3E3] hover:bg-[#102342]/8 disabled:opacity-45 flex items-center justify-center text-[#102342] cursor-pointer"
          >
            <Delete className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={entered.length === 0 || isBusy || isLocked}
            className="min-h-[42px] px-2.5 rounded-xl border border-[#102342]/18 bg-[#FAF3E3] hover:bg-[#102342]/8 disabled:opacity-45 text-xs font-semibold text-[#102342] cursor-pointer"
          >
            Clear
          </button>
        </div>
      </div>

      {/* Curated 12-Symbol Touch Pad */}
      <div
        role="group"
        aria-label="Symbol keypad"
        className="grid grid-cols-4 gap-2"
      >
        {SYMBOL_PALETTE.map((sym) => (
          <button
            key={sym.id}
            type="button"
            disabled={isBusy || isLocked || entered.length >= SEQ_LEN}
            onClick={() => handleSymbolTap(sym.id)}
            aria-label={sym.label}
            title={sym.label}
            className="min-h-[48px] rounded-xl bg-[#FAF3E3] hover:bg-[#FFF9EB] active:scale-[0.95] disabled:opacity-50 border border-[#102342]/15 hover:border-[#FFB020] text-2xl flex items-center justify-center transition-all cursor-pointer"
          >
            <span aria-hidden="true">{sym.glyph}</span>
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={handlePrimaryAction}
        disabled={isBusy || isLocked || entered.length !== SEQ_LEN}
        className="w-full min-h-[48px] px-5 rounded-xl bg-[#102342] hover:bg-[#1B345E] disabled:opacity-55 disabled:cursor-not-allowed text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
      >
        {isBusy ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span>Checking sequence…</span>
          </>
        ) : (
          <span>{buttonLabel[mode]}</span>
        )}
      </button>
    </div>
  );
}
