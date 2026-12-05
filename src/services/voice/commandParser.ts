import { CommandIntentType, ParsedCommand } from '../../types/voice';
import {
  normalizeLocalizedDigits,
  parseIndianRupeeAmount,
} from './indianAmountParser';

/**
 * Replaceable Command Parser Interface
 * ------------------------------------
 * Stage 3 uses deterministic rule-based parsing and Indian currency word
 * conversion. Later stages can swap this implementation with a Python FastAPI
 * NLP endpoint behind the same contract.
 */
export interface ICommandParser {
  readonly parserName: string;
  parseCommand(rawText: string): ParsedCommand;
}

const CANCEL_PATTERNS: RegExp[] = [
  /^(?:cancel|stop|never\s*mind|no|abort|forget\s+it|quit|exit|clear)(?:\s+(?:it|this|that|payment|command|please))?[.!?]*$/i,
  /^(?:रद्द(?:\s*करें)?|रुको|नहीं|छोड़ो)[.!?]*$/i,
  /^(?:ರದ್ದು(?:ಮಾಡಿ)?|ನಿಲ್ಲಿಸಿ|ಬೇಡ)[.!?]*$/i,
];

const BALANCE_PATTERNS: RegExp[] = [
  /\b(?:check|show|what(?:'s| is)|tell(?:\s+me)?|view|get)\b.*\b(?:balance|wallet)\b/i,
  /\b(?:my|wallet|account)\s+balance\b/i,
  /\bhow\s+much\s+(?:money|balance)\b/i,
  /(?:बैलेंस|ಬ್ಯಾಲೆನ್ಸ್)/i,
];

const HISTORY_PATTERNS: RegExp[] = [
  /\b(?:show|view|check|see|open|list)\b.*\b(?:history|transactions?|past\s+payments?|recent\s+payments?|statement)\b/i,
  /\b(?:transaction|payment)\s+history\b/i,
  /\b(?:recent|my|past)\s+transactions?\b/i,
  /(?:लेनदेन|इतिहास|ವಹಿವಾಟು|ಇತಿಹಾಸ)/i,
];

const SEND_MONEY_VERB_REGEX =
  /\b(?:pay|send|transfer|give|remit|send\s+money|make\s+(?:a\s+)?payment|payment)\b|(?:भुगतान|भेज(?:ो|ें|ना)|ट्रांसफर|ಪಾವತಿಸಿ|ಕಳುಹಿಸಿ)/i;

const GENERIC_NON_RECIPIENT_WORDS = new Set([
  'money',
  'payment',
  'cash',
  'funds',
  'rupee',
  'rupees',
  'rs',
  'inr',
  'bucks',
  'lakh',
  'lakhs',
  'lac',
  'lacs',
  'crore',
  'crores',
  'thousand',
  'hundred',
  'please',
  'now',
  'quickly',
  'wallet',
  'account',
  'voicepay',
  'to',
  'for',
  'from',
  'a',
  'the',
]);

function extractMobileNumber(text: string): string | null {
  const normalized = normalizeLocalizedDigits(text);
  const match = normalized.match(/(?:\+91[\s-]*)?\b([6-9]\d{9})\b/);
  return match ? match[1] : null;
}

function cleanRecipientCandidate(raw: string): string | null {
  const cleaned = raw
    .replace(/[.!?,;:'"`]+/g, ' ')
    .replace(/\b(?:please|now|immediately|quickly|right\s+now|via\s+voicepay|using\s+voicepay)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;

  const tokens = cleaned.split(' ').filter(Boolean);
  const meaningful = tokens.filter(
    (token) => !GENERIC_NON_RECIPIENT_WORDS.has(token.toLowerCase()),
  );

  if (meaningful.length === 0) return null;
  return meaningful.join(' ');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractRecipientFromPaymentCommand(
  normalizedText: string,
  amountExpression: string | null,
): { recipientQuery: string | null; recipientMobileQuery: string | null } {
  const mobile = extractMobileNumber(normalizedText);
  if (mobile) {
    return { recipientQuery: null, recipientMobileQuery: mobile };
  }

  // Remove trailing punctuation for cleaner extraction
  let working = normalizedText.replace(/[.!?]+$/g, '').trim();

  // Pattern A: explicit preposition "to <Recipient>" (e.g., "Pay 500 rupees to Rahul")
  const toMatch = working.match(
    /\bto\s+([a-zA-Z\u0900-\u097F\u0C80-\u0CFF][a-zA-Z\u0900-\u097F\u0C80-\u0CFF\s'.-]{0,40})$/i,
  );
  if (toMatch?.[1]) {
    let candidate = toMatch[1];
    if (amountExpression) {
      candidate = candidate.replace(new RegExp(escapeRegExp(amountExpression), 'i'), ' ');
    }
    const cleaned = cleanRecipientCandidate(candidate);
    if (cleaned) {
      return { recipientQuery: cleaned, recipientMobileQuery: null };
    }
  }

  // Pattern B: "Pay Rahul 500" / "Pay Rahul" / "Send Priya 250 rupees"
  if (amountExpression) {
    working = working.replace(new RegExp(escapeRegExp(amountExpression), 'i'), ' ');
  }

  // Strip leading payment verbs and filler words
  working = working
    .replace(
      /^(?:please\s+)?(?:i\s+want\s+to\s+|can\s+you\s+)?(?:pay|send|transfer|give|remit|make\s+(?:a\s+)?payment)\b/i,
      ' ',
    )
    .replace(/\b(?:to|for|money|rupees?|rs\.?|inr|₹)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip leftover malformed numeric chunks so invalid amounts don't become recipient names
  working = working.replace(/-?\d[\d.,]*/g, ' ').replace(/\s+/g, ' ').trim();

  const cleaned = cleanRecipientCandidate(working);
  return {
    recipientQuery: cleaned,
    recipientMobileQuery: null,
  };
}

export function extractStandaloneRecipient(rawText: string): {
  recipientQuery: string | null;
  recipientMobileQuery: string | null;
} {
  const normalized = normalizeLocalizedDigits(rawText).trim();
  const mobile = extractMobileNumber(normalized);
  if (mobile) {
    return { recipientQuery: null, recipientMobileQuery: mobile };
  }

  const stripped = normalized
    .replace(/^(?:to|send\s+to|pay\s+to|pay|send|transfer\s+to|it(?:'s| is)|for)\s+/i, '')
    .trim();

  return {
    recipientQuery: cleanRecipientCandidate(stripped),
    recipientMobileQuery: null,
  };
}

export class RuleBasedCommandParser implements ICommandParser {
  readonly parserName = 'Stage 3 Rule-Based VoicePay Parser (FastAPI NLP-ready)';

  parseCommand(rawText: string): ParsedCommand {
    const originalCommand = rawText.trim();
    const normalized = normalizeLocalizedDigits(originalCommand);

    if (!originalCommand) {
      return {
        intent: 'UNKNOWN',
        amount: null,
        amountExpression: null,
        amountError: null,
        currency: 'INR',
        recipientQuery: null,
        recipientMobileQuery: null,
        originalCommand,
        missingFields: [],
        confidence: 0,
        needsClarification: false,
      };
    }

    // 1. Cancel intent
    if (CANCEL_PATTERNS.some((pattern) => pattern.test(normalized))) {
      return {
        intent: 'CANCEL',
        amount: null,
        amountExpression: null,
        amountError: null,
        currency: 'INR',
        recipientQuery: null,
        recipientMobileQuery: null,
        originalCommand,
        missingFields: [],
        confidence: 0.96,
        needsClarification: false,
      };
    }

    // 2. Balance inquiry intent
    if (BALANCE_PATTERNS.some((pattern) => pattern.test(normalized))) {
      return {
        intent: 'CHECK_BALANCE',
        amount: null,
        amountExpression: null,
        amountError: null,
        currency: 'INR',
        recipientQuery: null,
        recipientMobileQuery: null,
        originalCommand,
        missingFields: [],
        confidence: 0.93,
        needsClarification: false,
      };
    }

    // 3. Transaction history intent
    if (HISTORY_PATTERNS.some((pattern) => pattern.test(normalized))) {
      return {
        intent: 'SHOW_HISTORY',
        amount: null,
        amountExpression: null,
        amountError: null,
        currency: 'INR',
        recipientQuery: null,
        recipientMobileQuery: null,
        originalCommand,
        missingFields: [],
        confidence: 0.93,
        needsClarification: false,
      };
    }

    // 4. Send money intent
    const hasSendVerb = SEND_MONEY_VERB_REGEX.test(normalized);
    const amountResult = parseIndianRupeeAmount(normalized);
    const hasExplicitCurrencyOrSendVerb =
      hasSendVerb ||
      /[₹]|\b(?:rupees?|rs\.?|inr|lakh|lakhs|crore|crores)\b/i.test(normalized);

    if (hasSendVerb || (hasExplicitCurrencyOrSendVerb && amountResult.status !== 'missing')) {
      const { recipientQuery, recipientMobileQuery } = extractRecipientFromPaymentCommand(
        normalized,
        amountResult.rawExpression,
      );

      const missingFields: Array<'amount' | 'recipient'> = [];
      if (amountResult.status !== 'valid') {
        missingFields.push('amount');
      }
      if (!recipientQuery && !recipientMobileQuery) {
        missingFields.push('recipient');
      }

      const hasValidAmount = amountResult.status === 'valid';
      const hasRecipient = Boolean(recipientQuery || recipientMobileQuery);
      const confidence =
        hasSendVerb && hasValidAmount && hasRecipient
          ? 0.94
          : hasSendVerb && (hasValidAmount || hasRecipient)
            ? 0.8
            : hasSendVerb
              ? 0.72
              : 0.68;

      return {
        intent: 'SEND_MONEY',
        amount: amountResult.value,
        amountExpression: amountResult.rawExpression,
        amountError: amountResult.status === 'invalid' ? amountResult.error : null,
        currency: 'INR',
        recipientQuery,
        recipientMobileQuery,
        originalCommand,
        missingFields,
        confidence,
        needsClarification: missingFields.length > 0 || amountResult.status === 'invalid',
      };
    }

    // 5. Unknown intent
    const intent: CommandIntentType = 'UNKNOWN';
    return {
      intent,
      amount: null,
      amountExpression: null,
      amountError: null,
      currency: 'INR',
      recipientQuery: null,
      recipientMobileQuery: null,
      originalCommand,
      missingFields: [],
      confidence: 0.25,
      needsClarification: false,
    };
  }
}

export const commandParser: ICommandParser = new RuleBasedCommandParser();
