import React, { useEffect, useRef } from 'react';
import {
  Bell,
  Blocks,
  HelpCircle,
  History,
  Home,
  Loader2,
  Lock,
  LogOut,
  Settings,
  ShieldCheck,
  User,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { AUTH_NAV_ITEMS, getUserInitials } from '../../constants/navigation';
import { useSettings } from '../../context/SettingsContext';
import { TranslationKey } from '../../i18n/translations';
import { AuthenticatedRoute, VoicePayUser } from '../../types/auth';
import { maskMobileNumber } from '../../utils/validation';
import { BrandMark } from '../BrandMark';

const NAV_TRANSLATION_KEYS: Record<AuthenticatedRoute, TranslationKey> = {
  home: 'nav.home',
  wallet: 'nav.wallet',
  contacts: 'nav.contacts',
  transactions: 'nav.transactions',
  shield: 'nav.shield',
  blockchain: 'nav.blockchain',
  security: 'nav.security',
  'enroll-biometric': 'nav.security',
  profile: 'nav.profile',
  notifications: 'nav.notifications',
  settings: 'nav.settings',
  help: 'nav.help',
};

interface NavigationDrawerProps {
  isOpen: boolean;
  user: VoicePayUser;
  activeRoute: AuthenticatedRoute;
  unreadCount: number;
  isLoggingOut: boolean;
  onClose: () => void;
  onNavigate: (route: AuthenticatedRoute) => void;
  onLogout: () => void | Promise<void>;
}

const NAV_ICON_MAP: Record<
  AuthenticatedRoute,
  React.ComponentType<{ className?: string }>
> = {
  home: Home,
  wallet: Wallet,
  contacts: Users,
  transactions: History,
  shield: ShieldCheck,
  blockchain: Blocks,
  security: Lock,
  'enroll-biometric': Lock,
  profile: User,
  notifications: Bell,
  settings: Settings,
  help: HelpCircle,
};

export function NavigationDrawer({
  isOpen,
  user,
  activeRoute,
  unreadCount,
  isLoggingOut,
  onClose,
  onNavigate,
  onLogout,
}: NavigationDrawerProps) {
  const { t } = useSettings();
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  // Escape key & scroll-lock management when drawer is open
  useEffect(() => {
    if (!isOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 30);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen, onClose]);

  const initials = getUserInitials(user.fullName);
  const maskedMobile = maskMobileNumber(user.countryCode, user.mobileNumber);

  const handleSelectRoute = (route: AuthenticatedRoute) => {
    onClose();
    onNavigate(route);
  };

  const handleLogoutClick = async () => {
    onClose();
    await onLogout();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="VoicePay navigation menu"
          id="voicepay-nav-drawer"
        >
          {/* Backdrop — clicking outside closes the drawer */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-[#102342]/60 backdrop-blur-xs"
          />

          {/* Side Drawer Panel */}
          <motion.aside
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-[86vw] max-w-[320px] h-full bg-[#102342] text-[#F3E4C6] flex flex-col shadow-2xl"
          >
            {/* Top Brand & Close Button */}
            <div className="px-5 pt-4 pb-3 flex items-center justify-between gap-3 border-b border-[#F3E4C6]/10">
              <BrandMark variant="light" size="sm" />
              <button
                ref={closeButtonRef}
                type="button"
                onClick={onClose}
                aria-label="Close navigation menu"
                className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl flex items-center justify-center text-[#F3E4C6]/80 hover:text-[#F3E4C6] hover:bg-[#F3E4C6]/10 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#FFB020]"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {/* User Profile Summary */}
            <div className="px-5 py-5 border-b border-[#F3E4C6]/10 flex items-center gap-3.5">
              <div
                aria-hidden="true"
                className="w-12 h-12 rounded-full overflow-hidden bg-[#FFB020] text-[#102342] font-bold text-base flex items-center justify-center shrink-0"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {user.profileImage ? (
                  <img
                    src={user.profileImage}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                ) : (
                  initials
                )}
              </div>
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-[#F3E4C6] truncate">
                  {user.fullName}
                </p>
                <p
                  className="text-xs text-[#F3E4C6]/75 tabular-nums truncate mt-0.5"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {maskedMobile}
                </p>
              </div>
            </div>

            {/* Navigation Items */}
            <nav
              aria-label="Primary VoicePay menu"
              className="flex-1 overflow-y-auto px-3 py-3 space-y-1"
            >
              {AUTH_NAV_ITEMS.map((item) => {
                const Icon = NAV_ICON_MAP[item.id];
                const isActive = activeRoute === item.id;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectRoute(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full min-h-[46px] px-3.5 rounded-xl flex items-center justify-between gap-3 text-sm font-medium transition-colors cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-[#FFB020] ${
                      isActive
                        ? 'bg-[#FFB020] text-[#102342] font-semibold'
                        : 'text-[#F3E4C6]/88 hover:bg-[#F3E4C6]/10 hover:text-[#F3E4C6]'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon
                        className={`w-4.5 h-4.5 shrink-0 ${
                          isActive ? 'text-[#102342]' : 'text-[#FFB020]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">
                        {t(NAV_TRANSLATION_KEYS[item.id])}
                      </span>
                    </span>

                    {item.id === 'notifications' && unreadCount > 0 && (
                      <span
                        className={`text-xs font-semibold tabular-nums shrink-0 ${
                          isActive ? 'text-[#102342]' : 'text-[#FFB020]'
                        }`}
                      >
                        {unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Bottom Logout Action */}
            <div className="p-3 border-t border-[#F3E4C6]/10 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={handleLogoutClick}
                disabled={isLoggingOut}
                className="w-full min-h-[48px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold text-[#F3E4C6] hover:bg-[#F3E4C6]/10 disabled:opacity-60 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#FFB020]"
              >
                {isLoggingOut ? (
                  <Loader2 className="w-4.5 h-4.5 animate-spin text-[#FFB020]" aria-hidden="true" />
                ) : (
                  <LogOut className="w-4.5 h-4.5 text-[#FFB020]" aria-hidden="true" />
                )}
                <span>{isLoggingOut ? t('nav.loggingOut') : t('nav.logout')}</span>
              </button>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
