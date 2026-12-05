export type AppLanguage = 'en' | 'hi' | 'kn';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export type SessionTimeoutMinutes = 1 | 5 | 10 | 15;

export type SettingsSectionId =
  | 'dashboard'
  | 'account'
  | 'appearance'
  | 'notifications'
  | 'privacy'
  | 'authentication'
  | 'devices'
  | 'offline'
  | 'help'
  | 'about';

export interface NotificationPreferences {
  incomingPayments: boolean;
  outgoingPayments: boolean;
  bankToWalletUpdates: boolean;
  walletToBankUpdates: boolean;
  walletToWalletUpdates: boolean;
  failedTransactionAlerts: boolean;
  pendingTransactionAlerts: boolean;
  offlineSyncAlerts: boolean;
  suspiciousActivityAlerts: boolean;
  loginDeviceSecurityAlerts: boolean;
  promotionalNotifications: boolean;
  emailNotifications: boolean;
}

export interface PrivacySecurityPreferences {
  autoSessionLock: boolean;
  sessionTimeoutMinutes: SessionTimeoutMinutes;
  requireAuthOnReopen: boolean;
  showWalletBalance: boolean;
  hideSensitiveTransactionDetails: boolean;
}

export interface AuthPreferences {
  preferWebAuthnPasskey: boolean;
  symbolAuthEnabled: boolean;
  strongerAuthAbove2000: boolean;
}

export interface OfflinePaymentPreferences {
  enableOfflinePaymentAttempts: boolean;
  autoSyncWhenOnline: boolean;
  notifyOfflineCreated: boolean;
  notifyOfflineReceived: boolean;
  notifySyncStarts: boolean;
  notifySyncOutcome: boolean;
}

export interface UserSettingsState {
  language: AppLanguage;
  theme: ThemePreference;
  notifications: NotificationPreferences;
  privacySecurity: PrivacySecurityPreferences;
  auth: AuthPreferences;
  offline: OfflinePaymentPreferences;
  updatedAt: string;
}

export interface RegisteredDeviceRecord {
  device_id: string;
  device_name: string;
  device_type: 'Web Browser' | 'Mobile Device' | 'Tablet';
  last_active_at: string;
  registration_status: 'ACTIVE_DEMO' | 'REVOKED';
  is_current_device: boolean;
  is_demo_record: true;
}

export interface SecurityActivityEntry {
  id: string;
  title: string;
  detail: string;
  timestamp: string;
  category: 'login' | 'session' | 'auth' | 'device' | 'settings';
}

export type SupportProblemCategory =
  | 'PAYMENT_ISSUE'
  | 'VOICE_RECOGNITION'
  | 'WALLET_BALANCE'
  | 'OFFLINE_SYNC'
  | 'SECURITY_PRIVACY'
  | 'ACCOUNT_PROFILE'
  | 'OTHER';

export interface SupportTicketSubmission {
  category: SupportProblemCategory;
  description: string;
  relatedTransactionId?: string;
}

export interface SupportTicketRecord {
  ticket_reference: string;
  user_id: string;
  category: SupportProblemCategory;
  description: string;
  related_transaction_id: string | null;
  status: 'DEMO_RECORDED';
  created_at: string;
  disclaimer: string;
}

export interface SupportChatMessage {
  id: string;
  sender: 'user' | 'support';
  text: string;
  timestamp: string;
}

export interface InAppNotificationPreview {
  id: string;
  title: string;
  message: string;
  preferenceKey: keyof NotificationPreferences;
  createdAt: string;
}
