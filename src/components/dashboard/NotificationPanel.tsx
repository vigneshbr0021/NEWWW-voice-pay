import React, { useEffect, useRef } from 'react';
import { Bell, Check, CheckCircle2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { AuthenticatedRoute } from '../../types/auth';
import { AppNotification } from '../../types/dashboard';

interface NotificationPanelProps {
  isOpen: boolean;
  notifications: AppNotification[];
  onClose: () => void;
  onMarkAsRead: (id: string) => void;
  onMarkAllRead: () => void;
  onNavigate: (route: AuthenticatedRoute) => void;
  anchorButtonRef?: React.RefObject<HTMLButtonElement | null>;
}

export function NotificationPanel({
  isOpen,
  notifications,
  onClose,
  onMarkAsRead,
  onMarkAllRead,
  onNavigate,
  anchorButtonRef,
}: NotificationPanelProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        !(anchorButtonRef?.current && anchorButtonRef.current.contains(target))
      ) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen, onClose, anchorButtonRef]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          ref={panelRef}
          id="voicepay-notification-panel"
          role="dialog"
          aria-label="Notifications"
          initial={{ opacity: 0, y: -8, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -6, scale: 0.98 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          className="fixed top-[68px] right-3 left-3 sm:left-auto sm:right-6 sm:w-[376px] z-40 rounded-2xl bg-[#FAF3E3] dark:bg-[#102342] text-[#102342] dark:text-[#F3E4C6] border border-[#102342]/15 dark:border-[#F3E4C6]/18 shadow-xl overflow-hidden"
        >
          {/* Panel Header */}
          <div className="px-4 py-3.5 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
                Notifications
              </h2>
              <p className="text-xs text-[#102342]/65 dark:text-[#F3E4C6]/70">
                {unreadCount > 0
                  ? `${unreadCount} unread notification`
                  : 'All notifications read'}
              </p>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="min-h-[40px] px-2.5 rounded-lg text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Mark read</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close notifications"
                className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-[#102342]/70 dark:text-[#F3E4C6]/75 hover:text-[#102342] dark:hover:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Notification List */}
          <div className="max-h-[60vh] overflow-y-auto divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12">
            {notifications.map((item) => (
              <div
                key={item.id}
                className={`p-4 transition-colors ${
                  item.read
                    ? 'bg-[#FAF3E3] dark:bg-[#102342]'
                    : 'bg-[#FFF9EB] dark:bg-[#172E54]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                      item.read
                        ? 'bg-[#102342]/8 dark:bg-[#F3E4C6]/12 text-[#102342]/60 dark:text-[#F3E4C6]/65'
                        : 'bg-[#102342] dark:bg-[#FFB020] text-[#FFB020] dark:text-[#102342]'
                    }`}
                  >
                    {item.read ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : (
                      <Bell className="w-4 h-4" />
                    )}
                  </span>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]">
                        {item.title}
                      </p>
                      <span className="text-[11px] font-medium text-[#102342]/60 dark:text-[#F3E4C6]/65 whitespace-nowrap shrink-0">
                        {item.read ? 'Read' : 'Unread'}
                      </span>
                    </div>
                    <p className="text-xs text-[#102342]/80 dark:text-[#F3E4C6]/82 leading-relaxed">
                      {item.message}
                    </p>
                    <div className="pt-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#102342]/55 dark:text-[#F3E4C6]/60 tabular-nums">
                        {item.createdAt}
                      </span>
                      {!item.read && (
                        <button
                          type="button"
                          onClick={() => onMarkAsRead(item.id)}
                          className="text-xs font-semibold text-[#102342] dark:text-[#FFB020] underline underline-offset-4 decoration-[#FFB020] decoration-2 cursor-pointer py-1"
                        >
                          Mark as read
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}

            {/* Honest Empty State for Additional Notifications */}
            <div className="px-4 py-5 text-center space-y-1 bg-[#F3E4C6]/45 dark:bg-[#0A1628]/60">
              <p className="text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]">
                In-app demo alerts only
              </p>
              <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70 leading-relaxed">
                Manage alert preferences under Settings → Notifications.
              </p>
            </div>
          </div>

          {/* Footer shortcut to Notifications page */}
          <div className="px-4 py-2.5 border-t border-[#102342]/10 dark:border-[#F3E4C6]/12 bg-[#FAF3E3] dark:bg-[#102342]">
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate('notifications');
              }}
              className="w-full min-h-[40px] rounded-xl text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/6 dark:hover:bg-[#F3E4C6]/10 transition-colors cursor-pointer"
            >
              Open Notifications screen
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
