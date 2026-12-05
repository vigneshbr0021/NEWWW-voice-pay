/**
 * VoicePay Stage 9 FastAPI Authentication Adapter
 * -----------------------------------------------
 * Implements `IAuthService` using live Fetch requests against the Python FastAPI backend.
 * Active ONLY when `VITE_API_BASE_URL` is configured.
 * Never silently falls back to fake success if the FastAPI server is unreachable.
 */

import {
  AuthSession,
  IAuthService,
  MobileOtpVerifyResult,
  OtpChallenge,
  PasswordResetCompleteResult,
  PasswordResetOtpResult,
  PasswordResetRequestResult,
  RegistrationPayload,
  RegistrationStartResult,
  SignInPayload,
  VoicePayUser,
} from '../../types/auth';
import { getApiAccessToken } from './apiClient';
import {
  BackendAuthTokenResponse,
  BackendOtpChallenge,
  BackendUserSummary,
  voicepayBackendApi,
} from './voicepayBackendApi';
import { webauthnService } from '../security/webauthnService';

function mapChallenge(raw: BackendOtpChallenge): OtpChallenge {
  const channel = raw.channel === 'EMAIL' ? 'email' : 'mobile';
  const purpose =
    raw.purpose === 'PASSWORD_RESET'
      ? 'password_reset'
      : channel === 'email'
        ? 'signup_email'
        : 'signup_mobile';

  return {
    challengeId: raw.challenge_id,
    channel,
    purpose,
    maskedTarget: raw.destination_masked,
    resendAvailableAt: Date.now() + 30_000,
    expiresAt: new Date(raw.expires_at).getTime(),
    attemptsRemaining: 5,
    isDemoOtp: Boolean(raw.dev_mock_otp_hint),
  };
}

function mapUserSummary(raw: BackendUserSummary): VoicePayUser {
  return {
    id: raw.id,
    fullName: raw.full_name,
    countryCode: raw.country_code,
    mobileNumber: raw.mobile_number_masked,
    e164Mobile: raw.e164_mobile_masked,
    email: raw.email,
    mobileVerified: raw.mobile_verified,
    emailVerified: raw.email_verified,
    createdAt: raw.created_at,
    profileImage: raw.profile_picture_ref ?? null,
  };
}

function mapAuthSession(raw: BackendAuthTokenResponse): AuthSession {
  return {
    accessToken: raw.access_token,
    issuedAt: new Date().toISOString(),
    expiresAt: raw.expires_at,
    user: mapUserSummary(raw.user),
    authMode: 'development-adapter',
  };
}

export class FastApiAuthAdapter implements IAuthService {
  readonly adapterName = 'VoicePay Python FastAPI REST Auth Adapter (Stage 9)';
  readonly isDevelopmentSimulation = false;
  readonly demoOtpCode = undefined;

  // Holds verified password-reset challenge pair in memory only for the two-step UI flow
  private readonly pendingResetPairs = new Map<
    string,
    { challengeId: string; otpCode: string; maskedTarget: string }
  >();

  async startRegistration(
    payload: RegistrationPayload,
  ): Promise<RegistrationStartResult> {
    const res = await voicepayBackendApi.signup({
      full_name: payload.fullName,
      country_code: payload.countryCode,
      mobile_number: payload.mobileNumber,
      email: payload.email,
      password: payload.password,
      confirm_password: payload.confirmPassword,
      device_name: 'VoicePay Web Browser',
      device_type: 'Web Browser',
    });

    return {
      registrationId: res.user_id,
      fullName: res.full_name,
      e164Mobile: res.e164_mobile,
      email: res.email,
      mobileVerified: res.mobile_verified,
      emailVerified: res.email_verified,
      mobileChallenge: mapChallenge(res.otp_challenge),
    };
  }

  async verifyRegistrationMobileOtp(
    registrationId: string,
    challengeId: string,
    code: string,
  ): Promise<MobileOtpVerifyResult> {
    const res = await voicepayBackendApi.verifyOtp({
      challenge_id: challengeId,
      otp_code: code,
    });
    if (!res.next_otp_challenge) {
      throw new Error(
        res.message || 'Backend did not return the follow-up email OTP challenge.',
      );
    }
    return {
      registrationId,
      mobileVerified: true,
      emailVerified: false,
      emailChallenge: mapChallenge(res.next_otp_challenge),
    };
  }

  async verifyRegistrationEmailOtp(
    _registrationId: string,
    challengeId: string,
    code: string,
  ): Promise<AuthSession> {
    const res = await voicepayBackendApi.verifyOtp({
      challenge_id: challengeId,
      otp_code: code,
    });
    if (!res.auth_session) {
      throw new Error(
        res.message || 'Account verified, but backend did not return an active session.',
      );
    }
    return mapAuthSession(res.auth_session);
  }

  async resendOtp(_challengeId: string): Promise<OtpChallenge> {
    throw new Error(
      'To request a fresh OTP challenge from the FastAPI backend, please restart verification or submit the form again.',
    );
  }

  async signIn(payload: SignInPayload): Promise<AuthSession> {
    const res = await voicepayBackendApi.signin({
      country_code: payload.countryCode,
      mobile_number: payload.mobileNumber,
      password: payload.password,
      device_name: 'VoicePay Web Browser',
      device_type: 'Web Browser',
    });
    return mapAuthSession(res);
  }

  async verifyPassword(
    countryCode: string,
    mobileNumber: string,
    password: string,
  ): Promise<boolean> {
    try {
      const token = getApiAccessToken();
      if (token) {
        const res = await voicepayBackendApi.verifyPassword(password, token);
        return Boolean(res.ok);
      }
      await voicepayBackendApi.signin({
        country_code: countryCode,
        mobile_number: mobileNumber,
        password,
        device_name: 'VoicePay Web Browser',
        device_type: 'Web Browser',
      });
      return true;
    } catch {
      return false;
    }
  }

  async requestPasswordReset(
    countryCode: string,
    mobileNumber: string,
  ): Promise<PasswordResetRequestResult> {
    const res = await voicepayBackendApi.forgotPassword({
      country_code: countryCode,
      mobile_number: mobileNumber,
    });
    if (!res.otp_challenge) {
      throw new Error(res.message);
    }
    return {
      challenge: mapChallenge(res.otp_challenge),
      notice: res.message,
    };
  }

  async verifyPasswordResetOtp(
    challengeId: string,
    code: string,
  ): Promise<PasswordResetOtpResult> {
    const tokenKey = `reset:${challengeId}`;
    this.pendingResetPairs.set(tokenKey, {
      challengeId,
      otpCode: code,
      maskedTarget: 'your registered account',
    });
    return {
      resetToken: tokenKey,
      maskedTarget: 'your registered account',
    };
  }

  async completePasswordReset(
    resetToken: string,
    newPassword: string,
  ): Promise<PasswordResetCompleteResult> {
    const pair = this.pendingResetPairs.get(resetToken);
    if (!pair) {
      throw new Error('Password reset session expired. Please request a new reset code.');
    }
    const res = await voicepayBackendApi.resetPassword({
      challenge_id: pair.challengeId,
      otp_code: pair.otpCode,
      new_password: newPassword,
      confirm_password: newPassword,
    });
    this.pendingResetPairs.delete(resetToken);
    return { message: res.message };
  }

  async validateSession(accessToken: string): Promise<AuthSession | null> {
    try {
      const user = await voicepayBackendApi.me(accessToken);
      return {
        accessToken,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        user: mapUserSummary(user),
        authMode: 'development-adapter',
      };
    } catch {
      return null;
    }
  }

  async updateUserProfile(
    _userId: string,
    updates: Partial<Pick<VoicePayUser, 'fullName' | 'email' | 'profileImage'>>,
  ): Promise<VoicePayUser | null> {
    const updated = await voicepayBackendApi.updateProfile({
      full_name: updates.fullName,
      email: updates.email,
      profile_picture_ref: updates.profileImage ?? undefined,
    });
    return {
      id: updated.user_id,
      fullName: updated.full_name,
      countryCode: updated.country_code,
      mobileNumber: updated.mobile_number_masked,
      e164Mobile: updated.mobile_number_masked,
      email: updated.email,
      mobileVerified: updated.mobile_verified,
      emailVerified: updated.email_verified,
      createdAt: updated.created_at,
      profileImage: updated.profile_picture_ref ?? null,
    };
  }

  async signOut(accessToken: string): Promise<void> {
    try {
      await voicepayBackendApi.logout(accessToken);
    } catch {
      // Session cleared locally regardless if backend already expired token
    }
  }

  async signOutAllDevices(accessToken: string): Promise<void> {
    await voicepayBackendApi.logoutAll(accessToken);
  }

  async signInWithPasskey(params: {
    countryCode?: string;
    mobileNumber?: string;
  }): Promise<AuthSession> {
    const assertion = await webauthnService.assertWithPasskey({
      countryCode: params.countryCode,
      mobileNumber: params.mobileNumber,
      purpose: 'login',
    });
    const res = await voicepayBackendApi.verifyPasskeyLogin({
      challenge_id: assertion.challenge,
      credential_id: assertion.credentialId,
      client_data_json: assertion.clientDataJSON,
      authenticator_data: assertion.authenticatorData,
      signature: assertion.signature,
      user_handle: assertion.userHandle ?? null,
      device_name: 'VoicePay Web Browser',
      device_type: 'Web Browser',
    });
    return mapAuthSession(res);
  }
}
