import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Landmark,
  Loader2,
  Lock,
  Plus,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useAuth } from '../../context/AuthContext';
import { isBackendApiConfigured } from '../../services/api/apiClient';
import { voicepayBackendApi } from '../../services/api/voicepayBackendApi';
import { bankAccountsService } from '../../services/bank/bankAccountsService';
import { generateRandomToken } from '../../services/crypto';
import {
  getDemoWalletPolicy,
  validateRechargeAgainstPolicy,
} from '../../services/wallet/walletPolicyService';
import { walletService } from '../../services/wallet/walletService';
import type { TransactionAuthorizationProof } from '../../types/security';
import {
  DemoRechargeResult,
  LinkedDemoBankAccount,
  PRESET_RECHARGE_AMOUNTS_PAISE,
  RECHARGE_PROVIDER_OPTIONS,
  Wallet,
} from '../../types/wallet';
import { formatPaiseAsInr, parseRupeeInputToPaise } from '../../utils/money';
import { FeedbackBanner } from '../FeedbackBanner';
import { TransactionBiometricGate } from '../payment/TransactionBiometricGate';

interface AddMoneyViewProps {
  userId: string;
  userName?: string;
  wallet: Wallet;
  onWalletUpdated: (updatedWallet: Wallet) => void;
  onBackToWallet: () => void;
}

const PROVIDER_ICON_MAP = {
  demo_credit: Sparkles,
  upi: Smartphone,
  bank_transfer: Landmark,
  debit_card: CreditCard,
} as const;

export function AddMoneyView({
  userId,
  userName,
  wallet,
  onWalletUpdated,
  onBackToWallet,
}: AddMoneyViewProps) {
  const { session } = useAuth();
  const [amountInput, setAmountInput] = useState<string>('500');
  const [selectedPresetPaise, setSelectedPresetPaise] = useState<number | null>(50_000);
  const [linkedBanks, setLinkedBanks] = useState<LinkedDemoBankAccount[]>([]);
  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const [authProof, setAuthProof] = useState<TransactionAuthorizationProof | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<DemoRechargeResult | null>(null);

  useEffect(() => {
    let active = true;
    bankAccountsService
      .listAccounts(userId, userName)
      .then((list) => {
        if (!active) return;
        setLinkedBanks(list);
        if (list[0]) {
          setSelectedBankId(list[0].account_id);
        }
      })
      .catch(() => {
        // Handled cleanly if backend is unreachable on submit
      });
    return () => {
      active = false;
    };
  }, [userId, userName]);

  // Single-use idempotency key per distinct user recharge attempt
  const idempotencyKeyRef = useRef<string>(`rch_key_${generateRandomToken(8)}`);
  const submitLockRef = useRef(false);

  const policy = useMemo(() => getDemoWalletPolicy(), []);

  const parsedInput = useMemo(() => parseRupeeInputToPaise(amountInput), [amountInput]);
  const policyValidation = useMemo(() => {
    if (!parsedInput.ok) {
      return { allowed: false, error: parsedInput.error };
    }
    return validateRechargeAgainstPolicy(wallet, parsedInput.paise, policy);
  }, [parsedInput, policy, wallet]);

  const handleSelectPreset = (paise: number) => {
    setSelectedPresetPaise(paise);
    setAmountInput(String(paise / 100));
    setSubmitError(null);
    idempotencyKeyRef.current = `rch_key_${generateRandomToken(8)}`;
  };

  const handleCustomChange = (value: string) => {
    setAmountInput(value);
    const parsed = parseRupeeInputToPaise(value);
    if (parsed.ok && PRESET_RECHARGE_AMOUNTS_PAISE.includes(parsed.paise)) {
      setSelectedPresetPaise(parsed.paise);
    } else {
      setSelectedPresetPaise(null);
    }
    setSubmitError(null);
    idempotencyKeyRef.current = `rch_key_${generateRandomToken(8)}`;
  };

  const handleConfirmRecharge = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitLockRef.current || isSubmitting) return;
    setSubmitError(null);

    const parsed = parseRupeeInputToPaise(amountInput);
    if (!parsed.ok) {
      setSubmitError(parsed.error);
      return;
    }

    const check = validateRechargeAgainstPolicy(wallet, parsed.paise, policy);
    if (!check.allowed) {
      setSubmitError(check.error ?? 'Amount exceeds DEMO recharge policy.');
      return;
    }

    if (session?.user && !authProof) {
      setSubmitError(
        'Please complete biometric passkey or password verification below before depositing.',
      );
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    try {
      const chosenBank = linkedBanks.find((b) => b.account_id === selectedBankId) ?? null;

      if (isBackendApiConfigured()) {
        if (!chosenBank) {
          throw new Error(
            'Link a demo bank account in Wallet → Withdraw before running a FastAPI Bank-to-Wallet deposit.',
          );
        }
        const apiRes = await voicepayBackendApi.bankToWallet({
          bank_account_id: chosenBank.account_id,
          amount_paise: parsed.paise,
          idempotency_key: idempotencyKeyRef.current,
          note: `Demo deposit from ${chosenBank.bank_name}`,
          transaction_auth_token: authProof?.backendAuthToken ?? undefined,
        });
        const nextWallet: Wallet = {
          ...wallet,
          available_balance: apiRes.updated_available_balance_paise,
          total_wallet_value: apiRes.updated_total_balance_paise,
        };
        const mappedResult: DemoRechargeResult = {
          wallet: nextWallet,
          activity: {
            activity_id: `wact_${apiRes.transaction.transaction_id}`,
            wallet_id: wallet.wallet_id,
            user_id: userId,
            activity_type: 'DEMO_RECHARGE',
            direction: 'CREDIT',
            description: `Demo Bank-to-Wallet deposit (${formatPaiseAsInr(apiRes.transaction.amount_paise)})`,
            amount: apiRes.transaction.amount_paise,
            currency: 'INR',
            status: 'COMPLETED_DEMO',
            reference_id: apiRes.transaction.transaction_id,
            demo_label: 'DEMO CREDIT — NO REAL MONEY ADDED',
            created_at: apiRes.transaction.created_at,
          },
          referenceId: apiRes.transaction.transaction_id,
          demoNotice: 'DEMO CREDIT — NO REAL MONEY ADDED',
        };
        setResult(mappedResult);
        onWalletUpdated(nextWallet);
      } else {
        const rechargeResult = await walletService.rechargeDemo(
          userId,
          parsed.paise,
          idempotencyKeyRef.current,
          userName,
          chosenBank
            ? {
                bankName: chosenBank.bank_name,
                maskedAccountNumber: chosenBank.masked_account_number,
              }
            : null,
        );
        setResult(rechargeResult);
        onWalletUpdated(rechargeResult.wallet);
      }
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to complete DEMO recharge right now.',
      );
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleStartAnotherRecharge = () => {
    setResult(null);
    setAuthProof(null);
    setSubmitError(null);
    idempotencyKeyRef.current = `rch_key_${generateRandomToken(8)}`;
  };

  if (result) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="space-y-6"
      >
        <section
          aria-label="Demo recharge confirmation"
          className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/14 p-6 sm:p-8 space-y-6 shadow-sm"
        >
          <div className="flex flex-col items-center text-center space-y-3">
            <span className="w-14 h-14 rounded-2xl bg-[#102342] text-[#FFB020] flex items-center justify-center">
              <CheckCircle2 className="w-7 h-7" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <p className="text-xs font-bold tracking-wide text-[#C47F05]">
                {result.demoNotice}
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#102342] tabular-nums">
                +{formatPaiseAsInr(result.activity.amount)} Added
              </h2>
              <p className="text-sm text-[#102342]/75">
                Development DEMO INR credits have been added to your available wallet balance.
              </p>
            </div>
          </div>

          <dl className="rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/12 p-4 sm:p-5 divide-y divide-[#102342]/10 text-sm">
            <div className="py-2.5 first:pt-0 flex flex-wrap items-center justify-between gap-2">
              <dt className="text-xs font-medium text-[#102342]/65">
                Development Reference ID
              </dt>
              <dd
                className="text-xs font-bold text-[#102342] break-all"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {result.referenceId}
              </dd>
            </div>
            <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
              <dt className="text-xs font-medium text-[#102342]/65">Updated Available Balance</dt>
              <dd className="font-bold text-[#102342] tabular-nums">
                {formatPaiseAsInr(result.wallet.available_balance)}
              </dd>
            </div>
            <div className="py-2.5 last:pb-0 flex flex-wrap items-center justify-between gap-2">
              <dt className="text-xs font-medium text-[#102342]/65">Reconciled Total Wallet Value</dt>
              <dd className="font-bold text-[#102342] tabular-nums">
                {formatPaiseAsInr(result.wallet.total_wallet_value)}
              </dd>
            </div>
          </dl>

          <FeedbackBanner tone="demo" title="Development simulation notice">
            {result.demoNotice}. No UPI app, bank account, or debit card was charged.
          </FeedbackBanner>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={onBackToWallet}
              className="flex-1 min-h-[48px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-sm transition-colors cursor-pointer"
            >
              Back to Wallet
            </button>
            <button
              type="button"
              onClick={handleStartAnotherRecharge}
              className="flex-1 min-h-[48px] px-5 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] font-semibold text-sm transition-colors cursor-pointer"
            >
              Add More DEMO Credits
            </button>
          </div>
        </section>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-6"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToWallet}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] hover:bg-[#102342]/8 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Wallet</span>
        </button>

        <span className="text-xs font-semibold text-[#C47F05]">DEMO INR Recharge</span>
      </div>

      {/* Add Money Form Card */}
      <section
        aria-label="Add demo money to wallet"
        className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-7 space-y-6 shadow-xs"
      >
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#C47F05]">
            DEMO CREDIT — NO REAL MONEY ADDED
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#102342]">
            Add Money to Wallet
          </h1>
          <p className="text-sm text-[#102342]/75">
            Current available balance:{' '}
            <strong className="text-[#102342] tabular-nums">
              {formatPaiseAsInr(wallet.available_balance)}
            </strong>{' '}
            · Max per recharge: {formatPaiseAsInr(policy.maximum_recharge)}
          </p>
        </div>

        <form onSubmit={handleConfirmRecharge} noValidate className="space-y-6">
          {/* Preset Amounts */}
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-[#102342]">Quick preset amounts</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {PRESET_RECHARGE_AMOUNTS_PAISE.map((paise) => {
                const isSelected = selectedPresetPaise === paise;
                return (
                  <button
                    key={paise}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleSelectPreset(paise)}
                    aria-pressed={isSelected}
                    className={`min-h-[48px] px-3 rounded-xl font-bold text-sm tabular-nums transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#102342] text-[#FFB020] ring-2 ring-[#FFB020]'
                        : 'bg-[#F3E4C6] hover:bg-[#EBD6AE] text-[#102342] border border-[#102342]/14'
                    }`}
                  >
                    {formatPaiseAsInr(paise)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Amount Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="wallet-recharge-custom-amount"
              className="block text-sm font-semibold text-[#102342]"
            >
              Custom amount (INR)
            </label>
            <div className="relative">
              <span
                aria-hidden="true"
                className="absolute left-4 top-1/2 -translate-y-1/2 text-lg font-bold text-[#102342]"
              >
                ₹
              </span>
              <input
                id="wallet-recharge-custom-amount"
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => handleCustomChange(e.target.value)}
                disabled={isSubmitting}
                placeholder="Enter amount (e.g., 500 or 1250.50)"
                className="w-full min-h-[52px] pl-9 pr-4 rounded-2xl bg-[#F3E4C6]/60 border border-[#102342]/20 text-lg font-bold tabular-nums text-[#102342] placeholder:text-sm placeholder:font-normal placeholder:text-[#102342]/45 focus:outline-none focus:border-[#102342]"
              />
            </div>
            <p className="text-xs text-[#102342]/65">
              Exact paise precision supported (up to 2 decimal places). Max total wallet
              balance: {formatPaiseAsInr(policy.maximum_wallet_balance)}.
            </p>
          </div>

          {/* Optional Linked Demo Bank Source Selector */}
          {linkedBanks.length > 0 && (
            <div className="space-y-1.5">
              <label
                htmlFor="add-money-demo-bank"
                className="block text-xs font-semibold text-[#102342]"
              >
                Source demo bank account (Bank-to-Wallet)
              </label>
              <select
                id="add-money-demo-bank"
                value={selectedBankId}
                onChange={(e) => setSelectedBankId(e.target.value)}
                disabled={isSubmitting}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F3E4C6]/75 border border-[#102342]/18 text-sm font-medium text-[#102342]"
              >
                {linkedBanks.map((bank) => (
                  <option key={bank.account_id} value={bank.account_id}>
                    {bank.bank_name} ({bank.masked_account_number} · {bank.account_type})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Modular Payment Provider Section */}
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-[#102342]">
              Funding method (modular provider architecture)
            </p>
            <div className="space-y-2">
              {RECHARGE_PROVIDER_OPTIONS.map((provider) => {
                const Icon = PROVIDER_ICON_MAP[provider.id];
                return (
                  <div
                    key={provider.id}
                    className={`rounded-2xl p-3.5 border flex items-center justify-between gap-3 ${
                      provider.available
                        ? 'bg-[#102342] text-[#F3E4C6] border-[#102342]'
                        : 'bg-[#F3E4C6]/50 text-[#102342]/65 border-[#102342]/12'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          provider.available
                            ? 'bg-[#FFB020] text-[#102342]'
                            : 'bg-[#102342]/10 text-[#102342]/50'
                        }`}
                      >
                        <Icon className="w-4.5 h-4.5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold truncate">{provider.label}</p>
                        <p
                          className={`text-xs truncate ${
                            provider.available ? 'text-[#F3E4C6]/75' : 'text-[#102342]/60'
                          }`}
                        >
                          {provider.subtitle}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`text-[11px] font-semibold shrink-0 inline-flex items-center gap-1 ${
                        provider.available ? 'text-[#FFB020]' : 'text-[#102342]/55'
                      }`}
                    >
                      {!provider.available && (
                        <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                      )}
                      {provider.availabilityLabel}
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-[#102342]/65">
              VoicePay never collects bank credentials or card numbers in this development
              stage and does not claim external UPI, PhonePe, Google Pay, or bank processing.
            </p>
          </div>

          {/* Pre-confirmation Selected Amount Summary */}
          {parsedInput.ok && policyValidation.allowed && (
            <div className="rounded-2xl bg-[#F3E4C6]/80 border border-[#102342]/14 p-4 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#102342]/70">
                  Selected DEMO recharge amount
                </span>
                <span className="text-base font-bold text-[#102342] tabular-nums">
                  {formatPaiseAsInr(parsedInput.paise)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#102342]/10">
                <span className="text-xs font-medium text-[#102342]/70">
                  Projected available balance after credit
                </span>
                <span className="text-sm font-bold text-[#15803D] tabular-nums">
                  {formatPaiseAsInr(wallet.available_balance + parsedInput.paise)}
                </span>
              </div>
            </div>
          )}

          {/* Bound Biometric / Password Authorization Gate */}
          {session?.user && parsedInput.ok && policyValidation.allowed && (
            <TransactionBiometricGate
              user={session.user}
              bindingContext={{
                actionType: 'BANK_TO_WALLET',
                amountPaise: parsedInput.paise,
                currency: 'INR',
                destinationRef: selectedBankId || 'wallet_demo_deposit',
                idempotencyOrIntentKey: idempotencyKeyRef.current,
              }}
              actionSummary={`Bank-to-Wallet deposit of ${formatPaiseAsInr(parsedInput.paise)}`}
              onAuthorized={(proof) => {
                setAuthProof(proof);
                setSubmitError(null);
              }}
              onAuthorizationInvalidated={() => setAuthProof(null)}
            />
          )}

          {/* Validation / Submission Error */}
          {(submitError || (!policyValidation.allowed && amountInput.trim().length > 0)) && (
            <FeedbackBanner tone="error">
              {submitError ?? policyValidation.error}
            </FeedbackBanner>
          )}

          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <button
              type="submit"
              disabled={
                isSubmitting ||
                !parsedInput.ok ||
                !policyValidation.allowed ||
                (Boolean(session?.user) && !authProof)
              }
              className="flex-1 min-h-[50px] px-6 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 disabled:cursor-not-allowed text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4.5 h-4.5 animate-spin" aria-hidden="true" />
                  <span>Crediting DEMO INR…</span>
                </>
              ) : (
                <>
                  <Plus className="w-4.5 h-4.5" aria-hidden="true" />
                  <span>
                    Confirm DEMO Recharge
                    {parsedInput.ok ? ` (${formatPaiseAsInr(parsedInput.paise)})` : ''}
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={onBackToWallet}
              className="min-h-[50px] px-6 rounded-xl border border-[#102342]/20 hover:bg-[#102342]/8 text-[#102342] font-semibold text-sm transition-colors cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </section>
    </motion.div>
  );
}
