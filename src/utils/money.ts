/**
 * Exact integer-paise INR money utilities.
 * ----------------------------------------
 * All internal wallet balances, limits, and accounting calculations operate strictly
 * in integer paise (₹1 = 100 paise) so floating-point precision drift (e.g. 0.1 + 0.2)
 * can never occur.
 */

export const PAISE_PER_RUPEE = 100;
const MAX_SAFE_RUPEES_FOR_PAISE = Math.floor(Number.MAX_SAFE_INTEGER / PAISE_PER_RUPEE);

export function isValidNonNegativePaise(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

export function isValidPositivePaise(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0
  );
}

/**
 * Converts a finite INR number (with at most 2 decimal places) to exact integer paise.
 * Throws if the value is invalid, negative, or has sub-paise precision.
 */
export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees) || rupees < 0 || rupees > MAX_SAFE_RUPEES_FOR_PAISE) {
    throw new Error('Invalid INR amount.');
  }
  const scaled = rupees * PAISE_PER_RUPEE;
  const rounded = Math.round(scaled);
  if (Math.abs(scaled - rounded) > 1e-6) {
    throw new Error('INR amount cannot have more than two decimal places.');
  }
  if (!Number.isSafeInteger(rounded)) {
    throw new Error('INR amount exceeds safe integer precision.');
  }
  return rounded;
}

/**
 * Parses a user-entered rupee string (e.g., "500", "1,500.50", "₹2,000") strictly
 * into exact integer paise using string splitting — zero floating-point multiplication.
 */
export function parseRupeeInputToPaise(
  rawInput: string,
): { ok: true; paise: number } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter an amount in INR.' };
  }

  // Strip optional ₹ symbol and whitespace/commas used for Indian/standard grouping
  const stripped = trimmed.replace(/^₹\s*/, '').replace(/,/g, '').trim();

  if (stripped.startsWith('-')) {
    return { ok: false, error: 'Amount must be positive. Negative values are not allowed.' };
  }

  if (!/^\d+(?:\.\d+)?$/.test(stripped)) {
    return {
      ok: false,
      error: 'Enter a valid numeric INR amount (for example, 500 or 1250.50).',
    };
  }

  const [wholePartStr, fracPartStr = ''] = stripped.split('.');
  if (fracPartStr.length > 2) {
    return {
      ok: false,
      error: 'Enter at most two decimal places (paise).',
    };
  }

  const wholePart = Number(wholePartStr);
  const paisePart = fracPartStr
    ? Number(fracPartStr.padEnd(2, '0'))
    : 0;

  if (
    !Number.isSafeInteger(wholePart) ||
    !Number.isSafeInteger(paisePart) ||
    wholePart > MAX_SAFE_RUPEES_FOR_PAISE
  ) {
    return { ok: false, error: 'Entered amount is too large.' };
  }

  const totalPaise = wholePart * PAISE_PER_RUPEE + paisePart;
  if (!Number.isSafeInteger(totalPaise) || totalPaise <= 0) {
    return { ok: false, error: 'Amount must be greater than ₹0.' };
  }

  return { ok: true, paise: totalPaise };
}

/**
 * Converts integer paise to numeric rupees for display interoperability only.
 */
export function paiseToRupees(paise: number): number {
  if (!Number.isSafeInteger(paise)) {
    throw new Error('Expected exact integer paise.');
  }
  return paise / PAISE_PER_RUPEE;
}

/**
 * Formats integer paise in Indian currency notation (₹500, ₹1,000, ₹25,000, ₹1,50,000, ₹1,250.50)
 * using integer quotient & remainder so floating-point rounding never affects output.
 */
export function formatPaiseAsInr(
  paise: number,
  options?: { alwaysShowPaise?: boolean },
): string {
  if (!Number.isSafeInteger(paise)) {
    return '₹0';
  }
  const isNegative = paise < 0;
  const absPaise = Math.abs(paise);
  const wholeRupees = Math.trunc(absPaise / PAISE_PER_RUPEE);
  const remainderPaise = absPaise % PAISE_PER_RUPEE;

  const formattedWhole = new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 0,
  }).format(wholeRupees);

  const prefix = isNegative ? '-₹' : '₹';
  if (remainderPaise === 0 && !options?.alwaysShowPaise) {
    return `${prefix}${formattedWhole}`;
  }

  const paiseDigits = String(remainderPaise).padStart(2, '0');
  return `${prefix}${formattedWhole}.${paiseDigits}`;
}
