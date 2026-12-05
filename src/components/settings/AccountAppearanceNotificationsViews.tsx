import React, { useState } from 'react';
import {
  Bell,
  Check,
  Globe,
  Monitor,
  Moon,
  Sun,
  User,
} from 'lucide-react';
import { useSettings } from '../../context/SettingsContext';
import { LANGUAGE_OPTIONS } from '../../i18n/translations';
import { AuthenticatedRoute, VoicePayUser } from '../../types/auth';
import { NotificationPreferences, ThemePreference } from '../../types/settings';
import { maskMobileNumber } from '../../utils/validation';
import { FeedbackBanner } from '../FeedbackBanner';
import { SettingsSubHeader, SettingsToggleRow } from './SettingsToggleRow';

interface AccountPreferencesViewProps {
  user: VoicePayUser;
  onBack: () => void;
  onNavigate: (route: AuthenticatedRoute) => void;
}

export function AccountPreferencesView({
  user,
  onBack,
  onNavigate,
}: AccountPreferencesViewProps) {
  const { settings, setLanguage, t } = useSettings();
  const [savedFeedback, setSavedFeedback] = useState(false);

  const handleSelectLanguage = (code: typeof settings.language) => {
    setLanguage(code);
    setSavedFeedback(true);
    window.setTimeout(() => setSavedFeedback(false), 3000);
  };

  return (
    <div className="space-y-6">
      <SettingsSubHeader
        kicker="Account & Localization"
        title={t('settings.section.account')}
        subtitle={t('settings.section.accountDesc')}
        onBack={onBack}
      />

      {/* Language Preferences */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-5 shadow-xs">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] flex items-center justify-center shrink-0">
            <Globe className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
              {t('account.languageTitle')}
            </h2>
            <p className="text-xs sm:text-sm text-[#102342]/75 dark:text-[#F3E4C6]/75 leading-relaxed">
              {t('account.languageDesc')}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" role="radiogroup" aria-label="Interface language">
          {LANGUAGE_OPTIONS.map((option) => {
            const active = settings.language === option.code;
            return (
              <button
                key={option.code}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleSelectLanguage(option.code)}
                className={`min-h-[68px] p-4 rounded-2xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                  active
                    ? 'bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342] border-[#102342] dark:border-[#FFB020] ring-2 ring-[#FFB020]/60'
                    : 'bg-[#F3E4C6]/65 dark:bg-[#0A1628]/70 text-[#102342] dark:text-[#F3E4C6] border-[#102342]/14 dark:border-[#F3E4C6]/16 hover:border-[#FFB020]'
                }`}
              >
                <div>
                  <p className="text-base font-bold">{option.nativeLabel}</p>
                  <p
                    className={`text-xs ${
                      active
                        ? 'text-[#F3E4C6]/75 dark:text-[#102342]/75'
                        : 'text-[#102342]/65 dark:text-[#F3E4C6]/65'
                    }`}
                  >
                    {option.englishLabel}
                  </p>
                </div>
                {active && (
                  <Check
                    className="w-5 h-5 text-[#FFB020] dark:text-[#102342] shrink-0"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>

        {savedFeedback && (
          <FeedbackBanner tone="success">{t('account.savedNotice')}</FeedbackBanner>
        )}
      </section>

      {/* Account Identity Summary (never translated) */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-4 shadow-xs">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] flex items-center justify-center shrink-0">
              <User className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
                Registered Account Details
              </h2>
              <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
                Personal names, mobile numbers, and IDs stay in their original form across languages.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('profile')}
            className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {t('nav.profile')}
          </button>
        </div>

        <dl className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12 text-sm">
          <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
            <dt className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">Account Holder</dt>
            <dd className="font-semibold text-[#102342] dark:text-[#F3E4C6]">{user.fullName}</dd>
          </div>
          <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
            <dt className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">Masked Mobile</dt>
            <dd
              className="font-semibold text-[#102342] dark:text-[#F3E4C6] tabular-nums"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {maskMobileNumber(user.countryCode, user.mobileNumber)}
            </dd>
          </div>
          <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
            <dt className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">Email</dt>
            <dd className="font-semibold text-[#102342] dark:text-[#F3E4C6] break-all">
              {user.email}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

interface AppearanceViewProps {
  onBack: () => void;
}

export function AppearanceView({ onBack }: AppearanceViewProps) {
  const { settings, resolvedTheme, systemPrefersDark, setTheme, t } = useSettings();

  const themeOptions: Array<{
    id: ThemePreference;
    label: string;
    description: string;
    icon: React.ComponentType<{ className?: string }>;
    previewBg: string;
    previewCard: string;
    previewAccent: string;
  }> = [
    {
      id: 'light',
      label: t('appearance.light'),
      description: t('appearance.lightDesc'),
      icon: Sun,
      previewBg: '#F3E4C6',
      previewCard: '#102342',
      previewAccent: '#FFB020',
    },
    {
      id: 'dark',
      label: t('appearance.dark'),
      description: t('appearance.darkDesc'),
      icon: Moon,
      previewBg: '#0A1628',
      previewCard: '#172E54',
      previewAccent: '#FFB020',
    },
    {
      id: 'system',
      label: t('appearance.system'),
      description: `${t('appearance.systemDesc')} (currently ${systemPrefersDark ? 'Dark' : 'Light'})`,
      icon: Monitor,
      previewBg: systemPrefersDark ? '#0A1628' : '#F3E4C6',
      previewCard: '#102342',
      previewAccent: '#FFB020',
    },
  ];

  return (
    <div className="space-y-6">
      <SettingsSubHeader
        kicker="Display & Theme"
        title={t('settings.section.appearance')}
        subtitle={t('settings.section.appearanceDesc')}
        onBack={onBack}
      />

      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
            {t('appearance.title')}
          </h2>
          <span className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
            Active theme: {resolvedTheme === 'dark' ? 'Dark Mode' : 'Light Mode'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5" role="radiogroup" aria-label="Appearance theme">
          {themeOptions.map((opt) => {
            const Icon = opt.icon;
            const active = settings.theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setTheme(opt.id)}
                className={`p-4 rounded-2xl border text-left space-y-3.5 transition-all cursor-pointer ${
                  active
                    ? 'bg-[#102342] dark:bg-[#172E54] text-[#F3E4C6] border-[#FFB020] ring-2 ring-[#FFB020]'
                    : 'bg-[#F3E4C6]/65 dark:bg-[#0A1628]/70 text-[#102342] dark:text-[#F3E4C6] border-[#102342]/14 dark:border-[#F3E4C6]/16 hover:border-[#FFB020]'
                }`}
              >
                {/* Mini Theme Swatch */}
                <div
                  className="h-16 rounded-xl border border-[#102342]/15 p-2.5 flex items-end justify-between"
                  style={{ backgroundColor: opt.previewBg }}
                  aria-hidden="true"
                >
                  <div
                    className="w-2/3 h-7 rounded-lg"
                    style={{ backgroundColor: opt.previewCard }}
                  />
                  <div
                    className="w-6 h-6 rounded-md"
                    style={{ backgroundColor: opt.previewAccent }}
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-bold">
                      <Icon className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
                      {opt.label}
                    </span>
                    {active && (
                      <Check className="w-4 h-4 text-[#FFB020] shrink-0" aria-hidden="true" />
                    )}
                  </div>
                  <p
                    className={`text-xs leading-relaxed ${
                      active
                        ? 'text-[#F3E4C6]/80'
                        : 'text-[#102342]/70 dark:text-[#F3E4C6]/70'
                    }`}
                  >
                    {opt.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
          Theme preference applies across Home, Wallet, Contacts, Transactions, Profile, and
          Settings, and persists automatically across page refreshes.
        </p>
      </section>
    </div>
  );
}

interface NotificationPreferencesViewProps {
  onBack: () => void;
  onAddAppNotification?: (title: string, message: string) => void;
}

const NOTIFICATION_ITEMS: ReadonlyArray<{
  key: keyof NotificationPreferences;
  label: string;
  description: string;
  sampleTitle: string;
  sampleMessage: string;
}> = [
  {
    key: 'incomingPayments',
    label: 'Incoming payment notifications',
    description: 'Show an in-app alert when a DEMO incoming transfer is recorded.',
    sampleTitle: 'Demo Incoming Payment',
    sampleMessage: 'DEMO PREVIEW: ₹500.00 incoming credit recorded (no real money moved).',
  },
  {
    key: 'outgoingPayments',
    label: 'Outgoing payment notifications',
    description: 'Show an in-app alert when an approved DEMO outgoing payment completes.',
    sampleTitle: 'Demo Outgoing Payment',
    sampleMessage: 'DEMO PREVIEW: ₹250.00 outgoing payment completed in demo mode.',
  },
  {
    key: 'bankToWalletUpdates',
    label: 'Bank-to-wallet deposit updates',
    description: 'Notify when DEMO credits are added to your VoicePay Wallet.',
    sampleTitle: 'Demo Bank-to-Wallet Credit',
    sampleMessage: 'DEMO PREVIEW: ₹1,000.00 DEMO credit added to your available balance.',
  },
  {
    key: 'walletToBankUpdates',
    label: 'Wallet-to-bank withdrawal updates',
    description: 'Notify on status updates for Wallet-to-Bank transfer records.',
    sampleTitle: 'Demo Wallet-to-Bank Update',
    sampleMessage: 'DEMO PREVIEW: Wallet-to-Bank transfer status updated in history.',
  },
  {
    key: 'walletToWalletUpdates',
    label: 'Wallet-to-wallet transfer updates',
    description: 'Notify when peer-to-peer VoicePay wallet transfers settle or update.',
    sampleTitle: 'Demo Wallet-to-Wallet Update',
    sampleMessage: 'DEMO PREVIEW: Peer wallet transfer recorded in Transaction History.',
  },
  {
    key: 'failedTransactionAlerts',
    label: 'Failed transaction alerts',
    description: 'Alert immediately if a payment fails balance, policy, or auth checks.',
    sampleTitle: 'Demo Failed Transaction Alert',
    sampleMessage: 'DEMO PREVIEW: A demo payment attempt could not be completed. No funds moved.',
  },
  {
    key: 'pendingTransactionAlerts',
    label: 'Pending transaction alerts',
    description: 'Notify when a transaction remains in Initiated, Pending, or Processing state.',
    sampleTitle: 'Demo Pending Transaction Alert',
    sampleMessage: 'DEMO PREVIEW: Transaction is pending confirmation or verification.',
  },
  {
    key: 'offlineSyncAlerts',
    label: 'Offline transaction synchronization alerts',
    description: 'Notify when queued offline records begin synchronizing or reconcile.',
    sampleTitle: 'Demo Offline Sync Alert',
    sampleMessage: 'DEMO PREVIEW: Offline synchronization state changed for a pending record.',
  },
  {
    key: 'suspiciousActivityAlerts',
    label: 'Suspicious activity alerts',
    description: 'High-priority in-app notice for unusual attempts or repeated auth failures.',
    sampleTitle: 'Demo Security Alert',
    sampleMessage: 'DEMO PREVIEW: Unusual authentication attempts detected on your account.',
  },
  {
    key: 'loginDeviceSecurityAlerts',
    label: 'Login and device security alerts',
    description: 'Alert when a new session starts or a registered device is added/revoked.',
    sampleTitle: 'Demo Login & Device Alert',
    sampleMessage: 'DEMO PREVIEW: Device registration or session security settings changed.',
  },
  {
    key: 'promotionalNotifications',
    label: 'Promotional notifications',
    description: 'Optional feature announcements and VoicePay product tips.',
    sampleTitle: 'VoicePay Product Tip (DEMO)',
    sampleMessage: 'DEMO PREVIEW: Try voice commands in English, Hindi, or Kannada on Home.',
  },
  {
    key: 'emailNotifications',
    label: 'Email notifications',
    description: 'Preference flag for future FastAPI email summaries (no real emails sent in Stage 8).',
    sampleTitle: 'Email Preference Preview (In-App Only)',
    sampleMessage: 'DEMO PREVIEW: Email alerts are enabled for future backend delivery. No real email was sent.',
  },
];

export function NotificationPreferencesView({
  onBack,
  onAddAppNotification,
}: NotificationPreferencesViewProps) {
  const {
    settings,
    updateNotificationPref,
    triggerDemoNotificationPreview,
    t,
  } = useSettings();
  const [previewNotice, setPreviewNotice] = useState<{
    tone: 'info' | 'demo';
    text: string;
  } | null>(null);

  const handlePreview = (item: (typeof NOTIFICATION_ITEMS)[number]) => {
    const res = triggerDemoNotificationPreview(
      item.key,
      item.sampleTitle,
      item.sampleMessage,
    );
    if (res.shown) {
      onAddAppNotification?.(item.sampleTitle, item.sampleMessage);
    }
    setPreviewNotice({
      tone: res.shown ? 'demo' : 'info',
      text: res.reason,
    });
  };

  return (
    <div className="space-y-6">
      <SettingsSubHeader
        kicker="Alerts & Delivery Preferences"
        title={t('settings.section.notifications')}
        subtitle={t('settings.section.notificationsDesc')}
        onBack={onBack}
      />

      <FeedbackBanner tone="demo" title="In-app demo preview only">
        VoicePay saves every notification preference locally and previews enabled alerts in-app.
        Real SMS, email, and push delivery are not connected until the backend notification
        service is integrated (`GET/PUT /notifications/preferences`).
      </FeedbackBanner>

      {previewNotice && (
        <FeedbackBanner tone={previewNotice.tone}>{previewNotice.text}</FeedbackBanner>
      )}

      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12 shadow-xs">
        {NOTIFICATION_ITEMS.map((item) => (
          <SettingsToggleRow
            key={item.key}
            id={`notif-toggle-${item.key}`}
            label={item.label}
            description={item.description}
            checked={settings.notifications[item.key]}
            onChange={(nextVal) => updateNotificationPref(item.key, nextVal)}
            actionSlot={
              <button
                type="button"
                onClick={() => handlePreview(item)}
                className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Preview demo alert</span>
              </button>
            }
          />
        ))}
      </section>
    </div>
  );
}
