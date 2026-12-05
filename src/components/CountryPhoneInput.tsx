import React from 'react';
import { ChevronDown } from 'lucide-react';
import { SUPPORTED_COUNTRIES, findCountryByDialCode } from '../constants/countries';
import { sanitizeMobileDigits } from '../utils/validation';

interface CountryPhoneInputProps {
  id: string;
  label?: string;
  countryCode: string;
  mobileNumber: string;
  onCountryCodeChange: (dialCode: string) => void;
  onMobileNumberChange: (digits: string) => void;
  onBlur?: () => void;
  error?: string;
  disabled?: boolean;
  autoFocus?: boolean;
}

export function CountryPhoneInput({
  id,
  label = 'Mobile number',
  countryCode,
  mobileNumber,
  onCountryCodeChange,
  onMobileNumberChange,
  onBlur,
  error,
  disabled = false,
  autoFocus = false,
}: CountryPhoneInputProps) {
  const selectedCountry = findCountryByDialCode(countryCode);
  const errorId = `${id}-error`;

  const handleNumberInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const clean = sanitizeMobileDigits(e.target.value).slice(0, selectedCountry.maxDigits);
    onMobileNumberChange(clean);
  };

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className="block text-sm font-medium text-[#102342]"
      >
        {label}
      </label>

      <div className="flex items-stretch gap-2">
        {/* Country / ISD Selector */}
        <div className="relative shrink-0">
          <select
            aria-label="Country dialing code"
            value={countryCode}
            onChange={(e) => onCountryCodeChange(e.target.value)}
            disabled={disabled}
            className={`appearance-none min-h-[48px] pl-3.5 pr-8 rounded-xl bg-[#FAF3E3] text-[#102342] text-sm font-semibold tabular-nums border transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#FFB020] ${
              error
                ? 'border-[#B42318]'
                : 'border-[#102342]/18 hover:border-[#102342]/35 focus:border-[#102342]'
            }`}
          >
            {SUPPORTED_COUNTRIES.map((country) => (
              <option key={country.iso} value={country.dialCode}>
                {country.iso} ({country.dialCode})
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none w-4 h-4 text-[#102342]/65 absolute right-2.5 top-1/2 -translate-y-1/2"
          />
        </div>

        {/* Mobile Number Input */}
        <input
          id={id}
          name={id}
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          autoFocus={autoFocus}
          disabled={disabled}
          value={mobileNumber}
          onChange={handleNumberInput}
          onBlur={onBlur}
          placeholder={selectedCountry.example}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className={`flex-1 min-w-0 min-h-[48px] px-4 rounded-xl bg-[#FAF3E3] text-[#102342] placeholder:text-[#102342]/40 text-[15px] font-medium tabular-nums border transition-colors disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#FFB020] ${
            error
              ? 'border-[#B42318]'
              : 'border-[#102342]/18 hover:border-[#102342]/35 focus:border-[#102342]'
          }`}
        />
      </div>

      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-[#B42318] leading-snug">
          {error}
        </p>
      ) : (
        <p className="text-xs text-[#102342]/60">
          {selectedCountry.name} ({selectedCountry.dialCode}) · {selectedCountry.minDigits} digits
        </p>
      )}
    </div>
  );
}
