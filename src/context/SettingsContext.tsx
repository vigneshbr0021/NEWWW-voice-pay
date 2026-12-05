import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { translateText, TranslationKey } from '../i18n/translations';
import { settingsService } from '../services/settings/settingsService';
import {
  AppLanguage,
  AuthPreferences,
  InAppNotificationPreview,
  NotificationPreferences,
  OfflinePaymentPreferences,
  PrivacySecurityPreferences,
  RegisteredDeviceRecord,
  ResolvedTheme,
  SecurityActivityEntry,
  SupportTicketRecord,
  SupportTicketSubmission,
  ThemePreference,
  UserSettingsState,
} from '../types/settings';
import { useAuth } from './AuthContext';

interface SettingsContextValue {
  settings: UserSettingsState;
  resolvedTheme: ResolvedTheme;
  systemPrefersDark: boolean;
  t: (key: TranslationKey) => string;
  setLanguage: (language: AppLanguage) => void;
  setTheme: (theme: ThemePreference) => void;
  updateNotificationPref: <K extends keyof NotificationPreferences>(
    key: K,
    value: NotificationPreferences[K],
  ) => void;
  updatePrivacySecurity: <K extends keyof PrivacySecurityPreferences>(
    key: K,
    value: PrivacySecurityPreferences[K],
  ) => void;
  updateAuthPreferences: <K extends keyof AuthPreferences>(
    key: K,
    value: AuthPreferences[K],
  ) => void;
  updateOfflinePreferences: <K extends keyof OfflinePaymentPreferences>(
    key: K,
    value: OfflinePaymentPreferences[K],
  ) => void;
  devices: RegisteredDeviceRecord[];
  registerDemoDevice: (
    name: string,
    type: RegisteredDeviceRecord['device_type'],
  ) => { ok: true; device: RegisteredDeviceRecord } | { ok: false; error: string };
  revokeDevice: (deviceId: string) => {
    ok: boolean;
    revokedCurrentDevice: boolean;
    error?: string;
  };
  securityActivity: SecurityActivityEntry[];
  recordSecurityActivity: (
    entry: Omit<SecurityActivityEntry, 'id' | 'timestamp'>,
  ) => void;
  supportTickets: SupportTicketRecord[];
  submitSupportTicket: (
    payload: SupportTicketSubmission,
  ) => { ok: true; ticket: SupportTicketRecord } | { ok: false; error: string };
  activePreviewToast: InAppNotificationPreview | null;
  dismissPreviewToast: () => void;
  triggerDemoNotificationPreview: (
    preferenceKey: keyof NotificationPreferences,
    title: string,
    message: string,
  ) => { shown: boolean; reason: string };
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

function detectSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;

  const [settings, setSettings] = useState<UserSettingsState>(() =>
    settingsService.loadSettings(),
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    detectSystemPrefersDark(),
  );
  const [devices, setDevices] = useState<RegisteredDeviceRecord[]>([]);
  const [securityActivity, setSecurityActivity] = useState<SecurityActivityEntry[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicketRecord[]>([]);
  const [activePreviewToast, setActivePreviewToast] =
    useState<InAppNotificationPreview | null>(null);

  // Watch OS color scheme changes for System Default theme support
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };
    setSystemPrefersDark(media.matches);
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  const resolvedTheme: ResolvedTheme =
    settings.theme === 'system'
      ? systemPrefersDark
        ? 'dark'
        : 'light'
      : settings.theme;

  // Apply Tailwind v4 `.dark` class & document language consistently across the whole app
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', resolvedTheme === 'dark');
    document.documentElement.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = settings.language;
  }, [settings.language]);

  // Load user-scoped demo devices, security activity, and support tickets when authenticated user changes
  useEffect(() => {
    if (!userId) {
      setDevices([]);
      setSecurityActivity([]);
      setSupportTickets([]);
      return;
    }
    setDevices(settingsService.getDevices(userId));
    setSecurityActivity(settingsService.getSecurityActivity(userId));
    setSupportTickets(settingsService.getSupportTickets(userId));
  }, [userId]);

  const persistUpdate = useCallback(
    (updater: (prev: UserSettingsState) => UserSettingsState) => {
      setSettings((prev) => settingsService.saveSettings(updater(prev)));
    },
    [],
  );

  const setLanguage = useCallback(
    (language: AppLanguage) => {
      persistUpdate((prev) => ({ ...prev, language }));
      if (userId) {
        setSecurityActivity(
          settingsService.appendSecurityActivity(userId, {
            title: 'Interface language updated',
            detail: `Language switched to ${language.toUpperCase()}.`,
            category: 'settings',
          }),
        );
      }
    },
    [persistUpdate, userId],
  );

  const setTheme = useCallback(
    (theme: ThemePreference) => {
      persistUpdate((prev) => ({ ...prev, theme }));
    },
    [persistUpdate],
  );

  const updateNotificationPref = useCallback(
    <K extends keyof NotificationPreferences>(
      key: K,
      value: NotificationPreferences[K],
    ) => {
      persistUpdate((prev) => ({
        ...prev,
        notifications: {
          ...prev.notifications,
          [key]: value,
        },
      }));
    },
    [persistUpdate],
  );

  const updatePrivacySecurity = useCallback(
    <K extends keyof PrivacySecurityPreferences>(
      key: K,
      value: PrivacySecurityPreferences[K],
    ) => {
      persistUpdate((prev) => ({
        ...prev,
        privacySecurity: {
          ...prev.privacySecurity,
          [key]: value,
        },
      }));
      if (userId && (key === 'autoSessionLock' || key === 'sessionTimeoutMinutes' || key === 'requireAuthOnReopen')) {
        setSecurityActivity(
          settingsService.appendSecurityActivity(userId, {
            title: 'Session security preference updated',
            detail:
              key === 'sessionTimeoutMinutes'
                ? `Session inactivity timeout set to ${String(value)} minute(s).`
                : key === 'autoSessionLock'
                  ? `Automatic session lock ${value ? 'enabled' : 'disabled'}.`
                  : `Require authentication on reopen ${value ? 'enabled' : 'disabled'}.`,
            category: 'session',
          }),
        );
      }
    },
    [persistUpdate, userId],
  );

  const updateAuthPreferences = useCallback(
    <K extends keyof AuthPreferences>(key: K, value: AuthPreferences[K]) => {
      persistUpdate((prev) => ({
        ...prev,
        auth: {
          ...prev.auth,
          [key]: value,
        },
      }));
      if (userId) {
        setSecurityActivity(
          settingsService.appendSecurityActivity(userId, {
            title: 'Authentication preference updated',
            detail: `${key} set to ${value ? 'enabled' : 'disabled'}.`,
            category: 'auth',
          }),
        );
      }
    },
    [persistUpdate, userId],
  );

  const updateOfflinePreferences = useCallback(
    <K extends keyof OfflinePaymentPreferences>(
      key: K,
      value: OfflinePaymentPreferences[K],
    ) => {
      persistUpdate((prev) => ({
        ...prev,
        offline: {
          ...prev.offline,
          [key]: value,
        },
      }));
    },
    [persistUpdate],
  );

  const registerDemoDevice = useCallback(
    (name: string, type: RegisteredDeviceRecord['device_type']) => {
      if (!userId) {
        return { ok: false as const, error: 'Sign in required to register a device.' };
      }
      const res = settingsService.registerDemoDevice(userId, name, type);
      if (res.ok) {
        setDevices(res.devices);
        setSecurityActivity(settingsService.getSecurityActivity(userId));
        return { ok: true as const, device: res.device };
      }
      return res;
    },
    [userId],
  );

  const revokeDevice = useCallback(
    (deviceId: string) => {
      if (!userId) {
        return {
          ok: false,
          revokedCurrentDevice: false,
          error: 'Sign in required to revoke a device.',
        };
      }
      const res = settingsService.revokeDevice(userId, deviceId);
      setDevices(res.devices);
      setSecurityActivity(settingsService.getSecurityActivity(userId));
      return {
        ok: res.ok,
        revokedCurrentDevice: res.revokedCurrentDevice,
        error: res.error,
      };
    },
    [userId],
  );

  const recordSecurityActivity = useCallback(
    (entry: Omit<SecurityActivityEntry, 'id' | 'timestamp'>) => {
      if (!userId) return;
      setSecurityActivity(settingsService.appendSecurityActivity(userId, entry));
    },
    [userId],
  );

  const submitSupportTicket = useCallback(
    (payload: SupportTicketSubmission) => {
      if (!userId) {
        return { ok: false as const, error: 'Please sign in to submit a report.' };
      }
      const res = settingsService.submitSupportTicket(userId, payload);
      if (res.ok) {
        setSupportTickets(settingsService.getSupportTickets(userId));
      }
      return res;
    },
    [userId],
  );

  const dismissPreviewToast = useCallback(() => {
    setActivePreviewToast(null);
  }, []);

  const triggerDemoNotificationPreview = useCallback(
    (
      preferenceKey: keyof NotificationPreferences,
      title: string,
      message: string,
    ): { shown: boolean; reason: string } => {
      if (!settings.notifications[preferenceKey]) {
        return {
          shown: false,
          reason:
            'This alert category is currently disabled in your Notification Preferences. Enable it to preview the in-app alert.',
        };
      }

      const preview: InAppNotificationPreview = {
        id: `preview_${Date.now()}`,
        title,
        message,
        preferenceKey,
        createdAt: new Date().toLocaleTimeString(undefined, {
          hour: 'numeric',
          minute: '2-digit',
        }),
      };
      setActivePreviewToast(preview);
      return {
        shown: true,
        reason: 'In-app demo notification preview displayed (no real SMS, email, or push sent).',
      };
    },
    [settings.notifications],
  );

  // Auto-dismiss preview toast after 5.5s
  useEffect(() => {
    if (!activePreviewToast) return;
    const timer = window.setTimeout(() => {
      setActivePreviewToast(null);
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [activePreviewToast]);

  const t = useCallback(
    (key: TranslationKey) => translateText(settings.language, key),
    [settings.language],
  );

  const value = useMemo<SettingsContextValue>(
    () => ({
      settings,
      resolvedTheme,
      systemPrefersDark,
      t,
      setLanguage,
      setTheme,
      updateNotificationPref,
      updatePrivacySecurity,
      updateAuthPreferences,
      updateOfflinePreferences,
      devices,
      registerDemoDevice,
      revokeDevice,
      securityActivity,
      recordSecurityActivity,
      supportTickets,
      submitSupportTicket,
      activePreviewToast,
      dismissPreviewToast,
      triggerDemoNotificationPreview,
    }),
    [
      settings,
      resolvedTheme,
      systemPrefersDark,
      t,
      setLanguage,
      setTheme,
      updateNotificationPref,
      updatePrivacySecurity,
      updateAuthPreferences,
      updateOfflinePreferences,
      devices,
      registerDemoDevice,
      revokeDevice,
      securityActivity,
      recordSecurityActivity,
      supportTickets,
      submitSupportTicket,
      activePreviewToast,
      dismissPreviewToast,
      triggerDemoNotificationPreview,
    ],
  );

  return (
    <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
  );
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error('useSettings must be used inside a SettingsProvider.');
  }
  return ctx;
}
