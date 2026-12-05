import React, { useState } from 'react';
import { Check, Circle, Eye, EyeOff } from 'lucide-react';
import { evaluatePasswordStrength } from '../utils/validation';

interface PasswordInputProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  autoComplete?: string;
  error?: string;
  disabled?: boolean;
  showStrengthChecklist?: boolean;
}

export function PasswordInput({
  id,
  label,
  value,
  onChange,
  onBlur,
  placeholder = 'Enter your password',
  autoComplete = 'current-password',
  error,
  disabled = false,
  showStrengthChecklist = false,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const errorId = `${id}-error`;

  const strength = showStrengthChecklist ? evaluatePasswordStrength(value) : null;

  const strengthColor =
    !strength || value.length === 0
      ? 'bg-[#102342]/12'
      : strength.label === 'Strong'
        ? 'bg-[#15803D]'
        : strength.label === 'Fair'
          ? 'bg-[#D97706]'
          : 'bg-[#B42318]';

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-[#102342]">
        {label}
      </label>

      <div className="relative">
        <input
          id={id}
          name={id}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className={`w-full min-h-[48px] pl-4 pr-12 rounded-xl bg-[#FAF3E3] text-[#102342] placeholder:text-[#102342]/40 text-[15px] border transition-colors disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#FFB020] ${
            error
              ? 'border-[#B42318]'
              : 'border-[#102342]/18 hover:border-[#102342]/35 focus:border-[#102342]'
          }`}
        />

        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          disabled={disabled}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#102342]/65 hover:text-[#102342] hover:bg-[#102342]/6 transition-colors cursor-pointer disabled:opacity-50"
        >
          {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>

      {error && (
        <p id={errorId} role="alert" className="text-xs font-medium text-[#B42318] leading-snug">
          {error}
        </p>
      )}

      {showStrengthChecklist && strength && value.length > 0 && (
        <div className="pt-1.5 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex-1 grid grid-cols-5 gap-1.5" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((segment) => (
                <span
                  key={segment}
                  className={`h-1.5 rounded-full transition-colors ${
                    strength.score >= segment ? strengthColor : 'bg-[#102342]/12'
                  }`}
                />
              ))}
            </div>
            <span className="text-xs font-semibold text-[#102342] tabular-nums whitespace-nowrap">
              {strength.label}
            </span>
          </div>

          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs text-[#102342]/75">
            <RuleItem met={strength.criteria.minLength} label="At least 8 characters" />
            <RuleItem met={strength.criteria.hasUppercase} label="One uppercase letter" />
            <RuleItem met={strength.criteria.hasLowercase} label="One lowercase letter" />
            <RuleItem met={strength.criteria.hasNumber} label="One number (0–9)" />
            <RuleItem met={strength.criteria.hasSpecial} label="One special character" />
          </ul>
        </div>
      )}
    </div>
  );
}

function RuleItem({ met, label }: { met: boolean; label: string }) {
  return (
    <li className={`flex items-center gap-1.5 ${met ? 'text-[#15803D] font-medium' : ''}`}>
      {met ? (
        <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <Circle className="w-3 h-3 shrink-0 opacity-40" aria-hidden="true" />
      )}
      <span>{label}</span>
    </li>
  );
}
