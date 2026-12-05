import React from 'react';
import {
  ArrowLeft,
  Bell,
  Blocks,
  CheckCircle2,
  HelpCircle,
  History,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { motion } from 'motion/react';
import { PLACEHOLDER_FEATURES } from '../../constants/navigation';
import { AuthenticatedRoute } from '../../types/auth';
import { AppNotification } from '../../types/dashboard';
import { FeedbackBanner } from '../FeedbackBanner';

interface FeaturePlaceholderScreenProps {
  route: Exclude<AuthenticatedRoute, 'home' | 'profile' | 'enroll-biometric' | 'security'>;
  onBackToHome: () => void;
  notifications?: AppNotification[];
  onMarkNotificationRead?: (id: string) => void;
}

const FEATURE_ICON_MAP: Record<
  Exclude<AuthenticatedRoute, 'home' | 'profile' | 'enroll-biometric' | 'security'>,
  React.ComponentType<{ className?: string }>
> = {
  wallet: Wallet,
  contacts: Users,
  transactions: History,
  shield: ShieldCheck,
  blockchain: Blocks,
  notifications: Bell,
  settings: Settings,
  help: HelpCircle,
};

export function FeaturePlaceholderScreen({
  route,
  onBackToHome,
  notifications = [],
  onMarkNotificationRead,
}: FeaturePlaceholderScreenProps) {
  const meta = PLACEHOLDER_FEATURES[route];
  const Icon = FEATURE_ICON_MAP[route];

  return (
    <motion.div
      key={route}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6"
    >
      {/* Back to Home control */}
      <div>
        <button
          type="button"
          onClick={onBackToHome}
          className="inline-flex items-center gap-2 min-h-[44px] px-3 -ml-3 rounded-xl text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 active:scale-[0.98] transition-all cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Back to Home</span>
        </button>
      </div>

      {/* Placeholder Feature Card */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/16 p-6 sm:p-8 space-y-6 shadow-sm">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            className="w-12 h-12 rounded-2xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] flex items-center justify-center shrink-0"
          >
            <Icon className="w-6 h-6" />
          </span>
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">{meta.subtitle}</p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#102342] dark:text-[#F3E4C6]">
              {meta.title}
            </h1>
          </div>
        </div>

        <p className="text-sm sm:text-base text-[#102342]/80 dark:text-[#F3E4C6]/82 leading-relaxed">
          {meta.description}
        </p>

        <FeedbackBanner
          tone="demo"
          title={
            route === 'notifications'
              ? 'In-App Development Notification Center'
              : 'Development Preview Notice'
          }
        >
          {route === 'notifications'
            ? 'In-app session alerts and security updates appear here. External SMS, email, and push delivery channels are simulated in development mode.'
            : meta.stageNotice}
        </FeedbackBanner>

        {/* Notifications view displays the real welcome notification + honest empty state */}
        {route === 'notifications' && (
          <div className="pt-2 space-y-3">
            <h2 className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">Current notifications</h2>
            <div className="rounded-2xl border border-[#102342]/12 dark:border-[#F3E4C6]/15 divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12 overflow-hidden bg-[#F3E4C6]/45 dark:bg-[#0A1628]/60">
              {notifications.map((item) => (
                <div
                  key={item.id}
                  className={`p-4 flex items-start justify-between gap-4 ${
                    item.read
                      ? 'bg-[#FAF3E3] dark:bg-[#102342]'
                      : 'bg-[#FFF9EB] dark:bg-[#172E54]'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]">{item.title}</p>
                      <span className="text-xs text-[#102342]/55 dark:text-[#F3E4C6]/60">
                        · {item.read ? 'Read' : 'Unread'}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-[#102342]/80 dark:text-[#F3E4C6]/82 leading-relaxed">
                      {item.message}
                    </p>
                    <p className="text-xs text-[#102342]/55 dark:text-[#F3E4C6]/55 tabular-nums">{item.createdAt}</p>
                  </div>

                  {!item.read && onMarkNotificationRead ? (
                    <button
                      type="button"
                      onClick={() => onMarkNotificationRead(item.id)}
                      className="min-h-[40px] px-3 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Mark as read
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#15803D] dark:text-[#4ADE80] shrink-0 pt-1">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Read
                    </span>
                  )}
                </div>
              ))}

              <div className="p-4 text-xs text-[#102342]/70 dark:text-[#F3E4C6]/72">
                No additional notifications yet. Payment confirmations and account alerts will
                appear here once activated.
              </div>
            </div>
          </div>
        )}

        <div className="pt-2">
          <button
            type="button"
            onClick={onBackToHome}
            className="min-h-[48px] px-6 rounded-xl bg-[#102342] hover:bg-[#1B345E] active:scale-[0.99] text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Return to Home</span>
          </button>
        </div>
      </section>
    </motion.div>
  );
}
