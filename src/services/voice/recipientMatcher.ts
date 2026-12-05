import { DevContact, RecipientMatchResult } from '../../types/voice';
import { maskMobileNumber, sanitizeMobileDigits } from '../../utils/validation';

/**
 * STAGE 3 DEVELOPMENT-ONLY CONTACT DATASET
 * ----------------------------------------
 * These contacts are development examples used for recipient matching and
 * disambiguation testing until the Contacts feature and Python FastAPI backend
 * are connected in a later stage. They are NOT real registered VoicePay users.
 */
function createDevContact(
  id: string,
  fullName: string,
  mobileNumber: string,
  countryCode = '+91',
): DevContact {
  return {
    id,
    fullName,
    countryCode,
    mobileNumber,
    maskedMobile: maskMobileNumber(countryCode, mobileNumber),
    isDevelopmentContact: true,
  };
}

export const DEVELOPMENT_CONTACTS: readonly DevContact[] = [
  createDevContact('dev_contact_rahul_kumar', 'Rahul Kumar', '9876543210'),
  createDevContact('dev_contact_rahul_sharma', 'Rahul Sharma', '9876501234'),
  createDevContact('dev_contact_priya_nair', 'Priya Nair', '9876512345'),
  createDevContact('dev_contact_amit_kumar', 'Amit Kumar', '9876523456'),
  createDevContact('dev_contact_sneha_rao', 'Sneha Rao', '9876534567'),
];

function normalizeMobileForMatch(raw: string): string {
  const digits = sanitizeMobileDigits(raw);
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  return digits;
}

export function matchRecipient(
  nameQuery: string | null,
  mobileQuery: string | null,
  contacts: readonly DevContact[] = DEVELOPMENT_CONTACTS,
): RecipientMatchResult {
  // 1. Exact mobile-number matching first when a mobile number is provided
  if (mobileQuery) {
    const normalizedMobile = normalizeMobileForMatch(mobileQuery);
    const mobileMatches = contacts.filter(
      (contact) => contact.mobileNumber === normalizedMobile,
    );
    if (mobileMatches.length === 1) {
      return {
        status: 'unique',
        matches: mobileMatches,
        query: mobileQuery,
      };
    }
    return {
      status: 'none',
      matches: [],
      query: mobileQuery,
    };
  }

  const trimmed = nameQuery?.trim() ?? '';
  if (!trimmed) {
    return {
      status: 'missing',
      matches: [],
      query: null,
    };
  }

  // Check if the nameQuery itself is actually a mobile number
  const digitsOnly = normalizeMobileForMatch(trimmed);
  if (digitsOnly.length === 10 && /^[6-9]\d{9}$/.test(digitsOnly)) {
    const mobileMatches = contacts.filter(
      (contact) => contact.mobileNumber === digitsOnly,
    );
    return {
      status: mobileMatches.length === 1 ? 'unique' : 'none',
      matches: mobileMatches,
      query: trimmed,
    };
  }

  const normalizedQuery = trimmed.toLowerCase().replace(/\s+/g, ' ');

  // 2. Exact full-name match (case-insensitive)
  const exactFullMatches = contacts.filter(
    (contact) => contact.fullName.toLowerCase() === normalizedQuery,
  );
  if (exactFullMatches.length === 1) {
    return {
      status: 'unique',
      matches: exactFullMatches,
      query: trimmed,
    };
  }

  // 3. Partial / token match (case-insensitive) — never auto-selects when multiple match
  const queryTokens = normalizedQuery.split(' ').filter(Boolean);
  const partialMatches = contacts.filter((contact) => {
    const fullLower = contact.fullName.toLowerCase();
    if (fullLower.includes(normalizedQuery)) {
      return true;
    }
    const nameTokens = fullLower.split(' ');
    return queryTokens.every((qToken) =>
      nameTokens.some((nToken) => nToken.startsWith(qToken)),
    );
  });

  if (partialMatches.length === 1) {
    return {
      status: 'unique',
      matches: partialMatches,
      query: trimmed,
    };
  }

  if (partialMatches.length > 1) {
    return {
      status: 'multiple',
      matches: partialMatches,
      query: trimmed,
    };
  }

  return {
    status: 'none',
    matches: [],
    query: trimmed,
  };
}

/**
 * Resolves a follow-up answer when multiple matching contacts were presented.
 * Supports full/partial name, last 4 digits, or ordinal ("first", "second", "1", "2").
 */
export function resolveDisambiguationReply(
  replyText: string,
  candidates: readonly DevContact[],
): DevContact | null {
  const cleaned = replyText.trim().toLowerCase();
  if (!cleaned || candidates.length === 0) return null;

  // Ordinal selection ("1", "first", "the first one", "2", "second")
  if (/^(?:1|first|the first|first one|option 1)$/.test(cleaned) && candidates[0]) {
    return candidates[0];
  }
  if (/^(?:2|second|the second|second one|option 2)$/.test(cleaned) && candidates[1]) {
    return candidates[1];
  }
  if (/^(?:3|third|the third|third one|option 3)$/.test(cleaned) && candidates[2]) {
    return candidates[2];
  }

  // Last 4 digits or full mobile match
  const digits = sanitizeMobileDigits(cleaned);
  if (digits.length === 4) {
    const last4Matches = candidates.filter((c) => c.mobileNumber.endsWith(digits));
    if (last4Matches.length === 1) return last4Matches[0];
  }

  // Re-run standard recipient match strictly within the candidate list
  const result = matchRecipient(replyText, digits.length >= 10 ? digits : null, candidates);
  if (result.status === 'unique') {
    return result.matches[0];
  }

  return null;
}
