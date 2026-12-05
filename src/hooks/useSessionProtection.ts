import { useCallback, useEffect, useRef, useState } from 'react';
import { VoicePayUser } from '../types/auth';
import { PAYMENT_POLICY_CONFIG } from '../types/payment';
import { paymentAuthAdapter } from '../services/payment/paymentAuthAdapter';

export type SessionLockReason = 'inactivity' | 'background_timeout' | 'manual' | null;

export interface SessionProtectionOptions {
  autoSessionLock?: boolean;
  sessionTimeoutMinutes?: number;
  requireAuthOnReopen?: boolean;
  onSessionEvent?: (title: string, detail: string) => void;
}

/**
 * Stage 4 / Stage 8 Session Protection Hook
 * -----------------------------------------
 * Monitors inactivity and extended background/reopen transitions using the user's
 * configured Privacy & Security timeout preferences without interrupting harmless
 * navigation between screens.
 */
export function useSessionProtection(
  user: VoicePayUser | null,
  onRevokeAndLogout: () => Promise<void>,
  options: SessionProtectionOptions = {},
) {
  const {
    autoSessionLock = true,
    sessionTimeoutMinutes = Math.round(
      PAYMENT_POLICY_CONFIG.sessionInactivityTimeoutMs / 60_000,
    ),
    requireAuthOnReopen = false,
    onSessionEvent,
  } = options;

  const [isLocked, setIsLocked] = useState(false);
  const [lockReason, setLockReason] = useState<SessionLockReason>(null);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState(false);

  const lastActivityRef = useRef<number>(Date.now());
  const hiddenAtRef = useRef<number | null>(null);
  const onSessionEventRef = useRef(onSessionEvent);
  onSessionEventRef.current = onSessionEvent;

  const inactivityTimeoutMs = Math.max(1, sessionTimeoutMinutes) * 60_000;

  const lockSession = useCallback((reason: Exclude<SessionLockReason, null>) => {
    setIsLocked(true);
    setLockReason(reason);
    setUnlockError(null);
    onSessionEventRef.current?.(
      'Session locked',
      reason === 'inactivity'
        ? 'Automatic inactivity lock engaged.'
        : reason === 'background_timeout'
          ? 'Session locked when returning to VoicePay.'
          : 'Session locked manually.',
    );
  }, []);

  // Reset lock cleanly when user logs out or changes
  useEffect(() => {
    if (!user) {
      setIsLocked(false);
      setLockReason(null);
      setUnlockError(null);
      hiddenAtRef.current = null;
      return;
    }
    lastActivityRef.current = Date.now();
  }, [user]);

  useEffect(() => {
    if (!user) return;

    const recordActivity = () => {
      if (!isLocked) {
        lastActivityRef.current = Date.now();
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        hiddenAtRef.current = Date.now();
      } else if (hiddenAtRef.current !== null) {
        const awayMs = Date.now() - hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (requireAuthOnReopen && awayMs >= 1_500) {
          lockSession('background_timeout');
        } else if (
          autoSessionLock &&
          awayMs >= Math.min(inactivityTimeoutMs, PAYMENT_POLICY_CONFIG.sessionBackgroundLockMs)
        ) {
          lockSession('background_timeout');
        } else {
          lastActivityRef.current = Date.now();
        }
      }
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'touchstart',
    ];
    activityEvents.forEach((evt) =>
      window.addEventListener(evt, recordActivity, { passive: true }),
    );
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const intervalId = window.setInterval(() => {
      if (isLocked || !autoSessionLock) return;
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs >= inactivityTimeoutMs) {
        lockSession('inactivity');
      }
    }, 10_000);

    return () => {
      activityEvents.forEach((evt) =>
        window.removeEventListener(evt, recordActivity),
      );
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [
    user,
    isLocked,
    autoSessionLock,
    inactivityTimeoutMs,
    requireAuthOnReopen,
    lockSession,
  ]);

  const unlockWithPassword = useCallback(
    async (password: string): Promise<boolean> => {
      if (!user || isUnlocking) return false;
      if (!password) {
        setUnlockError('Please enter your account password to unlock.');
        return false;
      }

      setUnlockError(null);
      setIsUnlocking(true);

      try {
        const ok = await paymentAuthAdapter.verifyAccountPassword(user, password);
        if (!ok) {
          setUnlockError('Incorrect password. Please try again or log out safely.');
          return false;
        }
        lastActivityRef.current = Date.now();
        setIsLocked(false);
        setLockReason(null);
        onSessionEventRef.current?.(
          'Session unlocked',
          'Re-verified account password to resume session.',
        );
        return true;
      } finally {
        setIsUnlocking(false);
      }
    },
    [user, isUnlocking],
  );

  const revokeAndLogout = useCallback(async () => {
    setIsLocked(false);
    setLockReason(null);
    setUnlockError(null);
    await onRevokeAndLogout();
  }, [onRevokeAndLogout]);

  return {
    isLocked,
    lockReason,
    unlockError,
    isUnlocking,
    lockSession,
    unlockWithPassword,
    revokeAndLogout,
  };
}
