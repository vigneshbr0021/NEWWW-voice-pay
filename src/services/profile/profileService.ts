import { VoicePayUser } from '../../types/auth';
import {
  EmailChangeChallenge,
  KycStatus,
  PROFILE_PHOTO_POLICY,
  ProfilePhotoValidationResult,
  ProfileUpdatePayload,
  UserProfile,
} from '../../types/profile';
import {
  maskEmailAddress,
  validateEmail,
  validateFullName,
  validateOtpCode,
} from '../../utils/validation';
import { authService } from '../authService';
import { generateRandomToken } from '../crypto';
import { DEV_OTP_CODE } from '../devAuthAdapter';

/**
 * STAGE 5 API-READY PROFILE SERVICE
 * ---------------------------------
 * Designed behind IProfileService so a future Python + FastAPI + Pydantic backend
 * can replace DevProfileService without changing UI screens.
 *
 * Planned FastAPI endpoints:
 * - GET  /profile
 * - PUT  /profile
 * - POST /profile/photo
 */
export const PROFILE_API_ENDPOINTS = {
  getProfile: 'GET /profile',
  updateProfile: 'PUT /profile',
  uploadProfilePhoto: 'POST /profile/photo',
  plannedBackend: 'Python FastAPI + Pydantic (not yet connected in Stage 5)',
} as const;

export class ProfileServiceError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ProfileServiceError';
    this.code = code;
  }
}

export interface IProfileService {
  readonly adapterName: string;
  readonly isDevelopmentSimulation: boolean;
  readonly demoOtpCode: string;

  getProfile(user: VoicePayUser): Promise<UserProfile>;
  updateProfile(
    user: VoicePayUser,
    payload: ProfileUpdatePayload,
  ): Promise<UserProfile>;
  requestEmailChangeOtp(
    user: VoicePayUser,
    newEmail: string,
  ): Promise<EmailChangeChallenge>;
  confirmEmailChangeOtp(
    user: VoicePayUser,
    challengeId: string,
    code: string,
  ): Promise<UserProfile>;
  uploadProfilePhoto(
    user: VoicePayUser,
    file: File,
  ): Promise<UserProfile>;
  removeProfilePhoto(user: VoicePayUser): Promise<UserProfile>;
}

export function validateDisplayNote(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (trimmed.length > 120) {
    return 'Personal note must be 120 characters or fewer.';
  }
  return undefined;
}

export function validateProfilePhotoFile(
  file: Pick<File, 'type' | 'size' | 'name'> | null | undefined,
): ProfilePhotoValidationResult {
  if (!file) {
    return { valid: false, error: 'Please select an image file.' };
  }
  if (!PROFILE_PHOTO_POLICY.allowedMimeTypes.includes(file.type)) {
    return {
      valid: false,
      error: `Unsupported image format. Please choose a ${PROFILE_PHOTO_POLICY.allowedLabel} image.`,
    };
  }
  if (file.size <= 0) {
    return { valid: false, error: 'Selected image file is empty.' };
  }
  if (file.size > PROFILE_PHOTO_POLICY.maxBytes) {
    return {
      valid: false,
      error: `Image is too large. Please choose a photo under ${PROFILE_PHOTO_POLICY.maxSizeLabel}.`,
    };
  }
  return { valid: true };
}

export function getKycStatusPresentation(status: KycStatus): {
  label: string;
  summary: string;
  nextStepNote: string;
} {
  switch (status) {
    case 'NOT_STARTED':
      return {
        label: 'Not started (DEMO)',
        summary:
          'Identity verification has not been started. No government ID or Aadhaar data is collected in this stage.',
        nextStepNote:
          'Prepared for future compliant KYC provider integration via Python FastAPI.',
      };
    case 'PENDING':
      return {
        label: 'Pending review (DEMO)',
        summary: 'Your development KYC status is currently marked as pending review.',
        nextStepNote: 'Real document verification is not active in Stage 5.',
      };
    case 'VERIFIED':
      return {
        label: 'Verified (DEMO)',
        summary: 'Marked verified in the development adapter only.',
        nextStepNote: 'Does not represent real UIDAI or regulatory KYC verification.',
      };
    case 'REJECTED':
      return {
        label: 'Verification unsuccessful (DEMO)',
        summary: 'Development KYC status is marked rejected.',
        nextStepNote: 'Resubmission will be handled when the KYC backend is connected.',
      };
    case 'REQUIRES_ADDITIONAL_INFO':
      return {
        label: 'Additional information required (DEMO)',
        summary: 'Additional details would be requested in a connected KYC flow.',
        nextStepNote: 'No identity documents are collected in Stage 5.',
      };
  }
}

interface InternalEmailChallenge extends EmailChangeChallenge {
  userId: string;
}

const SIMULATED_LATENCY_MS = 220;
const EMAIL_OTP_TTL_MS = 5 * 60_000;
const EMAIL_OTP_MAX_ATTEMPTS = 5;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader !== 'undefined') {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
          resolve(reader.result);
        } else {
          reject(new ProfileServiceError('PHOTO_READ_FAILED', 'Unable to read image preview.'));
        }
      };
      reader.onerror = () => {
        reject(new ProfileServiceError('PHOTO_READ_FAILED', 'Unable to read the selected image file.'));
      };
      reader.readAsDataURL(file);
      return;
    }

    // Fallback for non-DOM test environments (e.g., Node.js tsx tests)
    file
      .arrayBuffer()
      .then((buffer) => {
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 1) {
          binary += String.fromCharCode(bytes[i]);
        }
        const base64 =
          typeof btoa === 'function'
            ? btoa(binary)
            : Buffer.from(bytes).toString('base64');
        resolve(`data:${file.type};base64,${base64}`);
      })
      .catch(() => {
        reject(new ProfileServiceError('PHOTO_READ_FAILED', 'Unable to process image file.'));
      });
  });
}

export class DevProfileService implements IProfileService {
  readonly adapterName = 'Stage 5 Development In-Memory Profile Service';
  readonly isDevelopmentSimulation = true;
  readonly demoOtpCode = DEV_OTP_CODE;

  private readonly profilesByUserId = new Map<string, UserProfile>();
  private readonly emailChallenges = new Map<string, InternalEmailChallenge>();

  private ensureProfile(user: VoicePayUser): UserProfile {
    const existing = this.profilesByUserId.get(user.id);
    if (existing) {
      // Keep core auth fields synced if updated elsewhere
      existing.full_name = user.fullName;
      existing.email = user.email;
      existing.mobile_number = user.mobileNumber;
      existing.country_code = user.countryCode;
      existing.e164_mobile = user.e164Mobile;
      existing.mobile_verified = user.mobileVerified;
      existing.email_verified = user.emailVerified;
      if (user.profileImage !== undefined && existing.profile_image !== user.profileImage) {
        existing.profile_image = user.profileImage ?? null;
      }
      return existing;
    }

    const fresh: UserProfile = {
      user_id: user.id,
      full_name: user.fullName,
      mobile_number: user.mobileNumber,
      country_code: user.countryCode,
      e164_mobile: user.e164Mobile,
      email: user.email,
      profile_image: user.profileImage ?? null,
      // Wallet identity & public blockchain address are never fabricated before wallet setup
      wallet_id: null,
      public_blockchain_address: null,
      kyc_status: 'NOT_STARTED',
      account_status:
        user.mobileVerified && user.emailVerified ? 'ACTIVE' : 'PENDING_VERIFICATION',
      created_at: user.createdAt,
      display_note: null,
      mobile_verified: user.mobileVerified,
      email_verified: user.emailVerified,
    };

    this.profilesByUserId.set(user.id, fresh);
    return fresh;
  }

  async getProfile(user: VoicePayUser): Promise<UserProfile> {
    await wait(120);
    if (!user?.id) {
      throw new ProfileServiceError('UNAUTHORIZED', 'Authentication is required to view profile.');
    }
    return { ...this.ensureProfile(user) };
  }

  async updateProfile(
    user: VoicePayUser,
    payload: ProfileUpdatePayload,
  ): Promise<UserProfile> {
    await wait(SIMULATED_LATENCY_MS);
    if (!user?.id) {
      throw new ProfileServiceError('UNAUTHORIZED', 'Authentication is required to update profile.');
    }

    // Explicitly block forbidden system-managed fields if injected dynamically
    const rawPayload = payload as Record<string, unknown>;
    for (const forbiddenKey of [
      'wallet_id',
      'public_blockchain_address',
      'kyc_status',
      'account_status',
      'mobile_number',
      'country_code',
      'user_id',
    ]) {
      if (forbiddenKey in rawPayload && rawPayload[forbiddenKey] !== undefined) {
        throw new ProfileServiceError(
          'FORBIDDEN_FIELD',
          `Field "${forbiddenKey}" cannot be modified directly from Edit Profile.`,
        );
      }
    }

    const profile = this.ensureProfile(user);

    if (payload.full_name !== undefined) {
      const nameError = validateFullName(payload.full_name);
      if (nameError) {
        throw new ProfileServiceError('VALIDATION_ERROR', nameError);
      }
      profile.full_name = payload.full_name.trim();
    }

    if (payload.display_note !== undefined) {
      const noteError = validateDisplayNote(payload.display_note);
      if (noteError) {
        throw new ProfileServiceError('VALIDATION_ERROR', noteError);
      }
      const trimmedNote = payload.display_note?.trim() ?? '';
      profile.display_note = trimmedNote ? trimmedNote : null;
    }

    await authService.updateUserProfile(user.id, {
      fullName: profile.full_name,
    });

    return { ...profile };
  }

  async requestEmailChangeOtp(
    user: VoicePayUser,
    newEmail: string,
  ): Promise<EmailChangeChallenge> {
    await wait(SIMULATED_LATENCY_MS);
    if (!user?.id) {
      throw new ProfileServiceError('UNAUTHORIZED', 'Authentication is required.');
    }

    const emailError = validateEmail(newEmail);
    if (emailError) {
      throw new ProfileServiceError('VALIDATION_ERROR', emailError);
    }

    const normalized = newEmail.trim().toLowerCase();
    const profile = this.ensureProfile(user);
    if (normalized === profile.email.toLowerCase()) {
      throw new ProfileServiceError(
        'EMAIL_UNCHANGED',
        'Please enter a different email address than your current verified email.',
      );
    }

    const challenge: InternalEmailChallenge = {
      challengeId: `email_otp_${generateRandomToken(10)}`,
      userId: user.id,
      pendingEmail: normalized,
      maskedTarget: maskEmailAddress(normalized),
      expiresAt: Date.now() + EMAIL_OTP_TTL_MS,
      attemptsRemaining: EMAIL_OTP_MAX_ATTEMPTS,
      isDemoOtp: true,
    };

    this.emailChallenges.set(challenge.challengeId, challenge);
    const { userId: _omit, ...publicChallenge } = challenge;
    return publicChallenge;
  }

  async confirmEmailChangeOtp(
    user: VoicePayUser,
    challengeId: string,
    code: string,
  ): Promise<UserProfile> {
    await wait(SIMULATED_LATENCY_MS);
    if (!user?.id) {
      throw new ProfileServiceError('UNAUTHORIZED', 'Authentication is required.');
    }

    const codeError = validateOtpCode(code);
    if (codeError) {
      throw new ProfileServiceError('OTP_INVALID_FORMAT', codeError);
    }

    const challenge = this.emailChallenges.get(challengeId);
    if (!challenge || challenge.userId !== user.id) {
      throw new ProfileServiceError(
        'OTP_EXPIRED',
        'Email verification session expired or not found. Please start again.',
      );
    }

    if (Date.now() > challenge.expiresAt) {
      this.emailChallenges.delete(challengeId);
      throw new ProfileServiceError(
        'OTP_EXPIRED',
        'This verification code has expired. Please request a new code.',
      );
    }

    if (code.trim() !== DEV_OTP_CODE) {
      challenge.attemptsRemaining -= 1;
      if (challenge.attemptsRemaining <= 0) {
        this.emailChallenges.delete(challengeId);
        throw new ProfileServiceError(
          'OTP_MAX_ATTEMPTS',
          'Too many incorrect attempts. Please request a new email verification code.',
        );
      }
      throw new ProfileServiceError(
        'OTP_INCORRECT',
        `Incorrect verification code. ${challenge.attemptsRemaining} ${
          challenge.attemptsRemaining === 1 ? 'attempt' : 'attempts'
        } remaining.`,
      );
    }

    this.emailChallenges.delete(challengeId);

    const profile = this.ensureProfile(user);
    try {
      await authService.updateUserProfile(user.id, {
        email: challenge.pendingEmail,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to update email address right now.';
      throw new ProfileServiceError('EMAIL_UPDATE_FAILED', msg);
    }

    profile.email = challenge.pendingEmail;
    profile.email_verified = true;

    return { ...profile };
  }

  async uploadProfilePhoto(user: VoicePayUser, file: File): Promise<UserProfile> {
    await wait(SIMULATED_LATENCY_MS);
    if (!user?.id) {
      throw new ProfileServiceError('UNAUTHORIZED', 'Authentication is required.');
    }

    const validation = validateProfilePhotoFile(file);
    if (!validation.valid) {
      throw new ProfileServiceError(
        'INVALID_PHOTO',
        validation.error ?? 'Selected photo is invalid.',
      );
    }

    const dataUrl = await readFileAsDataUrl(file);
    const profile = this.ensureProfile(user);
    profile.profile_image = dataUrl;

    await authService.updateUserProfile(user.id, {
      profileImage: dataUrl,
    });

    return { ...profile };
  }

  async removeProfilePhoto(user: VoicePayUser): Promise<UserProfile> {
    await wait(160);
    if (!user?.id) {
      throw new ProfileServiceError('UNAUTHORIZED', 'Authentication is required.');
    }

    const profile = this.ensureProfile(user);
    profile.profile_image = null;

    await authService.updateUserProfile(user.id, {
      profileImage: null,
    });

    return { ...profile };
  }
}

export const profileService: IProfileService = new DevProfileService();
