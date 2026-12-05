import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { setApiAccessTokenGetter } from '../services/api/apiClient';
import { authService } from '../services/authService';
import { AuthSession, OtpChallenge } from '../types/auth';

export interface PendingRegistrationState {
  registrationId: string;
  fullName: string;
  e164Mobile: string;
  email: string;
  mobileVerified: boolean;
  emailVerified: boolean;
  mobileChallenge: OtpChallenge | null;
  emailChallenge: OtpChallenge | null;
}

interface AuthContextValue {
  session: AuthSession | null;
  isAuthenticated: boolean;
  pendingRegistration: PendingRegistrationState | null;
  setPendingRegistration: React.Dispatch<
    React.SetStateAction<PendingRegistrationState | null>
  >;
  establishSession: (newSession: AuthSession) => void;
  updateSessionUser: (
    updates: Partial<Pick<AuthSession['user'], 'fullName' | 'email' | 'profileImage'>>,
  ) => void;
  clearPendingRegistration: () => void;
  logout: () => Promise<void>;
  logoutAllDevices: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Active session is held strictly in React memory (never persisted in localStorage)
  const [session, setSession] = useState<AuthSession | null>(null);
  const [pendingRegistration, setPendingRegistration] =
    useState<PendingRegistrationState | null>(null);
  const tokenRef = useRef<string | null>(null);

  useEffect(() => {
    tokenRef.current = session?.accessToken ?? null;
  }, [session?.accessToken]);

  useEffect(() => {
    setApiAccessTokenGetter(() => tokenRef.current);
    return () => {
      setApiAccessTokenGetter(() => null);
    };
  }, []);

  useEffect(() => {
    if (!session?.expiresAt) return;
    const expiryMs = new Date(session.expiresAt).getTime();
    if (Number.isNaN(expiryMs) || expiryMs <= Date.now()) {
      tokenRef.current = null;
      setSession(null);
      setPendingRegistration(null);
      return;
    }
    const remainingMs = Math.min(expiryMs - Date.now(), 2_147_483_647);
    const timer = window.setTimeout(() => {
      tokenRef.current = null;
      setSession(null);
      setPendingRegistration(null);
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [session?.expiresAt]);

  const establishSession = useCallback((newSession: AuthSession) => {
    tokenRef.current = newSession.accessToken;
    setSession(newSession);
    setPendingRegistration(null);
  }, []);

  const updateSessionUser = useCallback(
    (
      updates: Partial<Pick<AuthSession['user'], 'fullName' | 'email' | 'profileImage'>>,
    ) => {
      setSession((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          user: {
            ...prev.user,
            ...updates,
          },
        };
      });
    },
    [],
  );

  const clearPendingRegistration = useCallback(() => {
    setPendingRegistration(null);
  }, []);

  const logout = useCallback(async () => {
    const token = session?.accessToken;
    setSession(null);
    setPendingRegistration(null);
    if (token) {
      await authService.signOut(token);
    }
  }, [session?.accessToken]);

  const logoutAllDevices = useCallback(async () => {
    const token = session?.accessToken;
    if (token && typeof authService.signOutAllDevices === 'function') {
      await authService.signOutAllDevices(token);
    } else if (token) {
      await authService.signOut(token);
    }
    setSession(null);
    setPendingRegistration(null);
  }, [session?.accessToken]);

  const sessionExpiryMs = session?.expiresAt ? new Date(session.expiresAt).getTime() : NaN;
  const isAuthenticated = Boolean(
    session &&
      session.accessToken &&
      session.user.mobileVerified &&
      session.user.emailVerified &&
      Number.isFinite(sessionExpiryMs) &&
      sessionExpiryMs > Date.now(),
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      isAuthenticated,
      pendingRegistration,
      setPendingRegistration,
      establishSession,
      updateSessionUser,
      clearPendingRegistration,
      logout,
      logoutAllDevices,
    }),
    [
      session,
      isAuthenticated,
      pendingRegistration,
      establishSession,
      updateSessionUser,
      clearPendingRegistration,
      logout,
      logoutAllDevices,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}
