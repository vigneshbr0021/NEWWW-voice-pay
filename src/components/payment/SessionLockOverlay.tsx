import React, { useState } from 'react';
import { Loader2, Lock, LogOut } from 'lucide-react';
import { SessionLockReason } from '../../hooks/useSessionProtection';
import { VoicePayUser } from '../../types/auth';
import { BrandMark } from '../BrandMark';
import { FeedbackBanner } from '../FeedbackBanner';
import { PasswordInput } from '../PasswordInput';

interface SessionLockOverlayProps {
  user: VoicePayUser;
  reason: SessionLockReason;
  error: string | null;
  isUnlocking: boolean;
  onUnlock: (password: string) => Promise<boolean>;
  onLogout: () => Promise<void>;
}

export function SessionLockOverlay({
  user,
  reason,
  error,
  isUnlocking,
  onUnlock,
  onLogout,
}: SessionLockOverlayProps) {
  const [password, setPassword] = useState('');

  const reasonText =
    reason === 'background_timeout'
      ? 'VoicePay was locked after being away in the background.'
      : reason === 'inactivity'
        ? 'Your session was locked automatically after inactivity.'
        : 'Your VoicePay session is locked.';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const unlocked = await onUnlock(password);
    if (unlocked) {
      setPassword('');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-lock-title"
      className="fixed inset-0 z-50 bg-[#102342]/85 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-3xl bg-[#FAF3E3] text-[#102342] border border-[#102342]/15 p-6 sm:p-8 space-y-6 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <BrandMark variant="dark" size="sm" />
          <span
            aria-hidden="true"
            className="w-10 h-10 rounded-xl bg-[#102342] text-[#FFB020] flex items-center justify-center shrink-0"
          >
            <Lock className="w-5 h-5" />
          </span>
        </div>

        <div className="space-y-1.5">
          <h2 id="session-lock-title" className="text-xl font-bold text-[#102342]">
            Session locked for {user.fullName}
          </h2>
          <p className="text-sm text-[#102342]/75 leading-relaxed">{reasonText}</p>
        </div>

        {error && <FeedbackBanner tone="error">{error}</FeedbackBanner>}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <PasswordInput
            id="session-unlock-password"
            label="Re-enter account password"
            value={password}
            onChange={setPassword}
            placeholder="Enter your password to resume"
            autoComplete="current-password"
            disabled={isUnlocking}
          />

          <button
            type="submit"
            disabled={isUnlocking}
            className="w-full min-h-[48px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-65 text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            {isUnlocking ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Verifying…</span>
              </>
            ) : (
              <span>Unlock Session</span>
            )}
          </button>

          <button
            type="button"
            onClick={onLogout}
            disabled={isUnlocking}
            className="w-full min-h-[46px] px-5 rounded-xl border border-[#102342]/20 hover:bg-[#102342]/8 text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>Revoke Session &amp; Log Out</span>
          </button>
        </form>
      </div>
    </div>
  );
}
