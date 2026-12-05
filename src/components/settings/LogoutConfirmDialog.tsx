import React, { useEffect } from 'react';
import { Loader2, LogOut, ShieldCheck, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useSettings } from '../../context/SettingsContext';

interface LogoutConfirmDialogProps {
  isOpen: boolean;
  isLoggingOut: boolean;
  customReason?: string | null;
  onCancel: () => void;
  onConfirmLogout: () => Promise<void>;
  onLogoutAllDevices?: () => Promise<void>;
}

export function LogoutConfirmDialog({
  isOpen,
  isLoggingOut,
  customReason = null,
  onCancel,
  onConfirmLogout,
  onLogoutAllDevices,
}: LogoutConfirmDialogProps) {
  const { t } = useSettings();

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isLoggingOut) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isLoggingOut, onCancel]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="voicepay-logout-dialog-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => {
              if (!isLoggingOut) onCancel();
            }}
            aria-hidden="true"
            className="fixed inset-0 bg-[#102342]/70 backdrop-blur-xs"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-md rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] text-[#102342] dark:text-[#F3E4C6] border border-[#102342]/16 dark:border-[#F3E4C6]/18 p-6 sm:p-7 shadow-2xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="w-11 h-11 rounded-2xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] flex items-center justify-center shrink-0">
                  <LogOut className="w-5 h-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
                    Session Protection
                  </p>
                  <h2
                    id="voicepay-logout-dialog-title"
                    className="text-lg sm:text-xl font-bold tracking-tight"
                  >
                    {t('logout.dialogTitle')}
                  </h2>
                </div>
              </div>

              <button
                type="button"
                disabled={isLoggingOut}
                onClick={onCancel}
                aria-label={t('logout.cancel')}
                className="min-h-[44px] min-w-[44px] -mt-1 -mr-2 rounded-xl flex items-center justify-center text-[#102342]/70 dark:text-[#F3E4C6]/75 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <p className="text-sm text-[#102342]/80 dark:text-[#F3E4C6]/82 leading-relaxed">
              {customReason ?? t('logout.dialogBody')}
            </p>

            <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0A1628]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3.5 flex items-start gap-2.5 text-xs text-[#102342]/80 dark:text-[#F3E4C6]/80">
              <ShieldCheck
                className="w-4 h-4 text-[#15803D] dark:text-[#4ADE80] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>
                Your DEMO wallet balances, transaction history, profile details, and saved
                language/theme settings remain intact when you sign back in.
              </span>
            </div>

            <div className="flex flex-col gap-2.5 pt-1">
              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isLoggingOut}
                  onClick={onCancel}
                  className="min-h-[46px] px-5 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-sm font-semibold transition-colors cursor-pointer"
                >
                  {t('logout.cancel')}
                </button>
                <button
                  type="button"
                  disabled={isLoggingOut}
                  onClick={onConfirmLogout}
                  className="min-h-[46px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-60 text-[#102342] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {isLoggingOut ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>{t('nav.loggingOut')}</span>
                    </>
                  ) : (
                    <>
                      <LogOut className="w-4 h-4" aria-hidden="true" />
                      <span>{t('logout.confirm')}</span>
                    </>
                  )}
                </button>
              </div>
              {onLogoutAllDevices && (
                <button
                  type="button"
                  disabled={isLoggingOut}
                  onClick={onLogoutAllDevices}
                  className="w-full min-h-[42px] px-4 rounded-xl border border-[#B42318]/25 dark:border-[#FDA29B]/25 text-[#B42318] dark:text-[#FDA29B] hover:bg-[#B42318]/8 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Sign Out All Devices &amp; Revoke All Sessions
                </button>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
