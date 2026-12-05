import { AmountParseResult } from '../../types/voice';

/**
 * Maximum single-command INR amount accepted by Stage 3 command parsing:
 * ₹1,00,00,000 (1 crore rupees) inclusive.
 */
export const MAX_PAYMENT_AMOUNT_INR = 10_000_000;

const DEVANAGARI_DIGITS = '०१२३४५६७८९';
const KANNADA_DIGITS = '೦೧೨೩೪೫೬೭೮೯';

const UNIT_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS_WORDS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const MULTIPLIER_WORDS: Record<string, number> = {
  hundred: 100,
  thousand: 1_000,
  k: 1_000,
  lakh: 100_000,
  lakhs: 100_000,
  lac: 100_000,
  lacs: 100_000,
  crore: 10_000_000,
  crores: 10_000_000,
  सौ: 100,
  हजार: 1_000,
  हज़ार: 1_000,
  लाख: 100_000,
  करोड़: 10_000_000,
  ನೂರು: 100,
  ಸಾವಿರ: 1_000,
  ಲಕ್ಷ: 100_000,
  ಕೋಟಿ: 10_000_000,
};

const NUMBER_WORD_TOKEN_SET = new Set<string>([
  ...Object.keys(UNIT_WORDS),
  ...Object.keys(TENS_WORDS),
  ...Object.keys(MULTIPLIER_WORDS),
  'and',
  'point',
  'a',
]);

const CURRENCY_SUFFIX_REGEX =
  /^(?:rupees?|rs\.?|inr|bucks|रुपये|रुपए|रूपये|ರೂಪಾಯಿ(?:ಗಳು)?)$/i;

export function normalizeLocalizedDigits(input: string): string {
  let result = '';
  for (const ch of input) {
    const devIdx = DEVANAGARI_DIGITS.indexOf(ch);
    if (devIdx !== -1) {
      result += String(devIdx);
      continue;
    }
    const kanIdx = KANNADA_DIGITS.indexOf(ch);
    if (kanIdx !== -1) {
      result += String(kanIdx);
      continue;
    }
    result += ch;
  }
  return result;
}

export function formatInrAmount(amount: number): string {
  const hasFraction = !Number.isInteger(amount);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(amount);
  return `₹${formatted}`;
}

function validateNumericPrecisionAndRange(
  value: number,
  rawExpression: string,
): AmountParseResult {
  if (!Number.isFinite(value)) {
    return {
      status: 'invalid',
      value: null,
      rawExpression,
      error: `Could not understand the amount "${rawExpression}". Please state a clear INR amount.`,
    };
  }

  if (value < 0) {
    return {
      status: 'invalid',
      value: null,
      rawExpression,
      error: 'Payment amount cannot be negative. Please provide an amount greater than ₹0.',
    };
  }

  if (value === 0) {
    return {
      status: 'invalid',
      value: null,
      rawExpression,
      error: 'Payment amount must be greater than ₹0.',
    };
  }

  // Never silently round sub-paise fractions (more than 2 decimal places)
  const scaled = value * 100;
  if (Math.abs(scaled - Math.round(scaled)) > 1e-6) {
    return {
      status: 'invalid',
      value: null,
      rawExpression,
      error: `Amount "${rawExpression}" has more than two decimal places. Please state an exact rupee/paise amount.`,
    };
  }

  // Exact value without silent rounding
  const exactValue = Math.round(scaled) / 100;

  if (exactValue > MAX_PAYMENT_AMOUNT_INR) {
    return {
      status: 'invalid',
      value: null,
      rawExpression,
      error: `Amount ${formatInrAmount(exactValue)} exceeds the maximum command limit of ${formatInrAmount(MAX_PAYMENT_AMOUNT_INR)}.`,
    };
  }

  return {
    status: 'valid',
    value: exactValue,
    rawExpression: rawExpression.trim(),
    error: null,
  };
}

function parseEnglishNumberWords(tokens: string[]): number | null {
  if (tokens.length === 0) return null;

  // Reject sequences that only contain filler words like "and" / "a" / "point"
  const meaningful = tokens.filter((t) => t !== 'and' && t !== 'a' && t !== 'point');
  if (meaningful.length === 0) return null;

  // Support "one point five lakh" style expressions
  const pointIndex = tokens.indexOf('point');
  if (pointIndex !== -1) {
    const beforeTokens = tokens.slice(0, pointIndex);
    const afterTokens = tokens.slice(pointIndex + 1);
    if (beforeTokens.length === 0 || afterTokens.length === 0) return null;

    // Split fractional digit words from any trailing multiplier (e.g., "lakh", "crore")
    const fracDigits: string[] = [];
    let trailingMultiplier = 1;
    let multiplierSeen = false;

    for (const tok of afterTokens) {
      if (!multiplierSeen && tok in UNIT_WORDS && UNIT_WORDS[tok] < 10) {
        fracDigits.push(String(UNIT_WORDS[tok]));
      } else if (tok in MULTIPLIER_WORDS && !multiplierSeen) {
        trailingMultiplier = MULTIPLIER_WORDS[tok];
        multiplierSeen = true;
      } else {
        return null;
      }
    }

    if (fracDigits.length === 0) return null;
    const integerPart = parseEnglishNumberWords(beforeTokens);
    if (integerPart === null) return null;

    const decimalNumber = Number(`${integerPart}.${fracDigits.join('')}`);
    if (!Number.isFinite(decimalNumber)) return null;
    return decimalNumber * trailingMultiplier;
  }

  let total = 0;
  let current = 0;
  let hasNumericToken = false;

  for (const token of tokens) {
    if (token === 'and') {
      continue;
    }

    if (token === 'a') {
      if (current === 0) {
        current = 1;
      }
      continue;
    }

    if (token in UNIT_WORDS) {
      current += UNIT_WORDS[token];
      hasNumericToken = true;
      continue;
    }

    if (token in TENS_WORDS) {
      current += TENS_WORDS[token];
      hasNumericToken = true;
      continue;
    }

    if (token in MULTIPLIER_WORDS) {
      const mult = MULTIPLIER_WORDS[token];
      if (mult === 100) {
        current = (current === 0 ? 1 : current) * 100;
      } else {
        total += (current === 0 ? 1 : current) * mult;
        current = 0;
      }
      hasNumericToken = true;
      continue;
    }

    return null;
  }

  if (!hasNumericToken) return null;
  return total + current;
}

/**
 * Strips 10-digit mobile numbers (with optional +91 prefix) so mobile targets
 * such as "Send 100 rupees to 9876543210" are not confused with INR amounts.
 */
function stripMobileNumbersForAmountScan(text: string): string {
  return text.replace(/(?:\+91[\s-]*)?\b[6-9]\d{9}\b/g, ' ');
}

export function parseIndianRupeeAmount(rawInput: string): AmountParseResult {
  const normalized = normalizeLocalizedDigits(rawInput).trim();
  if (!normalized) {
    return { status: 'missing', value: null, rawExpression: null, error: null };
  }

  const scanText = stripMobileNumbersForAmountScan(normalized);

  // 1. Detect malformed multi-decimal expressions explicitly (e.g., 500..25 or 1.2.3)
  const malformedDecimalMatch = scanText.match(
    /(?:₹|rs\.?|inr)?\s*-?\d+(?:\.\d*){2,}(?:\s*(?:lakh|lakhs|lac|lacs|crore|crores|thousand|hundred|rupees?|rs\.?|inr))?/i,
  );
  if (malformedDecimalMatch) {
    return {
      status: 'invalid',
      value: null,
      rawExpression: malformedDecimalMatch[0].trim(),
      error: `Invalid amount expression "${malformedDecimalMatch[0].trim()}". Please state a valid INR amount.`,
    };
  }

  // 2. Detect explicit negative word amounts ("minus 500", "negative 200")
  const negativeWordMatch = scanText.match(
    /\b(?:minus|negative)\s+(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?|[a-z]+(?:\s+[a-z]+){0,4})(?:\s*(?:rupees?|rs\.?|inr|lakh|lakhs|crore|crores))?/i,
  );
  if (negativeWordMatch) {
    return {
      status: 'invalid',
      value: null,
      rawExpression: negativeWordMatch[0].trim(),
      error: 'Payment amount cannot be negative. Please provide an amount greater than ₹0.',
    };
  }

  // 3. Numeric expressions (with optional ₹/Rs/INR prefix, commas, decimal, and Indian multiplier)
  const numericRegex =
    /(?:(?<prefix>₹|rs\.?|inr)\s*)?(?<sign>-)?(?<num>\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(?<dec>\d+))?(?:\s*(?<mult>crores?|lakhs?|lacs?|thousands?|hundreds?|करोड़|लाख|हज़ार|हजार|सौ|ಕೋಟಿ|ಲಕ್ಷ|ಸಾವಿರ|ನೂರು))?(?:\s*(?<suffix>rupees?|rs\.?|inr|bucks|रुपये|रुपए|रूपये|ರೂಪಾಯಿ(?:ಗಳು)?))?/gi;

  let bestNumericCandidate: {
    raw: string;
    value: number;
    hasDecimalTooLong: boolean;
    priority: number;
  } | null = null;

  for (const match of scanText.matchAll(numericRegex)) {
    const raw = match[0].trim();
    const groups = match.groups;
    if (!groups?.num) continue;

    // Ensure the numeric match isn't part of a word (e.g., "abc123")
    const startIdx = match.index ?? 0;
    const prevChar = startIdx > 0 ? scanText[startIdx - 1] : '';
    const endIdx = startIdx + match[0].length;
    const nextChar = endIdx < scanText.length ? scanText[endIdx] : '';
    if (/[a-zA-Z]/.test(prevChar) || /[a-zA-Z]/.test(nextChar)) {
      continue;
    }

    const cleanInt = groups.num.replace(/,/g, '');
    const decPart = groups.dec ?? '';
    const numStr = decPart ? `${cleanInt}.${decPart}` : cleanInt;
    const baseNum = Number(numStr);
    if (!Number.isFinite(baseNum)) continue;

    const sign = groups.sign === '-' ? -1 : 1;
    let multiplier = 1;
    if (groups.mult) {
      const mKey = groups.mult.toLowerCase();
      if (mKey.startsWith('crore') || mKey === 'करोड़' || mKey === 'ಕೋಟಿ') {
        multiplier = 10_000_000;
      } else if (mKey.startsWith('lakh') || mKey.startsWith('lac') || mKey === 'लाख' || mKey === 'ಲಕ್ಷ') {
        multiplier = 100_000;
      } else if (mKey.startsWith('thousand') || mKey === 'हजार' || mKey === 'हज़ार' || mKey === 'ಸಾವಿರ') {
        multiplier = 1_000;
      } else if (mKey.startsWith('hundred') || mKey === 'सौ' || mKey === 'ನೂರು') {
        multiplier = 100;
      }
    }

    const computed = sign * baseNum * multiplier;
    const hasCurrencyOrMult = Boolean(groups.prefix || groups.suffix || groups.mult);
    const priority = hasCurrencyOrMult ? 2 : 1;

    // Check unmultiplied decimals > 2 when no multiplier scales them into whole rupees
    const scaled = computed * 100;
    const hasDecimalTooLong = Math.abs(scaled - Math.round(scaled)) > 1e-6;

    if (!bestNumericCandidate || priority > bestNumericCandidate.priority) {
      bestNumericCandidate = {
        raw,
        value: computed,
        hasDecimalTooLong,
        priority,
      };
    }
  }

  if (bestNumericCandidate) {
    if (bestNumericCandidate.hasDecimalTooLong) {
      return {
        status: 'invalid',
        value: null,
        rawExpression: bestNumericCandidate.raw,
        error: `Amount "${bestNumericCandidate.raw}" has too many decimal places. Please provide an exact rupee/paise amount.`,
      };
    }
    return validateNumericPrecisionAndRange(
      bestNumericCandidate.value,
      bestNumericCandidate.raw,
    );
  }

  // 4. English number-word expressions ("five hundred rupees", "one thousand rupees", "two lakh rupees")
  const rawTokens = scanText
    .replace(/[₹.,!?]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let bestWordMatch: { tokens: string[]; rawExpression: string; value: number } | null = null;

  for (let i = 0; i < rawTokens.length; i += 1) {
    const lower = rawTokens[i].toLowerCase();
    if (!NUMBER_WORD_TOKEN_SET.has(lower) || lower === 'and' || lower === 'point') {
      continue;
    }

    let j = i;
    const collectedLower: string[] = [];
    const collectedOriginal: string[] = [];

    while (j < rawTokens.length && NUMBER_WORD_TOKEN_SET.has(rawTokens[j].toLowerCase())) {
      collectedLower.push(rawTokens[j].toLowerCase());
      collectedOriginal.push(rawTokens[j]);
      j += 1;
    }

    // Trim trailing filler words like "and" or "a"
    while (
      collectedLower.length > 0 &&
      (collectedLower[collectedLower.length - 1] === 'and' ||
        collectedLower[collectedLower.length - 1] === 'a' ||
        collectedLower[collectedLower.length - 1] === 'point')
    ) {
      collectedLower.pop();
      collectedOriginal.pop();
      j -= 1;
    }

    // Ignore lone "a" (e.g., "make a payment")
    if (collectedLower.length === 1 && collectedLower[0] === 'a') {
      continue;
    }

    const parsedValue = parseEnglishNumberWords(collectedLower);
    if (parsedValue !== null) {
      // Include trailing currency word in rawExpression if present
      if (j < rawTokens.length && CURRENCY_SUFFIX_REGEX.test(rawTokens[j])) {
        collectedOriginal.push(rawTokens[j]);
      }

      const rawExpression = collectedOriginal.join(' ');
      if (!bestWordMatch || collectedLower.length > bestWordMatch.tokens.length) {
        bestWordMatch = {
          tokens: collectedLower,
          rawExpression,
          value: parsedValue,
        };
      }
      i = Math.max(i, j - 1);
    }
  }

  if (bestWordMatch) {
    return validateNumericPrecisionAndRange(
      bestWordMatch.value,
      bestWordMatch.rawExpression,
    );
  }

  return { status: 'missing', value: null, rawExpression: null, error: null };
}
