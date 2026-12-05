import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  HelpCircle,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Phone,
  Settings,
  ShieldCheck,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { motion } from 'motion/react';
import { getUserInitials } from '../../constants/navigation';
import { useAuth } from '../../context/AuthContext';
import {
  getKycStatusPresentation,
  profileService,
  validateDisplayNote,
} from '../../services/profile/profileService';
import { AuthenticatedRoute, VoicePayUser } from '../../types/auth';
import { EmailChangeChallenge, UserProfile } from '../../types/profile';
import {
  validateEmail,
  validateFullName,
  validateOtpCode,
} from '../../utils/validation';
import type { TransactionAuthorizationProof } from '../../types/security';
import { FeedbackBanner } from '../FeedbackBanner';
import { OtpInput } from '../OtpInput';
import { TransactionBiometricGate } from '../payment/TransactionBiometricGate';
import { ProfilePhotoEditor } from './ProfilePhotoEditor';

interface ProfileScreenProps {
  user: VoicePayUser;
  isLoggingOut: boolean;
  onNavigate: (route: AuthenticatedRoute) => void;
  onLogout: () => void | Promise<void>;
}

function formatCreatedAt(iso: string | null | undefined): string {
  if (!iso) return 'Not available';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Not available';
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatAccountStatus(status: UserProfile['account_status']): string {
  switch (status) {
    case 'ACTIVE':
      return 'Active · Mobile & Email verified';
    case 'LIMITED':
      return 'Limited access';
    case 'PENDING_VERIFICATION':
      return 'Pending verification';
  }
}

export function ProfileScreen({
  user,
  isLoggingOut,
  onNavigate,
  onLogout,
}: ProfileScreenProps) {
  const { updateSessionUser } = useAuth();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Photo editor modal
  const [isPhotoEditorOpen, setIsPhotoEditorOpen] = useState(false);
  const [isPhotoBusy, setIsPhotoBusy] = useState(false);

  // Edit profile form state
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [fullNameInput, setFullNameInput] = useState(user.fullName);
  const [displayNoteInput, setDisplayNoteInput] = useState('');
  const [editFieldError, setEditFieldError] = useState<string | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Email change (requires separate OTP re-verification)
  const [isEmailFlowOpen, setIsEmailFlowOpen] = useState(false);
  const [newEmailInput, setNewEmailInput] = useState('');
  const [emailChallenge, setEmailChallenge] = useState<EmailChangeChallenge | null>(null);
  const [emailOtpCode, setEmailOtpCode] = useState('');
  const [emailAuthProof, setEmailAuthProof] =
    useState<TransactionAuthorizationProof | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [isEmailBusy, setIsEmailBusy] = useState(false);

  // Mobile change info toggle
  const [showMobilePolicyNotice, setShowMobilePolicyNotice] = useState(false);

  // Feedback & copy state
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'wallet' | 'blockchain' | null>(null);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setLoadError(null);

    profileService
      .getProfile(user)
      .then((loaded) => {
        if (!active) return;
        setProfile(loaded);
        setFullNameInput(loaded.full_name);
        setDisplayNoteInput(loaded.display_note ?? '');
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : 'Unable to load profile right now.',
        );
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user]);

  const handleStartEdit = () => {
    if (!profile) return;
    setFullNameInput(profile.full_name);
    setDisplayNoteInput(profile.display_note ?? '');
    setEditFieldError(null);
    setStatusFeedback(null);
    setIsEditingProfile(true);
  };

  const handleCancelEdit = () => {
    if (!profile) return;
    setFullNameInput(profile.full_name);
    setDisplayNoteInput(profile.display_note ?? '');
    setEditFieldError(null);
    setIsEditingProfile(false);
  };

  const handleSaveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!profile || isSavingProfile) return;
    setEditFieldError(null);
    setStatusFeedback(null);

    const nameErr = validateFullName(fullNameInput);
    if (nameErr) {
      setEditFieldError(nameErr);
      return;
    }

    const noteErr = validateDisplayNote(displayNoteInput);
    if (noteErr) {
      setEditFieldError(noteErr);
      return;
    }

    setIsSavingProfile(true);
    try {
      const updated = await profileService.updateProfile(user, {
        full_name: fullNameInput.trim(),
        display_note: displayNoteInput.trim() || null,
      });
      setProfile(updated);
      updateSessionUser({ fullName: updated.full_name });
      setIsEditingProfile(false);
      setStatusFeedback('Your profile details have been updated.');
    } catch (err) {
      setEditFieldError(
        err instanceof Error ? err.message : 'Unable to save profile changes.',
      );
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleSavePhoto = async (file: File) => {
    setIsPhotoBusy(true);
    setStatusFeedback(null);
    try {
      const updated = await profileService.uploadProfilePhoto(user, file);
      setProfile(updated);
      updateSessionUser({ profileImage: updated.profile_image });
      setStatusFeedback('Profile photograph updated for your active session.');
    } finally {
      setIsPhotoBusy(false);
    }
  };

  const handleRemovePhoto = async () => {
    setIsPhotoBusy(true);
    setStatusFeedback(null);
    try {
      const updated = await profileService.removeProfilePhoto(user);
      setProfile(updated);
      updateSessionUser({ profileImage: null });
      setStatusFeedback('Profile photograph removed. Restored default initials avatar.');
    } finally {
      setIsPhotoBusy(false);
    }
  };

  const handleRequestEmailOtp = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isEmailBusy) return;
    setEmailError(null);

    const errMsg = validateEmail(newEmailInput);
    if (errMsg) {
      setEmailError(errMsg);
      return;
    }

    setIsEmailBusy(true);
    try {
      const challenge = await profileService.requestEmailChangeOtp(
        user,
        newEmailInput.trim(),
      );
      setEmailChallenge(challenge);
      setEmailOtpCode('');
    } catch (err) {
      setEmailError(
        err instanceof Error ? err.message : 'Unable to start email verification.',
      );
    } finally {
      setIsEmailBusy(false);
    }
  };

  const handleConfirmEmailOtp = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!emailChallenge || isEmailBusy) return;
    setEmailError(null);

    const otpErr = validateOtpCode(emailOtpCode);
    if (otpErr) {
      setEmailError(otpErr);
      return;
    }

    setIsEmailBusy(true);
    try {
      const updated = await profileService.confirmEmailChangeOtp(
        user,
        emailChallenge.challengeId,
        emailOtpCode,
      );
      setProfile(updated);
      updateSessionUser({ email: updated.email });
      setIsEmailFlowOpen(false);
      setEmailChallenge(null);
      setEmailAuthProof(null);
      setNewEmailInput('');
      setEmailOtpCode('');
      setStatusFeedback('Your email address has been re-verified and updated.');
    } catch (err) {
      setEmailError(
        err instanceof Error ? err.message : 'Email verification failed.',
      );
    } finally {
      setIsEmailBusy(false);
    }
  };

  const handleCopyValue = async (value: string, key: 'wallet' | 'blockchain') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setStatusFeedback('Clipboard copy is unavailable in this browser context.');
    }
  };

  const initials = getUserInitials(profile?.full_name ?? user.fullName);
  const kycPresentation = getKycStatusPresentation(profile?.kyc_status ?? 'NOT_STARTED');

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] hover:bg-[#102342]/8 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Home</span>
        </button>

        {!isEditingProfile && profile && (
          <button
            type="button"
            onClick={handleStartEdit}
            className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Edit3 className="w-4 h-4" aria-hidden="true" />
            <span>Edit Profile</span>
          </button>
        )}
      </div>

      {statusFeedback && (
        <FeedbackBanner tone="success" title="Profile updated">
          {statusFeedback}
        </FeedbackBanner>
      )}

      {loadError && (
        <FeedbackBanner tone="error" title="Could not load profile">
          {loadError}
        </FeedbackBanner>
      )}

      {isLoading || !profile ? (
        <div className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-10 flex flex-col items-center justify-center gap-3 text-center">
          <Loader2 className="w-7 h-7 text-[#102342] animate-spin" aria-hidden="true" />
          <p className="text-sm font-medium text-[#102342]/75">Loading your profile…</p>
        </div>
      ) : (
        <>
          {/* Hero Identity Card */}
          <section
            aria-label="Profile overview"
            className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-7 shadow-md"
          >
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
              <div className="flex items-center gap-4 min-w-0">
                <div className="relative shrink-0">
                  <div className="w-20 h-20 rounded-full overflow-hidden bg-[#FFB020] text-[#102342] ring-3 ring-[#F3E4C6]/25 flex items-center justify-center">
                    {profile.profile_image ? (
                      <img
                        src={profile.profile_image}
                        alt={`Profile photograph of ${profile.full_name}`}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span
                        className="text-2xl font-bold tracking-tight"
                        style={{ fontFamily: 'var(--font-display)' }}
                      >
                        {initials}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPhotoEditorOpen(true)}
                    aria-label="Edit profile picture"
                    className="absolute -bottom-1 -right-1 w-9 h-9 rounded-full bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] ring-2 ring-[#102342] flex items-center justify-center shadow-sm transition-colors cursor-pointer"
                  >
                    <Camera className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="min-w-0 space-y-1">
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F3E4C6] truncate">
                    {profile.full_name}
                  </h1>
                  <p className="text-xs sm:text-sm text-[#F3E4C6]/80">
                    {formatAccountStatus(profile.account_status)}
                  </p>
                  <p className="text-xs text-[#F3E4C6]/65">
                    Member since {formatCreatedAt(profile.created_at)}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsPhotoEditorOpen(true)}
                className="min-h-[44px] px-4 rounded-xl border border-[#F3E4C6]/25 hover:bg-[#F3E4C6]/10 text-[#F3E4C6] text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Camera className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
                <span>{profile.profile_image ? 'Change Photo' : 'Add Profile Photo'}</span>
              </button>
            </div>
          </section>

          {/* SECTION A: PRIVATE PERSONAL INFORMATION */}
          <section
            aria-label="Personal information"
            className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-7 space-y-5 shadow-xs"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#102342]/10">
              <div>
                <p className="text-xs font-semibold text-[#C47F05]">Private Account Details</p>
                <h2 className="text-lg font-bold tracking-tight text-[#102342]">
                  Personal Information
                </h2>
              </div>
              {!isEditingProfile && (
                <button
                  type="button"
                  onClick={handleStartEdit}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[#102342]/18 hover:bg-[#102342]/8 text-xs font-semibold text-[#102342] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5 text-[#C47F05]" aria-hidden="true" />
                  <span>Edit Details</span>
                </button>
              )}
            </div>

            {isEditingProfile ? (
              <form onSubmit={handleSaveProfile} noValidate className="space-y-4">
                {editFieldError && (
                  <FeedbackBanner tone="error">{editFieldError}</FeedbackBanner>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-edit-fullname"
                    className="block text-sm font-semibold text-[#102342]"
                  >
                    Full name
                  </label>
                  <input
                    id="profile-edit-fullname"
                    type="text"
                    value={fullNameInput}
                    onChange={(e) => {
                      setFullNameInput(e.target.value);
                      setEditFieldError(null);
                    }}
                    disabled={isSavingProfile}
                    maxLength={80}
                    className="w-full min-h-[48px] px-4 rounded-xl bg-[#F3E4C6]/50 border border-[#102342]/20 text-sm text-[#102342] focus:outline-none focus:border-[#102342]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-edit-note"
                    className="block text-sm font-semibold text-[#102342]"
                  >
                    Personal note (optional)
                  </label>
                  <input
                    id="profile-edit-note"
                    type="text"
                    value={displayNoteInput}
                    onChange={(e) => {
                      setDisplayNoteInput(e.target.value);
                      setEditFieldError(null);
                    }}
                    disabled={isSavingProfile}
                    maxLength={120}
                    placeholder="Add a short non-sensitive note (max 120 characters)"
                    className="w-full min-h-[48px] px-4 rounded-xl bg-[#F3E4C6]/50 border border-[#102342]/20 text-sm text-[#102342] placeholder:text-[#102342]/45 focus:outline-none focus:border-[#102342]"
                  />
                </div>

                {/* Protected fields disclosure inside Edit form */}
                <div className="rounded-2xl bg-[#F3E4C6]/70 border border-[#102342]/10 p-3.5 text-xs text-[#102342]/75 space-y-1">
                  <p className="font-semibold text-[#102342] inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-[#C47F05]" aria-hidden="true" />
                    Protected fields
                  </p>
                  <p>
                    Wallet ID is system-managed and cannot be edited manually. Email updates
                    require OTP re-verification, and mobile number changes require a separate
                    verification flow.
                  </p>
                </div>

                <div className="flex flex-wrap justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={isSavingProfile}
                    onClick={handleCancelEdit}
                    className="min-h-[44px] px-4 rounded-xl border border-[#102342]/20 hover:bg-[#102342]/8 text-sm font-semibold text-[#102342] transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingProfile}
                    className="min-h-[44px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-60 text-sm font-semibold text-[#102342] inline-flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    {isSavingProfile ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Saving…</span>
                      </>
                    ) : (
                      <span>Save Changes</span>
                    )}
                  </button>
                </div>
              </form>
            ) : (
              <dl className="divide-y divide-[#102342]/10 text-sm">
                <div className="py-3.5 first:pt-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                  <dt className="text-xs font-medium text-[#102342]/65">Full name</dt>
                  <dd className="font-semibold text-[#102342]">
                    {profile.full_name || 'Not added'}
                  </dd>
                </div>

                <div className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <dt className="text-xs font-medium text-[#102342]/65 inline-flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-[#C47F05]" aria-hidden="true" />
                      Mobile number (ISD)
                    </dt>
                    <dd
                      className="font-semibold text-[#102342] tabular-nums mt-0.5"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {profile.country_code} {profile.mobile_number}
                      <span className="ml-2 text-xs font-sans font-semibold text-[#15803D]">
                        · Verified
                      </span>
                    </dd>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowMobilePolicyNotice((prev) => !prev)}
                    className="min-h-[40px] px-3 rounded-xl border border-[#102342]/15 hover:bg-[#102342]/6 text-xs font-semibold text-[#102342] self-start sm:self-center cursor-pointer"
                  >
                    {showMobilePolicyNotice ? 'Hide notice' : 'Change mobile'}
                  </button>
                </div>

                {showMobilePolicyNotice && (
                  <div className="py-3">
                    <FeedbackBanner
                      tone="info"
                      title="Separate verification required for mobile number changes"
                    >
                      For account security, your registered mobile number cannot be overwritten
                      directly from Edit Profile. A dedicated SMS &amp; identity re-verification
                      flow will handle mobile updates when connected to the FastAPI backend.
                    </FeedbackBanner>
                  </div>
                )}

                <div className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div className="min-w-0">
                    <dt className="text-xs font-medium text-[#102342]/65 inline-flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5 text-[#C47F05]" aria-hidden="true" />
                      Email address
                    </dt>
                    <dd className="font-semibold text-[#102342] break-all mt-0.5">
                      {profile.email || 'Not added'}
                      {profile.email_verified && (
                        <span className="ml-2 text-xs font-semibold text-[#15803D]">
                          · Verified
                        </span>
                      )}
                    </dd>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIsEmailFlowOpen((prev) => !prev);
                      setEmailChallenge(null);
                      setEmailError(null);
                      setNewEmailInput('');
                      setEmailOtpCode('');
                    }}
                    className="min-h-[40px] px-3 rounded-xl border border-[#102342]/15 hover:bg-[#102342]/6 text-xs font-semibold text-[#102342] self-start sm:self-center cursor-pointer whitespace-nowrap"
                  >
                    {isEmailFlowOpen ? 'Close email update' : 'Change email'}
                  </button>
                </div>

                {isEmailFlowOpen && (
                  <div className="py-4">
                    <div className="rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/14 p-4 space-y-4">
                      <div className="space-y-0.5">
                        <p className="text-sm font-bold text-[#102342]">
                          Update email with OTP re-verification
                        </p>
                        <p className="text-xs text-[#102342]/70">
                          Your email will only change after you verify the new address.
                        </p>
                      </div>

                      {emailError && <FeedbackBanner tone="error">{emailError}</FeedbackBanner>}

                      {!emailChallenge ? (
                        <form onSubmit={handleRequestEmailOtp} noValidate className="space-y-3">
                          <div className="space-y-1">
                            <label
                              htmlFor="profile-new-email"
                              className="block text-xs font-semibold text-[#102342]"
                            >
                              New email address
                            </label>
                            <input
                              id="profile-new-email"
                              type="email"
                              value={newEmailInput}
                              onChange={(e) => {
                                setNewEmailInput(e.target.value);
                                setEmailError(null);
                              }}
                              placeholder="name@example.com"
                              disabled={isEmailBusy}
                              className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#FAF3E3] border border-[#102342]/18 text-sm text-[#102342]"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={isEmailBusy}
                            className="min-h-[44px] px-4 rounded-xl bg-[#102342] hover:bg-[#1B345E] disabled:opacity-60 text-[#F3E4C6] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                          >
                            {isEmailBusy && (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            )}
                            <span>Send Verification Code</span>
                          </button>
                        </form>
                      ) : (
                        <form onSubmit={handleConfirmEmailOtp} noValidate className="space-y-4">
                          <FeedbackBanner tone="demo" title="Development OTP verification">
                            Enter demo code{' '}
                            <strong style={{ fontFamily: 'var(--font-mono)' }}>
                              {profileService.demoOtpCode}
                            </strong>{' '}
                            to verify {emailChallenge.maskedTarget}.
                          </FeedbackBanner>

                          <OtpInput
                            value={emailOtpCode}
                            onChange={(val) => {
                              setEmailOtpCode(val);
                              setEmailError(null);
                            }}
                            disabled={isEmailBusy}
                          />

                          <TransactionBiometricGate
                            user={user}
                            bindingContext={{
                              actionType: 'SENSITIVE_PROFILE_UPDATE',
                              amountPaise: 0,
                              currency: 'INR',
                              destinationRef: newEmailInput.trim().toLowerCase(),
                              idempotencyOrIntentKey: emailChallenge.challengeId,
                            }}
                            actionSummary={`Update verified email to ${newEmailInput.trim()}`}
                            onAuthorized={(proof) => {
                              setEmailAuthProof(proof);
                              setEmailError(null);
                            }}
                            onAuthorizationInvalidated={() => setEmailAuthProof(null)}
                          />

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="submit"
                              disabled={isEmailBusy || !emailAuthProof}
                              className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-60 text-[#102342] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                            >
                              {isEmailBusy && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                              )}
                              <span>Verify &amp; Update Email</span>
                            </button>
                            <button
                              type="button"
                              disabled={isEmailBusy}
                              onClick={() => {
                                setEmailChallenge(null);
                                setEmailOtpCode('');
                                setEmailError(null);
                              }}
                              className="min-h-[44px] px-4 rounded-xl border border-[#102342]/20 text-xs font-semibold text-[#102342] cursor-pointer"
                            >
                              Use different email
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  </div>
                )}

                <div className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                  <dt className="text-xs font-medium text-[#102342]/65">Personal note</dt>
                  <dd className="font-medium text-[#102342]/85">
                    {profile.display_note ?? 'Not added'}
                  </dd>
                </div>

                <div className="py-3.5 last:pb-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                  <dt className="text-xs font-medium text-[#102342]/65">Account created</dt>
                  <dd className="font-medium text-[#102342]">
                    {formatCreatedAt(profile.created_at)}
                  </dd>
                </div>
              </dl>
            )}
          </section>

          {/* SECTION B: WALLET IDENTITY (STRICTLY SEPARATED FROM PRIVATE DETAILS) */}
          <section
            aria-label="Wallet identification"
            className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-7 space-y-4 shadow-xs"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#102342]/10">
              <div>
                <p className="text-xs font-semibold text-[#C47F05]">
                  Public Wallet Identifiers
                </p>
                <h2 className="text-lg font-bold tracking-tight text-[#102342]">
                  Wallet Identity
                </h2>
              </div>
              <Wallet className="w-5 h-5 text-[#102342]/70 shrink-0 mt-1" aria-hidden="true" />
            </div>

            {profile.wallet_id ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/12 px-4 py-3.5">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#102342]/65">Wallet ID</p>
                    <p
                      className="text-sm font-semibold text-[#102342] break-all mt-0.5"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {profile.wallet_id}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyValue(profile.wallet_id!, 'wallet')}
                    className="min-h-[42px] px-3.5 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'wallet' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                        <span>Copy Wallet ID</span>
                      </>
                    )}
                  </button>
                </div>

                {profile.public_blockchain_address && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/12 px-4 py-3.5">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#102342]/65">
                        Public blockchain address
                      </p>
                      <p
                        className="text-xs font-semibold text-[#102342] break-all mt-0.5"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {profile.public_blockchain_address}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyValue(profile.public_blockchain_address!, 'blockchain')
                      }
                      className="min-h-[42px] px-3.5 rounded-xl border border-[#102342]/20 hover:bg-[#102342]/8 text-[#102342] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedKey === 'blockchain' ? (
                        <>
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl bg-[#F3E4C6]/70 border border-[#102342]/12 p-4 space-y-2">
                <p className="text-sm font-semibold text-[#102342]">
                  Wallet identity will be available when wallet setup is completed.
                </p>
                <p className="text-xs text-[#102342]/70 leading-relaxed">
                  VoicePay does not display fabricated wallet IDs or blockchain addresses.
                  Your public wallet identifiers will appear here separately from your private
                  personal information once wallet provisioning is enabled.
                </p>
              </div>
            )}
          </section>

          {/* SECTION C: DEMO KYC VERIFICATION STATUS */}
          <section
            aria-label="KYC verification status"
            className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-7 space-y-4 shadow-xs"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#102342]/10">
              <div>
                <p className="text-xs font-semibold text-[#C47F05]">
                  DEMO Identity Verification Status
                </p>
                <h2 className="text-lg font-bold tracking-tight text-[#102342]">
                  KYC Verification
                </h2>
              </div>
              <UserCheck className="w-5 h-5 text-[#102342]/70 shrink-0 mt-1" aria-hidden="true" />
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-[#102342]">
                  {kycPresentation.label}
                </span>
                <span className="text-xs font-semibold text-[#102342]/65">
                  Status code: {profile.kyc_status}
                </span>
              </div>
              <p className="text-sm text-[#102342]/80 leading-relaxed">
                {kycPresentation.summary}
              </p>
              <FeedbackBanner tone="demo" title="Development KYC boundary">
                {kycPresentation.nextStepNote} Stage 5 never collects Aadhaar, PAN, or
                government ID documents and does not perform real UIDAI verification.
              </FeedbackBanner>
            </div>
          </section>

          {/* SECTION D: SHORTCUTS & LOGOUT */}
          <section
            aria-label="Account shortcuts"
            className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-6 space-y-3 shadow-xs"
          >
            <h2 className="text-base font-bold text-[#102342] px-1">Account Shortcuts</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="min-h-[56px] px-4 py-3 rounded-2xl bg-[#F3E4C6]/75 hover:bg-[#F3E4C6] border border-[#102342]/12 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-xl bg-[#102342] text-[#FFB020] flex items-center justify-center shrink-0">
                    <Settings className="w-4.5 h-4.5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[#102342]">
                      Security Settings
                    </span>
                    <span className="block text-xs text-[#102342]/65 truncate">
                      Session protection &amp; preferences
                    </span>
                  </span>
                </span>
                <ShieldCheck className="w-4 h-4 text-[#102342]/50 shrink-0" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate('help')}
                className="min-h-[56px] px-4 py-3 rounded-2xl bg-[#F3E4C6]/75 hover:bg-[#F3E4C6] border border-[#102342]/12 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-xl bg-[#102342] text-[#FFB020] flex items-center justify-center shrink-0">
                    <HelpCircle className="w-4.5 h-4.5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[#102342]">
                      Help and Support
                    </span>
                    <span className="block text-xs text-[#102342]/65 truncate">
                      Guidance &amp; support resources
                    </span>
                  </span>
                </span>
                <CheckCircle2 className="w-4 h-4 text-[#102342]/50 shrink-0" aria-hidden="true" />
              </button>
            </div>

            <div className="pt-3 border-t border-[#102342]/10 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-[#102342]/65">
                Signed in as {profile.full_name} · Session stored in memory only
              </p>
              <button
                type="button"
                onClick={onLogout}
                disabled={isLoggingOut}
                className="min-h-[44px] px-5 rounded-xl bg-[#102342] hover:bg-[#1B345E] disabled:opacity-60 text-[#F3E4C6] font-semibold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                {isLoggingOut ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#FFB020]" aria-hidden="true" />
                ) : (
                  <LogOut className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
                )}
                <span>{isLoggingOut ? 'Logging out…' : 'Logout'}</span>
              </button>
            </div>
          </section>
        </>
      )}

      {/* Profile Photo Editor Modal */}
      <ProfilePhotoEditor
        fullName={profile?.full_name ?? user.fullName}
        currentImage={profile?.profile_image ?? null}
        isOpen={isPhotoEditorOpen}
        isBusy={isPhotoBusy}
        onSavePhoto={handleSavePhoto}
        onRemovePhoto={handleRemovePhoto}
        onClose={() => setIsPhotoEditorOpen(false)}
      />
    </motion.div>
  );
}
