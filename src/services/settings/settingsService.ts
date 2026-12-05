import {
  AppLanguage,
  NotificationPreferences,
  RegisteredDeviceRecord,
  SecurityActivityEntry,
  SessionTimeoutMinutes,
  SupportProblemCategory,
  SupportTicketRecord,
  SupportTicketSubmission,
  ThemePreference,
  UserSettingsState,
} from '../../types/settings';
import { generateRandomToken } from '../crypto';

/**
 * STAGE 8 SETTINGS, DEVICES, NOTIFICATIONS & SUPPORT SERVICE
 * ----------------------------------------------------------
 * Prepared for future Python FastAPI backend integration:
 * - GET    /settings
 * - PUT    /settings
 * - GET    /devices
 * - POST   /devices/register
 * - DELETE /devices/{device_id}
 * - GET    /notifications/preferences
 * - PUT    /notifications/preferences
 * - POST   /support/tickets
 *
 * SECURITY & PRIVACY BOUNDARIES:
 * - Persists ONLY non-sensitive UI/user preferences in localStorage.
 * - NEVER stores passwords, authentication tokens, private keys, or emoji sequences
 *   in localStorage.
 * - Clearly labels demo device records, demo support submissions, and in-app
 *   notification previews without claiming real SMS/email/push or hardware attestation.
 */
export const SETTINGS_API_ENDPOINTS = {
  getSettings: 'GET /settings',
  updateSettings: 'PUT /settings',
  getDevices: 'GET /devices',
  registerDevice: 'POST /devices/register',
  revokeDevice: 'DELETE /devices/{device_id}',
  getNotificationPreferences: 'GET /notifications/preferences',
  updateNotificationPreferences: 'PUT /notifications/preferences',
  submitSupportTicket: 'POST /support/tickets',
  plannedBackend: 'Python FastAPI + Pydantic (not yet connected in Stage 8)',
} as const;

export const MAX_REGISTERED_DEVICES_PER_ACCOUNT = 2;

export const SETTINGS_STORAGE_KEY = 'voicepay_stage8_preferences_v1';
export const DEVICES_STORAGE_PREFIX = 'voicepay_stage8_demo_devices_v1_';
export const TICKETS_STORAGE_PREFIX = 'voicepay_stage8_demo_tickets_v1_';

export function createDefaultSettings(): UserSettingsState {
  return {
    language: 'en',
    theme: 'light',
    notifications: {
      incomingPayments: true,
      outgoingPayments: true,
      bankToWalletUpdates: true,
      walletToBankUpdates: true,
      walletToWalletUpdates: true,
      failedTransactionAlerts: true,
      pendingTransactionAlerts: true,
      offlineSyncAlerts: true,
      suspiciousActivityAlerts: true,
      loginDeviceSecurityAlerts: true,
      promotionalNotifications: false,
      emailNotifications: false,
    },
    privacySecurity: {
      autoSessionLock: true,
      sessionTimeoutMinutes: 10,
      requireAuthOnReopen: false,
      showWalletBalance: true,
      hideSensitiveTransactionDetails: false,
    },
    auth: {
      preferWebAuthnPasskey: false,
      symbolAuthEnabled: true,
      strongerAuthAbove2000: true,
    },
    offline: {
      enableOfflinePaymentAttempts: true,
      autoSyncWhenOnline: true,
      notifyOfflineCreated: true,
      notifyOfflineReceived: true,
      notifySyncStarts: true,
      notifySyncOutcome: true,
    },
    updatedAt: new Date().toISOString(),
  };
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage unavailable (private mode / SSR / test runtime)
  }
  return null;
}

const VALID_LANGUAGES = new Set<AppLanguage>(['en', 'hi', 'kn']);
const VALID_THEMES = new Set<ThemePreference>(['light', 'dark', 'system']);
const VALID_TIMEOUTS = new Set<SessionTimeoutMinutes>([1, 5, 10, 15]);

function sanitizeLoadedSettings(raw: unknown): UserSettingsState {
  const defaults = createDefaultSettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;

  const language: AppLanguage = VALID_LANGUAGES.has(obj.language as AppLanguage)
    ? (obj.language as AppLanguage)
    : defaults.language;

  const theme: ThemePreference = VALID_THEMES.has(obj.theme as ThemePreference)
    ? (obj.theme as ThemePreference)
    : defaults.theme;

  const rawNotif = (obj.notifications ?? {}) as Record<string, unknown>;
  const notifications: NotificationPreferences = {
    incomingPayments:
      typeof rawNotif.incomingPayments === 'boolean'
        ? rawNotif.incomingPayments
        : defaults.notifications.incomingPayments,
    outgoingPayments:
      typeof rawNotif.outgoingPayments === 'boolean'
        ? rawNotif.outgoingPayments
        : defaults.notifications.outgoingPayments,
    bankToWalletUpdates:
      typeof rawNotif.bankToWalletUpdates === 'boolean'
        ? rawNotif.bankToWalletUpdates
        : defaults.notifications.bankToWalletUpdates,
    walletToBankUpdates:
      typeof rawNotif.walletToBankUpdates === 'boolean'
        ? rawNotif.walletToBankUpdates
        : defaults.notifications.walletToBankUpdates,
    walletToWalletUpdates:
      typeof rawNotif.walletToWalletUpdates === 'boolean'
        ? rawNotif.walletToWalletUpdates
        : defaults.notifications.walletToWalletUpdates,
    failedTransactionAlerts:
      typeof rawNotif.failedTransactionAlerts === 'boolean'
        ? rawNotif.failedTransactionAlerts
        : defaults.notifications.failedTransactionAlerts,
    pendingTransactionAlerts:
      typeof rawNotif.pendingTransactionAlerts === 'boolean'
        ? rawNotif.pendingTransactionAlerts
        : defaults.notifications.pendingTransactionAlerts,
    offlineSyncAlerts:
      typeof rawNotif.offlineSyncAlerts === 'boolean'
        ? rawNotif.offlineSyncAlerts
        : defaults.notifications.offlineSyncAlerts,
    suspiciousActivityAlerts:
      typeof rawNotif.suspiciousActivityAlerts === 'boolean'
        ? rawNotif.suspiciousActivityAlerts
        : defaults.notifications.suspiciousActivityAlerts,
    loginDeviceSecurityAlerts:
      typeof rawNotif.loginDeviceSecurityAlerts === 'boolean'
        ? rawNotif.loginDeviceSecurityAlerts
        : defaults.notifications.loginDeviceSecurityAlerts,
    promotionalNotifications:
      typeof rawNotif.promotionalNotifications === 'boolean'
        ? rawNotif.promotionalNotifications
        : defaults.notifications.promotionalNotifications,
    emailNotifications:
      typeof rawNotif.emailNotifications === 'boolean'
        ? rawNotif.emailNotifications
        : defaults.notifications.emailNotifications,
  };

  const rawPriv = (obj.privacySecurity ?? {}) as Record<string, unknown>;
  const sessionTimeoutMinutes: SessionTimeoutMinutes = VALID_TIMEOUTS.has(
    rawPriv.sessionTimeoutMinutes as SessionTimeoutMinutes,
  )
    ? (rawPriv.sessionTimeoutMinutes as SessionTimeoutMinutes)
    : defaults.privacySecurity.sessionTimeoutMinutes;

  const rawAuth = (obj.auth ?? {}) as Record<string, unknown>;
  const rawOff = (obj.offline ?? {}) as Record<string, unknown>;

  return {
    language,
    theme,
    notifications,
    privacySecurity: {
      autoSessionLock:
        typeof rawPriv.autoSessionLock === 'boolean'
          ? rawPriv.autoSessionLock
          : defaults.privacySecurity.autoSessionLock,
      sessionTimeoutMinutes,
      requireAuthOnReopen:
        typeof rawPriv.requireAuthOnReopen === 'boolean'
          ? rawPriv.requireAuthOnReopen
          : defaults.privacySecurity.requireAuthOnReopen,
      showWalletBalance:
        typeof rawPriv.showWalletBalance === 'boolean'
          ? rawPriv.showWalletBalance
          : defaults.privacySecurity.showWalletBalance,
      hideSensitiveTransactionDetails:
        typeof rawPriv.hideSensitiveTransactionDetails === 'boolean'
          ? rawPriv.hideSensitiveTransactionDetails
          : defaults.privacySecurity.hideSensitiveTransactionDetails,
    },
    auth: {
      preferWebAuthnPasskey:
        typeof rawAuth.preferWebAuthnPasskey === 'boolean'
          ? rawAuth.preferWebAuthnPasskey
          : defaults.auth.preferWebAuthnPasskey,
      symbolAuthEnabled:
        typeof rawAuth.symbolAuthEnabled === 'boolean'
          ? rawAuth.symbolAuthEnabled
          : defaults.auth.symbolAuthEnabled,
      strongerAuthAbove2000:
        typeof rawAuth.strongerAuthAbove2000 === 'boolean'
          ? rawAuth.strongerAuthAbove2000
          : defaults.auth.strongerAuthAbove2000,
    },
    offline: {
      enableOfflinePaymentAttempts:
        typeof rawOff.enableOfflinePaymentAttempts === 'boolean'
          ? rawOff.enableOfflinePaymentAttempts
          : defaults.offline.enableOfflinePaymentAttempts,
      autoSyncWhenOnline:
        typeof rawOff.autoSyncWhenOnline === 'boolean'
          ? rawOff.autoSyncWhenOnline
          : defaults.offline.autoSyncWhenOnline,
      notifyOfflineCreated:
        typeof rawOff.notifyOfflineCreated === 'boolean'
          ? rawOff.notifyOfflineCreated
          : defaults.offline.notifyOfflineCreated,
      notifyOfflineReceived:
        typeof rawOff.notifyOfflineReceived === 'boolean'
          ? rawOff.notifyOfflineReceived
          : defaults.offline.notifyOfflineReceived,
      notifySyncStarts:
        typeof rawOff.notifySyncStarts === 'boolean'
          ? rawOff.notifySyncStarts
          : defaults.offline.notifySyncStarts,
      notifySyncOutcome:
        typeof rawOff.notifySyncOutcome === 'boolean'
          ? rawOff.notifySyncOutcome
          : defaults.offline.notifySyncOutcome,
    },
    updatedAt:
      typeof obj.updatedAt === 'string' ? obj.updatedAt : defaults.updatedAt,
  };
}

function detectCurrentBrowserLabel(): {
  name: string;
  type: RegisteredDeviceRecord['device_type'];
} {
  if (typeof navigator === 'undefined') {
    return { name: 'Current Browser Session (DEMO)', type: 'Web Browser' };
  }
  const ua = navigator.userAgent || '';
  const isMobile = /Android|iPhone|iPod/i.test(ua);
  const isTablet = /iPad|Tablet/i.test(ua);
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : 'Web Browser';

  const type: RegisteredDeviceRecord['device_type'] = isTablet
    ? 'Tablet'
    : isMobile
      ? 'Mobile Device'
      : 'Web Browser';

  return {
    name: `${browser} on This Device (DEMO)`,
    type,
  };
}

function createInitialDemoDevices(): RegisteredDeviceRecord[] {
  const current = detectCurrentBrowserLabel();
  const now = Date.now();
  return [
    {
      device_id: 'dev_device_current',
      device_name: current.name,
      device_type: current.type,
      last_active_at: new Date(now).toISOString(),
      registration_status: 'ACTIVE_DEMO',
      is_current_device: true,
      is_demo_record: true,
    },
    {
      device_id: 'dev_device_secondary',
      device_name: 'Demo Secondary Android Handset',
      device_type: 'Mobile Device',
      last_active_at: new Date(now - 3 * 60 * 60 * 1000).toISOString(),
      registration_status: 'ACTIVE_DEMO',
      is_current_device: false,
      is_demo_record: true,
    },
  ];
}

export interface ISettingsService {
  loadSettings(): UserSettingsState;
  saveSettings(next: UserSettingsState): UserSettingsState;
  getDevices(userId: string): RegisteredDeviceRecord[];
  registerDemoDevice(
    userId: string,
    name: string,
    type: RegisteredDeviceRecord['device_type'],
  ): { ok: true; device: RegisteredDeviceRecord; devices: RegisteredDeviceRecord[] } | { ok: false; error: string };
  revokeDevice(
    userId: string,
    deviceId: string,
  ): {
    ok: boolean;
    revokedCurrentDevice: boolean;
    devices: RegisteredDeviceRecord[];
    error?: string;
  };
  getSecurityActivity(userId: string): SecurityActivityEntry[];
  appendSecurityActivity(
    userId: string,
    entry: Omit<SecurityActivityEntry, 'id' | 'timestamp'>,
  ): SecurityActivityEntry[];
  getSupportTickets(userId: string): SupportTicketRecord[];
  submitSupportTicket(
    userId: string,
    payload: SupportTicketSubmission,
  ): { ok: true; ticket: SupportTicketRecord } | { ok: false; error: string };
  getDemoSupportChatReply(userMessage: string): string;
}

export class DevSettingsService implements ISettingsService {
  private memorySettings: UserSettingsState | null = null;
  private readonly devicesByUser = new Map<string, RegisteredDeviceRecord[]>();
  private readonly activityByUser = new Map<string, SecurityActivityEntry[]>();
  private readonly ticketsByUser = new Map<string, SupportTicketRecord[]>();

  loadSettings(): UserSettingsState {
    const storage = getSafeStorage();
    if (storage) {
      try {
        const raw = storage.getItem(SETTINGS_STORAGE_KEY);
        if (raw) {
          const parsed = sanitizeLoadedSettings(JSON.parse(raw));
          this.memorySettings = parsed;
          return parsed;
        }
      } catch {
        // Fallback safely to defaults
      }
    }
    if (!this.memorySettings) {
      this.memorySettings = createDefaultSettings();
    }
    return { ...this.memorySettings };
  }

  saveSettings(next: UserSettingsState): UserSettingsState {
    const sanitized = sanitizeLoadedSettings({
      ...next,
      updatedAt: new Date().toISOString(),
    });
    this.memorySettings = sanitized;

    const storage = getSafeStorage();
    if (storage) {
      try {
        storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
      } catch {
        // Storage quota or private browsing fallback
      }
    }
    return sanitized;
  }

  getDevices(userId: string): RegisteredDeviceRecord[] {
    if (!userId) return [];
    const existing = this.devicesByUser.get(userId);
    if (existing) {
      return existing.map((d) => ({ ...d }));
    }

    const storage = getSafeStorage();
    if (storage) {
      try {
        const raw = storage.getItem(`${DEVICES_STORAGE_PREFIX}${userId}`);
        if (raw) {
          const parsed = JSON.parse(raw) as RegisteredDeviceRecord[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            // Ensure current device is active on fresh login if previously revoked
            const hasActiveCurrent = parsed.some(
              (d) => d.is_current_device && d.registration_status === 'ACTIVE_DEMO',
            );
            const normalized = hasActiveCurrent
              ? parsed
              : parsed.map((d) =>
                  d.is_current_device
                    ? {
                        ...d,
                        registration_status: 'ACTIVE_DEMO' as const,
                        last_active_at: new Date().toISOString(),
                      }
                    : d,
                );
            this.devicesByUser.set(userId, normalized);
            return normalized.map((d) => ({ ...d }));
          }
        }
      } catch {
        // Fallback to initial demo devices
      }
    }

    const initial = createInitialDemoDevices();
    this.persistDevices(userId, initial);
    return initial.map((d) => ({ ...d }));
  }

  private persistDevices(userId: string, devices: RegisteredDeviceRecord[]): void {
    this.devicesByUser.set(userId, devices);
    const storage = getSafeStorage();
    if (storage) {
      try {
        storage.setItem(`${DEVICES_STORAGE_PREFIX}${userId}`, JSON.stringify(devices));
      } catch {
        // Ignore storage write errors
      }
    }
  }

  registerDemoDevice(
    userId: string,
    name: string,
    type: RegisteredDeviceRecord['device_type'],
  ):
    | { ok: true; device: RegisteredDeviceRecord; devices: RegisteredDeviceRecord[] }
    | { ok: false; error: string } {
    const cleanName = name.trim();
    if (cleanName.length < 3 || cleanName.length > 60) {
      return {
        ok: false,
        error: 'Device name must be between 3 and 60 characters.',
      };
    }

    const currentDevices = this.getDevices(userId);
    const activeCount = currentDevices.filter(
      (d) => d.registration_status === 'ACTIVE_DEMO',
    ).length;

    if (activeCount >= MAX_REGISTERED_DEVICES_PER_ACCOUNT) {
      return {
        ok: false,
        error: `Maximum of ${MAX_REGISTERED_DEVICES_PER_ACCOUNT} active registered devices per account reached. Revoke an existing device first.`,
      };
    }

    const newDevice: RegisteredDeviceRecord = {
      device_id: `dev_device_${generateRandomToken(4)}`,
      device_name: `${cleanName} (DEMO)`,
      device_type: type,
      last_active_at: new Date().toISOString(),
      registration_status: 'ACTIVE_DEMO',
      is_current_device: false,
      is_demo_record: true,
    };

    const updated = [...currentDevices, newDevice];
    this.persistDevices(userId, updated);
    this.appendSecurityActivity(userId, {
      title: 'Demo device registered',
      detail: `${newDevice.device_name} added (${activeCount + 1}/${MAX_REGISTERED_DEVICES_PER_ACCOUNT} active slots).`,
      category: 'device',
    });

    return { ok: true, device: newDevice, devices: updated.map((d) => ({ ...d })) };
  }

  revokeDevice(
    userId: string,
    deviceId: string,
  ): {
    ok: boolean;
    revokedCurrentDevice: boolean;
    devices: RegisteredDeviceRecord[];
    error?: string;
  } {
    const currentDevices = this.getDevices(userId);
    const target = currentDevices.find((d) => d.device_id === deviceId);
    if (!target) {
      return {
        ok: false,
        revokedCurrentDevice: false,
        devices: currentDevices,
        error: 'Selected device was not found.',
      };
    }

    if (target.registration_status === 'REVOKED') {
      return {
        ok: false,
        revokedCurrentDevice: false,
        devices: currentDevices,
        error: 'This device has already been revoked.',
      };
    }

    const updated = currentDevices.map((d) =>
      d.device_id === deviceId
        ? { ...d, registration_status: 'REVOKED' as const }
        : d,
    );
    this.persistDevices(userId, updated);

    this.appendSecurityActivity(userId, {
      title: target.is_current_device
        ? 'Current demo device revoked'
        : 'Demo device revoked',
      detail: target.is_current_device
        ? `${target.device_name} was revoked. Re-authentication is required.`
        : `${target.device_name} was removed from active demo access.`,
      category: 'device',
    });

    return {
      ok: true,
      revokedCurrentDevice: target.is_current_device,
      devices: updated.map((d) => ({ ...d })),
    };
  }

  getSecurityActivity(userId: string): SecurityActivityEntry[] {
    if (!userId) return [];
    let list = this.activityByUser.get(userId);
    if (!list) {
      const now = new Date().toISOString();
      list = [
        {
          id: `sec_${generateRandomToken(5)}`,
          title: 'Active session started',
          detail: 'Authenticated in current browser session (Stage 1–8 development mode).',
          timestamp: now,
          category: 'login',
        },
      ];
      this.activityByUser.set(userId, list);
    }
    return list.map((item) => ({ ...item }));
  }

  appendSecurityActivity(
    userId: string,
    entry: Omit<SecurityActivityEntry, 'id' | 'timestamp'>,
  ): SecurityActivityEntry[] {
    if (!userId) return [];
    const existing = this.getSecurityActivity(userId);
    const nextEntry: SecurityActivityEntry = {
      ...entry,
      id: `sec_${generateRandomToken(5)}`,
      timestamp: new Date().toISOString(),
    };
    const updated = [nextEntry, ...existing].slice(0, 25);
    this.activityByUser.set(userId, updated);
    return updated.map((item) => ({ ...item }));
  }

  getSupportTickets(userId: string): SupportTicketRecord[] {
    if (!userId) return [];
    const cached = this.ticketsByUser.get(userId);
    if (cached) return cached.map((t) => ({ ...t }));

    const storage = getSafeStorage();
    if (storage) {
      try {
        const raw = storage.getItem(`${TICKETS_STORAGE_PREFIX}${userId}`);
        if (raw) {
          const parsed = JSON.parse(raw) as SupportTicketRecord[];
          if (Array.isArray(parsed)) {
            this.ticketsByUser.set(userId, parsed);
            return parsed.map((t) => ({ ...t }));
          }
        }
      } catch {
        // Ignore parse error
      }
    }
    return [];
  }

  submitSupportTicket(
    userId: string,
    payload: SupportTicketSubmission,
  ): { ok: true; ticket: SupportTicketRecord } | { ok: false; error: string } {
    const validCategories = new Set<SupportProblemCategory>([
      'PAYMENT_ISSUE',
      'VOICE_RECOGNITION',
      'WALLET_BALANCE',
      'OFFLINE_SYNC',
      'SECURITY_PRIVACY',
      'ACCOUNT_PROFILE',
      'OTHER',
    ]);

    if (!validCategories.has(payload.category)) {
      return { ok: false, error: 'Please select a valid problem category.' };
    }

    const description = payload.description.trim();
    if (description.length < 15) {
      return {
        ok: false,
        error: 'Please describe the problem in at least 15 characters so we can record clear details.',
      };
    }
    if (description.length > 1000) {
      return {
        ok: false,
        error: 'Problem description must be 1,000 characters or fewer.',
      };
    }

    const txId = payload.relatedTransactionId?.trim() || null;
    if (txId && !/^[A-Za-z0-9_-]{3,64}$/.test(txId)) {
      return {
        ok: false,
        error:
          'Related transaction ID may only contain letters, numbers, hyphens, or underscores (3–64 characters).',
      };
    }

    const ticket: SupportTicketRecord = {
      ticket_reference: `DEMO-SUP-${generateRandomToken(4).toUpperCase()}`,
      user_id: userId,
      category: payload.category,
      description,
      related_transaction_id: txId,
      status: 'DEMO_RECORDED',
      created_at: new Date().toISOString(),
      disclaimer:
        'DEMO SUPPORT SUBMISSION — Recorded locally in your browser only. No real support ticket was delivered to a live support team.',
    };

    const updated = [ticket, ...this.getSupportTickets(userId)].slice(0, 20);
    this.ticketsByUser.set(userId, updated);

    const storage = getSafeStorage();
    if (storage) {
      try {
        storage.setItem(`${TICKETS_STORAGE_PREFIX}${userId}`, JSON.stringify(updated));
      } catch {
        // Ignore storage errors
      }
    }

    return { ok: true, ticket };
  }

  getDemoSupportChatReply(userMessage: string): string {
    const q = userMessage.toLowerCase();

    if (/offline|sync|internet|pending/.test(q)) {
      return '[Demo Support] Offline transactions may remain pending until your device reconnects and the transaction evidence is verified. Offline payments are not guaranteed to be accepted in every situation. You can review your Reserved Offline Balance and Offline Sync toggles under Settings → Offline Payment Preferences.';
    }

    if (/send|pay|voice|mic|command/.test(q)) {
      return '[Demo Support] To send money: tap the microphone on Home (or type a command like "Pay 500 rupees to Rahul"), confirm the recipient and amount on the review card, and complete authentication. VoicePay never sends money from speech alone.';
    }

    if (/add money|deposit|bank to wallet|recharge/.test(q)) {
      return '[Demo Support] To add DEMO INR credits, open My Wallet → Add Money, choose a preset or custom amount, and confirm. Real UPI, debit card, and bank rails are not connected in this development prototype.';
    }

    if (/withdraw|bank|wallet to bank/.test(q)) {
      return '[Demo Support] Wallet-to-Bank transfers are tracked in Transaction History under the "Wallet to Bank" type. Live bank settlement rails are planned for a future backend stage.';
    }

    if (/symbol|emoji|passkey|biometric|fingerprint|2000|2,000|security|lock/.test(q)) {
      return '[Demo Support] You can configure your private 4-symbol sequence, session auto-lock timeout (1–15 minutes), and ₹2,000+ stronger authentication under Settings → Authentication and Settings → Privacy & Security. Web pages cannot directly read raw fingerprint sensors; VoicePay uses WebAuthn passkeys where supported plus honest development fallbacks.';
    }

    if (/device|revoke|two|2/.test(q)) {
      return '[Demo Support] VoicePay enforces a maximum of 2 active registered devices per account. Open Settings → Device Management to view your demo devices or revoke access. Revoking your current device signs you out immediately.';
    }

    if (/receipt|history|transaction|status|failed|cancel/.test(q)) {
      return '[Demo Support] Open Transaction History from the menu to filter by date, direction, type, status, or Online/Offline mode. Tap any transaction to inspect full details and open a printable or downloadable DEMO receipt.';
    }

    return '[Demo Support] Thanks for reaching out! This is an automated demo support chat (not connected to a live support agent). Ask me about sending money, DEMO wallet recharges, offline payments, transaction receipts, symbol authentication, or device limits — or use "Report a Problem" below to log a demo reference.';
  }
}

export const settingsService: ISettingsService = new DevSettingsService();
