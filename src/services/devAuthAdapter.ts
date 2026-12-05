import {
  AuthSession,
  IAuthService,
  MobileOtpVerifyResult,
  OtpChallenge,
  OtpChannel,
  OtpPurpose,
  PasswordResetCompleteResult,
  PasswordResetOtpResult,
  PasswordResetRequestResult,
  RegistrationPayload,
  RegistrationStartResult,
  SignInPayload,
  VoicePayUser,
} from '../types/auth';
import {
  formatE164,
  maskEmailAddress,
  maskMobileNumber,
  sanitizeMobileDigits,
  validateOtpCode,
  validatePassword,
  validateRegistrationForm,
  validateMobileNumber,
} from '../utils/validation';
import {
  generateRandomToken,
  hashPasswordForDevAdapter,
  verifyPasswordForDevAdapter,
} from './crypto';
import { securityEventsService } from './security/securityEventsService';
import { webauthnService } from './security/webauthnService';

/**
 * STAGE 1 ISOLATED DEVELOPMENT AUTHENTICATION & OTP ADAPTER
 * ---------------------------------------------------------
 * - Strictly in-memory (no localStorage/sessionStorage credential storage).
 * - Never stores plaintext passwords (salted PBKDF2-SHA-256 hashes only).
 * - Never stores OTPs as permanent credentials (ephemeral challenge records
 *   deleted immediately upon verification or expiration).
 * - Designed behind IAuthService so Stage 2+ can swap in a FastAPI HTTP adapter
 *   without rewriting UI screens or validation logic.
 * - NOT production authentication.
 */

export const DEV_OTP_CODE = '123456';
const SIMULATED_LATENCY_MS = 420;
const OTP_RESEND_COOLDOWN_MS = 30_000;
const OTP_EXPIRY_MS = 5 * 60_000;
const OTP_MAX_ATTEMPTS = 5;
const RESET_TOKEN_TTL_MS = 5 * 60_000;
const SESSION_TTL_MS = 60 * 60_000;

interface StoredUserRecord {
  user: VoicePayUser;
  passwordHash: string;
  passwordSalt: string;
}

interface PendingRegistrationRecord {
  registrationId: string;
  fullName: string;
  countryCode: string;
  mobileNumber: string;
  e164Mobile: string;
  email: string;
  passwordHash: string;
  passwordSalt: string;
  mobileVerified: boolean;
  emailVerified: boolean;
  createdAt: number;
}

interface InternalOtpChallenge extends OtpChallenge {
  registrationId?: string;
  e164Mobile?: string;
}

interface EphemeralResetGrant {
  resetToken: string;
  e164Mobile: string;
  expiresAt: number;
}

export class AuthServiceError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AuthServiceError';
    this.code = code;
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

class DevOtpService {
  private readonly challenges = new Map<string, InternalOtpChallenge>();

  issueChallenge(params: {
    channel: OtpChannel;
    purpose: OtpPurpose;
    maskedTarget: string;
    registrationId?: string;
    e164Mobile?: string;
  }): OtpChallenge {
    const now = Date.now();
    const challenge: InternalOtpChallenge = {
      challengeId: `otp_${generateRandomToken(12)}`,
      channel: params.channel,
      purpose: params.purpose,
      maskedTarget: params.maskedTarget,
      resendAvailableAt: now + OTP_RESEND_COOLDOWN_MS,
      expiresAt: now + OTP_EXPIRY_MS,
      attemptsRemaining: OTP_MAX_ATTEMPTS,
      isDemoOtp: true,
      registrationId: params.registrationId,
      e164Mobile: params.e164Mobile,
    };

    this.challenges.set(challenge.challengeId, challenge);
    return this.toPublicChallenge(challenge);
  }

  resendChallenge(challengeId: string): OtpChallenge {
    const existing = this.challenges.get(challengeId);
    if (!existing) {
      throw new AuthServiceError(
        'OTP_SESSION_NOT_FOUND',
        'This verification session has expired. Please restart the step.',
      );
    }

    const now = Date.now();
    if (now < existing.resendAvailableAt) {
      const remainingSeconds = Math.ceil((existing.resendAvailableAt - now) / 1000);
      throw new AuthServiceError(
        'OTP_RESEND_COOLDOWN',
        `Please wait ${remainingSeconds}s before requesting another code.`,
      );
    }

    // Invalidate old challenge and issue a fresh ephemeral challenge
    this.challenges.delete(challengeId);
    return this.issueChallenge({
      channel: existing.channel,
      purpose: existing.purpose,
      maskedTarget: existing.maskedTarget,
      registrationId: existing.registrationId,
      e164Mobile: existing.e164Mobile,
    });
  }

  verifyAndConsumeChallenge(
    challengeId: string,
    expectedPurpose: OtpPurpose,
    submittedCode: string,
  ): InternalOtpChallenge {
    const codeError = validateOtpCode(submittedCode);
    if (codeError) {
      throw new AuthServiceError('OTP_INVALID_FORMAT', codeError);
    }

    const challenge = this.challenges.get(challengeId);
    if (!challenge || challenge.purpose !== expectedPurpose) {
      throw new AuthServiceError(
        'OTP_EXPIRED',
        'Verification session expired or already used. Please request a new code.',
      );
    }

    if (Date.now() > challenge.expiresAt) {
      this.challenges.delete(challengeId);
      throw new AuthServiceError(
        'OTP_EXPIRED',
        'This verification code has expired. Please request a new code.',
      );
    }

    if (challenge.attemptsRemaining <= 0) {
      this.challenges.delete(challengeId);
      throw new AuthServiceError(
        'OTP_MAX_ATTEMPTS',
        'Too many incorrect attempts. Please request a new verification code.',
      );
    }

    if (submittedCode.trim() !== DEV_OTP_CODE) {
      challenge.attemptsRemaining -= 1;
      if (challenge.attemptsRemaining <= 0) {
        this.challenges.delete(challengeId);
        throw new AuthServiceError(
          'OTP_MAX_ATTEMPTS',
          'Too many incorrect attempts. Please request a new verification code.',
        );
      }
      throw new AuthServiceError(
        'OTP_INCORRECT',
        `Incorrect verification code. ${challenge.attemptsRemaining} ${
          challenge.attemptsRemaining === 1 ? 'attempt' : 'attempts'
        } remaining.`,
      );
    }

    // Ephemeral OTP is immediately consumed and deleted after verification
    this.challenges.delete(challengeId);
    return challenge;
  }

  private toPublicChallenge(challenge: InternalOtpChallenge): OtpChallenge {
    return {
      challengeId: challenge.challengeId,
      channel: challenge.channel,
      purpose: challenge.purpose,
      maskedTarget: challenge.maskedTarget,
      resendAvailableAt: challenge.resendAvailableAt,
      expiresAt: challenge.expiresAt,
      attemptsRemaining: challenge.attemptsRemaining,
      isDemoOtp: challenge.isDemoOtp,
    };
  }
}

export class DevAuthAdapter implements IAuthService {
  readonly adapterName = 'Development In-Memory Auth Adapter';
  readonly isDevelopmentSimulation = true;
  readonly demoOtpCode = DEV_OTP_CODE;

  private readonly otpService = new DevOtpService();
  private readonly usersByMobile = new Map<string, StoredUserRecord>();
  private readonly usersByEmail = new Map<string, string>(); // email -> e164Mobile
  private readonly pendingRegistrations = new Map<string, PendingRegistrationRecord>();
  private readonly activeSessions = new Map<string, AuthSession>();
  private readonly resetGrants = new Map<string, EphemeralResetGrant>();

  async startRegistration(payload: RegistrationPayload): Promise<RegistrationStartResult> {
    await wait(SIMULATED_LATENCY_MS);

    const validationErrors = validateRegistrationForm(payload);
    if (Object.keys(validationErrors).length > 0) {
      const firstError = Object.values(validationErrors)[0] ?? 'Please check the form fields.';
      throw new AuthServiceError('VALIDATION_ERROR', firstError);
    }

    const cleanName = payload.fullName.trim();
    const cleanDigits = sanitizeMobileDigits(payload.mobileNumber);
    const e164Mobile = formatE164(payload.countryCode, cleanDigits);
    const normalizedEmail = payload.email.trim().toLowerCase();

    // Generic message avoids enumerating whether mobile or email already exists
    if (this.usersByMobile.has(e164Mobile) || this.usersByEmail.has(normalizedEmail)) {
      throw new AuthServiceError(
        'ACCOUNT_UNAVAILABLE',
        'Unable to create an account with these details. If you already have a VoicePay account, please sign in.',
      );
    }

    const { hashHex, saltHex } = await hashPasswordForDevAdapter(payload.password);
    const registrationId = `reg_${generateRandomToken(12)}`;

    const pendingRecord: PendingRegistrationRecord = {
      registrationId,
      fullName: cleanName,
      countryCode: payload.countryCode,
      mobileNumber: cleanDigits,
      e164Mobile,
      email: normalizedEmail,
      passwordHash: hashHex,
      passwordSalt: saltHex,
      mobileVerified: false,
      emailVerified: false,
      createdAt: Date.now(),
    };

    this.pendingRegistrations.set(registrationId, pendingRecord);

    const mobileChallenge = this.otpService.issueChallenge({
      channel: 'mobile',
      purpose: 'signup_mobile',
      maskedTarget: maskMobileNumber(payload.countryCode, cleanDigits),
      registrationId,
      e164Mobile,
    });

    return {
      registrationId,
      fullName: cleanName,
      e164Mobile,
      email: normalizedEmail,
      mobileVerified: false,
      emailVerified: false,
      mobileChallenge,
    };
  }

  async verifyRegistrationMobileOtp(
    registrationId: string,
    challengeId: string,
    code: string,
  ): Promise<MobileOtpVerifyResult> {
    await wait(SIMULATED_LATENCY_MS);

    const pending = this.pendingRegistrations.get(registrationId);
    if (!pending) {
      throw new AuthServiceError(
        'REGISTRATION_NOT_FOUND',
        'Your registration session has expired. Please start creating your account again.',
      );
    }

    const verifiedChallenge = this.otpService.verifyAndConsumeChallenge(
      challengeId,
      'signup_mobile',
      code,
    );

    if (verifiedChallenge.registrationId !== registrationId) {
      throw new AuthServiceError(
        'REGISTRATION_MISMATCH',
        'Verification challenge does not match this registration session.',
      );
    }

    // Mobile verified independently; email remains strictly unverified until step 2
    pending.mobileVerified = true;
    pending.emailVerified = false;

    const emailChallenge = this.otpService.issueChallenge({
      channel: 'email',
      purpose: 'signup_email',
      maskedTarget: maskEmailAddress(pending.email),
      registrationId: pending.registrationId,
    });

    return {
      registrationId: pending.registrationId,
      mobileVerified: true,
      emailVerified: false,
      emailChallenge,
    };
  }

  async verifyRegistrationEmailOtp(
    registrationId: string,
    challengeId: string,
    code: string,
  ): Promise<AuthSession> {
    await wait(SIMULATED_LATENCY_MS);

    const pending = this.pendingRegistrations.get(registrationId);
    if (!pending) {
      throw new AuthServiceError(
        'REGISTRATION_NOT_FOUND',
        'Your registration session has expired. Please start creating your account again.',
      );
    }

    if (!pending.mobileVerified) {
      throw new AuthServiceError(
        'MOBILE_NOT_VERIFIED',
        'Mobile verification must be completed before verifying your email.',
      );
    }

    const verifiedChallenge = this.otpService.verifyAndConsumeChallenge(
      challengeId,
      'signup_email',
      code,
    );

    if (verifiedChallenge.registrationId !== registrationId) {
      throw new AuthServiceError(
        'REGISTRATION_MISMATCH',
        'Verification challenge does not match this registration session.',
      );
    }

    if (
      this.usersByMobile.has(pending.e164Mobile) ||
      this.usersByEmail.has(pending.email)
    ) {
      this.pendingRegistrations.delete(registrationId);
      throw new AuthServiceError(
        'ACCOUNT_UNAVAILABLE',
        'Unable to complete registration with these details. Please sign in instead.',
      );
    }

    const user: VoicePayUser = {
      id: `usr_${generateRandomToken(8)}`,
      fullName: pending.fullName,
      countryCode: pending.countryCode,
      mobileNumber: pending.mobileNumber,
      e164Mobile: pending.e164Mobile,
      email: pending.email,
      mobileVerified: true,
      emailVerified: true,
      createdAt: new Date().toISOString(),
    };

    this.usersByMobile.set(user.e164Mobile, {
      user,
      passwordHash: pending.passwordHash,
      passwordSalt: pending.passwordSalt,
    });
    this.usersByEmail.set(user.email, user.e164Mobile);
    this.pendingRegistrations.delete(registrationId);

    return this.createSession(user);
  }

  async resendOtp(challengeId: string): Promise<OtpChallenge> {
    await wait(320);
    return this.otpService.resendChallenge(challengeId);
  }

  async signIn(payload: SignInPayload): Promise<AuthSession> {
    await wait(SIMULATED_LATENCY_MS);

    const mobileError = validateMobileNumber(payload.countryCode, payload.mobileNumber);
    if (mobileError) {
      throw new AuthServiceError('VALIDATION_ERROR', mobileError);
    }

    if (!payload.password) {
      throw new AuthServiceError('VALIDATION_ERROR', 'Password is required.');
    }

    const e164Mobile = formatE164(payload.countryCode, payload.mobileNumber);
    const record = this.usersByMobile.get(e164Mobile);

    // Generic message intentionally never reveals whether the mobile number is registered
    const genericAuthFailure = new AuthServiceError(
      'INVALID_CREDENTIALS',
      'Invalid mobile number or password. Please check your details and try again.',
    );

    if (!record) {
      // Perform dummy PBKDF2 work to keep timing consistent
      await hashPasswordForDevAdapter(payload.password);
      throw genericAuthFailure;
    }

    const isMatch = await verifyPasswordForDevAdapter(
      payload.password,
      record.passwordHash,
      record.passwordSalt,
    );

    if (!isMatch) {
      throw genericAuthFailure;
    }

    return this.createSession(record.user);
  }

  async verifyPassword(
    countryCode: string,
    mobileNumber: string,
    password: string,
  ): Promise<boolean> {
    await wait(260);
    if (!password) return false;
    const e164Mobile = formatE164(countryCode, mobileNumber);
    const record = this.usersByMobile.get(e164Mobile);
    if (!record) {
      await hashPasswordForDevAdapter(password);
      return false;
    }
    return verifyPasswordForDevAdapter(
      password,
      record.passwordHash,
      record.passwordSalt,
    );
  }

  async requestPasswordReset(
    countryCode: string,
    mobileNumber: string,
  ): Promise<PasswordResetRequestResult> {
    await wait(SIMULATED_LATENCY_MS);

    const mobileError = validateMobileNumber(countryCode, mobileNumber);
    if (mobileError) {
      throw new AuthServiceError('VALIDATION_ERROR', mobileError);
    }

    const cleanDigits = sanitizeMobileDigits(mobileNumber);
    const e164Mobile = formatE164(countryCode, cleanDigits);

    // Issue demo challenge without revealing whether this number is registered
    const challenge = this.otpService.issueChallenge({
      channel: 'mobile',
      purpose: 'password_reset',
      maskedTarget: maskMobileNumber(countryCode, cleanDigits),
      e164Mobile,
    });

    return {
      challenge,
      notice:
        'If an account matches this mobile number, complete the development OTP step below to set a new password.',
    };
  }

  async verifyPasswordResetOtp(
    challengeId: string,
    code: string,
  ): Promise<PasswordResetOtpResult> {
    await wait(SIMULATED_LATENCY_MS);

    const verifiedChallenge = this.otpService.verifyAndConsumeChallenge(
      challengeId,
      'password_reset',
      code,
    );

    if (!verifiedChallenge.e164Mobile) {
      throw new AuthServiceError(
        'RESET_SESSION_INVALID',
        'Password reset session is invalid. Please start again.',
      );
    }

    const resetToken = `rst_${generateRandomToken(16)}`;
    this.resetGrants.set(resetToken, {
      resetToken,
      e164Mobile: verifiedChallenge.e164Mobile,
      expiresAt: Date.now() + RESET_TOKEN_TTL_MS,
    });

    return {
      resetToken,
      maskedTarget: verifiedChallenge.maskedTarget,
    };
  }

  async completePasswordReset(
    resetToken: string,
    newPassword: string,
  ): Promise<PasswordResetCompleteResult> {
    await wait(SIMULATED_LATENCY_MS);

    const passwordError = validatePassword(newPassword);
    if (passwordError) {
      throw new AuthServiceError('VALIDATION_ERROR', passwordError);
    }

    const grant = this.resetGrants.get(resetToken);
    if (!grant || Date.now() > grant.expiresAt) {
      this.resetGrants.delete(resetToken);
      throw new AuthServiceError(
        'RESET_TOKEN_EXPIRED',
        'Your password reset session has expired. Please request a new code.',
      );
    }

    // Consume reset grant immediately (single-use)
    this.resetGrants.delete(resetToken);

    const record = this.usersByMobile.get(grant.e164Mobile);
    if (record) {
      const { hashHex, saltHex } = await hashPasswordForDevAdapter(newPassword);
      record.passwordHash = hashHex;
      record.passwordSalt = saltHex;

      // Invalidate any existing sessions for this user upon password change
      for (const [token, session] of this.activeSessions.entries()) {
        if (session.user.id === record.user.id) {
          this.activeSessions.delete(token);
        }
      }
    } else {
      // Constant-work dummy hash so timing doesn't leak account existence
      await hashPasswordForDevAdapter(newPassword);
    }

    return {
      message:
        'Your password reset request is complete. If an account exists for that mobile number, you can now sign in with your new password.',
    };
  }

  async validateSession(accessToken: string): Promise<AuthSession | null> {
    const session = this.activeSessions.get(accessToken);
    if (!session) return null;
    if (Date.now() > new Date(session.expiresAt).getTime()) {
      this.activeSessions.delete(accessToken);
      return null;
    }
    return session;
  }

  async updateUserProfile(
    userId: string,
    updates: Partial<Pick<VoicePayUser, 'fullName' | 'email' | 'profileImage'>>,
  ): Promise<VoicePayUser | null> {
    for (const [e164Mobile, record] of this.usersByMobile.entries()) {
      if (record.user.id !== userId) continue;

      if (updates.email) {
        const normalizedEmail = updates.email.trim().toLowerCase();
        const existingOwner = this.usersByEmail.get(normalizedEmail);
        if (existingOwner && existingOwner !== e164Mobile) {
          throw new AuthServiceError(
            'EMAIL_UNAVAILABLE',
            'Unable to update to that email address. Please try a different email.',
          );
        }
        this.usersByEmail.delete(record.user.email);
        this.usersByEmail.set(normalizedEmail, e164Mobile);
        record.user.email = normalizedEmail;
        record.user.emailVerified = true;
      }

      if (typeof updates.fullName === 'string') {
        record.user.fullName = updates.fullName.trim();
      }

      if (updates.profileImage !== undefined) {
        record.user.profileImage = updates.profileImage;
      }

      for (const session of this.activeSessions.values()) {
        if (session.user.id === userId) {
          session.user = { ...record.user };
        }
      }

      return { ...record.user };
    }
    return null;
  }

  async signOut(accessToken: string): Promise<void> {
    await wait(180);
    this.activeSessions.delete(accessToken);
  }

  async signOutAllDevices(accessToken: string): Promise<void> {
    await wait(220);
    const current = this.activeSessions.get(accessToken);
    if (current) {
      const targetUserId = current.user.id;
      for (const [token, sess] of this.activeSessions.entries()) {
        if (sess.user.id === targetUserId) {
          this.activeSessions.delete(token);
        }
      }
      securityEventsService.recordEvent({
        userId: targetUserId,
        kind: 'LOGOUT_ALL_DEVICES',
        outcome: 'INFO',
        summary: 'Signed out all active sessions in local preview registry.',
      });
    } else {
      this.activeSessions.delete(accessToken);
    }
  }

  async signInWithPasskey(params: {
    countryCode?: string;
    mobileNumber?: string;
  }): Promise<AuthSession> {
    let targetUserId: string | null = null;
    if (params.countryCode && params.mobileNumber) {
      const e164 = formatE164(params.countryCode, params.mobileNumber);
      targetUserId = this.usersByMobile.get(e164)?.user.id ?? null;
    }

    const localPasskeys = webauthnService.listLocalPasskeys(targetUserId);
    if (localPasskeys.length === 0) {
      throw new AuthServiceError(
        'PASSKEY_NOT_FOUND',
        'No passkey is enrolled for this account in the current session. Sign in with your mobile number & password, or enroll a passkey after signing up.',
      );
    }

    try {
      const assertion = await webauthnService.assertWithPasskey({
        userId: targetUserId,
        countryCode: params.countryCode,
        mobileNumber: params.mobileNumber,
        purpose: 'login',
      });

      const matchedUserId =
        webauthnService.findUserIdForLocalCredential(assertion.credentialId) ??
        targetUserId;
      if (!matchedUserId) {
        throw new AuthServiceError(
          'PASSKEY_USER_NOT_FOUND',
          'Could not match this passkey to an active VoicePay account.',
        );
      }

      let foundRecord: StoredUserRecord | null = null;
      for (const record of this.usersByMobile.values()) {
        if (record.user.id === matchedUserId) {
          foundRecord = record;
          break;
        }
      }

      if (!foundRecord) {
        throw new AuthServiceError(
          'PASSKEY_USER_NOT_FOUND',
          'No active VoicePay account matches this passkey.',
        );
      }

      securityEventsService.recordEvent({
        userId: foundRecord.user.id,
        kind: 'BIOMETRIC_LOGIN_SUCCESS',
        outcome: 'SUCCESS',
        summary: 'Signed in via browser WebAuthn passkey prompt.',
      });

      return this.createSession(foundRecord.user);
    } catch (err) {
      securityEventsService.recordEvent({
        userId: targetUserId,
        kind: 'BIOMETRIC_LOGIN_FAILED',
        outcome: 'FAILURE',
        summary:
          err instanceof Error
            ? err.message
            : 'Biometric passkey sign-in failed or was cancelled.',
      });
      if (err instanceof AuthServiceError) throw err;
      throw new AuthServiceError(
        'PASSKEY_AUTH_FAILED',
        err instanceof Error
          ? err.message
          : 'Biometric passkey sign-in was cancelled or failed.',
      );
    }
  }

  private createSession(user: VoicePayUser): AuthSession {
    const now = Date.now();
    const session: AuthSession = {
      accessToken: `vp_dev_${generateRandomToken(24)}`,
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
      user: { ...user },
      authMode: 'development-adapter',
    };
    this.activeSessions.set(session.accessToken, session);
    return session;
  }
}
