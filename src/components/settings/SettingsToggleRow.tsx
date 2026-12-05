import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { useSettings } from '../../context/SettingsContext';

interface SettingsSubHeaderProps {
  title: string;
  subtitle: string;
  kicker?: string;
  onBack: () => void;
  backLabel?: string;
}

export function SettingsSubHeader({
  title,
  subtitle,
  kicker,
  onBack,
  backLabel,
}: SettingsSubHeaderProps) {
  const { t } = useSettings();
  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={onBack}
        className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{backLabel ?? t('nav.backToSettings')}</span>
      </button>

      <div className="space-y-1">
        {kicker && (
          <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
            {kicker}
          </p>
        )}
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#102342] dark:text-[#F3E4C6]">
          {title}
        </h1>
        <p className="text-sm text-[#102342]/75 dark:text-[#F3E4C6]/75 leading-relaxed">
          {subtitle}
        </p>
      </div>
    </div>
  );
}

interface SettingsToggleRowProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (nextValue: boolean) => void;
  disabled?: boolean;
  actionSlot?: React.ReactNode;
}

export function SettingsToggleRow({
  id,
  label,
  description,
  checked,
  onChange,
  disabled = false,
  actionSlot,
}: SettingsToggleRowProps) {
  const { t } = useSettings();
  return (
    <div className="py-4 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <label
          htmlFor={id}
          className="block text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] cursor-pointer"
        >
          {label}
        </label>
        <p className="text-xs text-[#102342]/72 dark:text-[#F3E4C6]/72 leading-relaxed">
          {description}
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-0.5">
          <span
            className={`text-xs font-semibold ${
              checked
                ? 'text-[#15803D] dark:text-[#4ADE80]'
                : 'text-[#102342]/55 dark:text-[#F3E4C6]/55'
            }`}
          >
            {checked ? t('common.enabled') : t('common.disabled')}
          </span>
          {actionSlot}
        </div>
      </div>

      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative shrink-0 mt-0.5 inline-flex items-center w-12 h-7 rounded-full transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB020] ${
          checked
            ? 'bg-[#FFB020]'
            : 'bg-[#102342]/20 dark:bg-[#F3E4C6]/25'
        }`}
      >
        <span className="sr-only">{label}</span>
        <span
          aria-hidden="true"
          className={`inline-block w-5 h-5 rounded-full bg-[#102342] dark:bg-[#0A1628] shadow-xs transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}
