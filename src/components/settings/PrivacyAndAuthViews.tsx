import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Delete,
  Fingerprint,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useSettings } from '../../context/SettingsContext';
import {
  paymentAuthAdapter,
  WebAuthnCapabilityReport,
} from '../../services/payment/paymentAuthAdapter';
import {
  SYMBOL_PALETTE,
  SymbolAuthStatus,
  symbolAuthService,
} from '../../services/payment/symbolAuthService';
import { VoicePayUser } from '../../types/auth';
import { PAYMENT_POLICY_CONFIG } from '../../types/payment';
import { SessionTimeoutMinutes } from '../../types/settings';
import { FeedbackBanner } from '../FeedbackBanner';
import { SettingsSubHeader, SettingsToggleRow } from './SettingsToggleRow';

const TIMEOUT_OPTIONS: readonly SessionTimeoutMinutes[] = [1, 5, 10, 15];

function formatActivityTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

interface PrivacySecurityViewProps {
  onBack: () => void;
  onLockNow: () => void;
}

export function PrivacySecurityView({
  onBack,
  onLockNow,
}: PrivacySecurityViewProps) {
  const { settings, updatePrivacySecurity, securityActivity, t } = useSettings();
  const priv = settings.privacySecurity;

  return (
    <div className="space-y-6">
      <SettingsSubHeader
        kicker="Session & Visibility Controls"
        title={t('settings.section.privacy')}
        subtitle={t('settings.section.privacyDesc')}
        onBack={onBack}
      />

      {/* Session Lock & Visibility Toggles */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-5 shadow-xs">
        <div className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12">
          <SettingsToggleRow
            id="privacy-auto-lock"
            label="Automatic session lock"
            description="Automatically lock your VoicePay session after inactivity so your account requires password re-verification."
            checked={priv.autoSessionLock}
            onChange={(val) => updatePrivacySecurity('autoSessionLock', val)}
            actionSlot={
              <button
                type="button"
                onClick={onLockNow}
                className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Lock session now</span>
              </button>
            }
          />

          {/* Session Timeout Selector */}
          <div className="py-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]">
                  Session timeout duration
                </p>
                <p className="text-xs text-[#102342]/72 dark:text-[#F3E4C6]/72">
                  Choose how many minutes of inactivity trigger automatic session lock.
                </p>
              </div>
              <span className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020] tabular-nums inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                {priv.sessionTimeoutMinutes} min
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label="Session timeout minutes"
              className="grid grid-cols-2 sm:grid-cols-4 gap-2"
            >
              {TIMEOUT_OPTIONS.map((minutes) => {
                const active = priv.sessionTimeoutMinutes === minutes;
                return (
                  <button
                    key={minutes}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!priv.autoSessionLock}
                    onClick={() => updatePrivacySecurity('sessionTimeoutMinutes', minutes)}
                    className={`min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-semibold tabular-nums transition-all cursor-pointer disabled:opacity-45 ${
                      active
                        ? 'bg-[#102342] dark:bg-[#FFB020] text-[#FFB020] dark:text-[#102342] ring-2 ring-[#FFB020]'
                        : 'bg-[#F3E4C6]/75 dark:bg-[#0A1628]/70 text-[#102342] dark:text-[#F3E4C6] border border-[#102342]/14 dark:border-[#F3E4C6]/16 hover:border-[#FFB020]'
                    }`}
                  >
                    {minutes} {minutes === 1 ? 'minute' : 'minutes'}
                  </button>
                );
              })}
            </div>
          </div>

          <SettingsToggleRow
            id="privacy-require-reopen"
            label="Require authentication when reopening the application"
            description="Locks your active session when you switch away from this tab and return, requiring re-verification."
            checked={priv.requireAuthOnReopen}
            onChange={(val) => updatePrivacySecurity('requireAuthOnReopen', val)}
          />

          <SettingsToggleRow
            id="privacy-show-wallet-balance"
            label="Show wallet balance"
            description="Directly synced with My Wallet. Disable to mask INR balances as ₹••••• across your wallet overview."
            checked={priv.showWalletBalance}
            onChange={(val) => updatePrivacySecurity('showWalletBalance', val)}
          />

          <SettingsToggleRow
            id="privacy-hide-sensitive-tx"
            label="Hide sensitive transaction details in the interface"
            description="Masks transaction amounts, counterparty phone numbers, and notes in Transaction History until you reveal them."
            checked={priv.hideSensitiveTransactionDetails}
            onChange={(val) =>
              updatePrivacySecurity('hideSensitiveTransactionDetails', val)
            }
          />
        </div>
      </section>

      {/* Login & Security Activity */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-4 shadow-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
              Session Audit Trail (Local Session)
            </p>
            <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
              Login and Security Activity
            </h2>
          </div>
          <ShieldCheck
            className="w-5 h-5 text-[#102342]/70 dark:text-[#FFB020] shrink-0 mt-1"
            aria-hidden="true"
          />
        </div>

        <ul className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12">
          {securityActivity.map((item) => (
            <li
              key={item.id}
              className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]">
                  {item.title}
                </p>
                <p className="text-xs text-[#102342]/72 dark:text-[#F3E4C6]/72">
                  {item.detail}
                </p>
              </div>
              <span className="text-xs text-[#102342]/60 dark:text-[#F3E4C6]/60 tabular-nums shrink-0">
                {formatActivityTime(item.timestamp)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* Privacy Information */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-3 shadow-xs">
        <div className="flex items-center gap-2.5">
          <Shield className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
          <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
            Privacy Information &amp; Storage Boundaries
          </h2>
        </div>
        <p className="text-xs sm:text-sm text-[#102342]/78 dark:text-[#F3E4C6]/78 leading-relaxed">
          VoicePay never stores passwords, session tokens, private keys, or your emoji
          authentication sequence in browser localStorage. Only non-sensitive interface
          preferences (language, theme, alert toggles, and display privacy choices) are saved
          locally so your preferences persist across page refreshes.
        </p>
      </section>
    </div>
  );
}

interface AuthenticationPreferencesViewProps {
  user: VoicePayUser;
  onBack: () => void;
}

type SymbolManageMode =
  | 'idle'
  | 'setup_first'
  | 'setup_confirm'
  | 'change_current'
  | 'change_new'
  | 'change_confirm';

const SEQ_LEN = PAYMENT_POLICY_CONFIG.symbolSequenceLength;

export function AuthenticationPreferencesView({
  user,
  onBack,
}: AuthenticationPreferencesViewProps) {
  const { settings, updateAuthPreferences, recordSecurityActivity, t } = useSettings();
  const [webAuthnReport, setWebAuthnReport] = useState<WebAuthnCapabilityReport | null>(
    null,
  );
  const [symbolStatus, setSymbolStatus] = useState<SymbolAuthStatus>(() =>
    symbolAuthService.getStatus(user.id),
  );
  const [manageMode, setManageMode] = useState<SymbolManageMode>('idle');
  const [entered, setEntered] = useState<string[]>([]);
  const [firstDraft, setFirstDraft] = useState<string[]>([]);
  const [currentDraft, setCurrentDraft] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    paymentAuthAdapter.inspectWebAuthnCapability().then((report) => {
      if (mounted) setWebAuthnReport(report);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const resetEditor = () => {
    setManageMode('idle');
    setEntered([]);
    setFirstDraft([]);
    setCurrentDraft([]);
    setError(null);
  };

  const handleSymbolTap = (symbolId: string) => {
    if (busy || entered.length >= SEQ_LEN) return;
    setError(null);
    setEntered((prev) => [...prev, symbolId]);
  };

  const handleStepSubmit = async () => {
    if (busy || entered.length !== SEQ_LEN) {
      setError(`Please select ${SEQ_LEN} symbols in order.`);
      return;
    }

    setError(null);
    setSuccessNotice(null);

    if (manageMode === 'setup_first') {
      setFirstDraft(entered);
      setEntered([]);
      setManageMode('setup_confirm');
      return;
    }

    if (manageMode === 'setup_confirm') {
      setBusy(true);
      try {
        const res = await symbolAuthService.setInitialSequence(
          user.id,
          firstDraft,
          entered,
        );
        setSymbolStatus(res.status);
        setFirstDraft([]);
        setEntered([]);
        if (!res.ok) {
          setError(res.error ?? 'Could not save symbol sequence.');
          setManageMode('setup_first');
          return;
        }
        setManageMode('idle');
        setSuccessNotice(
          'Private emoji sequence configured and stored as a salted hash in memory (DEMO). For security, the saved sequence is never displayed again.',
        );
        recordSecurityActivity({
          title: 'Private emoji sequence configured',
          detail: 'Stored as salted PBKDF2 hash in development session memory.',
          category: 'auth',
        });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (manageMode === 'change_current') {
      setBusy(true);
      try {
        const check = await symbolAuthService.verifySequence(user.id, entered);
        setSymbolStatus(check.status);
        if (!check.verified) {
          setEntered([]);
          setError(check.message);
          return;
        }
        setCurrentDraft(entered);
        setEntered([]);
        setManageMode('change_new');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (manageMode === 'change_new') {
      setFirstDraft(entered);
      setEntered([]);
      setManageMode('change_confirm');
      return;
    }

    if (manageMode === 'change_confirm') {
      setBusy(true);
      try {
        const res = await symbolAuthService.changeSequence(
          user.id,
          currentDraft,
          firstDraft,
          entered,
        );
        setSymbolStatus(res.status);
        setCurrentDraft([]);
        setFirstDraft([]);
        setEntered([]);
        if (!res.ok) {
          setError(res.error ?? 'Could not update symbol sequence.');
          setManageMode('change_new');
          return;
        }
        setManageMode('idle');
        setSuccessNotice(
          'Private emoji sequence updated and re-hashed (DEMO). Your previous sequence is no longer valid and the new sequence will never be displayed.',
        );
        recordSecurityActivity({
          title: 'Private emoji sequence changed',
          detail: 'Replaced salted hash after confirming current and new sequences.',
          category: 'auth',
        });
      } finally {
        setBusy(false);
      }
    }
  };

  const editorStepTitle: Record<Exclude<SymbolManageMode, 'idle'>, string> = {
    setup_first: 'Step 1 of 2 · Choose your private 4-emoji sequence',
    setup_confirm: 'Step 2 of 2 · Re-enter the same 4-emoji sequence to confirm',
    change_current: 'Step 1 of 3 · Verify your current 4-emoji sequence',
    change_new: 'Step 2 of 3 · Choose your new 4-emoji sequence',
    change_confirm: 'Step 3 of 3 · Confirm your new 4-emoji sequence',
  };

  return (
    <div className="space-y-6">
      <SettingsSubHeader
        kicker="Payment & Sign-In Verification"
        title={t('settings.section.authentication')}
        subtitle={t('settings.section.authenticationDesc')}
        onBack={onBack}
      />

      {/* Device Passkey / WebAuthn Honest Status */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-4 shadow-xs">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] flex items-center justify-center shrink-0">
            <Fingerprint className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
              Device Authentication / Passkey (WebAuthn)
            </h2>
            <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75 leading-relaxed">
              A web page cannot directly access your device&apos;s raw fingerprint sensor or
              camera for biometric authentication. VoicePay checks standard WebAuthn / Passkey
              browser support and provides honest fallback methods until server-signed passkey
              challenges are connected.
            </p>
          </div>
        </div>

        <FeedbackBanner tone="info" title="Detected browser capability">
          {webAuthnReport
            ? webAuthnReport.statusSummary
            : 'Checking WebAuthn passkey support…'}
        </FeedbackBanner>

        <div className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12">
          <SettingsToggleRow
            id="auth-webauthn-pref"
            label="Prefer WebAuthn passkey when backend challenges are available"
            description="Saves your preference to prompt WebAuthn/passkeys first once FastAPI WebAuthn endpoints are live."
            checked={settings.auth.preferWebAuthnPasskey}
            onChange={(val) => updateAuthPreferences('preferWebAuthnPasskey', val)}
          />

          <SettingsToggleRow
            id="auth-stronger-2000"
            label="Stronger authentication for payments above ₹2,000"
            description="Requires multi-factor verification and blocks voice-only approval for transactions above ₹2,000."
            checked={settings.auth.strongerAuthAbove2000}
            onChange={(val) => updateAuthPreferences('strongerAuthAbove2000', val)}
          />
        </div>
      </section>

      {/* Private Emoji / Symbol Sequence Section */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-5 shadow-xs">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
              Development Demo Verification · Never Stored in Plaintext
            </p>
            <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
              Private Emoji / Symbol Sequence Authentication
            </h2>
            <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75 leading-relaxed">
              Your private 4-emoji sequence is hashed with PBKDF2-SHA-256 in session memory
              only (never stored in localStorage, never displayed after saving). Production
              deployments hash and verify sequences strictly server-side.
            </p>
          </div>
        </div>

        <SettingsToggleRow
          id="auth-symbol-enabled"
          label="Enable private symbol authentication"
          description="Allow authorizing DEMO payments using your private 4-emoji sequence alongside your account password."
          checked={settings.auth.symbolAuthEnabled}
          onChange={(val) => updateAuthPreferences('symbolAuthEnabled', val)}
        />

        <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0A1628]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6] inline-flex items-center gap-2">
              {symbolStatus.isConfigured ? (
                <CheckCircle2
                  className="w-4 h-4 text-[#15803D] dark:text-[#4ADE80]"
                  aria-hidden="true"
                />
              ) : (
                <ShieldAlert className="w-4 h-4 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
              )}
              <span>
                {symbolStatus.isConfigured
                  ? 'Private emoji sequence is configured (hidden for security)'
                  : 'No emoji sequence configured yet'}
              </span>
            </p>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
              {symbolStatus.isConfigured
                ? 'Saved sequence is never shown on this page. Use Change Sequence to rotate it.'
                : 'Set a 4-emoji sequence with confirmation to use symbol verification in demo mode.'}
            </p>
          </div>

          {manageMode === 'idle' && (
            <button
              type="button"
              disabled={!settings.auth.symbolAuthEnabled}
              onClick={() => {
                setError(null);
                setSuccessNotice(null);
                setEntered([]);
                setFirstDraft([]);
                setCurrentDraft([]);
                setManageMode(symbolStatus.isConfigured ? 'change_current' : 'setup_first');
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 text-[#102342] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {symbolStatus.isConfigured ? 'Change Symbol Sequence' : 'Configure Symbol Sequence'}
              </span>
            </button>
          )}
        </div>

        {successNotice && <FeedbackBanner tone="success">{successNotice}</FeedbackBanner>}

        {/* Interactive Configure / Change Flow */}
        {manageMode !== 'idle' && (
          <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0A1628]/80 border border-[#102342]/16 dark:border-[#F3E4C6]/18 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
                {editorStepTitle[manageMode]}
              </p>
              <button
                type="button"
                onClick={resetEditor}
                className="min-h-[38px] px-3 rounded-lg text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/10 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
              >
                Cancel
              </button>
            </div>

            {error && <FeedbackBanner tone="error">{error}</FeedbackBanner>}

            {/* Masked 4-slot indicator */}
            <div className="flex items-center justify-between gap-2">
              <div
                className="flex items-center gap-2"
                aria-label={`${entered.length} of ${SEQ_LEN} emojis selected`}
              >
                {Array.from({ length: SEQ_LEN }, (_, idx) => {
                  const filled = idx < entered.length;
                  return (
                    <span
                      key={idx}
                      className={`w-11 h-11 rounded-xl border flex items-center justify-center text-lg font-bold ${
                        filled
                          ? 'bg-[#102342] dark:bg-[#FFB020] border-[#102342] dark:border-[#FFB020] text-[#FFB020] dark:text-[#102342]'
                          : 'bg-[#FAF3E3] dark:bg-[#102342] border-[#102342]/20 dark:border-[#F3E4C6]/22 text-[#102342]/35 dark:text-[#F3E4C6]/35'
                      }`}
                    >
                      {filled ? '•' : idx + 1}
                    </span>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={entered.length === 0 || busy}
                  onClick={() => setEntered((prev) => prev.slice(0, -1))}
                  aria-label="Remove last emoji"
                  className="min-h-[42px] min-w-[42px] rounded-xl border border-[#102342]/18 dark:border-[#F3E4C6]/20 bg-[#FAF3E3] dark:bg-[#102342] text-[#102342] dark:text-[#F3E4C6] disabled:opacity-45 flex items-center justify-center cursor-pointer"
                >
                  <Delete className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={entered.length === 0 || busy}
                  onClick={() => setEntered([])}
                  className="min-h-[42px] px-3 rounded-xl border border-[#102342]/18 dark:border-[#F3E4C6]/20 bg-[#FAF3E3] dark:bg-[#102342] text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] disabled:opacity-45 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2" role="group" aria-label="Emoji keypad">
              {SYMBOL_PALETTE.map((sym) => (
                <button
                  key={sym.id}
                  type="button"
                  disabled={busy || entered.length >= SEQ_LEN}
                  onClick={() => handleSymbolTap(sym.id)}
                  aria-label={sym.label}
                  title={sym.label}
                  className="min-h-[48px] rounded-xl bg-[#FAF3E3] dark:bg-[#102342] hover:bg-[#FFF9EB] dark:hover:bg-[#172E54] active:scale-[0.95] disabled:opacity-50 border border-[#102342]/15 dark:border-[#F3E4C6]/18 hover:border-[#FFB020] text-2xl flex items-center justify-center transition-all cursor-pointer"
                >
                  <span aria-hidden="true">{sym.glyph}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={busy || entered.length !== SEQ_LEN}
              onClick={handleStepSubmit}
              className="w-full min-h-[48px] px-5 rounded-xl bg-[#102342] dark:bg-[#FFB020] hover:bg-[#1B345E] dark:hover:bg-[#ECA014] disabled:opacity-50 text-[#F3E4C6] dark:text-[#102342] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {busy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Processing…</span>
                </>
              ) : (
                <span>
                  {manageMode === 'setup_confirm'
                    ? 'Save Private Sequence'
                    : manageMode === 'change_confirm'
                      ? 'Confirm & Update Sequence'
                      : 'Continue'}
                </span>
              )}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
