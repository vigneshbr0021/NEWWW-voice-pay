import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  Laptop,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { motion } from 'motion/react';
import { isBackendApiConfigured } from '../../services/api/apiClient';
import {
  BackendSecurityStatusResponse,
  voicepayBackendApi,
} from '../../services/api/voicepayBackendApi';
import { detectBiometricPlatform } from '../../services/security/nativeBiometricBridge';
import { securityEventsService } from '../../services/security/securityEventsService';
import { webauthnService } from '../../services/security/webauthnService';
import { shieldService } from '../../services/shield/shieldService';
import { AuthenticatedRoute, VoicePayUser } from '../../types/auth';
import {
  BiometricSecurityEvent,
  LivenessVerificationSummary,
  NativeBiometricBridgeStatus,
  PasskeyCredentialRecord,
  SecurityDeviceSummary,
} from '../../types/security';
import { ShieldSecuritySummary } from '../../types/shield';
import { maskMobileNumber } from '../../utils/validation';
import { FaceLivenessModal } from './FaceLivenessModal';

interface SecurityCentreScreenProps {
  user: VoicePayUser;
  onNavigate: (route: AuthenticatedRoute) => void;
  onLogoutAllDevices?: () => Promise<void>;
}

export function SecurityCentreScreen({
  user,
  onNavigate,
  onLogoutAllDevices,
}: SecurityCentreScreenProps) {
  const [platformStatus, setPlatformStatus] = useState<NativeBiometricBridgeStatus | null>(null);
  const [passkeys, setPasskeys] = useState<PasskeyCredentialRecord[]>([]);
  const [backendStatus, setBackendStatus] = useState<BackendSecurityStatusResponse | null>(null);
  const [devices, setDevices] = useState<SecurityDeviceSummary[]>([]);
  const [events, setEvents] = useState<BiometricSecurityEvent[]>(() =>
    securityEventsService.listEvents(user.id),
  );
  const [lastLiveness, setLastLiveness] = useState<LivenessVerificationSummary | null>(() =>
    securityEventsService.getLastLivenessSummary(),
  );
  const [shieldSummary, setShieldSummary] = useState<ShieldSecuritySummary | null>(null);
  const [prefs, setPrefs] = useState(() => securityEventsService.getPreferences());

  const [isRefreshing, setIsRefreshing] = useState(true);
  const [isEnrolling, setIsEnrolling] = useState(false);
  const [deletingCredentialId, setDeletingCredentialId] = useState<string | null>(null);
  const [isSigningOutAll, setIsSigningOutAll] = useState(false);
  const [isLivenessOpen, setIsLivenessOpen] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadSecurityCentre = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const [plat, pkList, shieldSum] = await Promise.all([
        detectBiometricPlatform(),
        webauthnService.fetchBackendPasskeys(user.id),
        shieldService.getSecuritySummary(user.id),
      ]);
      setPlatformStatus(plat);
      setPasskeys(pkList);
      setShieldSummary(shieldSum);

      if (isBackendApiConfigured()) {
        try {
          const [secStat, devResp, evtResp] = await Promise.all([
            voicepayBackendApi.getSecurityStatus(),
            voicepayBackendApi.listSecurityDevices(),
            voicepayBackendApi.listSecurityEvents(40),
          ]);
          setBackendStatus(secStat);
          setDevices(
            devResp.devices.map((d) => ({
              deviceId: d.device_id,
              deviceName: d.device_name,
              deviceType: d.device_type,
              isActive: d.is_active,
              isCurrentDevice: d.is_current_device,
              hasPasskey: d.has_passkey,
              attestationStatus: d.attestation_status,
              registeredAt: d.registered_at,
              lastActiveAt: d.last_active_at,
              revokedAt: d.revoked_at ?? null,
            })),
          );
          securityEventsService.mergeBackendEvents(
            evtResp.events.map((e) => ({
              eventId: e.event_id,
              userId: e.user_id ?? user.id,
              kind: e.kind as BiometricSecurityEvent['kind'],
              outcome: e.outcome,
              summary: e.summary,
              deviceLabel: e.device_label ?? null,
              bindingHash: e.binding_hash ?? null,
              createdAt: e.created_at,
            })),
          );
        } catch {
          // Local preview fallback remains honest and functional
        }
      }
      setEvents(securityEventsService.listEvents(user.id));
      setLastLiveness(securityEventsService.getLastLivenessSummary());
      setPrefs(securityEventsService.getPreferences());
    } finally {
      setIsRefreshing(false);
    }
  }, [user.id]);

  useEffect(() => {
    void loadSecurityCentre();
    const unsub = securityEventsService.subscribe(() => {
      setEvents(securityEventsService.listEvents(user.id));
      setLastLiveness(securityEventsService.getLastLivenessSummary());
      setPrefs(securityEventsService.getPreferences());
    });
    return unsub;
  }, [loadSecurityCentre, user.id]);

  const handleEnrollPasskey = async () => {
    setErrorMessage(null);
    setBannerMessage(null);
    setIsEnrolling(true);
    try {
      const enrolled = await webauthnService.enrollPasskey({
        userId: user.id,
        userDisplayName: user.fullName,
        userNameMasked: maskMobileNumber(user.countryCode, user.mobileNumber),
      });
      setBannerMessage(`Passkey "${enrolled.deviceLabel}" enrolled cleanly.`);
      await loadSecurityCentre();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to enroll passkey on this device.',
      );
    } finally {
      setIsEnrolling(false);
    }
  };

  const handleDeletePasskey = async (credentialId: string) => {
    setErrorMessage(null);
    setBannerMessage(null);
    setDeletingCredentialId(credentialId);
    try {
      await webauthnService.deletePasskey(credentialId, user.id);
      setBannerMessage('Passkey removed cleanly from this account.');
      await loadSecurityCentre();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not delete passkey.');
    } finally {
      setDeletingCredentialId(null);
    }
  };

  const handleTogglePreference = (
    key: 'requireBiometricBeforePayment' | 'requireBiometricForSensitiveActions',
  ) => {
    const nextVal = !prefs[key];
    securityEventsService.updatePreferences({ [key]: nextVal });
    setPrefs(securityEventsService.getPreferences());
  };

  const handleLogoutAll = async () => {
    if (!onLogoutAllDevices || isSigningOutAll) return;
    setIsSigningOutAll(true);
    try {
      securityEventsService.recordEvent({
        userId: user.id,
        kind: 'LOGOUT_ALL_DEVICES',
        outcome: 'INFO',
        summary: 'User initiated Sign Out All Devices from VoicePay Security Centre.',
      });
      await onLogoutAllDevices();
    } finally {
      setIsSigningOutAll(false);
    }
  };

  const failedCount =
    backendStatus?.failed_auth_attempts_recent ??
    securityEventsService.countRecentFailures(user.id);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="inline-flex items-center gap-2 min-h-[44px] px-3 -ml-3 rounded-xl text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Back to Home</span>
        </button>

        <button
          type="button"
          onClick={() => void loadSecurityCentre()}
          disabled={isRefreshing}
          className="inline-flex items-center gap-2 min-h-[44px] px-3.5 rounded-xl border border-[#102342]/18 dark:border-[#F3E4C6]/20 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] cursor-pointer"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh Security Status</span>
        </button>
      </div>

      {/* Hero Summary Card */}
      <section className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-8 shadow-md space-y-6">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <div className="flex items-center gap-2 text-[#FFB020]">
              <ShieldCheck className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span className="text-xs font-bold uppercase tracking-widest">
                VoicePay Security Centre · Biometrics, Liveness &amp; Link Protection
              </span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
              Speak. Verify. Transfer. Protect.
            </h1>
            <p className="text-sm text-[#F3E4C6]/82 leading-relaxed">
              Manage your device passkeys, launch active face-liveness verification, inspect
              biometric payment authorization logs, review VoicePay Shield alerts, or immediately
              sign out all devices.
            </p>
          </div>

          <div className="rounded-2xl bg-[#172E54] border border-[#F3E4C6]/14 p-4 min-w-[230px] space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#FFB020]">
              Runtime Authenticator
            </p>
            <p className="text-sm font-bold text-[#F3E4C6]">
              {platformStatus?.runtimeLabel ?? 'Checking device capabilities…'}
            </p>
            <p className="text-xs text-[#F3E4C6]/75">
              Zero raw fingerprint data, face photos, or private keys are stored.
            </p>
          </div>
        </div>

        {/* Summary Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white/8 border border-white/10 px-4 py-3">
            <p className="text-[11px] text-[#F3E4C6]/70">Enrolled Passkeys</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5">
              {backendStatus?.passkey_count ?? passkeys.length}
            </p>
          </div>
          <div className="rounded-2xl bg-white/8 border border-white/10 px-4 py-3">
            <p className="text-[11px] text-[#F3E4C6]/70">Registered Devices</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5">
              {backendStatus
                ? `${backendStatus.active_device_count}/${backendStatus.max_devices}`
                : `${Math.max(1, devices.length)}/2`}
            </p>
          </div>
          <div className="rounded-2xl bg-white/8 border border-white/10 px-4 py-3">
            <p className="text-[11px] text-[#FCA5A5]">Failed Auth Events</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5 text-[#FCA5A5]">
              {failedCount}
            </p>
          </div>
          <div className="rounded-2xl bg-white/8 border border-white/10 px-4 py-3">
            <p className="text-[11px] text-[#FFB020]">Shield Alerts Flagged</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5 text-[#FFB020]">
              {(shieldSummary?.suspicious_count ?? 0) + (shieldSummary?.dangerous_count ?? 0)}
            </p>
          </div>
        </div>
      </section>

      {bannerMessage && (
        <div
          role="status"
          className="rounded-2xl bg-[#ECFDF3] dark:bg-[#0F291E] border border-[#15803D]/35 px-4 py-3 text-xs font-semibold text-[#15803D] dark:text-[#4ADE80] flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{bannerMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-2xl bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#DC2626]/35 px-4 py-3 text-xs font-semibold text-[#B42318] dark:text-[#FCA5A5] flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Biometric Passkeys + Active Face-Liveness Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Enrolled Passkeys */}
        <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[#102342] dark:text-[#FFB020]">
                <Fingerprint className="w-4.5 h-4.5 shrink-0" />
                <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
                  Universal Biometric Passkeys (WebAuthn)
                </h2>
              </div>
              <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75">
                {platformStatus?.honestDisclosure ??
                  'Platform passkeys bind public credentials to this device authenticator.'}
              </p>
            </div>
            <button
              type="button"
              disabled={isEnrolling}
              onClick={handleEnrollPasskey}
              className="min-h-[42px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-60 text-[#102342] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              {isEnrolling ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <KeyRound className="w-4 h-4" />
              )}
              <span>{isEnrolling ? 'Enrolling…' : 'Enroll Passkey'}</span>
            </button>
          </div>

          {passkeys.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#102342]/20 dark:border-[#F3E4C6]/22 p-5 text-center space-y-1">
              <p className="text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]">
                No passkey enrolled in this session yet
              </p>
              <p className="text-[11px] text-[#102342]/70 dark:text-[#F3E4C6]/70">
                Enroll a WebAuthn passkey above or continue using Private Symbol &amp; Account
                Password fallback authentication.
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {passkeys.map((pk) => (
                <li
                  key={pk.credentialId}
                  className="rounded-2xl bg-white/80 dark:bg-[#0A1628]/60 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6] truncate">
                      {pk.deviceLabel}
                    </p>
                    <p className="text-[11px] text-[#102342]/70 dark:text-[#F3E4C6]/70 font-mono truncate">
                      ID: {pk.credentialId.slice(0, 18)}… · Counter: {pk.signCount} ·{' '}
                      {pk.verifiedByBackend ? 'Backend COSE Verified' : 'Browser WebAuthn'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={deletingCredentialId === pk.credentialId}
                    onClick={() => handleDeletePasskey(pk.credentialId)}
                    className="min-h-[38px] px-3 rounded-xl border border-[#DC2626]/30 hover:bg-[#DC2626]/10 text-[#B42318] dark:text-[#FCA5A5] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {platformStatus?.documentedAndroidRequirements && (
            <details className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/65 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3.5 text-xs">
              <summary className="font-semibold cursor-pointer text-[#102342] dark:text-[#F3E4C6]">
                Native Android BiometricPrompt Bridge Contract
              </summary>
              <ul className="mt-2 space-y-1 text-[11px] text-[#102342]/80 dark:text-[#F3E4C6]/80 list-disc pl-4">
                {platformStatus.documentedAndroidRequirements.map((req, idx) => (
                  <li key={idx}>{req}</li>
                ))}
              </ul>
            </details>
          )}
        </section>

        {/* Active Face-Liveness Verification Card */}
        <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[#102342] dark:text-[#FFB020]">
                <Camera className="w-4.5 h-4.5 shrink-0" />
                <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
                  Active Face-Liveness Verification
                </h2>
              </div>
              <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75">
                Interactive demonstration-grade anti-spoof challenge (3 distinct blinks + left/right
                head turns). Camera frames stay local in browser memory and are never uploaded.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsLivenessOpen(true)}
              className="min-h-[42px] px-4 rounded-xl bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Run Face-Liveness Check</span>
            </button>
          </div>

          {lastLiveness ? (
            <div className="rounded-2xl bg-white/80 dark:bg-[#0A1628]/60 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6]">
                  Latest Challenge: {lastLiveness.status}
                </p>
                <span className="text-[11px] font-mono text-[#102342]/70 dark:text-[#F3E4C6]/70">
                  {lastLiveness.blinksCompleted}/3 blinks
                </span>
              </div>
              <p className="text-[11px] text-[#102342]/78 dark:text-[#F3E4C6]/78">
                {lastLiveness.demoNotice}
              </p>
            </div>
          ) : (
            <div className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/65 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 text-xs text-[#102342]/80 dark:text-[#F3E4C6]/80">
              No active liveness check run in this session yet. Launch a check above to verify live
              front-camera blink &amp; head movement tracking.
            </div>
          )}

          {/* Security Preferences */}
          <div className="space-y-2.5 pt-2 border-t border-[#102342]/12 dark:border-[#F3E4C6]/14">
            <p className="text-xs font-bold uppercase tracking-wider text-[#102342]/75 dark:text-[#FFB020]">
              Security Preferences
            </p>
            {(
              [
                {
                  key: 'requireBiometricBeforePayment',
                  label: 'Require fresh biometric or credential confirmation before every payment',
                },
                {
                  key: 'requireBiometricForSensitiveActions',
                  label: 'Require biometric confirmation for email, bank-link, & device changes',
                },
              ] as const
            ).map((item) => (
              <div key={item.key} className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-[#102342] dark:text-[#F3E4C6]">
                  {item.label}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs[item.key]}
                  onClick={() => handleTogglePreference(item.key)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    prefs[item.key]
                      ? 'bg-[#FFB020]'
                      : 'bg-[#102342]/25 dark:bg-[#F3E4C6]/25'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-[#102342] transition-transform ${
                      prefs[item.key] ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Devices, Shield Summary & Quick Sign Out All */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Laptop className="w-4.5 h-4.5 text-[#102342] dark:text-[#FFB020]" />
              <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
                Registered Devices &amp; Active Sessions
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020] hover:underline cursor-pointer"
            >
              Manage Devices in Settings
            </button>
          </div>

          {devices.length > 0 ? (
            <ul className="space-y-2">
              {devices.map((d) => (
                <li
                  key={d.deviceId}
                  className="rounded-2xl bg-white/80 dark:bg-[#0A1628]/60 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Smartphone className="w-4 h-4 text-[#102342] dark:text-[#FFB020] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6] truncate">
                        {d.deviceName}{' '}
                        {d.isCurrentDevice && (
                          <span className="text-[#15803D] dark:text-[#4ADE80]">(This device)</span>
                        )}
                      </p>
                      <p className="text-[11px] text-[#102342]/70 dark:text-[#F3E4C6]/70">
                        {d.deviceType} · {d.hasPasskey ? 'Passkey linked' : 'Standard session'}
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold text-[#15803D] dark:text-[#4ADE80]">
                    {d.isActive ? 'Active' : 'Revoked'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75">
              Current browser session is active. Use Settings → Device Management to inspect or
              revoke registered devices (max 2 per account).
            </p>
          )}

          {onLogoutAllDevices && (
            <div className="pt-2 border-t border-[#102342]/12 dark:border-[#F3E4C6]/14">
              <button
                type="button"
                disabled={isSigningOutAll}
                onClick={handleLogoutAll}
                className="min-h-[44px] w-full px-4 rounded-xl border border-[#DC2626]/35 hover:bg-[#DC2626]/10 text-[#B42318] dark:text-[#FCA5A5] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>
                  {isSigningOutAll
                    ? 'Revoking All Sessions…'
                    : 'Sign Out All Devices & Revoke All Active Sessions'}
                </span>
              </button>
            </div>
          )}
        </section>

        {/* Shield Scan Summary + Link Protection */}
        <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4.5 h-4.5 text-[#D97706] dark:text-[#FFB020]" />
              <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
                VoicePay Shield &amp; Link Protection Summary
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('shield')}
              className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020] hover:underline cursor-pointer"
            >
              Open VoicePay Shield
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="rounded-2xl bg-white/80 dark:bg-[#0A1628]/60 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3">
              <p className="text-[11px] text-[#102342]/70 dark:text-[#F3E4C6]/70">Total Scans</p>
              <p className="text-lg font-bold tabular-nums">{shieldSummary?.total_scans ?? 0}</p>
            </div>
            <div className="rounded-2xl bg-white/80 dark:bg-[#0A1628]/60 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3">
              <p className="text-[11px] text-[#D97706] dark:text-[#FFB020]">Suspicious</p>
              <p className="text-lg font-bold tabular-nums text-[#D97706] dark:text-[#FFB020]">
                {shieldSummary?.suspicious_count ?? 0}
              </p>
            </div>
            <div className="rounded-2xl bg-white/80 dark:bg-[#0A1628]/60 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3">
              <p className="text-[11px] text-[#DC2626] dark:text-[#F87171]">Dangerous</p>
              <p className="text-lg font-bold tabular-nums text-[#DC2626] dark:text-[#F87171]">
                {shieldSummary?.dangerous_count ?? 0}
              </p>
            </div>
          </div>

          <p className="text-xs text-[#102342]/78 dark:text-[#F3E4C6]/78 leading-relaxed">
            Checks URLs, UPI payment deep links (<code className="font-mono">upi://pay</code>,{' '}
            <code className="font-mono">upi://mandate</code>,{' '}
            <code className="font-mono">phonepe://</code>), shared WhatsApp/SMS links, and QR codes
            explicitly without background chat surveillance.
          </p>
        </section>
      </div>

      {/* Recent Biometric & Security Audit Events */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Activity className="w-4.5 h-4.5 text-[#102342] dark:text-[#FFB020]" />
          <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
            Recent Biometric, Liveness &amp; Transaction-Binding Audit Events
          </h2>
        </div>

        {events.length === 0 ? (
          <p className="text-xs text-[#102342]/72 dark:text-[#F3E4C6]/72">
            No security events recorded in this session yet. Passkey enrollments, payment approvals,
            binding invalidations, failed checks, and liveness runs appear here automatically.
          </p>
        ) : (
          <ul className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12 rounded-2xl border border-[#102342]/12 dark:border-[#F3E4C6]/14 overflow-hidden">
            {events.slice(0, 20).map((evt) => (
              <li
                key={evt.eventId}
                className="p-3.5 bg-white/75 dark:bg-[#0A1628]/55 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6]">
                    {evt.kind} ·{' '}
                    <span
                      className={
                        evt.outcome === 'FAILURE'
                          ? 'text-[#DC2626] dark:text-[#F87171]'
                          : evt.outcome === 'SUCCESS'
                            ? 'text-[#15803D] dark:text-[#4ADE80]'
                            : 'text-[#C47F05] dark:text-[#FFB020]'
                      }
                    >
                      {evt.outcome}
                    </span>
                  </p>
                  <p className="text-xs text-[#102342]/80 dark:text-[#F3E4C6]/80">
                    {evt.summary}
                  </p>
                  {evt.bindingHash && (
                    <p className="text-[11px] font-mono text-[#102342]/65 dark:text-[#F3E4C6]/65 break-all">
                      Binding SHA-256: {evt.bindingHash}
                    </p>
                  )}
                </div>
                <span className="text-[11px] font-mono text-[#102342]/65 dark:text-[#F3E4C6]/65 shrink-0">
                  {new Date(evt.createdAt).toLocaleTimeString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <FaceLivenessModal
        isOpen={isLivenessOpen}
        userId={user.id}
        onClose={() => setIsLivenessOpen(false)}
        onComplete={(result) => {
          setLastLiveness(result);
          void loadSecurityCentre();
        }}
      />
    </motion.div>
  );
}
