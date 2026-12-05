export type PublicAuthRoute =
  | 'welcome'
  | 'signup'
  | 'verify-mobile'
  | 'verify-email'
  | 'signin'
  | 'forgot-password';

export type AuthenticatedRoute =
  | 'home'
  | 'wallet'
  | 'contacts'
  | 'transactions'
  | 'shield'
  | 'blockchain'
  | 'security'
  | 'enroll-biometric'
  | 'profile'
  | 'notifications'
  | 'settings'
  | 'help';

export type AuthRoute = PublicAuthRoute | AuthenticatedRoute;

export interface CountryOption {
  iso: string;
  name: string;
  dialCode: string;
  minDigits: number;
  maxDigits: number;
  pattern: RegExp;
  example: string;
  ruleDescription: string;
}

export interface VoicePayUser {
  id: string;
  fullName: string;
  countryCode: string;
  mobileNumber: string;
  e164Mobile: string;
  email: string;
  mobileVerified: boolean;
  emailVerified: boolean;
  createdAt: string;
  profileImage?: string | null;
}

export interface AuthSession {
  accessToken: string;
  issuedAt: string;
  expiresAt: string;
  user: VoicePayUser;
  authMode: 'development-adapter';
}

export type OtpChannel = 'mobile' | 'email';
export type OtpPurpose = 'signup_mobile' | 'signup_email' | 'password_reset';

export interface OtpChallenge {
  challengeId: string;
  channel: OtpChannel;
  purpose: OtpPurpose;
  maskedTarget: string;
  resendAvailableAt: number;
  expiresAt: number;
  attemptsRemaining: number;
  isDemoOtp: boolean;
}

export interface RegistrationPayload {
  fullName: string;
  countryCode: string;
  mobileNumber: string;
  email: string;
  password: string;
  confirmPassword: string;
  acceptedTerms: boolean;
}

export interface RegistrationStartResult {
  registrationId: string;
  fullName: string;
  e164Mobile: string;
  email: string;
  mobileVerified: boolean;
  emailVerified: boolean;
  mobileChallenge: OtpChallenge;
}

export interface MobileOtpVerifyResult {
  registrationId: string;
  mobileVerified: boolean;
  emailVerified: boolean;
  emailChallenge: OtpChallenge;
}

export interface SignInPayload {
  countryCode: string;
  mobileNumber: string;
  password: string;
}

export interface PasswordResetRequestResult {
  challenge: OtpChallenge;
  notice: string;
}

export interface PasswordResetOtpResult {
  resetToken: string;
  maskedTarget: string;
}

export interface PasswordResetCompleteResult {
  message: string;
}

export interface IAuthService {
  readonly adapterName: string;
  readonly isDevelopmentSimulation: boolean;
  readonly demoOtpCode?: string;

  startRegistration(payload: RegistrationPayload): Promise<RegistrationStartResult>;
  verifyRegistrationMobileOtp(
    registrationId: string,
    challengeId: string,
    code: string,
  ): Promise<MobileOtpVerifyResult>;
  verifyRegistrationEmailOtp(
    registrationId: string,
    challengeId: string,
    code: string,
  ): Promise<AuthSession>;
  resendOtp(challengeId: string): Promise<OtpChallenge>;
  signIn(payload: SignInPayload): Promise<AuthSession>;
  verifyPassword(
    countryCode: string,
    mobileNumber: string,
    password: string,
  ): Promise<boolean>;
  requestPasswordReset(countryCode: string, mobileNumber: string): Promise<PasswordResetRequestResult>;
  verifyPasswordResetOtp(challengeId: string, code: string): Promise<PasswordResetOtpResult>;
  completePasswordReset(resetToken: string, newPassword: string): Promise<PasswordResetCompleteResult>;
  validateSession(accessToken: string): Promise<AuthSession | null>;
  updateUserProfile(
    userId: string,
    updates: Partial<Pick<VoicePayUser, 'fullName' | 'email' | 'profileImage'>>,
  ): Promise<VoicePayUser | null>;
  signOut(accessToken: string): Promise<void>;
  signOutAllDevices?(accessToken: string): Promise<void>;
  signInWithPasskey?(params: {
    countryCode?: string;
    mobileNumber?: string;
  }): Promise<AuthSession>;
}
