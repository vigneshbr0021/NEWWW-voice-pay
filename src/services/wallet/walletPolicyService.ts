import {
  Wallet,
  WalletPolicy,
  WalletPolicyCheckResult,
} from '../../types/wallet';
import {
  formatPaiseAsInr,
  isValidNonNegativePaise,
  isValidPositivePaise,
} from '../../utils/money';

/**
 * STAGE 6 SEPARATE WALLET POLICY SERVICE
 * --------------------------------------
 * Configurable development limits in exact integer paise.
 * Clearly labelled as DEMO policy values — NOT RBI-approved or production regulatory limits.
 */
export const DEFAULT_DEMO_WALLET_POLICY: WalletPolicy = {
  maximum_single_transfer: 2_500_000, // ₹25,000
  daily_transfer_limit: 10_000_000, // ₹1,00,000
  maximum_wallet_balance: 20_000_000, // ₹2,00,000
  maximum_recharge: 5_000_000, // ₹50,000
  minimum_recharge: 100, // ₹1
  maximum_offline_reservation: 500_000, // ₹5,000
  policy_label: 'DEMO WALLET POLICY — NOT RBI OR PRODUCTION LIMITS',
  is_demo_policy: true,
};

export function getDemoWalletPolicy(): WalletPolicy {
  return { ...DEFAULT_DEMO_WALLET_POLICY };
}

export function validateRechargeAgainstPolicy(
  wallet: Wallet,
  amountPaise: number,
  policy: WalletPolicy = DEFAULT_DEMO_WALLET_POLICY,
): WalletPolicyCheckResult {
  if (!isValidPositivePaise(amountPaise)) {
    return {
      allowed: false,
      code: 'INVALID_AMOUNT',
      error: 'Recharge amount must be a valid positive INR value.',
    };
  }

  if (amountPaise < policy.minimum_recharge) {
    return {
      allowed: false,
      code: 'BELOW_MIN_RECHARGE',
      error: `Minimum DEMO recharge amount is ${formatPaiseAsInr(policy.minimum_recharge)}.`,
    };
  }

  if (amountPaise > policy.maximum_recharge) {
    return {
      allowed: false,
      code: 'EXCEEDS_MAX_RECHARGE',
      error: `Amount ${formatPaiseAsInr(amountPaise)} exceeds the DEMO recharge limit of ${formatPaiseAsInr(policy.maximum_recharge)} per transaction.`,
    };
  }

  const projectedTotal = wallet.total_wallet_value + amountPaise;
  if (projectedTotal > policy.maximum_wallet_balance) {
    const maxRemaining = Math.max(
      0,
      policy.maximum_wallet_balance - wallet.total_wallet_value,
    );
    return {
      allowed: false,
      code: 'EXCEEDS_MAX_WALLET_BALANCE',
      error: `This recharge would exceed the DEMO maximum wallet balance of ${formatPaiseAsInr(policy.maximum_wallet_balance)}. You can add up to ${formatPaiseAsInr(maxRemaining)}.`,
    };
  }

  return { allowed: true };
}

/**
 * Checks single-transfer and daily-transfer DEMO limits before preparing a payment intent.
 */
export function validateTransferLimitsAgainstPolicy(
  amountPaise: number,
  dailyTransferredPaise: number,
  policy: WalletPolicy = DEFAULT_DEMO_WALLET_POLICY,
): WalletPolicyCheckResult {
  if (!isValidPositivePaise(amountPaise)) {
    return {
      allowed: false,
      code: 'INVALID_AMOUNT',
      error: 'Transfer amount must be a valid positive INR value.',
    };
  }

  if (amountPaise > policy.maximum_single_transfer) {
    return {
      allowed: false,
      code: 'EXCEEDS_SINGLE_TRANSFER_LIMIT',
      error: `Amount ${formatPaiseAsInr(amountPaise)} exceeds the DEMO maximum single transfer limit of ${formatPaiseAsInr(policy.maximum_single_transfer)}.`,
    };
  }

  const safeDaily = isValidNonNegativePaise(dailyTransferredPaise)
    ? dailyTransferredPaise
    : 0;
  if (safeDaily + amountPaise > policy.daily_transfer_limit) {
    const remaining = Math.max(0, policy.daily_transfer_limit - safeDaily);
    return {
      allowed: false,
      code: 'EXCEEDS_DAILY_TRANSFER_LIMIT',
      error: `This transfer exceeds your DEMO daily transfer limit of ${formatPaiseAsInr(policy.daily_transfer_limit)} (${formatPaiseAsInr(remaining)} remaining today).`,
    };
  }

  return { allowed: true };
}

/**
 * Full transfer validation including spendable available_balance (reserved & pending balances
 * are strictly excluded from ordinary online spending).
 */
export function validateTransferAgainstWalletAndPolicy(
  wallet: Wallet,
  amountPaise: number,
  dailyTransferredPaise: number,
  policy: WalletPolicy = DEFAULT_DEMO_WALLET_POLICY,
): WalletPolicyCheckResult {
  const limitCheck = validateTransferLimitsAgainstPolicy(
    amountPaise,
    dailyTransferredPaise,
    policy,
  );
  if (!limitCheck.allowed) {
    return limitCheck;
  }

  if (amountPaise > wallet.available_balance) {
    return {
      allowed: false,
      code: 'INSUFFICIENT_AVAILABLE_BALANCE',
      error: `Insufficient DEMO available balance (${formatPaiseAsInr(wallet.available_balance)} available). Add DEMO INR credits in Wallet or release reserved offline funds first.`,
    };
  }

  return { allowed: true };
}

export function validateOfflineReservationAgainstPolicy(
  wallet: Wallet,
  amountPaise: number,
  policy: WalletPolicy = DEFAULT_DEMO_WALLET_POLICY,
): WalletPolicyCheckResult {
  if (!isValidPositivePaise(amountPaise)) {
    return {
      allowed: false,
      code: 'INVALID_AMOUNT',
      error: 'Reservation amount must be a valid positive INR value.',
    };
  }

  if (amountPaise > wallet.available_balance) {
    return {
      allowed: false,
      code: 'INSUFFICIENT_AVAILABLE_BALANCE',
      error: `Cannot reserve ${formatPaiseAsInr(amountPaise)} because only ${formatPaiseAsInr(wallet.available_balance)} is currently available.`,
    };
  }

  if (wallet.reserved_offline_balance + amountPaise > policy.maximum_offline_reservation) {
    const remainingRoom = Math.max(
      0,
      policy.maximum_offline_reservation - wallet.reserved_offline_balance,
    );
    return {
      allowed: false,
      code: 'EXCEEDS_OFFLINE_RESERVATION_LIMIT',
      error: `Exceeds the DEMO offline reserved-value limit of ${formatPaiseAsInr(policy.maximum_offline_reservation)} (${formatPaiseAsInr(remainingRoom)} remaining).`,
    };
  }

  return { allowed: true };
}

export function validateOfflineReleaseAgainstPolicy(
  wallet: Wallet,
  amountPaise: number,
): WalletPolicyCheckResult {
  if (!isValidPositivePaise(amountPaise)) {
    return {
      allowed: false,
      code: 'INVALID_AMOUNT',
      error: 'Release amount must be a valid positive INR value.',
    };
  }

  if (amountPaise > wallet.reserved_offline_balance) {
    return {
      allowed: false,
      code: 'INSUFFICIENT_RESERVED_BALANCE',
      error: `Cannot release ${formatPaiseAsInr(amountPaise)} because only ${formatPaiseAsInr(wallet.reserved_offline_balance)} is reserved offline.`,
    };
  }

  return { allowed: true };
}
