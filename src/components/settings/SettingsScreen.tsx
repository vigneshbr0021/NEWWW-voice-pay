import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  ChevronRight,
  HelpCircle,
  Info,
  KeyRound,
  Lock,
  LogOut,
  Palette,
  Smartphone,
  UserCog,
  WifiOff,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useSettings } from '../../context/SettingsContext';
import { LANGUAGE_OPTIONS } from '../../i18n/translations';
import { AuthenticatedRoute, VoicePayUser } from '../../types/auth';
import { SettingsSectionId } from '../../types/settings';
import {
  AccountPreferencesView,
  AppearanceView,
  NotificationPreferencesView,
} from './AccountAppearanceNotificationsViews';
import {
  DeviceManagementView,
  OfflinePreferencesView,
} from './DevicesAndOfflineViews';
import {
  AboutVoicePayView,
  HelpSupportView,
  HelpTopicId,
} from './HelpAndAboutViews';
import {
  AuthenticationPreferencesView,
  PrivacySecurityView,
} from './PrivacyAndAuthViews';

interface SettingsScreenProps {
  user: VoicePayUser;
  initialSection?: SettingsSectionId;
  initialHelpTopic?: HelpTopicId | null;
  onInitialSectionConsumed?: () => void;
  onNavigate: (route: AuthenticatedRoute) => void;
  onRequestLogout: (customReason?: string) => void;
  onLockNow: () => void;
  onAddAppNotification?: (title: string, message: string) => void;
  onForceSignOutAfterDeviceRevoke: () => Promise<void>;
}

export function SettingsScreen({
  user,
  initialSection = 'dashboard',
  initialHelpTopic = null,
  onInitialSectionConsumed,
  onNavigate,
  onRequestLogout,
  onLockNow,
  onAddAppNotification,
  onForceSignOutAfterDeviceRevoke,
}: SettingsScreenProps) {
  const { settings, resolvedTheme, devices, t } = useSettings();
  const [activeSection, setActiveSection] =
    useState<SettingsSectionId>(initialSection);

  useEffect(() => {
    if (initialSection !== 'dashboard') {
      setActiveSection(initialSection);
      onInitialSectionConsumed?.();
    }
  }, [initialSection, onInitialSectionConsumed]);

  const activeDeviceCount = devices.filter(
    (d) => d.registration_status === 'ACTIVE_DEMO',
  ).length;
  const currentLangLabel =
    LANGUAGE_OPTIONS.find((l) => l.code === settings.language)?.nativeLabel ?? 'English';

  const sections: Array<{
    id: Exclude<SettingsSectionId, 'dashboard'>;
    title: string;
    description: string;
    meta: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'account',
      title: t('settings.section.account'),
      description: t('settings.section.accountDesc'),
      meta: currentLangLabel,
      icon: UserCog,
    },
    {
      id: 'appearance',
      title: t('settings.section.appearance'),
      description: t('settings.section.appearanceDesc'),
      meta:
        settings.theme === 'system'
          ? `System (${resolvedTheme === 'dark' ? 'Dark' : 'Light'})`
          : resolvedTheme === 'dark'
            ? 'Dark'
            : 'Light',
      icon: Palette,
    },
    {
      id: 'notifications',
      title: t('settings.section.notifications'),
      description: t('settings.section.notificationsDesc'),
      meta: `${Object.values(settings.notifications).filter(Boolean).length}/12 active`,
      icon: Bell,
    },
    {
      id: 'privacy',
      title: t('settings.section.privacy'),
      description: t('settings.section.privacyDesc'),
      meta: settings.privacySecurity.autoSessionLock
        ? `Lock: ${settings.privacySecurity.sessionTimeoutMinutes}m`
        : 'Lock off',
      icon: Lock,
    },
    {
      id: 'authentication',
      title: t('settings.section.authentication'),
      description: t('settings.section.authenticationDesc'),
      meta: settings.auth.symbolAuthEnabled ? 'Symbols on' : 'Password only',
      icon: KeyRound,
    },
    {
      id: 'devices',
      title: t('settings.section.devices'),
      description: t('settings.section.devicesDesc'),
      meta: `${activeDeviceCount}/2 demo devices`,
      icon: Smartphone,
    },
    {
      id: 'offline',
      title: t('settings.section.offline'),
      description: t('settings.section.offlineDesc'),
      meta: settings.offline.autoSyncWhenOnline ? 'Auto-sync on' : 'Manual sync',
      icon: WifiOff,
    },
    {
      id: 'help',
      title: t('settings.section.help'),
      description: t('settings.section.helpDesc'),
      meta: 'FAQs · Chat',
      icon: HelpCircle,
    },
    {
      id: 'about',
      title: t('settings.section.about'),
      description: t('settings.section.aboutDesc'),
      meta: 'v0.8.0-dev',
      icon: Info,
    },
  ];

  const handleBackToSettings = () => {
    setActiveSection('dashboard');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <motion.div
      key={activeSection}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {activeSection === 'account' ? (
        <AccountPreferencesView
          user={user}
          onBack={handleBackToSettings}
          onNavigate={onNavigate}
        />
      ) : activeSection === 'appearance' ? (
        <AppearanceView onBack={handleBackToSettings} />
      ) : activeSection === 'notifications' ? (
        <NotificationPreferencesView
          onBack={handleBackToSettings}
          onAddAppNotification={onAddAppNotification}
        />
      ) : activeSection === 'privacy' ? (
        <PrivacySecurityView
          onBack={handleBackToSettings}
          onLockNow={onLockNow}
        />
      ) : activeSection === 'authentication' ? (
        <AuthenticationPreferencesView
          user={user}
          onBack={handleBackToSettings}
        />
      ) : activeSection === 'devices' ? (
        <DeviceManagementView
          onBack={handleBackToSettings}
          onCurrentDeviceRevoked={onForceSignOutAfterDeviceRevoke}
        />
      ) : activeSection === 'offline' ? (
        <OfflinePreferencesView
          user={user}
          onBack={handleBackToSettings}
          onOpenWallet={() => onNavigate('wallet')}
          onOpenTransactions={() => onNavigate('transactions')}
        />
      ) : activeSection === 'help' ? (
        <HelpSupportView
          onBack={handleBackToSettings}
          initialTopic={initialHelpTopic}
        />
      ) : activeSection === 'about' ? (
        <AboutVoicePayView onBack={handleBackToSettings} />
      ) : (
        <>
          {/* Settings Dashboard Top Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('nav.backToHome')}</span>
            </button>

            <span className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
              {t('settings.demoBadge')}
            </span>
          </div>

          {/* Header Summary Card */}
          <section className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-7 space-y-2 shadow-md border border-[#F3E4C6]/12">
            <p className="text-xs font-semibold text-[#FFB020]">
              VoicePay · {user.fullName}
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F3E4C6]">
              {t('settings.title')}
            </h1>
            <p className="text-sm text-[#F3E4C6]/78">{t('settings.subtitle')}</p>
          </section>

          {/* Settings Sections List (9 Detailed Sub-Pages + Logout) */}
          <section
            aria-label="Settings sections"
            className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 overflow-hidden shadow-xs divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12"
          >
            {sections.map((section) => {
              const Icon = section.icon;
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => {
                    setActiveSection(section.id);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="w-full min-h-[68px] px-5 sm:px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-[#F3E4C6]/65 dark:hover:bg-[#172E54]/80 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span className="w-10 h-10 rounded-xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm sm:text-base font-bold text-[#102342] dark:text-[#F3E4C6] truncate">
                        {section.title}
                      </p>
                      <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/72 truncate">
                        {section.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="hidden sm:inline text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
                      {section.meta}
                    </span>
                    <ChevronRight
                      className="w-4.5 h-4.5 text-[#102342]/55 dark:text-[#F3E4C6]/60"
                      aria-hidden="true"
                    />
                  </div>
                </button>
              );
            })}

            {/* 10th Section: Logout with Confirmation Dialog */}
            <button
              type="button"
              onClick={() => onRequestLogout()}
              className="w-full min-h-[68px] px-5 sm:px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-[#FEF2F2] dark:hover:bg-[#3B1219]/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <span className="w-10 h-10 rounded-xl bg-[#B91C1C]/12 dark:bg-[#F87171]/15 text-[#B91C1C] dark:text-[#FCA5A5] flex items-center justify-center shrink-0">
                  <LogOut className="w-5 h-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm sm:text-base font-bold text-[#B91C1C] dark:text-[#FCA5A5]">
                    {t('settings.section.logout')}
                  </p>
                  <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/72 truncate">
                    {t('settings.section.logoutDesc')}
                  </p>
                </div>
              </div>

              <ChevronRight
                className="w-4.5 h-4.5 text-[#B91C1C]/70 dark:text-[#FCA5A5]/70 shrink-0"
                aria-hidden="true"
              />
            </button>
          </section>
        </>
      )}
    </motion.div>
  );
}
