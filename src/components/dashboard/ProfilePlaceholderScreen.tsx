import React from 'react';
import { ArrowLeft, CheckCircle2, Loader2, LogOut, User } from 'lucide-react';
import { motion } from 'motion/react';
import { getUserInitials } from '../../constants/navigation';
import { VoicePayUser } from '../../types/auth';
import { maskMobileNumber } from '../../utils/validation';
import { FeedbackBanner } from '../FeedbackBanner';

interface ProfilePlaceholderScreenProps {
  user: VoicePayUser;
  isLoggingOut: boolean;
  onBackToHome: () => void;
  onLogout: () => Promise<void>;
}

export function ProfilePlaceholderScreen({
  user,
  isLoggingOut,
  onBackToHome,
  onLogout,
}: ProfilePlaceholderScreenProps) {
  const initials = getUserInitials(user.fullName);
  const maskedMobile = maskMobileNumber(user.countryCode, user.mobileNumber);
  const formattedJoinDate = new Date(user.createdAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  return (
    <motion.div
      key="profile"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6"
    >
      <div>
        <button
          type="button"
          onClick={onBackToHome}
          className="inline-flex items-center gap-2 min-h-[44px] px-3 -ml-3 rounded-xl text-sm font-semibold text-[#102342] hover:bg-[#102342]/8 active:scale-[0.98] transition-all cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Back to Home</span>
        </button>
      </div>

      {/* Profile Summary Card */}
      <section className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-6 sm:p-8 space-y-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div
            aria-hidden="true"
            className="w-16 h-16 rounded-2xl bg-[#102342] text-[#FFB020] font-bold text-xl flex items-center justify-center shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {initials}
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#C47F05]">
              <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>My Profile</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#102342] break-words">
              {user.fullName}
            </h1>
            <p className="text-sm text-[#102342]/75">
              Account identity details from your verified VoicePay session.
            </p>
          </div>
        </div>

        {/* Authenticated User Details (no invented fields or sensitive tokens) */}
        <div className="divide-y divide-[#102342]/10 border-t border-b border-[#102342]/10">
          <ProfileField label="Registered name" value={user.fullName} />
          <ProfileField
            label="Mobile number"
            value={maskedMobile}
            verified={user.mobileVerified}
            mono
          />
          <ProfileField
            label="Email address"
            value={user.email}
            verified={user.emailVerified}
          />
          <ProfileField label="Account created" value={formattedJoinDate} />
        </div>

        <FeedbackBanner tone="demo" title="Profile management coming in a later stage">
          Editing profile details, profile photo uploads, and linked payment preferences will
          be implemented in the dedicated Profile development stage.
        </FeedbackBanner>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={onBackToHome}
            className="min-h-[48px] px-6 rounded-xl bg-[#102342] hover:bg-[#1B345E] active:scale-[0.99] text-[#F3E4C6] font-semibold text-sm inline-flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Back to Home</span>
          </button>

          <button
            type="button"
            onClick={onLogout}
            disabled={isLoggingOut}
            className="min-h-[48px] px-6 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.99] disabled:opacity-65 text-[#102342] font-semibold text-sm inline-flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap"
          >
            {isLoggingOut ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{isLoggingOut ? 'Logging out…' : 'Logout'}</span>
          </button>
        </div>
      </section>
    </motion.div>
  );
}

function ProfileField({
  label,
  value,
  verified,
  mono = false,
}: {
  label: string;
  value: string;
  verified?: boolean;
  mono?: boolean;
}) {
  return (
    <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
      <div className="min-w-0 space-y-0.5">
        <p className="text-xs font-medium text-[#102342]/65">{label}</p>
        <p
          className={`text-sm font-semibold text-[#102342] break-words ${
            mono ? 'tabular-nums' : ''
          }`}
          style={mono ? { fontFamily: 'var(--font-mono)' } : undefined}
        >
          {value}
        </p>
      </div>

      {verified && (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D] whitespace-nowrap shrink-0">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Verified
        </span>
      )}
    </div>
  );
}
