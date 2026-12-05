import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { BlockchainDashboardScreen } from '../components/blockchain/BlockchainDashboardScreen';
import { ContactsScreen } from '../components/contacts/ContactsScreen';
import { AppHeader } from '../components/dashboard/AppHeader';
import { FeaturePlaceholderScreen } from '../components/dashboard/FeaturePlaceholderScreen';
import { HomeDashboard } from '../components/dashboard/HomeDashboard';
import { NavigationDrawer } from '../components/dashboard/NavigationDrawer';
import { NotificationPanel } from '../components/dashboard/NotificationPanel';
import { SessionLockOverlay } from '../components/payment/SessionLockOverlay';
import { ProfileScreen } from '../components/profile/ProfileScreen';
import {
  HelpSupportView,
  HelpTopicId,
} from '../components/settings/HelpAndAboutViews';
import { LogoutConfirmDialog } from '../components/settings/LogoutConfirmDialog';
import { SettingsScreen } from '../components/settings/SettingsScreen';
import { SecurityCentreScreen } from '../components/security/SecurityCentreScreen';
import { VoicePayShieldScreen } from '../components/shield/VoicePayShieldScreen';
import { TransactionHistoryScreen } from '../components/transactions/TransactionHistoryScreen';
import { QrPaymentModal } from '../components/wallet/QrPaymentModal';
import { WalletScreen, WalletSubView } from '../components/wallet/WalletScreen';
import { BiometricEnrollmentScreen } from './BiometricEnrollmentScreen';
import { getFirstName } from '../constants/navigation';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { useSessionProtection } from '../hooks/useSessionProtection';
import { contactsService } from '../services/contacts/contactsService';
import { AuthenticatedRoute } from '../types/auth';
import { AppNotification } from '../types/dashboard';
import { VoicePayContact } from '../types/profile';
import { SettingsSectionId } from '../types/settings';
import { DevContact } from '../types/voice';

interface AuthenticatedHomeScreenProps {
  activeRoute: AuthenticatedRoute;
  onNavigate: (route: AuthenticatedRoute) => void;
  onLogout: () => Promise<void>;
  onLogoutAll?: () => Promise<void>;
}

function createWelcomeNotification(fullName: string): AppNotification {
  const firstName = getFirstName(fullName);
  const timestamp = new Date().toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });

  return {
    id: 'voicepay-welcome-notification',
    title: 'Welcome to VoicePay',
    message: `Hello ${firstName}, your VoicePay account is verified and ready. Manage alerts and security preferences anytime in Settings.`,
    createdAt: `Today · ${timestamp}`,
    read: false,
  };
}

export function AuthenticatedHomeScreen({
  activeRoute,
  onNavigate,
  onLogout,
  onLogoutAll,
}: AuthenticatedHomeScreenProps) {
  const { session } = useAuth();
  const {
    settings,
    t,
    recordSecurityActivity,
    activePreviewToast,
    dismissPreviewToast,
  } = useSettings();

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isLogoutDialogOpen, setIsLogoutDialogOpen] = useState(false);
  const [logoutDialogReason, setLogoutDialogReason] = useState<string | null>(null);
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);
  const [walletInitialSubView, setWalletInitialSubView] =
    useState<WalletSubView>('dashboard');
  const [settingsInitialSection, setSettingsInitialSection] =
    useState<SettingsSectionId>('dashboard');
  const [helpInitialTopic, setHelpInitialTopic] = useState<HelpTopicId | null>(null);
  const [pendingContactForPayment, setPendingContactForPayment] =
    useState<DevContact | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    session ? [createWelcomeNotification(session.user.fullName)] : [],
  );

  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const notificationButtonRef = useRef<HTMLButtonElement | null>(null);

  const userId = session?.user.id;
  const userFullName = session?.user.fullName;

  // Reset welcome notification & transient payment handoff when a different authenticated user signs in
  useEffect(() => {
    if (userId && userFullName) {
      setNotifications([createWelcomeNotification(userFullName)]);
    }
    setPendingContactForPayment(null);
  }, [userId]);

  const handleCloseDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    window.setTimeout(() => {
      menuButtonRef.current?.focus();
    }, 30);
  }, []);

  const handleOpenDrawer = useCallback(() => {
    setIsNotificationsOpen(false);
    setIsDrawerOpen(true);
  }, []);

  const handleToggleNotifications = useCallback(() => {
    setIsDrawerOpen(false);
    setIsNotificationsOpen((prev) => !prev);
  }, []);

  const handleNavigate = useCallback(
    (route: AuthenticatedRoute) => {
      setIsDrawerOpen(false);
      setIsNotificationsOpen(false);
      onNavigate(route);
    },
    [onNavigate],
  );

  const handleMarkAsRead = useCallback((id: string) => {
    setNotifications((prev) =>
      prev.map((item) => (item.id === id ? { ...item, read: true } : item)),
    );
  }, []);

  const handleMarkAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((item) => ({ ...item, read: true })));
  }, []);

  const handleAddAppNotification = useCallback((title: string, message: string) => {
    const timestamp = new Date().toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
    const nextItem: AppNotification = {
      id: `voicepay-alert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      message,
      createdAt: `Just now · ${timestamp}`,
      read: false,
    };
    setNotifications((prev) => [nextItem, ...prev].slice(0, 25));
  }, []);

  const handleStartSendMoneyFromContact = useCallback(
    (contact: VoicePayContact) => {
      const devContact = contactsService.toDevContact(contact.contact_id);
      if (!devContact) return;
      setPendingContactForPayment(devContact);
      handleNavigate('home');
    },
    [handleNavigate],
  );

  const handleConsumePendingContact = useCallback(() => {
    setPendingContactForPayment(null);
  }, []);

  const handleOpenWalletSubView = useCallback(
    (subView: WalletSubView) => {
      setWalletInitialSubView(subView);
      handleNavigate('wallet');
    },
    [handleNavigate],
  );

  const handleOpenHelp = useCallback(
    (topic?: HelpTopicId) => {
      setHelpInitialTopic(topic ?? null);
      handleNavigate('help');
    },
    [handleNavigate],
  );

  const handleRequestLogout = useCallback((customReason?: string) => {
    setIsDrawerOpen(false);
    setIsNotificationsOpen(false);
    setLogoutDialogReason(customReason ?? null);
    setIsLogoutDialogOpen(true);
  }, []);

  const handleLogout = useCallback(async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    setPendingContactForPayment(null);
    setIsQrModalOpen(false);
    setWalletInitialSubView('dashboard');
    setSettingsInitialSection('dashboard');
    setHelpInitialTopic(null);
    try {
      await onLogout();
    } finally {
      setIsLoggingOut(false);
      setIsLogoutDialogOpen(false);
      setLogoutDialogReason(null);
    }
  }, [isLoggingOut, onLogout]);

  const handleSessionEvent = useCallback(
    (title: string, detail: string) => {
      recordSecurityActivity({
        title,
        detail,
        category: 'session',
      });
    },
    [recordSecurityActivity],
  );

  const sessionProtection = useSessionProtection(
    session?.user ?? null,
    handleLogout,
    {
      autoSessionLock: settings.privacySecurity.autoSessionLock,
      sessionTimeoutMinutes: settings.privacySecurity.sessionTimeoutMinutes,
      requireAuthOnReopen: settings.privacySecurity.requireAuthOnReopen,
      onSessionEvent: handleSessionEvent,
    },
  );

  // Defense-in-depth guard: never render authenticated content without a valid verified session
  if (!session || !session.user.mobileVerified || !session.user.emailVerified) {
    return null;
  }

  const { user } = session;
  const unreadCount = notifications.filter((item) => !item.read).length;

  return (
    <div className="min-h-screen w-full bg-[#F3E4C6] dark:bg-[#0A1628] text-[#102342] dark:text-[#F3E4C6] flex flex-col overflow-x-hidden transition-colors duration-200">
      {/* Stage 2 Authenticated Top Header */}
      <AppHeader
        user={user}
        activeRoute={activeRoute}
        unreadCount={unreadCount}
        isDrawerOpen={isDrawerOpen}
        isNotificationsOpen={isNotificationsOpen}
        onOpenDrawer={handleOpenDrawer}
        onToggleNotifications={handleToggleNotifications}
        onNavigate={handleNavigate}
        menuButtonRef={menuButtonRef}
        notificationButtonRef={notificationButtonRef}
      />

      {/* Notification Dropdown / Panel */}
      <NotificationPanel
        isOpen={isNotificationsOpen}
        notifications={notifications}
        onClose={() => setIsNotificationsOpen(false)}
        onMarkAsRead={handleMarkAsRead}
        onMarkAllRead={handleMarkAllRead}
        onNavigate={handleNavigate}
        anchorButtonRef={notificationButtonRef}
      />

      {/* Hamburger Side Navigation Drawer */}
      <NavigationDrawer
        isOpen={isDrawerOpen}
        user={user}
        activeRoute={activeRoute}
        unreadCount={unreadCount}
        isLoggingOut={isLoggingOut}
        onClose={handleCloseDrawer}
        onNavigate={handleNavigate}
        onLogout={() => handleRequestLogout()}
      />

      {/* Active Authenticated Route Content */}
      <main className="flex-1 w-full">
        {activeRoute === 'home' ? (
          <HomeDashboard
            user={user}
            preselectedContact={pendingContactForPayment}
            onPreselectedContactConsumed={handleConsumePendingContact}
            onOpenQrPayment={() => setIsQrModalOpen(true)}
            onOpenWalletAddMoney={() => handleOpenWalletSubView('add-money')}
            onOpenHelp={handleOpenHelp}
          />
        ) : activeRoute === 'wallet' ? (
          <WalletScreen
            user={user}
            initialSubView={walletInitialSubView}
            onSubViewConsumed={() => setWalletInitialSubView('dashboard')}
            onNavigate={handleNavigate}
            onOpenQrPayment={() => setIsQrModalOpen(true)}
            onOpenHelp={handleOpenHelp}
          />
        ) : activeRoute === 'profile' ? (
          <ProfileScreen
            user={user}
            isLoggingOut={isLoggingOut}
            onNavigate={handleNavigate}
            onLogout={() => handleRequestLogout()}
          />
        ) : activeRoute === 'contacts' ? (
          <ContactsScreen
            user={user}
            onBackToHome={() => handleNavigate('home')}
            onStartSendMoney={handleStartSendMoneyFromContact}
          />
        ) : activeRoute === 'transactions' ? (
          <TransactionHistoryScreen
            user={user}
            onNavigate={handleNavigate}
            onOpenWalletAddMoney={() => handleOpenWalletSubView('add-money')}
            onOpenHelp={handleOpenHelp}
          />
        ) : activeRoute === 'shield' ? (
          <VoicePayShieldScreen
            user={user}
            onBackToHome={() => handleNavigate('home')}
          />
        ) : activeRoute === 'blockchain' ? (
          <BlockchainDashboardScreen
            user={user}
            onBackToHome={() => handleNavigate('home')}
          />
        ) : activeRoute === 'security' ? (
          <SecurityCentreScreen
            user={user}
            onNavigate={handleNavigate}
            onLogoutAllDevices={onLogoutAll}
          />
        ) : activeRoute === 'enroll-biometric' ? (
          <BiometricEnrollmentScreen
            onContinueToHome={() => handleNavigate('security')}
          />
        ) : activeRoute === 'settings' ? (
          <SettingsScreen
            user={user}
            initialSection={settingsInitialSection}
            initialHelpTopic={helpInitialTopic}
            onInitialSectionConsumed={() => setSettingsInitialSection('dashboard')}
            onNavigate={handleNavigate}
            onRequestLogout={handleRequestLogout}
            onLockNow={() => sessionProtection.lockSession('manual')}
            onAddAppNotification={handleAddAppNotification}
            onForceSignOutAfterDeviceRevoke={handleLogout}
          />
        ) : activeRoute === 'help' ? (
          <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
            <HelpSupportView
              onBack={() => handleNavigate('home')}
              backLabel={t('nav.backToHome')}
              initialTopic={helpInitialTopic}
            />
          </div>
        ) : (
          <FeaturePlaceholderScreen
            route={activeRoute}
            onBackToHome={() => handleNavigate('home')}
            notifications={notifications}
            onMarkNotificationRead={handleMarkAsRead}
          />
        )}
      </main>

      {/* Stage 6 Dedicated QR Payment Entry Modal (Honest Placeholder) */}
      <QrPaymentModal
        isOpen={isQrModalOpen}
        onClose={() => setIsQrModalOpen(false)}
        onOpenWallet={() => handleOpenWalletSubView('dashboard')}
        onOpenReceive={() => handleOpenWalletSubView('receive')}
        onOpenContacts={() => handleNavigate('contacts')}
      />

      {/* Stage 8 Logout Confirmation Modal (Preserves Wallet & Transaction History) */}
      <LogoutConfirmDialog
        isOpen={isLogoutDialogOpen}
        isLoggingOut={isLoggingOut}
        customReason={logoutDialogReason}
        onCancel={() => {
          if (!isLoggingOut) {
            setIsLogoutDialogOpen(false);
            setLogoutDialogReason(null);
          }
        }}
        onConfirmLogout={handleLogout}
        onLogoutAllDevices={onLogoutAll}
      />

      {/* Stage 8 Floating In-App Demo Notification Preview Toast */}
      <AnimatePresence>
        {activePreviewToast && (
          <motion.aside
            key={activePreviewToast.id}
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            aria-live="polite"
            className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-96 z-40 rounded-2xl bg-[#102342] text-[#F3E4C6] border border-[#FFB020]/45 shadow-2xl p-4 flex items-start gap-3"
          >
            <span className="w-9 h-9 rounded-xl bg-[#FFB020]/18 text-[#FFB020] flex items-center justify-center shrink-0">
              <Bell className="w-4.5 h-4.5" aria-hidden="true" />
            </span>
            <div className="flex-1 min-w-0 space-y-0.5">
              <p className="text-[11px] font-semibold text-[#FFB020]">
                In-App Demo Alert · {activePreviewToast.createdAt}
              </p>
              <p className="text-sm font-bold text-[#F3E4C6] truncate">
                {activePreviewToast.title}
              </p>
              <p className="text-xs text-[#F3E4C6]/82 leading-relaxed">
                {activePreviewToast.message}
              </p>
            </div>
            <button
              type="button"
              onClick={dismissPreviewToast}
              aria-label="Dismiss notification preview"
              className="min-h-[36px] min-w-[36px] -mt-1 -mr-1 rounded-lg flex items-center justify-center text-[#F3E4C6]/70 hover:text-[#F3E4C6] hover:bg-[#F3E4C6]/10 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Session Inactivity / Background Lock Overlay */}
      {sessionProtection.isLocked && (
        <SessionLockOverlay
          user={user}
          reason={sessionProtection.lockReason}
          error={sessionProtection.unlockError}
          isUnlocking={sessionProtection.isUnlocking}
          onUnlock={sessionProtection.unlockWithPassword}
          onLogout={sessionProtection.revokeAndLogout}
        />
      )}
    </div>
  );
}
