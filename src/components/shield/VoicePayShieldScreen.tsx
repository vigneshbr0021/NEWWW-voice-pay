import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Link2,
  Loader2,
  Lock,
  MessageSquareWarning,
  QrCode,
  RefreshCw,
  Settings2,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  ParsedSharedLinkIntake,
  parseSharedLinkIntake,
  shieldService,
} from '../../services/shield/shieldService';
import { VoicePayUser } from '../../types/auth';
import {
  formatShieldClassificationLabel,
  ShieldAnalysisReport,
  ShieldClassification,
  ShieldFeedbackType,
  ShieldSecuritySummary,
  ShieldSettings,
  ShieldSourceChannel,
} from '../../types/shield';
import { ShieldResultCard } from './ShieldResultCard';

type ShieldTab = 'url' | 'message' | 'qr' | 'reports' | 'settings';

interface VoicePayShieldScreenProps {
  user: VoicePayUser;
  onBackToHome: () => void;
}

const MESSAGE_CHANNELS: ReadonlyArray<{ id: ShieldSourceChannel; label: string }> = [
  { id: 'SMS', label: 'SMS' },
  { id: 'WHATSAPP', label: 'WhatsApp' },
  { id: 'TELEGRAM', label: 'Telegram' },
  { id: 'LINKEDIN', label: 'LinkedIn' },
  { id: 'EMAIL', label: 'Email' },
  { id: 'MANUAL_PASTE', label: 'Pasted Text' },
];

const SHARE_SOURCE_CHANNELS: ReadonlyArray<{ id: ShieldSourceChannel; label: string }> = [
  { id: 'SHARE_TO_VOICEPAY', label: 'Phone Share Sheet' },
  { id: 'WHATSAPP', label: 'WhatsApp' },
  { id: 'TELEGRAM', label: 'Telegram' },
  { id: 'SMS', label: 'SMS' },
  { id: 'LINKEDIN', label: 'LinkedIn' },
  { id: 'EMAIL', label: 'Email' },
  { id: 'WEB_BROWSER', label: 'Web Browser' },
];

const URL_SAMPLES = [
  {
    label: 'Official RBI Website',
    url: 'https://www.rbi.org.in/',
  },
  {
    label: 'Lookalike Bank Phishing',
    url: 'http://sbi-kyc-verify-login.xyz/urgent-update?otp=required',
  },
  {
    label: 'Suspicious UPI Pay Link',
    url: 'upi://pay?pa=refund-desk@okaxis&pn=RBI%20Refund%20Cell&am=4999&tn=Approve%20to%20receive%20refund',
  },
  {
    label: 'Shortened Link',
    url: 'https://bit.ly/claim-free-cashback-now',
  },
  {
    label: 'Blocked Localhost / SSRF',
    url: 'http://169.254.169.254/latest/meta-data/',
  },
];

const MESSAGE_SAMPLES = [
  {
    label: 'Normal Friend Message',
    channel: 'WHATSAPP' as ShieldSourceChannel,
    text: 'Hey! Are we still meeting for coffee at 5 PM near MG Road?',
  },
  {
    label: 'Urgent KYC + OTP Scam',
    channel: 'SMS' as ShieldSourceChannel,
    text: 'URGENT: Your SBI bank account will be suspended within 2 hours! Click http://sbi-kyc-update.xyz and enter your OTP 482910 immediately to avoid blocking.',
  },
  {
    label: 'Prize / Cashback Scam',
    channel: 'TELEGRAM' as ShieldSourceChannel,
    text: 'Congratulations! You won ₹25,000 lottery prize cashback. Pay ₹499 processing fee immediately via https://bit.ly/claim-prize-now before timer expires!',
  },
  {
    label: 'Remote Support APK Scam',
    channel: 'WHATSAPP' as ShieldSourceChannel,
    text: 'Bank customer care executive here. Please install AnyDesk or download sbi-support.apk and share your UPI PIN to complete refund verification.',
  },
];

const QR_SAMPLES = [
  {
    label: 'Safe Website QR',
    payload: 'https://www.npci.org.in/',
  },
  {
    label: 'UPI Payment QR',
    payload: 'upi://pay?pa=coffeehouse@icici&pn=Filter%20Coffee%20House&am=180&cu=INR&tn=Evening%20Coffee',
  },
  {
    label: 'Deceptive "Receive Money" QR',
    payload: 'upi://pay?pa=refund-desk@okaxis&pn=KYC%20Refund%20Claim&am=4999&tn=Scan%20QR%20to%20receive%20cashback%20enter%20PIN',
  },
  {
    label: 'Suspicious Payment URL QR',
    payload: 'http://paytm-kyc-unlock.top/verify-wallet?pin=1234',
  },
];

export function VoicePayShieldScreen({ user, onBackToHome }: VoicePayShieldScreenProps) {
  const [activeTab, setActiveTab] = useState<ShieldTab>('url');
  const [summary, setSummary] = useState<ShieldSecuritySummary | null>(null);
  const [reports, setReports] = useState<ShieldAnalysisReport[]>([]);
  const [settings, setSettings] = useState<ShieldSettings | null>(null);
  const [isLoadingMeta, setIsLoadingMeta] = useState(true);

  // URL scanner state
  const [urlInput, setUrlInput] = useState('');
  const [urlResult, setUrlResult] = useState<ShieldAnalysisReport | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [isScanningUrl, setIsScanningUrl] = useState(false);

  // Message scanner state
  const [messageChannel, setMessageChannel] = useState<ShieldSourceChannel>('SMS');
  const [messageInput, setMessageInput] = useState('');
  const [messageResult, setMessageResult] = useState<ShieldAnalysisReport | null>(null);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [isScanningMessage, setIsScanningMessage] = useState(false);

  // QR scanner state
  const [qrInput, setQrInput] = useState('');
  const [qrSourceChannel, setQrSourceChannel] = useState<'QR_SCAN' | 'QR_UPLOAD' | 'MANUAL_PASTE'>('MANUAL_PASTE');
  const [qrResult, setQrResult] = useState<ShieldAnalysisReport | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrUploadNote, setQrUploadNote] = useState<string | null>(null);
  const [isScanningQr, setIsScanningQr] = useState(false);

  // Recent reports tab state
  const [reportFilter, setReportFilter] = useState<'ALL' | ShieldClassification>('ALL');
  const [selectedReport, setSelectedReport] = useState<ShieldAnalysisReport | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [clearMessage, setClearMessage] = useState<string | null>(null);

  // Settings tab state
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsSavedNotice, setSettingsSavedNotice] = useState<string | null>(null);

  // Phone-level Share-to-VoicePay intake state (explicit user review before scanning)
  const [pendingShareIntake, setPendingShareIntake] = useState<ParsedSharedLinkIntake | null>(() =>
    typeof window !== 'undefined'
      ? parseSharedLinkIntake(window.location.search, window.location.hash)
      : null,
  );
  const [shareSourceChannel, setShareSourceChannel] = useState<ShieldSourceChannel>(
    () => pendingShareIntake?.sourceApp ?? 'SHARE_TO_VOICEPAY',
  );
  const [isInspectingShare, setIsInspectingShare] = useState(false);

  const refreshShieldData = useCallback(async () => {
    setIsLoadingMeta(true);
    try {
      const [sum, list, cfg] = await Promise.all([
        shieldService.getSecuritySummary(user.id),
        shieldService.listReports(user.id),
        shieldService.getSettings(user.id),
      ]);
      setSummary(sum);
      setReports(list);
      setSettings(cfg);
    } finally {
      setIsLoadingMeta(false);
    }
  }, [user.id]);

  useEffect(() => {
    refreshShieldData();
  }, [refreshShieldData]);

  const handleInspectSharedIntake = async () => {
    if (!pendingShareIntake) return;
    setIsInspectingShare(true);
    try {
      if (pendingShareIntake.sharedUrl) {
        const res = await shieldService.analyzeUrl(
          user.id,
          pendingShareIntake.sharedUrl,
          shareSourceChannel,
        );
        setUrlInput(pendingShareIntake.sharedUrl);
        setUrlResult(res);
        setActiveTab('url');
      } else if (pendingShareIntake.sharedText) {
        const res = await shieldService.analyzeMessage(
          user.id,
          pendingShareIntake.sharedText,
          shareSourceChannel,
        );
        setMessageInput(pendingShareIntake.sharedText);
        setMessageChannel(shareSourceChannel);
        setMessageResult(res);
        setActiveTab('message');
      }
      setPendingShareIntake(null);
      if (window.location.search) {
        window.history.replaceState(null, '', `${window.location.pathname}#/shield`);
      }
      await refreshShieldData();
    } finally {
      setIsInspectingShare(false);
    }
  };

  const handleScanUrl = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setUrlError(null);
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setUrlError('Paste a link or domain to inspect.');
      return;
    }
    setIsScanningUrl(true);
    try {
      const result = await shieldService.analyzeUrl(user.id, trimmed, 'MANUAL_PASTE');
      setUrlResult(result);
      await refreshShieldData();
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : 'Unable to analyze URL right now.');
    } finally {
      setIsScanningUrl(false);
    }
  };

  const handleScanMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setMessageError(null);
    const trimmed = messageInput.trim();
    if (!trimmed) {
      setMessageError('Paste a suspicious message to inspect.');
      return;
    }
    setIsScanningMessage(true);
    try {
      const result = await shieldService.analyzeMessage(user.id, trimmed, messageChannel);
      setMessageResult(result);
      await refreshShieldData();
    } catch (err) {
      setMessageError(err instanceof Error ? err.message : 'Unable to analyze message right now.');
    } finally {
      setIsScanningMessage(false);
    }
  };

  const handleScanQr = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setQrError(null);
    const trimmed = qrInput.trim();
    if (!trimmed) {
      setQrError('Upload a QR image or paste decoded QR content first.');
      return;
    }
    setIsScanningQr(true);
    try {
      const result = await shieldService.analyzeQr(user.id, trimmed, qrSourceChannel);
      setQrResult(result);
      await refreshShieldData();
    } catch (err) {
      setQrError(err instanceof Error ? err.message : 'Unable to analyze QR content right now.');
    } finally {
      setIsScanningQr(false);
    }
  };

  const handleQrImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setQrError(null);
    setQrUploadNote(null);

    const DetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
        };
      }
    ).BarcodeDetector;

    if (!DetectorCtor) {
      setQrUploadNote(
        'Your current browser does not expose the native BarcodeDetector QR image decoder. Please paste the decoded QR text or UPI/URL string into the field below to inspect it safely.',
      );
      return;
    }

    try {
      const bitmap = await createImageBitmap(file);
      const detector = new DetectorCtor({ formats: ['qr_code'] });
      const codes = await detector.detect(bitmap);
      if (codes.length > 0 && codes[0].rawValue) {
        const decoded = codes[0].rawValue;
        setQrInput(decoded);
        setQrSourceChannel('QR_UPLOAD');
        setQrUploadNote('QR image decoded locally. Inspecting payload safely without opening links…');
        setIsScanningQr(true);
        const result = await shieldService.analyzeQr(user.id, decoded, 'QR_UPLOAD');
        setQrResult(result);
        setIsScanningQr(false);
        await refreshShieldData();
      } else {
        setQrUploadNote(
          'No QR code was found in that image. Try a clearer image or paste the decoded QR text below.',
        );
      }
    } catch {
      setQrUploadNote(
        'Could not decode that image locally. You can paste the decoded QR string directly below.',
      );
      setIsScanningQr(false);
    }
  };

  const handleSubmitFeedback = async (reportId: string, feedbackType: ShieldFeedbackType) => {
    await shieldService.submitFeedback(user.id, reportId, feedbackType);
    await refreshShieldData();
  };

  const handleClearHistory = async () => {
    const deleted = await shieldService.clearReports(user.id);
    setConfirmClearHistory(false);
    setSelectedReport(null);
    setClearMessage(`Cleared ${deleted} saved Shield analysis record${deleted === 1 ? '' : 's'}.`);
    await refreshShieldData();
  };

  const handleToggleSetting = async <K extends keyof ShieldSettings>(
    key: K,
    value: ShieldSettings[K],
  ) => {
    if (!settings) return;
    setIsSavingSettings(true);
    setSettingsSavedNotice(null);
    try {
      const updated = await shieldService.updateSettings(user.id, { [key]: value });
      setSettings(updated);
      setSettingsSavedNotice('Shield preference saved.');
      await refreshShieldData();
    } finally {
      setIsSavingSettings(false);
    }
  };

  const filteredReports =
    reportFilter === 'ALL'
      ? reports
      : reports.filter((r) => r.classification === reportFilter);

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
          onClick={onBackToHome}
          className="inline-flex items-center gap-2 min-h-[44px] px-3 -ml-3 rounded-xl text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Back to Home</span>
        </button>

        <button
          type="button"
          onClick={refreshShieldData}
          disabled={isLoadingMeta}
          className="inline-flex items-center gap-2 min-h-[44px] px-3.5 rounded-xl border border-[#102342]/18 dark:border-[#F3E4C6]/20 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] cursor-pointer"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isLoadingMeta ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh Status</span>
        </button>
      </div>

      {/* Hero Header Card */}
      <section className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-8 shadow-md space-y-6">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-5">
          <div className="space-y-2.5 max-w-2xl">
            <div className="flex items-center gap-2.5 text-[#FFB020]">
              <ShieldCheck className="w-6 h-6 shrink-0" aria-hidden="true" />
              <span className="text-xs font-bold uppercase tracking-widest">
                VoicePay Shield · Fraud &amp; Malicious Link Protection
              </span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#F3E4C6]">
              Check before you click.
            </h1>
            <p className="text-sm sm:text-base text-[#F3E4C6]/82 leading-relaxed">
              Inspect suspicious links, SMS, WhatsApp, Telegram, LinkedIn, email messages, and QR
              codes before opening them or sending money.
            </p>
          </div>

          <div className="rounded-2xl bg-[#172E54] border border-[#F3E4C6]/14 p-4 min-w-[220px] space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#FFB020]">
              Protection Status
            </p>
            <p className="text-sm font-bold text-[#F3E4C6]">
              {summary?.shield_enabled !== false ? 'Shield Active' : 'Shield Paused'}
            </p>
            <p className="text-xs text-[#F3E4C6]/75">
              Payment Guard:{' '}
              <span className="font-semibold text-[#F3E4C6]">
                {summary?.payment_guard_enabled !== false ? 'Enabled' : 'Paused'}
              </span>
            </p>
            <p
              className="text-[11px] text-[#F3E4C6]/65 pt-1"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              Mode: {summary?.classifier_status.model_family ?? 'RULE_BASED_HEURISTIC'}
            </p>
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white/8 border border-white/10 px-4 py-3">
            <p className="text-[11px] text-[#F3E4C6]/70">Total Checks</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5">{summary?.total_scans ?? 0}</p>
          </div>
          <div className="rounded-2xl bg-white/8 border border-white/10 px-4 py-3">
            <p className="text-[11px] text-[#86EFAC]">No Warnings</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5 text-[#86EFAC]">
              {summary?.safe_count ?? 0}
            </p>
          </div>
          <div className="rounded-2xl bg-white/8 border border-white/10 px-4 py-3">
            <p className="text-[11px] text-[#FFB020]">Suspicious</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5 text-[#FFB020]">
              {summary?.suspicious_count ?? 0}
            </p>
          </div>
          <div className="rounded-2xl bg-white/8 border border-white/10 px-4 py-3">
            <p className="text-[11px] text-[#FCA5A5]">Dangerous</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5 text-[#FCA5A5]">
              {summary?.dangerous_count ?? 0}
            </p>
          </div>
        </div>

        {/* Explicit Privacy Boundary Statement */}
        <div className="flex items-start gap-2.5 text-xs text-[#F3E4C6]/78 pt-1 border-t border-white/10">
          <Lock className="w-4 h-4 text-[#FFB020] shrink-0 mt-0.5" aria-hidden="true" />
          <p className="leading-relaxed">
            Privacy-first inspection: VoicePay Shield only checks links, messages, and QR codes you
            explicitly paste, share, or upload. It never reads WhatsApp, Telegram, SMS, LinkedIn, or
            email in the background, and automatically redacts OTPs, PINs, passwords, and card
            numbers before saving history.
          </p>
        </div>
      </section>

      {/* Phone-Level Share-to-VoicePay Review Card */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[#102342] dark:text-[#FFB020]">
              <Share2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <p className="text-xs font-bold uppercase tracking-wider">
                Phone-Level Link &amp; Content Protection
              </p>
            </div>
            <h2 className="text-base sm:text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
              VoicePay Shield – Checking this link.
            </h2>
            <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75 max-w-3xl">
              Review any link or payment request you share from another app before opening or paying.
              On a wrapped Android app build, native <code className="font-mono">ACTION_SEND</code>{' '}
              share intents and browser link interception pass URLs here with zero background
              monitoring of private chats.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setPendingShareIntake({
                  sharedUrl:
                    'upi://pay?pa=refund-desk@okaxis&pn=KYC%20Refund%20Desk&am=4999&tn=Scan%20or%20approve%20to%20receive%20refund',
                  sharedText: '',
                  sourceApp: 'WHATSAPP',
                })
              }
              className="min-h-[40px] px-3.5 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] cursor-pointer"
            >
              Simulate Share from WhatsApp
            </button>
          </div>
        </div>

        {pendingShareIntake && (
          <div className="rounded-2xl bg-[#FFFBEB] dark:bg-[#0A1628]/80 border border-[#D97706]/40 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[#92400E] dark:text-[#FFB020]">
                VoicePay Shield – Checking this link.
              </p>
              <span className="text-[11px] font-semibold text-[#102342]/70 dark:text-[#F3E4C6]/70">
                Explicit review required · Nothing executed automatically
              </span>
            </div>

            <div className="rounded-xl bg-white dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3 text-xs font-mono break-all text-[#102342] dark:text-[#F3E4C6]">
              {pendingShareIntake.sharedUrl || pendingShareIntake.sharedText}
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#102342]/75 dark:text-[#F3E4C6]/75">
                Shared from app / source:
              </p>
              <div className="flex flex-wrap gap-2">
                {SHARE_SOURCE_CHANNELS.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setShareSourceChannel(ch.id)}
                    className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold cursor-pointer ${
                      shareSourceChannel === ch.id
                        ? 'bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342]'
                        : 'border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-[#102342] dark:text-[#F3E4C6]'
                    }`}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={isInspectingShare}
                onClick={handleInspectSharedIntake}
                className="min-h-[44px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                {isInspectingShare ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                )}
                <span>Inspect Shared Content Safely</span>
              </button>
              <button
                type="button"
                onClick={() => setPendingShareIntake(null)}
                className="min-h-[44px] px-4 rounded-xl border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Primary Segmented Navigation Tabs */}
      <nav
        aria-label="VoicePay Shield tools"
        className="grid grid-cols-2 sm:grid-cols-5 gap-2 rounded-2xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/16 p-1.5"
      >
        {[
          { id: 'url' as ShieldTab, label: 'URL Scanner', Icon: Link2 },
          { id: 'message' as ShieldTab, label: 'Message Scanner', Icon: MessageSquareWarning },
          { id: 'qr' as ShieldTab, label: 'QR Scanner', Icon: QrCode },
          {
            id: 'reports' as ShieldTab,
            label: `Recent Reports (${reports.length})`,
            Icon: Clock,
          },
          { id: 'settings' as ShieldTab, label: 'Shield Settings', Icon: Settings2 },
        ].map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`min-h-[46px] px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342]'
                  : 'text-[#102342]/80 dark:text-[#F3E4C6]/80 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* TAB 1: URL SCANNER */}
      {activeTab === 'url' && (
        <section className="space-y-5">
          <form
            onSubmit={handleScanUrl}
            className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4"
          >
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
                Inspect a Website or Payment Link
              </h2>
              <p className="text-xs sm:text-sm text-[#102342]/75 dark:text-[#F3E4C6]/75">
                Checks brand lookalikes, homograph characters, URL shorteners, suspicious TLDs,
                phishing keywords, and blocks unsafe internal or script URLs.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Paste suspicious link here (e.g. https://...)"
                aria-label="Suspicious URL to inspect"
                className="flex-1 min-h-[50px] px-4 rounded-xl bg-white dark:bg-[#0A1628] border border-[#102342]/20 dark:border-[#F3E4C6]/22 text-sm text-[#102342] dark:text-[#F3E4C6] placeholder:text-[#102342]/45 dark:placeholder:text-[#F3E4C6]/45"
              />
              <button
                type="submit"
                disabled={isScanningUrl}
                className="min-h-[50px] px-6 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-60 text-[#102342] font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                {isScanningUrl ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="w-4.5 h-4.5" aria-hidden="true" />
                )}
                <span>{isScanningUrl ? 'Scanning…' : 'Scan Link'}</span>
              </button>
            </div>

            {urlError && (
              <p role="alert" className="text-xs font-semibold text-[#DC2626] dark:text-[#FCA5A5]">
                {urlError}
              </p>
            )}

            <div className="space-y-2 pt-1">
              <p className="text-xs font-semibold text-[#102342]/65 dark:text-[#F3E4C6]/65">
                Quick test samples:
              </p>
              <div className="flex flex-wrap gap-2">
                {URL_SAMPLES.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => setUrlInput(sample.url)}
                    className="min-h-[38px] px-3 rounded-xl border border-[#102342]/18 dark:border-[#F3E4C6]/20 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-xs font-medium text-[#102342] dark:text-[#F3E4C6] cursor-pointer"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>
          </form>

          {urlResult && (
            <ShieldResultCard report={urlResult} onSubmitFeedback={handleSubmitFeedback} />
          )}
        </section>
      )}

      {/* TAB 2: MESSAGE SCANNER */}
      {activeTab === 'message' && (
        <section className="space-y-5">
          <form
            onSubmit={handleScanMessage}
            className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4"
          >
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
                Analyze a Suspicious Message
              </h2>
              <p className="text-xs sm:text-sm text-[#102342]/75 dark:text-[#F3E4C6]/75">
                Paste any SMS, WhatsApp, Telegram, LinkedIn, or email text you received. VoicePay
                Shield inspects embedded links, OTP/PIN theft attempts, fake bank urgency, and
                remote-access malware lures.
              </p>
            </div>

            {/* Channel Selector */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#102342]/75 dark:text-[#F3E4C6]/75">
                Where did you receive this message?
              </p>
              <div className="flex flex-wrap gap-2">
                {MESSAGE_CHANNELS.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setMessageChannel(ch.id)}
                    className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                      messageChannel === ch.id
                        ? 'bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342]'
                        : 'border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10'
                    }`}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              rows={4}
              value={messageInput}
              onChange={(e) => setMessageInput(e.target.value)}
              placeholder="Paste the message text here… (Any OTPs, PINs, or account numbers are automatically redacted before saving.)"
              aria-label="Suspicious message text to analyze"
              className="w-full p-4 rounded-xl bg-white dark:bg-[#0A1628] border border-[#102342]/20 dark:border-[#F3E4C6]/22 text-sm text-[#102342] dark:text-[#F3E4C6] placeholder:text-[#102342]/45 dark:placeholder:text-[#F3E4C6]/45 resize-y"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {MESSAGE_SAMPLES.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => {
                      setMessageChannel(sample.channel);
                      setMessageInput(sample.text);
                    }}
                    className="min-h-[38px] px-3 rounded-xl border border-[#102342]/18 dark:border-[#F3E4C6]/20 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-xs font-medium text-[#102342] dark:text-[#F3E4C6] cursor-pointer"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>

              <button
                type="submit"
                disabled={isScanningMessage}
                className="min-h-[48px] px-6 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-60 text-[#102342] font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                {isScanningMessage ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <MessageSquareWarning className="w-4.5 h-4.5" aria-hidden="true" />
                )}
                <span>{isScanningMessage ? 'Analyzing…' : 'Analyze Message'}</span>
              </button>
            </div>

            {messageError && (
              <p role="alert" className="text-xs font-semibold text-[#DC2626] dark:text-[#FCA5A5]">
                {messageError}
              </p>
            )}
          </form>

          {messageResult && (
            <ShieldResultCard report={messageResult} onSubmitFeedback={handleSubmitFeedback} />
          )}
        </section>
      )}

      {/* TAB 3: QR SCANNER */}
      {activeTab === 'qr' && (
        <section className="space-y-5">
          <form
            onSubmit={handleScanQr}
            className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4"
          >
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
                Safe QR Code Inspector
              </h2>
              <p className="text-xs sm:text-sm text-[#102342]/75 dark:text-[#F3E4C6]/75">
                Inspect a QR code before trusting it. VoicePay Shield distinguishes normal URLs,
                payment URLs, UPI payment addresses, and deceptive &ldquo;scan to receive money&rdquo;
                scams — and never starts a payment automatically.
              </p>
            </div>

            {/* Upload QR image button */}
            <div className="flex flex-wrap items-center gap-3">
              <label className="min-h-[46px] px-4 rounded-xl bg-[#102342] dark:bg-[#172E54] hover:bg-[#1B345E] text-[#F3E4C6] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer">
                <Upload className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
                <span>Upload QR Image</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleQrImageUpload}
                  className="sr-only"
                />
              </label>
              <span className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
                Or paste any decoded QR link, UPI URI, or text below.
              </span>
            </div>

            {qrUploadNote && (
              <p className="text-xs text-[#102342]/80 dark:text-[#F3E4C6]/82 bg-[#F3E4C6]/70 dark:bg-[#0A1628]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 rounded-xl px-3.5 py-2.5">
                {qrUploadNote}
              </p>
            )}

            <textarea
              rows={3}
              value={qrInput}
              onChange={(e) => {
                setQrInput(e.target.value);
                setQrSourceChannel('MANUAL_PASTE');
              }}
              placeholder="Paste decoded QR string (e.g. upi://pay?pa=... or https://...)"
              aria-label="Decoded QR payload to inspect"
              className="w-full p-4 rounded-xl bg-white dark:bg-[#0A1628] border border-[#102342]/20 dark:border-[#F3E4C6]/22 text-sm text-[#102342] dark:text-[#F3E4C6] placeholder:text-[#102342]/45 dark:placeholder:text-[#F3E4C6]/45"
              style={{ fontFamily: 'var(--font-mono)' }}
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {QR_SAMPLES.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => {
                      setQrInput(sample.payload);
                      setQrSourceChannel('QR_SCAN');
                    }}
                    className="min-h-[38px] px-3 rounded-xl border border-[#102342]/18 dark:border-[#F3E4C6]/20 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-xs font-medium text-[#102342] dark:text-[#F3E4C6] cursor-pointer"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>

              <button
                type="submit"
                disabled={isScanningQr}
                className="min-h-[48px] px-6 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-60 text-[#102342] font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                {isScanningQr ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <QrCode className="w-4.5 h-4.5" aria-hidden="true" />
                )}
                <span>{isScanningQr ? 'Inspecting…' : 'Analyze QR Safely'}</span>
              </button>
            </div>

            {qrError && (
              <p role="alert" className="text-xs font-semibold text-[#DC2626] dark:text-[#FCA5A5]">
                {qrError}
              </p>
            )}
          </form>

          {qrResult && (
            <ShieldResultCard report={qrResult} onSubmitFeedback={handleSubmitFeedback} />
          )}
        </section>
      )}

      {/* TAB 4: RECENT REPORTS */}
      {activeTab === 'reports' && (
        <section className="space-y-5">
          <div className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
                  Recent Shield Reports
                </h2>
                <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/72">
                  Only redacted summaries are retained. You can delete your Shield history at any
                  time.
                </p>
              </div>

              {reports.length > 0 && !confirmClearHistory && (
                <button
                  type="button"
                  onClick={() => setConfirmClearHistory(true)}
                  className="min-h-[42px] px-3.5 rounded-xl border border-[#DC2626]/35 hover:bg-[#DC2626]/10 text-[#991B1B] dark:text-[#FCA5A5] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Clear Shield History</span>
                </button>
              )}

              {confirmClearHistory && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer"
                  >
                    Confirm Delete All
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearHistory(false)}
                    className="min-h-[40px] px-3 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/20 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>

            {clearMessage && (
              <p role="status" className="text-xs font-semibold text-[#15803D] dark:text-[#4ADE80]">
                {clearMessage}
              </p>
            )}

            {/* Filter Row */}
            <div className="flex flex-wrap gap-2">
              {(['ALL', 'DANGEROUS', 'SUSPICIOUS', 'SAFE', 'UNKNOWN'] as const).map((cls) => (
                <button
                  key={cls}
                  type="button"
                  onClick={() => setReportFilter(cls)}
                  className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                    reportFilter === cls
                      ? 'bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342]'
                      : 'border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10'
                  }`}
                >
                  {cls === 'ALL' ? 'All' : formatShieldClassificationLabel(cls)}
                </button>
              ))}
            </div>

            {filteredReports.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#102342]/20 dark:border-[#F3E4C6]/22 p-8 text-center space-y-2">
                <ShieldCheck
                  className="w-8 h-8 mx-auto text-[#102342]/45 dark:text-[#F3E4C6]/45"
                  aria-hidden="true"
                />
                <p className="text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]">
                  No Shield reports in this view yet
                </p>
                <p className="text-xs text-[#102342]/68 dark:text-[#F3E4C6]/68">
                  Run a URL, message, or QR inspection to see redacted analysis records here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12 rounded-2xl border border-[#102342]/12 dark:border-[#F3E4C6]/14 overflow-hidden">
                {filteredReports.map((item) => {
                  const isSelected = selectedReport?.analysis_id === item.analysis_id;
                  return (
                    <button
                      key={item.analysis_id}
                      type="button"
                      onClick={() => setSelectedReport(item)}
                      className={`w-full text-left p-4 flex flex-wrap items-center justify-between gap-3 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#FFB020]/20 dark:bg-[#172E54]'
                          : 'bg-white/75 dark:bg-[#0A1628]/45 hover:bg-[#F3E4C6]/60 dark:hover:bg-[#172E54]/60'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {item.classification === 'DANGEROUS' ? (
                          <ShieldAlert className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" aria-hidden="true" />
                        ) : item.classification === 'SUSPICIOUS' ? (
                          <AlertTriangle className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" aria-hidden="true" />
                        ) : (
                          <ShieldCheck className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" aria-hidden="true" />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6]">
                            {item.analysis_type} · {formatShieldClassificationLabel(item.classification)}
                          </p>
                          <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75 truncate mt-0.5">
                            {item.redacted_preview}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p
                          className="text-sm font-bold tabular-nums text-[#102342] dark:text-[#F3E4C6]"
                          style={{ fontFamily: 'var(--font-mono)' }}
                        >
                          {item.risk_score}/100
                        </p>
                        <p className="text-[11px] text-[#102342]/60 dark:text-[#F3E4C6]/60">
                          View report
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {selectedReport && (
            <ShieldResultCard report={selectedReport} onSubmitFeedback={handleSubmitFeedback} />
          )}
        </section>
      )}

      {/* TAB 5: SHIELD SETTINGS */}
      {activeTab === 'settings' && settings && (
        <section className="space-y-5">
          <div className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
                  VoicePay Shield Preferences
                </h2>
                <p className="text-xs text-[#102342]/72 dark:text-[#F3E4C6]/72">
                  Configure Payment Guard behavior, live inspection, and history retention.
                </p>
              </div>
              {settingsSavedNotice && (
                <span className="text-xs font-semibold text-[#15803D] dark:text-[#4ADE80]">
                  {settingsSavedNotice}
                </span>
              )}
            </div>

            <div className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12">
              {(
                [
                  {
                    key: 'shield_enabled',
                    title: 'Enable VoicePay Shield',
                    desc: 'Master toggle for URL, message, QR, and payment fraud inspection.',
                  },
                  {
                    key: 'payment_guard_enabled',
                    title: 'VoicePay Payment Guard',
                    desc: 'Automatically check payment recipients, notes, and attached links during review.',
                  },
                  {
                    key: 'block_dangerous_payments',
                    title: 'Block Dangerous Payments by Default',
                    desc: 'Prevent proceeding to authentication when dangerous fraud indicators are detected.',
                  },
                  {
                    key: 'warn_on_suspicious_payments',
                    title: 'Require Additional Confirmation on Suspicious Payments',
                    desc: 'Show a warning and require explicit checkbox confirmation before proceeding.',
                  },
                  {
                    key: 'allow_unknown_with_caution',
                    title: 'Allow Unknown Verification with Caution Banner',
                    desc: 'When verification is incomplete, show a caution notice instead of blocking.',
                  },
                  {
                    key: 'enable_live_url_inspection',
                    title: 'SSRF-Hardened Live Redirect Inspection (Backend)',
                    desc: 'When connected to the Python FastAPI backend, inspect HTTP redirect headers safely.',
                  },
                  {
                    key: 'store_analysis_history',
                    title: 'Store Redacted Analysis History',
                    desc: 'Save redacted summaries (never OTPs/PINs/full private chats) in Recent Reports.',
                  },
                ] as const
              ).map((row) => (
                <div
                  key={row.key}
                  className="py-3.5 flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]">
                      {row.title}
                    </p>
                    <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/72 mt-0.5">
                      {row.desc}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings[row.key]}
                    disabled={isSavingSettings}
                    onClick={() => handleToggleSetting(row.key, !settings[row.key])}
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      settings[row.key]
                        ? 'bg-[#FFB020]'
                        : 'bg-[#102342]/25 dark:bg-[#F3E4C6]/25'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-[#102342] transition-transform ${
                        settings[row.key] ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              ))}

              {/* Retention selector */}
              <div className="pt-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]">
                    History Retention Period
                  </p>
                  <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/72">
                    Automatically expire older redacted Shield analysis summaries.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {[7, 14, 30, 90].map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => handleToggleSetting('retention_days', days)}
                      className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold tabular-nums cursor-pointer ${
                        settings.retention_days === days
                          ? 'bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342]'
                          : 'border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-[#102342] dark:text-[#F3E4C6]'
                      }`}
                    >
                      {days}d
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Honest Classifier Status Transparency Card */}
          <div className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-5 sm:p-6 space-y-2.5">
            <p className="text-xs font-bold uppercase tracking-wider text-[#FFB020]">
              Detection Engine &amp; Model Transparency
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
              <div className="rounded-xl bg-white/8 p-3">
                <p className="text-[#F3E4C6]/60">Active Engine</p>
                <p className="font-semibold mt-0.5" style={{ fontFamily: 'var(--font-mono)' }}>
                  {summary?.classifier_status.model_family ?? 'RULE_BASED_HEURISTIC'}
                </p>
              </div>
              <div className="rounded-xl bg-white/8 p-3">
                <p className="text-[#F3E4C6]/60">Trained ML Dataset Loaded</p>
                <p className="font-semibold mt-0.5">
                  {summary?.classifier_status.is_trained ? 'Yes (Verified)' : 'No (Rule-Based Heuristics)'}
                </p>
              </div>
              <div className="rounded-xl bg-white/8 p-3">
                <p className="text-[#F3E4C6]/60">Runtime Source</p>
                <p className="font-semibold mt-0.5" style={{ fontFamily: 'var(--font-mono)' }}>
                  {summary?.execution_source ?? 'LOCAL_PREVIEW_HEURISTIC'}
                </p>
              </div>
            </div>
            <p className="text-xs text-[#F3E4C6]/80 leading-relaxed pt-1">
              {summary?.classifier_status.honesty_notice ??
                'Running in deterministic rule-based & lexical heuristic mode. No external ML training dataset has been loaded yet, and no accuracy claims are fabricated.'}
            </p>
          </div>
        </section>
      )}
    </motion.div>
  );
}
