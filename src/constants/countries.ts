import { CountryOption } from '../types/auth';

export const DEFAULT_COUNTRY_CODE = '+91';

export const SUPPORTED_COUNTRIES: CountryOption[] = [
  {
    iso: 'IN',
    name: 'India',
    dialCode: '+91',
    minDigits: 10,
    maxDigits: 10,
    pattern: /^[6-9]\d{9}$/,
    example: '9876543210',
    ruleDescription: 'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.',
  },
  {
    iso: 'US',
    name: 'United States',
    dialCode: '+1',
    minDigits: 10,
    maxDigits: 10,
    pattern: /^[2-9]\d{9}$/,
    example: '4155550198',
    ruleDescription: 'Enter a valid 10-digit US/Canada mobile number.',
  },
  {
    iso: 'GB',
    name: 'United Kingdom',
    dialCode: '+44',
    minDigits: 10,
    maxDigits: 10,
    pattern: /^7\d{9}$/,
    example: '7700900123',
    ruleDescription: 'Enter a valid 10-digit UK mobile number starting with 7 (without leading 0).',
  },
  {
    iso: 'AE',
    name: 'United Arab Emirates',
    dialCode: '+971',
    minDigits: 9,
    maxDigits: 9,
    pattern: /^5\d{8}$/,
    example: '501234567',
    ruleDescription: 'Enter a valid 9-digit UAE mobile number starting with 5.',
  },
  {
    iso: 'SG',
    name: 'Singapore',
    dialCode: '+65',
    minDigits: 8,
    maxDigits: 8,
    pattern: /^[89]\d{7}$/,
    example: '91234567',
    ruleDescription: 'Enter a valid 8-digit Singapore mobile number starting with 8 or 9.',
  },
  {
    iso: 'AU',
    name: 'Australia',
    dialCode: '+61',
    minDigits: 9,
    maxDigits: 9,
    pattern: /^4\d{8}$/,
    example: '412345678',
    ruleDescription: 'Enter a valid 9-digit Australian mobile number starting with 4.',
  },
];

export function findCountryByDialCode(dialCode: string): CountryOption {
  return (
    SUPPORTED_COUNTRIES.find((country) => country.dialCode === dialCode) ??
    SUPPORTED_COUNTRIES[0]
  );
}
