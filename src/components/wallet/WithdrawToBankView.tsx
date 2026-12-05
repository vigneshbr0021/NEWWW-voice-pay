import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Landmark,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useAuth } from '../../context/AuthContext';
import {
  bankAccountsService,
  validateLinkDemoBankInput,
} from '../../services/bank/bankAccountsService';
import { generateRandomToken } from '../../services/crypto';
import type { TransactionAuthorizationProof } from '../../types/security';
import {
  DemoWithdrawalResult,
  LinkedDemoBankAccount,
  Wallet,
} from '../../types/wallet';
import { formatPaiseAsInr, parseRupeeInputToPaise } from '../../utils/money';
import { FeedbackBanner } from '../FeedbackBanner';
import { TransactionBiometricGate } from '../payment/TransactionBiometricGate';

interface WithdrawToBankViewProps {
  userId: string;
  userName: string;
  wallet: Wallet;
  onWalletUpdated: (updatedWallet: Wallet) => void;
  onBackToWallet: () => void;
}

const PRESET_WITHDRAW_PAISE = [10_000, 25_000, 50_000, 100_000] as const;

export function WithdrawToBankView({
  userId,
  userName,
  wallet,
  onWalletUpdated,
  onBackToWallet,
}: WithdrawToBankViewProps) {
  const { session } = useAuth();
  const [accounts, setAccounts] = useState<LinkedDemoBankAccount[]>([]);
  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [accountsError, setAccountsError] = useState<string | null>(null);

  // Link Demo Bank form
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [bankName, setBankName] = useState('');
  const [accountHolderName, setAccountHolderName] = useState(userName);
  const [accountType, setAccountType] = useState<'SAVINGS' | 'CURRENT'>('SAVINGS');
  const [accountLast4, setAccountLast4] = useState('');
  const [ifscCode, setIfscCode] = useState('VPAY0001042');
  const [linkingBank, setLinkingBank] = useState(false);
  const [linkAuthProof, setLinkAuthProof] =
    useState<TransactionAuthorizationProof | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [pendingUnlinkAccount, setPendingUnlinkAccount] =
    useState<LinkedDemoBankAccount | null>(null);
  const [unlinkAuthProof, setUnlinkAuthProof] =
    useState<TransactionAuthorizationProof | null>(null);

  // Withdrawal form
  const [amountInput, setAmountInput] = useState('250');
  const [note, setNote] = useState('');
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [withdrawAuthProof, setWithdrawAuthProof] =
    useState<TransactionAuthorizationProof | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<DemoWithdrawalResult | null>(null);

  const idempotencyKeyRef = useRef<string>(`w2b_key_${generateRandomToken(8)}`);
  const submitLockRef = useRef(false);

  const loadAccounts = useCallback(async () => {
    setLoadingAccounts(true);
    setAccountsError(null);
    try {
      const list = await bankAccountsService.listAccounts(userId, userName);
      setAccounts(list);
      setSelectedBankId((prev) => {
        if (prev && list.some((a) => a.account_id === prev)) return prev;
        return list[0]?.account_id ?? '';
      });
    } catch (err) {
      setAccountsError(
        err instanceof Error
          ? err.message
          : 'Unable to load linked demo bank accounts.',
      );
    } finally {
      setLoadingAccounts(false);
    }
  }, [userId, userName]);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  const selectedBank = useMemo(
    () => accounts.find((a) => a.account_id === selectedBankId) ?? null,
    [accounts, selectedBankId],
  );

  const parsedAmount = useMemo(
    () => parseRupeeInputToPaise(amountInput),
    [amountInput],
  );

  const amountValidationError = useMemo(() => {
    if (!amountInput.trim()) return null;
    if (!parsedAmount.ok) return parsedAmount.error;
    if (parsedAmount.paise > wallet.available_balance) {
      return `Insufficient available balance (${formatPaiseAsInr(wallet.available_balance)} available).`;
    }
    return null;
  }, [amountInput, parsedAmount, wallet.available_balance]);

  const handleLinkDemoBank = async (event: React.FormEvent) => {
    event.preventDefault();
    if (linkingBank) return;
    setLinkError(null);

    const check = validateLinkDemoBankInput({
      bankName,
      accountHolderName,
      accountType,
      accountLast4,
      ifscCode,
    });
    if (!check.ok) {
      setLinkError(check.error);
      return;
    }

    if (session?.user && !linkAuthProof) {
      setLinkError(
        'Please complete biometric passkey or password verification before linking a bank account.',
      );
      return;
    }

    setLinkingBank(true);
    try {
      const created = await bankAccountsService.linkDemoAccount(
        userId,
        check.cleaned,
      );
      setAccounts((prev) => [created, ...prev]);
      setSelectedBankId(created.account_id);
      setBankName('');
      setAccountLast4('');
      setLinkAuthProof(null);
      setShowLinkForm(false);
    } catch (err) {
      setLinkError(
        err instanceof Error ? err.message : 'Unable to link demo bank account.',
      );
    } finally {
      setLinkingBank(false);
    }
  };

  const handleConfirmUnlinkBank = async (accountId: string) => {
    setAccountsError(null);
    if (session?.user && !unlinkAuthProof) {
      setAccountsError('Complete biometric or password verification before removing a linked bank account.');
      return;
    }
    try {
      await bankAccountsService.unlinkAccount(userId, accountId);
      setAccounts((prev) => {
        const next = prev.filter((a) => a.account_id !== accountId);
        if (selectedBankId === accountId) {
          setSelectedBankId(next[0]?.account_id ?? '');
        }
        return next;
      });
      setPendingUnlinkAccount(null);
      setUnlinkAuthProof(null);
    } catch (err) {
      setAccountsError(
        err instanceof Error ? err.message : 'Unable to unlink demo bank account.',
      );
    }
  };

  const handleWithdrawSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitLockRef.current || isSubmitting) return;
    setSubmitError(null);

    if (!selectedBank) {
      setSubmitError('Please link and select a demo bank account first.');
      return;
    }
    if (!parsedAmount.ok) {
      setSubmitError(parsedAmount.error);
      return;
    }
    if (parsedAmount.paise > wallet.available_balance) {
      setSubmitError(
        `Insufficient available balance (${formatPaiseAsInr(wallet.available_balance)} available).`,
      );
      return;
    }
    if (!reviewConfirmed) {
      setSubmitError('Please review the details and check the explicit confirmation box.');
      return;
    }
    if (session?.user && !withdrawAuthProof) {
      setSubmitError(
        'Please complete biometric passkey or password verification before confirming withdrawal.',
      );
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    try {
      const withdrawal = await bankAccountsService.executeWalletToBankWithdrawal({
        userId,
        userFullName: userName,
        bankAccountId: selectedBank.account_id,
        amountPaise: parsedAmount.paise,
        idempotencyKey: idempotencyKeyRef.current,
        note: note.trim() || undefined,
        transactionAuthToken: withdrawAuthProof?.backendAuthToken ?? undefined,
      });
      setResult(withdrawal);
      onWalletUpdated(withdrawal.wallet);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to complete DEMO withdrawal right now.',
      );
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleStartAnother = () => {
    setResult(null);
    setSubmitError(null);
    setReviewConfirmed(false);
    setWithdrawAuthProof(null);
    setNote('');
    idempotencyKeyRef.current = `w2b_key_${generateRandomToken(8)}`;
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
          aria-label="Demo withdrawal confirmation"
          className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/15 p-6 sm:p-8 space-y-6 shadow-sm"
        >
          <div className="flex flex-col items-center text-center space-y-3">
            <span className="w-14 h-14 rounded-2xl bg-[#102342] dark:bg-[#FFB020] text-[#FFB020] dark:text-[#102342] flex items-center justify-center">
              <CheckCircle2 className="w-7 h-7" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <p className="text-xs font-bold tracking-wide text-[#C47F05] dark:text-[#FFB020]">
                {result.demoNotice}
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#102342] dark:text-[#F3E4C6] tabular-nums">
                {formatPaiseAsInr(result.activity.amount)} Withdrawn (DEMO)
              </h2>
              <p className="text-sm text-[#102342]/75 dark:text-[#F3E4C6]/75">
                Sent to {result.destinationBank.bank_name} (
                {result.destinationBank.masked_account_number})
              </p>
            </div>
          </div>

          <dl className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0A1628]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 sm:p-5 divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12 text-sm">
            <div className="py-2.5 first:pt-0 flex flex-wrap items-center justify-between gap-2">
              <dt className="text-xs font-medium text-[#102342]/65 dark:text-[#F3E4C6]/65">
                Transaction ID
              </dt>
              <dd
                className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6] break-all"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {result.transactionId}
              </dd>
            </div>
            <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
              <dt className="text-xs font-medium text-[#102342]/65 dark:text-[#F3E4C6]/65">
                Destination Bank Account
              </dt>
              <dd className="font-semibold text-[#102342] dark:text-[#F3E4C6]">
                {result.destinationBank.bank_name} ·{' '}
                {result.destinationBank.masked_account_number}
              </dd>
            </div>
            <div className="py-2.5 last:pb-0 flex flex-wrap items-center justify-between gap-2">
              <dt className="text-xs font-medium text-[#102342]/65 dark:text-[#F3E4C6]/65">
                Updated Available Wallet Balance
              </dt>
              <dd className="font-bold text-[#102342] dark:text-[#FFB020] tabular-nums">
                {formatPaiseAsInr(result.wallet.available_balance)}
              </dd>
            </div>
          </dl>

          <FeedbackBanner tone="demo" title="Simulated Wallet-to-Bank transfer">
            {result.demoNotice}. Recorded in Transaction History under Wallet to Bank.
            No real bank settlement occurred.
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
              onClick={handleStartAnother}
              className="flex-1 min-h-[48px] px-5 rounded-xl bg-[#102342] dark:bg-[#F3E4C6]/15 hover:bg-[#1B345E] text-[#F3E4C6] font-semibold text-sm transition-colors cursor-pointer"
            >
              Make Another Withdrawal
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
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Wallet</span>
        </button>

        <span className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
          Wallet to Bank (DEMO)
        </span>
      </div>

      {/* Linked Demo Bank Accounts Card */}
      <section
        aria-label="Linked demo bank accounts"
        className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-5 shadow-xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
              Masked Accounts Only · Zero Bank Passwords Stored
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#102342] dark:text-[#F3E4C6]">
              Withdraw to Bank
            </h1>
            <p className="text-sm text-[#102342]/75 dark:text-[#F3E4C6]/75">
              Available wallet balance:{' '}
              <strong className="text-[#102342] dark:text-[#FFB020] tabular-nums">
                {formatPaiseAsInr(wallet.available_balance)}
              </strong>
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowLinkForm((prev) => !prev);
              setLinkError(null);
            }}
            className="min-h-[44px] px-4 rounded-xl bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>{showLinkForm ? 'Close Form' : 'Link Demo Bank'}</span>
          </button>
        </div>

        {accountsError && (
          <FeedbackBanner tone="error">{accountsError}</FeedbackBanner>
        )}

        {/* Link Demo Bank Account Form */}
        {showLinkForm && (
          <form
            onSubmit={handleLinkDemoBank}
            noValidate
            className="rounded-2xl bg-[#F3E4C6]/80 dark:bg-[#0A1628]/80 border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-4 sm:p-5 space-y-4"
          >
            <div className="space-y-0.5">
              <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
                Link a Fictional / Demo Bank Account
              </p>
              <p className="text-xs text-[#102342]/72 dark:text-[#F3E4C6]/72">
                Enter only the last 4 digits and a demo IFSC. Never enter real bank passwords,
                UPI PINs, or full account numbers.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <label
                  htmlFor="demo-bank-name"
                  className="block text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]"
                >
                  Bank name
                </label>
                <input
                  id="demo-bank-name"
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="e.g., VoicePay Demo HDFC"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="demo-bank-holder"
                  className="block text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]"
                >
                  Account holder name
                </label>
                <input
                  id="demo-bank-holder"
                  type="text"
                  value={accountHolderName}
                  onChange={(e) => setAccountHolderName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="demo-bank-last4"
                  className="block text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]"
                >
                  Last 4 digits only
                </label>
                <input
                  id="demo-bank-last4"
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={accountLast4}
                  onChange={(e) =>
                    setAccountLast4(e.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                  placeholder="4821"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm tabular-nums text-[#102342] dark:text-[#F3E4C6]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="demo-bank-ifsc"
                  className="block text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]"
                >
                  Demo IFSC code
                </label>
                <input
                  id="demo-bank-ifsc"
                  type="text"
                  maxLength={11}
                  value={ifscCode}
                  onChange={(e) => setIfscCode(e.target.value.toUpperCase())}
                  placeholder="VPAY0001042"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6]"
                  style={{ fontFamily: 'var(--font-mono)' }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]">
                Account type:
              </label>
              {(['SAVINGS', 'CURRENT'] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setAccountType(type)}
                  aria-pressed={accountType === type}
                  className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    accountType === type
                      ? 'bg-[#102342] text-[#FFB020] dark:bg-[#FFB020] dark:text-[#102342]'
                      : 'bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-[#102342] dark:text-[#F3E4C6]'
                  }`}
                >
                  {type}
                </button>
              ))}
            </div>

            {session?.user && (
              <TransactionBiometricGate
                user={session.user}
                bindingContext={{
                  actionType: 'LINK_BANK_ACCOUNT',
                  amountPaise: 0,
                  currency: 'INR',
                  destinationRef: `${bankName.trim()}:${accountLast4}:${ifscCode.trim()}`,
                  idempotencyOrIntentKey: 'link_demo_bank',
                }}
                actionSummary={`Link bank account ending in ${accountLast4 || '••••'}`}
                onAuthorized={(proof) => {
                  setLinkAuthProof(proof);
                  setLinkError(null);
                }}
                onAuthorizationInvalidated={() => setLinkAuthProof(null)}
              />
            )}

            {linkError && <FeedbackBanner tone="error">{linkError}</FeedbackBanner>}

            <button
              type="submit"
              disabled={linkingBank || (Boolean(session?.user) && !linkAuthProof)}
              className="min-h-[46px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 text-[#102342] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              {linkingBank ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Landmark className="w-4 h-4" aria-hidden="true" />
              )}
              <span>Save Demo Bank Account</span>
            </button>
          </form>
        )}

        {/* Select Linked Demo Bank Account */}
        {loadingAccounts ? (
          <div className="py-6 flex items-center justify-center gap-2 text-sm text-[#102342]/70 dark:text-[#F3E4C6]/70">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span>Loading linked demo bank accounts…</span>
          </div>
        ) : accounts.length === 0 ? (
          <div className="rounded-2xl bg-[#F3E4C6]/70 dark:bg-[#0A1628]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-5 text-center space-y-2">
            <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
              No linked demo bank accounts
            </p>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
              Use &ldquo;Link Demo Bank&rdquo; above to add a masked fictional account for
              Wallet-to-Bank testing.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]">
              Select destination demo bank account
            </p>
            {accounts.map((acc) => {
              const isSelected = acc.account_id === selectedBankId;
              return (
                <div
                  key={acc.account_id}
                  className={`rounded-2xl p-4 border flex items-center justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'bg-[#102342] text-[#F3E4C6] border-[#FFB020] ring-1 ring-[#FFB020]'
                      : 'bg-[#F3E4C6]/70 dark:bg-[#0A1628]/70 text-[#102342] dark:text-[#F3E4C6] border-[#102342]/14 dark:border-[#F3E4C6]/16'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBankId(acc.account_id);
                      setSubmitError(null);
                    }}
                    className="flex-1 flex items-center gap-3 text-left min-w-0 cursor-pointer"
                  >
                    <span
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-[#FFB020] text-[#102342]'
                          : 'bg-[#102342]/10 dark:bg-[#F3E4C6]/10 text-[#102342] dark:text-[#FFB020]'
                      }`}
                    >
                      <Building2 className="w-5 h-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold truncate">{acc.bank_name}</p>
                      <p
                        className={`text-xs truncate ${
                          isSelected
                            ? 'text-[#F3E4C6]/80'
                            : 'text-[#102342]/70 dark:text-[#F3E4C6]/70'
                        }`}
                      >
                        {acc.masked_account_number} · {acc.account_type} · IFSC {acc.ifsc_code}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPendingUnlinkAccount(acc);
                      setUnlinkAuthProof(null);
                      setAccountsError(null);
                    }}
                    aria-label={`Remove ${acc.bank_name}`}
                    className={`min-h-[40px] min-w-[40px] rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer ${
                      isSelected
                        ? 'hover:bg-[#F3E4C6]/15 text-[#F3E4C6]/80'
                        : 'hover:bg-[#102342]/10 dark:hover:bg-[#F3E4C6]/10 text-[#102342]/65 dark:text-[#F3E4C6]/65'
                    }`}
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              );
            })}

            {pendingUnlinkAccount && (
              <div className="rounded-2xl bg-[#FFF7ED] dark:bg-[#172E54] border border-[#FFB020] p-4 space-y-3">
                <p className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6]">
                  Confirm unlinking {pendingUnlinkAccount.bank_name} ({pendingUnlinkAccount.masked_account_number})
                </p>
                {session?.user && (
                  <TransactionBiometricGate
                    user={session.user}
                    bindingContext={{
                      actionType: 'UNLINK_BANK_ACCOUNT',
                      amountPaise: 0,
                      currency: 'INR',
                      destinationRef: pendingUnlinkAccount.account_id,
                      idempotencyOrIntentKey: pendingUnlinkAccount.account_id,
                    }}
                    actionSummary={`Unlink ${pendingUnlinkAccount.bank_name}`}
                    onAuthorized={(proof) => setUnlinkAuthProof(proof)}
                    onAuthorizationInvalidated={() => setUnlinkAuthProof(null)}
                  />
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPendingUnlinkAccount(null);
                      setUnlinkAuthProof(null);
                    }}
                    className="min-h-[40px] px-4 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(session?.user) && !unlinkAuthProof}
                    onClick={() => handleConfirmUnlinkBank(pendingUnlinkAccount.account_id)}
                    className="min-h-[40px] px-4 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    Confirm Unlink
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Withdrawal Amount Form */}
        <form onSubmit={handleWithdrawSubmit} noValidate className="space-y-5 pt-2 border-t border-[#102342]/10 dark:border-[#F3E4C6]/12">
          <div className="space-y-2">
            <p className="text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]">
              Quick withdrawal amounts
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {PRESET_WITHDRAW_PAISE.map((paise) => (
                <button
                  key={paise}
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => {
                    setAmountInput(String(paise / 100));
                    setSubmitError(null);
                    idempotencyKeyRef.current = `w2b_key_${generateRandomToken(8)}`;
                  }}
                  className="min-h-[44px] px-3 rounded-xl bg-[#F3E4C6] dark:bg-[#0A1628] hover:bg-[#EBD6AE] border border-[#102342]/14 dark:border-[#F3E4C6]/18 text-sm font-bold tabular-nums text-[#102342] dark:text-[#F3E4C6] cursor-pointer"
                >
                  {formatPaiseAsInr(paise)}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="withdraw-amount-inr"
                className="block text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]"
              >
                Withdrawal amount (INR)
              </label>
              <div className="relative">
                <span
                  aria-hidden="true"
                  className="absolute left-4 top-1/2 -translate-y-1/2 text-lg font-bold text-[#102342] dark:text-[#FFB020]"
                >
                  ₹
                </span>
                <input
                  id="withdraw-amount-inr"
                  type="text"
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setSubmitError(null);
                    idempotencyKeyRef.current = `w2b_key_${generateRandomToken(8)}`;
                  }}
                  disabled={isSubmitting}
                  className="w-full min-h-[50px] pl-9 pr-4 rounded-2xl bg-[#F3E4C6]/60 dark:bg-[#0A1628]/75 border border-[#102342]/20 dark:border-[#F3E4C6]/20 text-lg font-bold tabular-nums text-[#102342] dark:text-[#F3E4C6]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="withdraw-note"
                className="block text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]"
              >
                Note (optional)
              </label>
              <input
                id="withdraw-note"
                type="text"
                maxLength={120}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g., Savings transfer"
                className="w-full min-h-[50px] px-3.5 rounded-2xl bg-[#F3E4C6]/60 dark:bg-[#0A1628]/75 border border-[#102342]/20 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6]"
              />
            </div>
          </div>

          {selectedBank && parsedAmount.ok && !amountValidationError && (
            <label className="flex items-start gap-3 rounded-2xl bg-[#F3E4C6]/80 dark:bg-[#0A1628]/75 border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-4 cursor-pointer">
              <input
                type="checkbox"
                checked={reviewConfirmed}
                onChange={(e) => {
                  setReviewConfirmed(e.target.checked);
                  setSubmitError(null);
                }}
                className="mt-0.5 w-4 h-4 accent-[#102342] cursor-pointer"
              />
              <span className="text-xs sm:text-sm text-[#102342] dark:text-[#F3E4C6] leading-relaxed">
                I confirm withdrawing{' '}
                <strong className="tabular-nums">
                  {formatPaiseAsInr(parsedAmount.paise)}
                </strong>{' '}
                (DEMO INR) from my VoicePay Wallet to{' '}
                <strong>
                  {selectedBank.bank_name} ({selectedBank.masked_account_number})
                </strong>
                . Remaining balance will be{' '}
                <strong className="tabular-nums">
                  {formatPaiseAsInr(wallet.available_balance - parsedAmount.paise)}
                </strong>
                .
              </span>
            </label>
          )}

          {session?.user && selectedBank && parsedAmount.ok && !amountValidationError && (
            <TransactionBiometricGate
              user={session.user}
              bindingContext={{
                actionType: 'WALLET_TO_BANK',
                amountPaise: parsedAmount.paise,
                currency: 'INR',
                destinationRef: selectedBank.account_id,
                idempotencyOrIntentKey: idempotencyKeyRef.current,
              }}
              actionSummary={`Wallet-to-Bank withdrawal of ${formatPaiseAsInr(parsedAmount.paise)} to ${selectedBank.bank_name}`}
              onAuthorized={(proof) => {
                setWithdrawAuthProof(proof);
                setSubmitError(null);
              }}
              onAuthorizationInvalidated={() => setWithdrawAuthProof(null)}
            />
          )}

          {(submitError || amountValidationError) && (
            <FeedbackBanner tone="error">
              {submitError ?? amountValidationError}
            </FeedbackBanner>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="submit"
              disabled={
                isSubmitting ||
                !selectedBank ||
                !parsedAmount.ok ||
                Boolean(amountValidationError) ||
                !reviewConfirmed ||
                (Boolean(session?.user) && !withdrawAuthProof)
              }
              className="flex-1 min-h-[50px] px-6 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 disabled:cursor-not-allowed text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4.5 h-4.5 animate-spin" aria-hidden="true" />
                  <span>Processing DEMO Withdrawal…</span>
                </>
              ) : (
                <>
                  <ArrowUpRight className="w-4.5 h-4.5" aria-hidden="true" />
                  <span>
                    Confirm DEMO Withdrawal
                    {parsedAmount.ok ? ` (${formatPaiseAsInr(parsedAmount.paise)})` : ''}
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={onBackToWallet}
              className="min-h-[50px] px-6 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-[#102342] dark:text-[#F3E4C6] font-semibold text-sm transition-colors cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </section>
    </motion.div>
  );
}
