import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { BrandMark } from './BrandMark';

interface AuthLayoutProps {
  children: React.ReactNode;
  onBack?: () => void;
  backLabel?: string;
  hideBrandOnMobile?: boolean;
}

export function AuthLayout({
  children,
  onBack,
  backLabel = 'Back',
  hideBrandOnMobile = false,
}: AuthLayoutProps) {
  return (
    <div className="min-h-screen w-full bg-[#F3E4C6] dark:bg-[#0A1628] text-[#102342] dark:text-[#F3E4C6] grid grid-cols-1 lg:grid-cols-12">
      {/* Desktop Left Brand Column — 30% structural Navy surface */}
      <aside className="hidden lg:flex lg:col-span-5 xl:col-span-5 bg-[#102342] text-[#F3E4C6] flex-col justify-between p-12 xl:p-16 relative overflow-hidden">
        {/* Subtle acoustic wave architectural lines */}
        <svg
          aria-hidden="true"
          viewBox="0 0 600 600"
          fill="none"
          className="pointer-events-none absolute -bottom-24 -right-24 w-[460px] h-[460px] opacity-[0.08]"
        >
          <circle cx="300" cy="300" r="110" stroke="#F3E4C6" strokeWidth="1.5" />
          <circle cx="300" cy="300" r="175" stroke="#FFB020" strokeWidth="1.5" />
          <circle cx="300" cy="300" r="240" stroke="#F3E4C6" strokeWidth="1.2" />
          <circle cx="300" cy="300" r="295" stroke="#F3E4C6" strokeWidth="1" />
        </svg>

        <div className="relative z-10">
          <BrandMark variant="light" size="md" />
        </div>

        <div className="relative z-10 space-y-6 max-w-md my-auto py-12">
          <p className="text-sm font-medium tracking-wide text-[#FFB020]">
            Speak. Verify. Transfer. Protect.
          </p>
          <h1 className="text-4xl xl:text-[42px] font-bold leading-[1.15] tracking-tight text-[#F3E4C6]">
            Voice-first INR payments built on verified trust.
          </h1>
          <p className="text-base leading-relaxed text-[#F3E4C6]/80">
            Your smarter way to send, receive and protect digital payments. Start with a
            verified VoicePay account designed for clarity, speed, and security.
          </p>

          <div className="pt-6 border-t border-[#F3E4C6]/15 space-y-3 text-sm text-[#F3E4C6]/75">
            <div className="flex items-start gap-3">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#FFB020] shrink-0" />
              <span>Independent mobile and email verification steps during onboarding</span>
            </div>
            <div className="flex items-start gap-3">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#FFB020] shrink-0" />
              <span>Salted password hashing with zero plaintext credential storage</span>
            </div>
            <div className="flex items-start gap-3">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#FFB020] shrink-0" />
              <span>Modular authentication adapter prepared for Python FastAPI integration</span>
            </div>
          </div>
        </div>

        <footer className="relative z-10 text-xs text-[#F3E4C6]/60 flex items-center gap-2">
          <span>VoicePay Foundation</span>
          <span aria-hidden="true">·</span>
          <span>Stage 1 Development Auth Adapter</span>
        </footer>
      </aside>

      {/* Main Content Canvas — 60% Linen surface / Dark Navy in dark mode */}
      <main className="lg:col-span-7 xl:col-span-7 flex flex-col min-h-screen bg-[#F3E4C6] dark:bg-[#0A1628]">
        {/* Mobile & Back Navigation Header */}
        <header className="w-full px-5 sm:px-8 pt-5 pb-2 flex items-center justify-between gap-4 min-h-[60px]">
          <div className="flex items-center gap-3 min-w-0">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-2 min-h-[44px] px-3 -ml-3 rounded-xl text-sm font-medium text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>{backLabel}</span>
              </button>
            ) : !hideBrandOnMobile ? (
              <div className="lg:hidden">
                <BrandMark variant="dark" size="sm" />
              </div>
            ) : (
              <div />
            )}
          </div>

          {onBack && !hideBrandOnMobile && (
            <div className="lg:hidden shrink-0">
              <BrandMark variant="dark" size="sm" />
            </div>
          )}
        </header>

        {/* Centered Responsive Form / Content Area */}
        <div className="flex-1 flex flex-col justify-center px-5 sm:px-8 md:px-12 py-6 sm:py-10">
          <div className="w-full max-w-[480px] mx-auto">{children}</div>
        </div>

        {/* Quiet Mobile Footer */}
        <footer className="lg:hidden px-5 sm:px-8 py-5 text-center text-xs text-[#102342]/65 dark:text-[#F3E4C6]/65">
          VoicePay · Development Prototype
        </footer>
      </main>
    </div>
  );
}
