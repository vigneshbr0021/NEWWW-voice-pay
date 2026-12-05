import React, { useEffect, useRef } from 'react';

interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  hasError?: boolean;
  autoFocus?: boolean;
  onComplete?: (code: string) => void;
}

const OTP_LENGTH = 6;

export function OtpInput({
  value,
  onChange,
  disabled = false,
  hasError = false,
  autoFocus = true,
  onComplete,
}: OtpInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: OTP_LENGTH }, (_, idx) => value[idx] ?? '');

  useEffect(() => {
    if (autoFocus && !disabled) {
      inputRefs.current[0]?.focus();
    }
  }, [autoFocus, disabled]);

  const focusIndex = (index: number) => {
    const clamped = Math.max(0, Math.min(OTP_LENGTH - 1, index));
    inputRefs.current[clamped]?.focus();
    inputRefs.current[clamped]?.select();
  };

  const commitDigits = (nextDigits: string[], nextFocusIndex?: number) => {
    const joined = nextDigits.join('').slice(0, OTP_LENGTH);
    onChange(joined);
    if (typeof nextFocusIndex === 'number') {
      focusIndex(nextFocusIndex);
    }
    if (joined.length === OTP_LENGTH && /^\d{6}$/.test(joined) && onComplete) {
      onComplete(joined);
    }
  };

  const handleChange = (index: number, raw: string) => {
    const numericOnly = raw.replace(/\D/g, '');
    if (!numericOnly) {
      const next = [...digits];
      next[index] = '';
      commitDigits(next);
      return;
    }

    // Handle multi-character input (autofill or mobile SMS paste)
    if (numericOnly.length > 1) {
      const next = Array.from({ length: OTP_LENGTH }, (_, i) => digits[i] ?? '');
      for (let offset = 0; offset < numericOnly.length && index + offset < OTP_LENGTH; offset += 1) {
        next[index + offset] = numericOnly[offset];
      }
      const targetFocus = Math.min(index + numericOnly.length, OTP_LENGTH - 1);
      commitDigits(next, targetFocus);
      return;
    }

    const next = [...digits];
    next[index] = numericOnly[0];
    commitDigits(next, index < OTP_LENGTH - 1 ? index + 1 : index);
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (digits[index]) {
        const next = [...digits];
        next[index] = '';
        commitDigits(next, index);
      } else if (index > 0) {
        const next = [...digits];
        next[index - 1] = '';
        commitDigits(next, index - 1);
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      focusIndex(index - 1);
    } else if (e.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      e.preventDefault();
      focusIndex(index + 1);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      const next = [...digits];
      next[index] = '';
      commitDigits(next, index);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH);
    if (!pasted) return;
    const next = Array.from({ length: OTP_LENGTH }, (_, i) => pasted[i] ?? '');
    const targetFocus = Math.min(pasted.length, OTP_LENGTH - 1);
    commitDigits(next, targetFocus);
  };

  return (
    <div
      role="group"
      aria-label="Six-digit verification code"
      className="flex items-center justify-between gap-2 sm:gap-3"
    >
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            inputRefs.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={6}
          disabled={disabled}
          value={digit}
          aria-label={`Digit ${index + 1} of ${OTP_LENGTH}`}
          aria-invalid={hasError}
          onChange={(e) => handleChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          onFocus={(e) => e.currentTarget.select()}
          className={`w-11 h-13 sm:w-14 sm:h-15 rounded-xl text-center text-xl sm:text-2xl font-semibold tabular-nums bg-[#FAF3E3] text-[#102342] border transition-all disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#FFB020] ${
            hasError
              ? 'border-[#B42318]'
              : digit
                ? 'border-[#102342] bg-[#FFFBF2]'
                : 'border-[#102342]/20 hover:border-[#102342]/40 focus:border-[#102342]'
          }`}
          style={{ fontFamily: 'var(--font-mono)' }}
        />
      ))}
    </div>
  );
}
