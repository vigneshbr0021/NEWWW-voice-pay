import React from 'react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

interface FeedbackBannerProps {
  tone: 'error' | 'success' | 'info' | 'demo';
  title?: string;
  children: React.ReactNode;
}

export function FeedbackBanner({ tone, title, children }: FeedbackBannerProps) {
  const styles: Record<
    FeedbackBannerProps['tone'],
    { container: string; iconColor: string; titleColor: string; Icon: React.ComponentType<{ className?: string }> }
  > = {
    error: {
      container:
        'bg-[#FEF2F2] dark:bg-[#3B1219]/75 border-[#B42318]/30 dark:border-[#F87171]/35 text-[#7A271A] dark:text-[#FECACA]',
      iconColor: 'text-[#B42318] dark:text-[#F87171]',
      titleColor: 'text-[#7A271A] dark:text-[#FEE2E2]',
      Icon: AlertCircle,
    },
    success: {
      container:
        'bg-[#F0FDF4] dark:bg-[#0D2E1E]/80 border-[#15803D]/30 dark:border-[#4ADE80]/35 text-[#14532D] dark:text-[#BBF7D0]',
      iconColor: 'text-[#15803D] dark:text-[#4ADE80]',
      titleColor: 'text-[#14532D] dark:text-[#DCFCE7]',
      Icon: CheckCircle2,
    },
    info: {
      container:
        'bg-[#FAF3E3] dark:bg-[#172E54]/85 border-[#102342]/18 dark:border-[#F3E4C6]/18 text-[#102342] dark:text-[#F3E4C6]',
      iconColor: 'text-[#102342] dark:text-[#FFB020]',
      titleColor: 'text-[#102342] dark:text-[#F3E4C6]',
      Icon: Info,
    },
    demo: {
      container:
        'bg-[#FFF8E6] dark:bg-[#2A2210]/85 border-[#C47F05]/35 dark:border-[#FFB020]/35 text-[#102342] dark:text-[#F3E4C6]',
      iconColor: 'text-[#C47F05] dark:text-[#FFB020]',
      titleColor: 'text-[#102342] dark:text-[#FFB020]',
      Icon: Info,
    },
  };

  const { container, iconColor, titleColor, Icon } = styles[tone];

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-xl border px-4 py-3.5 text-sm leading-relaxed flex items-start gap-3 ${container}`}
    >
      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} aria-hidden="true" />
      <div className="min-w-0 space-y-0.5">
        {title && <p className={`font-semibold ${titleColor}`}>{title}</p>}
        <div>{children}</div>
      </div>
    </div>
  );
}
