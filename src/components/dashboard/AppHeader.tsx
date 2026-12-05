import React from 'react';
import { Bell, Menu } from 'lucide-react';
import { getUserInitials } from '../../constants/navigation';
import { AuthenticatedRoute, VoicePayUser } from '../../types/auth';
import { BrandMark } from '../BrandMark';

interface AppHeaderProps {
  user: VoicePayUser;
  activeRoute: AuthenticatedRoute;
  unreadCount: number;
  isDrawerOpen: boolean;
  isNotificationsOpen: boolean;
  onOpenDrawer: () => void;
  onToggleNotifications: () => void;
  onNavigate: (route: AuthenticatedRoute) => void;
  menuButtonRef?: React.RefObject<HTMLButtonElement | null>;
  notificationButtonRef?: React.RefObject<HTMLButtonElement | null>;
}

export function AppHeader({
  user,
  activeRoute,
  unreadCount,
  isDrawerOpen,
  isNotificationsOpen,
  onOpenDrawer,
  onToggleNotifications,
  onNavigate,
  menuButtonRef,
  notificationButtonRef,
}: AppHeaderProps) {
  const initials = getUserInitials(user.fullName);

  return (
    <header className="sticky top-0 z-30 w-full bg-[#102342] text-[#F3E4C6] border-b border-[#F3E4C6]/10">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 h-15 flex items-center justify-between gap-3">
        {/* Left: Hamburger menu button */}
        <div className="flex items-center shrink-0">
          <button
            ref={menuButtonRef}
            type="button"
            onClick={onOpenDrawer}
            aria-label="Open navigation menu"
            aria-expanded={isDrawerOpen}
            aria-controls="voicepay-nav-drawer"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#F3E4C6] hover:bg-[#F3E4C6]/10 active:scale-[0.96] transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#FFB020]"
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Center: VoicePay logo/name */}
        <div className="flex items-center justify-center min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            aria-label="VoicePay Home"
            className="min-h-[44px] px-2 rounded-xl flex items-center justify-center hover:bg-[#F3E4C6]/6 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#FFB020]"
          >
            <BrandMark variant="light" size="sm" />
          </button>
        </div>

        {/* Right: Notification bell + Profile shortcut */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <button
            ref={notificationButtonRef}
            type="button"
            onClick={onToggleNotifications}
            aria-label={
              unreadCount > 0
                ? `Notifications, ${unreadCount} unread`
                : 'Notifications, no unread notifications'
            }
            aria-expanded={isNotificationsOpen}
            aria-controls="voicepay-notification-panel"
            className={`relative min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-all cursor-pointer active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-[#FFB020] ${
              isNotificationsOpen
                ? 'bg-[#F3E4C6]/15 text-[#FFB020]'
                : 'text-[#F3E4C6] hover:bg-[#F3E4C6]/10'
            }`}
          >
            <Bell className="w-5 h-5" aria-hidden="true" />
            {unreadCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute top-2 right-2 min-w-[16px] h-4 px-1 rounded-full bg-[#FFB020] text-[#102342] text-[10px] font-bold leading-none flex items-center justify-center tabular-nums ring-2 ring-[#102342]"
              >
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onNavigate('profile')}
            aria-label={`Open profile for ${user.fullName}`}
            aria-current={activeRoute === 'profile' ? 'page' : undefined}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center hover:bg-[#F3E4C6]/10 active:scale-[0.96] transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#FFB020]"
          >
            <span
              className={`w-8 h-8 rounded-full overflow-hidden flex items-center justify-center text-xs font-bold tracking-tight transition-colors ${
                activeRoute === 'profile'
                  ? 'bg-[#FFB020] text-[#102342] ring-2 ring-[#F3E4C6]'
                  : 'bg-[#FFB020] text-[#102342]'
              }`}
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
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
