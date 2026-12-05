import React from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { AuthLayout } from '../components/AuthLayout';
import { BrandMark } from '../components/BrandMark';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { useSettings } from '../context/SettingsContext';
import { AuthRoute } from '../types/auth';

interface WelcomeScreenProps {
  onNavigate: (route: AuthRoute) => void;
  notice?: string | null;
  onDismissNotice?: () => void;
}

export function WelcomeScreen({ onNavigate, notice }: WelcomeScreenProps) {
  const { resolvedTheme } = useSettings();

  return (
    <AuthLayout hideBrandOnMobile>
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="space-y-8"
      >
        {notice && (
          <FeedbackBanner tone="info" title="Sign in required">
            {notice}
          </FeedbackBanner>
        )}

        {/* Primary Brand Identity */}
        <div className="space-y-5">
          <BrandMark variant={resolvedTheme === 'dark' ? 'light' : 'dark'} size="lg" />

          <div className="space-y-3 pt-1">
            <p className="text-sm font-semibold tracking-wide text-[#C47F05] dark:text-[#FFB020]">
              Speak. Verify. Transfer. Protect.
            </p>
            <h1 className="text-3xl sm:text-[36px] font-bold leading-[1.16] tracking-tight text-[#102342] dark:text-[#F3E4C6]">
              Welcome to VoicePay
            </h1>
            <p className="text-base leading-relaxed text-[#102342]/80 dark:text-[#F3E4C6]/80 max-w-md">
              Your smarter way to send, receive and protect digital payments.
            </p>
          </div>
        </div>

        {/* Primary Action Card */}
        <div className="bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/16 rounded-2xl p-6 sm:p-7 space-y-4">
          <button
            type="button"
            onClick={() => onNavigate('signup')}
            className="w-full min-h-[50px] px-6 py-3 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.99] text-[#102342] font-semibold text-[15px] inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
          >
            <span>Create Account</span>
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('signin')}
            className="w-full min-h-[50px] px-6 py-3 rounded-xl bg-[#102342] dark:bg-[#172E54] hover:bg-[#1B345E] dark:hover:bg-[#213E6E] active:scale-[0.99] text-[#F3E4C6] border border-transparent dark:border-[#F3E4C6]/18 font-semibold text-[15px] inline-flex items-center justify-center transition-all cursor-pointer whitespace-nowrap"
          >
            Sign In
          </button>

          <div className="pt-3 border-t border-[#102342]/10 dark:border-[#F3E4C6]/12 flex items-start gap-2.5 text-xs text-[#102342]/70 dark:text-[#F3E4C6]/75 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-[#102342] dark:text-[#FFB020] shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              Development build running with an isolated development authentication adapter. No
              real SMS, email, or production backend is connected yet.
            </p>
          </div>
        </div>
      </motion.div>
    </AuthLayout>
  );
}
