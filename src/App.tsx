import React, { useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SettingsProvider } from './context/SettingsContext';
import { AuthenticatedHomeScreen } from './screens/AuthenticatedHomeScreen';
import { BiometricEnrollmentScreen } from './screens/BiometricEnrollmentScreen';
import { ForgotPasswordScreen } from './screens/ForgotPasswordScreen';
import { OtpVerificationScreen } from './screens/OtpVerificationScreen';
import { SignInScreen } from './screens/SignInScreen';
import { SignUpScreen } from './screens/SignUpScreen';
import { WelcomeScreen } from './screens/WelcomeScreen';
import { authService } from './services/authService';
import { AuthenticatedRoute, AuthRoute } from './types/auth';

const ROUTE_TO_HASH: Record<AuthRoute, string> = {
  welcome: '#/',
  signup: '#/signup',
  'verify-mobile': '#/verify-mobile',
  'verify-email': '#/verify-email',
  signin: '#/signin',
  'forgot-password': '#/forgot-password',
  home: '#/home',
  wallet: '#/wallet',
  contacts: '#/contacts',
  transactions: '#/transactions',
  shield: '#/shield',
  blockchain: '#/blockchain',
  security: '#/security',
  'enroll-biometric': '#/enroll-biometric',
  profile: '#/profile',
  notifications: '#/notifications',
  settings: '#/settings',
  help: '#/help',
};

const HASH_TO_ROUTE: Record<string, AuthRoute> = {
  '': 'welcome',
  '#': 'welcome',
  '#/': 'welcome',
  '#/welcome': 'welcome',
  '#/signup': 'signup',
  '#/verify-mobile': 'verify-mobile',
  '#/verify-email': 'verify-email',
  '#/signin': 'signin',
  '#/forgot-password': 'forgot-password',
  '#/home': 'home',
  '#/wallet': 'wallet',
  '#/contacts': 'contacts',
  '#/transactions': 'transactions',
  '#/shield': 'shield',
  '#/blockchain': 'blockchain',
  '#/security': 'security',
  '#/enroll-biometric': 'enroll-biometric',
  '#/profile': 'profile',
  '#/notifications': 'notifications',
  '#/settings': 'settings',
  '#/help': 'help',
};

const PROTECTED_ROUTES: ReadonlySet<AuthRoute> = new Set<AuthenticatedRoute>([
  'home',
  'wallet',
  'contacts',
  'transactions',
  'shield',
  'blockchain',
  'security',
  'enroll-biometric',
  'profile',
  'notifications',
  'settings',
  'help',
]);
const PUBLIC_AUTH_ROUTES: ReadonlySet<AuthRoute> = new Set([
  'welcome',
  'signup',
  'verify-mobile',
  'verify-email',
  'signin',
  'forgot-password',
]);

function isProtectedRoute(route: AuthRoute): route is AuthenticatedRoute {
  return PROTECTED_ROUTES.has(route);
}

function parseRouteFromHash(hash: string): AuthRoute {
  const pathOnly = hash.split('?')[0].trim().toLowerCase();
  return HASH_TO_ROUTE[pathOnly] ?? 'welcome';
}

function hasIncomingSharedLink(): boolean {
  if (typeof window === 'undefined') return false;
  const searchParams = new URLSearchParams(window.location.search);
  const hashQuery = window.location.hash.includes('?')
    ? new URLSearchParams(window.location.hash.slice(window.location.hash.indexOf('?') + 1))
    : null;
  return Boolean(
    searchParams.get('shared_url') ||
      searchParams.get('shared_text') ||
      hashQuery?.get('shared_url') ||
      hashQuery?.get('shared_text'),
  );
}

function VoicePayRouter() {
  const {
    isAuthenticated,
    pendingRegistration,
    setPendingRegistration,
    establishSession,
    clearPendingRegistration,
    logout,
    logoutAllDevices,
  } = useAuth();

  const [pendingSharedLinkRedirect, setPendingSharedLinkRedirect] = useState<boolean>(() =>
    hasIncomingSharedLink(),
  );
  const [route, setRoute] = useState<AuthRoute>(() => {
    const parsed = parseRouteFromHash(window.location.hash);
    if (hasIncomingSharedLink() && parsed === 'welcome') {
      return 'shield';
    }
    return parsed;
  });
  const [welcomeNotice, setWelcomeNotice] = useState<string | null>(null);
  const [signInMessage, setSignInMessage] = useState<string | null>(null);

  const navigate = useCallback(
    (nextRoute: AuthRoute, options?: { signInMessage?: string; welcomeNotice?: string }) => {
      if (options?.signInMessage !== undefined) {
        setSignInMessage(options.signInMessage);
      } else if (nextRoute !== 'signin') {
        setSignInMessage(null);
      }

      if (options?.welcomeNotice !== undefined) {
        setWelcomeNotice(options.welcomeNotice);
      } else if (nextRoute !== 'welcome') {
        setWelcomeNotice(null);
      }

      const targetHash = ROUTE_TO_HASH[nextRoute];
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
      setRoute(nextRoute);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [],
  );

  const handleLogout = useCallback(async () => {
    navigate('welcome');
    await logout();
  }, [logout, navigate]);

  const handleLogoutAll = useCallback(async () => {
    navigate('welcome', {
      welcomeNotice: 'Signed out of all active VoicePay sessions.',
    });
    await logoutAllDevices();
  }, [logoutAllDevices, navigate]);

  // Synchronize SPA route with browser hash changes (Back/Forward or manual hash edits)
  useEffect(() => {
    const handleHashChange = () => {
      const requested = parseRouteFromHash(window.location.hash);
      setRoute(requested);
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Strict route protection guard
  useEffect(() => {
    // 1. Block unauthenticated access to any protected dashboard route
    if (isProtectedRoute(route) && !isAuthenticated) {
      navigate('welcome', {
        welcomeNotice:
          pendingSharedLinkRedirect
            ? 'Please sign in or create an account to inspect the shared link safely in VoicePay Shield.'
            : 'Please sign in or create an account to access your VoicePay dashboard.',
      });
      return;
    }

    // 2. Keep authenticated users inside the authenticated experience (honoring pending shared-link Shield review)
    if (PUBLIC_AUTH_ROUTES.has(route) && isAuthenticated) {
      if (pendingSharedLinkRedirect) {
        setPendingSharedLinkRedirect(false);
        navigate('shield');
        return;
      }
      navigate('home');
      return;
    }

    // 3. Enforce independent OTP step ordering during sign-up
    if (route === 'verify-mobile') {
      if (!pendingRegistration || !pendingRegistration.mobileChallenge) {
        navigate('signup');
        return;
      }
      if (pendingRegistration.mobileVerified && pendingRegistration.emailChallenge) {
        navigate('verify-email');
        return;
      }
    }

    if (route === 'verify-email') {
      if (!pendingRegistration) {
        navigate('signup');
        return;
      }
      if (!pendingRegistration.mobileVerified || !pendingRegistration.emailChallenge) {
        navigate('verify-mobile');
      }
    }
  }, [route, isAuthenticated, pendingRegistration, navigate]);

  // Protected screens: never render without verified authentication
  if (isProtectedRoute(route)) {
    if (!isAuthenticated) {
      return null;
    }
    if (route === 'enroll-biometric') {
      return (
        <BiometricEnrollmentScreen
          onContinueToHome={() => {
            if (pendingSharedLinkRedirect) {
              setPendingSharedLinkRedirect(false);
              navigate('shield');
              return;
            }
            navigate('home');
          }}
        />
      );
    }
    return (
      <AuthenticatedHomeScreen
        activeRoute={route}
        onNavigate={(next) => navigate(next)}
        onLogout={handleLogout}
        onLogoutAll={handleLogoutAll}
      />
    );
  }

  // Step 1 of registration verification: Mobile OTP
  if (route === 'verify-mobile' && pendingRegistration?.mobileChallenge) {
    return (
      <OtpVerificationScreen
        channel="mobile"
        challenge={pendingRegistration.mobileChallenge}
        stepLabel="Step 1 of 2 · Mobile verification"
        onVerifyCode={async (code) => {
          const result = await authService.verifyRegistrationMobileOtp(
            pendingRegistration.registrationId,
            pendingRegistration.mobileChallenge!.challengeId,
            code,
          );
          setPendingRegistration((prev) =>
            prev
              ? {
                  ...prev,
                  mobileVerified: result.mobileVerified,
                  emailVerified: result.emailVerified,
                  mobileChallenge: null,
                  emailChallenge: result.emailChallenge,
                }
              : null,
          );
          navigate('verify-email');
        }}
        onResendSuccess={(updatedChallenge) => {
          setPendingRegistration((prev) =>
            prev ? { ...prev, mobileChallenge: updatedChallenge } : null,
          );
        }}
        onBack={() => {
          clearPendingRegistration();
          navigate('signup');
        }}
        backLabel="Edit details"
      />
    );
  }

  // Step 2 of registration verification: Email OTP (independent from mobile verification)
  if (
    route === 'verify-email' &&
    pendingRegistration?.mobileVerified &&
    pendingRegistration.emailChallenge
  ) {
    return (
      <OtpVerificationScreen
        channel="email"
        challenge={pendingRegistration.emailChallenge}
        stepLabel="Step 2 of 2 · Email verification"
        previousStepCompletedLabel={`Mobile number ${pendingRegistration.e164Mobile} verified. Complete email verification to finish creating your account.`}
        onVerifyCode={async (code) => {
          const session = await authService.verifyRegistrationEmailOtp(
            pendingRegistration.registrationId,
            pendingRegistration.emailChallenge!.challengeId,
            code,
          );
          establishSession(session);
          navigate('enroll-biometric');
        }}
        onResendSuccess={(updatedChallenge) => {
          setPendingRegistration((prev) =>
            prev ? { ...prev, emailChallenge: updatedChallenge } : null,
          );
        }}
        onBack={() => {
          clearPendingRegistration();
          navigate('signup');
        }}
        backLabel="Restart sign-up"
      />
    );
  }

  if (route === 'signup') {
    return <SignUpScreen onNavigate={(next) => navigate(next)} />;
  }

  if (route === 'signin') {
    return (
      <SignInScreen
        onNavigate={(next) => navigate(next)}
        successMessage={signInMessage}
      />
    );
  }

  if (route === 'forgot-password') {
    return (
      <ForgotPasswordScreen
        onNavigate={(next, opts) => navigate(next, opts)}
      />
    );
  }

  return (
    <WelcomeScreen
      onNavigate={(next) => navigate(next)}
      notice={welcomeNotice}
      onDismissNotice={() => setWelcomeNotice(null)}
    />
  );
}

export default function App() {
  return (
    <AuthProvider>
      <SettingsProvider>
        <VoicePayRouter />
      </SettingsProvider>
    </AuthProvider>
  );
}
