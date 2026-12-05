import React, { useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  FileWarning,
  HelpCircle,
  Info,
  Loader2,
  Mail,
  MessageSquare,
  Send,
  Server,
  Shield,
} from 'lucide-react';
import { useSettings } from '../../context/SettingsContext';
import {
  getConfiguredApiBaseUrl,
  isBackendApiConfigured,
} from '../../services/api/apiClient';
import {
  BackendHealthResponse,
  voicepayBackendApi,
} from '../../services/api/voicepayBackendApi';
import {
  SETTINGS_API_ENDPOINTS,
  settingsService,
} from '../../services/settings/settingsService';
import {
  SupportChatMessage,
  SupportProblemCategory,
  SupportTicketRecord,
} from '../../types/settings';
import { BrandMark } from '../BrandMark';
import { FeedbackBanner } from '../FeedbackBanner';
import { SettingsSubHeader } from './SettingsToggleRow';

export type HelpTopicId =
  | 'how_it_works'
  | 'send_money'
  | 'receive_money'
  | 'bank_to_wallet'
  | 'wallet_to_bank'
  | 'wallet_to_wallet'
  | 'offline_payments'
  | 'transaction_statuses'
  | 'security_privacy'
  | 'contact_support';

interface HelpGuideItem {
  id: HelpTopicId;
  title: string;
  summary: string;
  body: string;
}

const HELP_GUIDES: readonly HelpGuideItem[] = [
  {
    id: 'how_it_works',
    title: 'How VoicePay works',
    summary: 'Speak. Verify. Transfer. Protect.',
    body: 'VoicePay captures natural voice or typed INR commands, parses the amount and recipient, asks follow-up questions if anything is ambiguous, and prepares a structured payment intent. No transfer is ever executed from speech alone—every transfer requires explicit review and authentication.',
  },
  {
    id: 'send_money',
    title: 'How to send money',
    summary: 'Voice commands, text commands, or Contacts',
    body: 'On Home, tap the microphone or type a command such as "Pay 500 rupees to Rahul", or pick a payee from My Contacts. Verify the recipient name, masked phone number, and INR amount on the confirmation card, tap Confirm Payment (or say YES for standard amounts), and complete authentication.',
  },
  {
    id: 'receive_money',
    title: 'How to receive money',
    summary: 'Share your VoicePay profile and Receive Money card',
    body: 'Open My Wallet → Receive Money to view your shareable VoicePay receive details and DEMO wallet identifier. Incoming Bank-to-Wallet and Wallet-to-Wallet credits appear in your Wallet Activity and Transaction History.',
  },
  {
    id: 'bank_to_wallet',
    title: 'Bank-to-wallet deposits',
    summary: 'Adding DEMO INR credits to your wallet',
    body: 'Open My Wallet → Add Money to credit clearly labelled DEMO INR funds using preset amounts or a custom paise-accurate value. Completed deposits are logged as Incoming Bank-to-Wallet records in Transaction History. Real UPI, bank, and debit card rails are not connected yet.',
  },
  {
    id: 'wallet_to_bank',
    title: 'Wallet-to-bank withdrawals',
    summary: 'Tracking withdrawals to a masked bank account',
    body: 'Wallet-to-Bank records appear as Outgoing transactions in Transaction History with strictly masked bank account numbers (•••• XXXX). Live external bank settlement rails are scheduled for a future backend integration stage.',
  },
  {
    id: 'wallet_to_wallet',
    title: 'Wallet-to-wallet transfers',
    summary: 'Peer-to-peer VoicePay wallet transfers',
    body: 'Approved transfers to registered VoicePay contacts are logged as Outgoing for the sender ("Money sent to <recipient>") and Incoming for the receiver ("Money received from <sender>"), with exact integer-paise receipts.',
  },
  {
    id: 'offline_payments',
    title: 'Offline payment explanation',
    summary: 'Reserved pool, pending verification, and sync limits',
    body: 'Offline transactions may remain pending until the device reconnects and the transaction evidence is verified. Offline payments are not guaranteed to be accepted in every situation. Local verification is not blockchain confirmation, and the full cryptographic offline protocol will be implemented in a later stage.',
  },
  {
    id: 'transaction_statuses',
    title: 'Transaction status explanation',
    summary: 'Initiated, Pending, Processing, Successful, Failed, Cancelled, Reversed',
    body: 'Only Successful transactions count toward your Incoming and Outgoing summary totals. Initiated, Pending, and Processing records are in progress; Failed, Cancelled, and Reversed records never inflate successful totals and retain their exact audit trail.',
  },
  {
    id: 'security_privacy',
    title: 'Security and privacy',
    summary: 'Session lock, high-value protection, and zero secret storage',
    body: 'Transactions above ₹2,000 require multi-factor verification and disallow voice-only approval. Automatic session lock, private emoji sequence hashing, and masked bank/phone displays protect your account. Passwords, tokens, and emoji sequences are never stored in localStorage.',
  },
  {
    id: 'contact_support',
    title: 'Contact support',
    summary: 'Demo support chat and Report a Problem form',
    body: 'Use the interactive Demo Support Chat or Report a Problem form below. Because no external customer support backend is connected in Stage 8, tickets generate a local demo reference ID (DEMO-SUP-XXXX) and are not sent to a live support desk.',
  },
];

const FAQ_ITEMS: ReadonlyArray<{ q: string; a: string }> = [
  {
    q: 'Does VoicePay move real money right now?',
    a: 'No. VoicePay is currently a development prototype using clearly labelled DEMO INR credits. No real bank accounts, UPI apps, cards, or blockchain networks are charged.',
  },
  {
    q: 'Can VoicePay send money automatically after I speak?',
    a: 'Never. Speech recognition only prepares a payment intent. You must review the recipient and amount, explicitly approve, and complete authentication before any DEMO debit occurs.',
  },
  {
    q: 'Why can’t a website read my fingerprint sensor directly?',
    a: 'Web browsers restrict raw biometric hardware access for security. VoicePay inspects standard WebAuthn passkey support and provides honest development authentication fallbacks (Private Emoji Sequence and Account Password).',
  },
  {
    q: 'How many devices can I register on one account?',
    a: 'VoicePay enforces a maximum of 2 active registered devices per account. You can view and revoke demo devices under Settings → Device Management.',
  },
  {
    q: 'Will logging out delete my wallet balance or transaction history?',
    a: 'No. Logging out clears only your active authenticated session and returns you to the Welcome screen. Your DEMO wallet records, transaction history, profile, and preferences stay intact.',
  },
];

const PROBLEM_CATEGORIES: ReadonlyArray<{ id: SupportProblemCategory; label: string }> = [
  { id: 'PAYMENT_ISSUE', label: 'Payment or Transfer Issue' },
  { id: 'VOICE_RECOGNITION', label: 'Voice Recognition / Microphone' },
  { id: 'WALLET_BALANCE', label: 'Wallet Balance or Add Money' },
  { id: 'OFFLINE_SYNC', label: 'Offline Payment / Sync Status' },
  { id: 'SECURITY_PRIVACY', label: 'Security, Lock, or Device Access' },
  { id: 'ACCOUNT_PROFILE', label: 'Account, Language, or Profile' },
  { id: 'OTHER', label: 'Other Issue' },
];

const QUICK_CHAT_PROMPTS = [
  'How do I send money by voice?',
  'How do offline payments work?',
  'How do I change my emoji sequence?',
  'Where can I download a receipt?',
];

interface HelpSupportViewProps {
  onBack: () => void;
  backLabel?: string;
  initialTopic?: HelpTopicId | null;
}

export function HelpSupportView({
  onBack,
  backLabel,
  initialTopic = null,
}: HelpSupportViewProps) {
  const { supportTickets, submitSupportTicket, t } = useSettings();

  const [expandedGuide, setExpandedGuide] = useState<HelpTopicId | null>(
    initialTopic ?? 'how_it_works',
  );
  const [expandedFaq, setExpandedFaq] = useState<number | null>(0);

  // Demo Support Chat state
  const [chatMessages, setChatMessages] = useState<SupportChatMessage[]>([
    {
      id: 'support-welcome',
      sender: 'support',
      text: '[Demo Support] Welcome to VoicePay Help! Ask a question below or pick a quick topic. Note: Responses are predefined demo replies (not connected to a live support team).',
      timestamp: new Date().toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      }),
    },
  ]);
  const [chatInput, setChatInput] = useState('');

  // Report a Problem form state
  const [category, setCategory] = useState<SupportProblemCategory>('PAYMENT_ISSUE');
  const [description, setDescription] = useState('');
  const [relatedTxId, setRelatedTxId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedTicket, setSubmittedTicket] = useState<SupportTicketRecord | null>(
    null,
  );

  const sendChatMessage = (rawText: string) => {
    const clean = rawText.trim();
    if (!clean) return;
    const nowLabel = new Date().toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
    const userMsg: SupportChatMessage = {
      id: `usr_${Date.now()}`,
      sender: 'user',
      text: clean,
      timestamp: nowLabel,
    };
    const replyMsg: SupportChatMessage = {
      id: `sup_${Date.now() + 1}`,
      sender: 'support',
      text: settingsService.getDemoSupportChatReply(clean),
      timestamp: nowLabel,
    };
    setChatMessages((prev) => [...prev, userMsg, replyMsg]);
    setChatInput('');
  };

  const handleReportSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setSubmittedTicket(null);

    const result = submitSupportTicket({
      category,
      description,
      relatedTransactionId: relatedTxId,
    });

    if (!result.ok) {
      setFormError(result.error);
      return;
    }

    setSubmittedTicket(result.ticket);
    setDescription('');
    setRelatedTxId('');
  };

  return (
    <div className="space-y-6">
      <SettingsSubHeader
        kicker="Guides, FAQs & Demo Support"
        title={t('settings.section.help')}
        subtitle={t('settings.section.helpDesc')}
        onBack={onBack}
        backLabel={backLabel}
      />

      {/* 1. Product Guides */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-4 shadow-xs">
        <div className="flex items-center gap-2.5">
          <BookOpen className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
          <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
            VoicePay Guides
          </h2>
        </div>

        <div className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12">
          {HELP_GUIDES.map((guide) => {
            const isOpen = expandedGuide === guide.id;
            return (
              <div key={guide.id} className="py-2 first:pt-0 last:pb-0">
                <button
                  type="button"
                  onClick={() => setExpandedGuide(isOpen ? null : guide.id)}
                  aria-expanded={isOpen}
                  className="w-full min-h-[48px] py-2 flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
                      {guide.title}
                    </p>
                    <p className="text-xs text-[#102342]/68 dark:text-[#F3E4C6]/68">
                      {guide.summary}
                    </p>
                  </div>
                  {isOpen ? (
                    <ChevronUp
                      className="w-4.5 h-4.5 text-[#102342]/65 dark:text-[#FFB020] shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <ChevronDown
                      className="w-4.5 h-4.5 text-[#102342]/65 dark:text-[#F3E4C6]/65 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </button>
                {isOpen && (
                  <p className="pb-3 pt-1 text-xs sm:text-sm text-[#102342]/80 dark:text-[#F3E4C6]/82 leading-relaxed">
                    {guide.body}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. Frequently Asked Questions */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-4 shadow-xs">
        <div className="flex items-center gap-2.5">
          <HelpCircle className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
          <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
            Frequently Asked Questions
          </h2>
        </div>

        <div className="divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12">
          {FAQ_ITEMS.map((faq, idx) => {
            const isOpen = expandedFaq === idx;
            return (
              <div key={faq.q} className="py-2 first:pt-0 last:pb-0">
                <button
                  type="button"
                  onClick={() => setExpandedFaq(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="w-full min-h-[46px] py-1.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <span className="text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]">
                    {faq.q}
                  </span>
                  {isOpen ? (
                    <ChevronUp className="w-4 h-4 shrink-0 text-[#C47F05] dark:text-[#FFB020]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 shrink-0 text-[#102342]/60 dark:text-[#F3E4C6]/60" />
                  )}
                </button>
                {isOpen && (
                  <p className="pb-2.5 pt-1 text-xs sm:text-sm text-[#102342]/78 dark:text-[#F3E4C6]/80 leading-relaxed">
                    {faq.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Interactive Demo Support Chat */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <MessageSquare
              className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]"
              aria-hidden="true"
            />
            <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
              Support Chat (Demo Responses)
            </h2>
          </div>
          <span className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
            Predefined Demo Assistant
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {QUICK_CHAT_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => sendChatMessage(prompt)}
              className="min-h-[38px] px-3 rounded-xl bg-[#F3E4C6] dark:bg-[#0A1628] border border-[#102342]/14 dark:border-[#F3E4C6]/18 hover:border-[#FFB020] text-xs font-medium text-[#102342] dark:text-[#F3E4C6] transition-colors cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>

        <div
          aria-live="polite"
          className="rounded-2xl bg-[#F3E4C6]/70 dark:bg-[#0A1628]/75 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 max-h-72 overflow-y-auto space-y-3"
        >
          {chatMessages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.sender === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed ${
                  msg.sender === 'user'
                    ? 'bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342]'
                    : 'bg-[#FAF3E3] dark:bg-[#172E54] text-[#102342] dark:text-[#F3E4C6] border border-[#102342]/10 dark:border-[#F3E4C6]/14'
                }`}
              >
                {msg.text}
              </div>
              <span className="text-[11px] text-[#102342]/55 dark:text-[#F3E4C6]/55 mt-1 px-1 tabular-nums">
                {msg.timestamp}
              </span>
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendChatMessage(chatInput);
          }}
          className="flex items-center gap-2"
        >
          <label htmlFor="demo-support-chat-input" className="sr-only">
            Ask a support question
          </label>
          <input
            id="demo-support-chat-input"
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder="Ask about payments, receipts, offline sync, or security…"
            className="flex-1 min-h-[46px] px-3.5 rounded-xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/75 border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6] placeholder:text-[#102342]/45 dark:placeholder:text-[#F3E4C6]/45"
          />
          <button
            type="submit"
            disabled={!chatInput.trim()}
            className="min-h-[46px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 text-[#102342] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
            <span>Send</span>
          </button>
        </form>
      </section>

      {/* 4. Report a Problem Form */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-5 shadow-xs">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <FileWarning
              className="w-5 h-5 text-[#C47F05] dark:text-[#FFB020]"
              aria-hidden="true"
            />
            <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
              Report a Problem
            </h2>
          </div>
          <p className="text-xs text-[#102342]/72 dark:text-[#F3E4C6]/72">
            Submit a demo issue report (prepared for future `{SETTINGS_API_ENDPOINTS.submitSupportTicket}`
            endpoint). No real support ticket is dispatched to a support desk in Stage 8.
          </p>
        </div>

        <form onSubmit={handleReportSubmit} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="support-problem-category"
                className="block text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]"
              >
                Problem category
              </label>
              <select
                id="support-problem-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as SupportProblemCategory)}
                className="w-full min-h-[46px] px-3 rounded-xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/75 border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6]"
              >
                {PROBLEM_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="support-related-tx"
                className="block text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]"
              >
                Related transaction ID (optional)
              </label>
              <input
                id="support-related-tx"
                type="text"
                maxLength={64}
                value={relatedTxId}
                onChange={(e) => setRelatedTxId(e.target.value)}
                placeholder="e.g., DEMO-TXN-..."
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/75 border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6] placeholder:text-[#102342]/45 dark:placeholder:text-[#F3E4C6]/45"
                style={{ fontFamily: 'var(--font-mono)' }}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="support-description"
              className="block text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]"
            >
              Problem description
            </label>
            <textarea
              id="support-description"
              rows={4}
              maxLength={1000}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setFormError(null);
              }}
              placeholder="Describe what happened, the screen you were on, and any error message (at least 15 characters)…"
              className="w-full p-3.5 rounded-xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/75 border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6] placeholder:text-[#102342]/45 dark:placeholder:text-[#F3E4C6]/45 resize-y"
            />
          </div>

          {formError && <FeedbackBanner tone="error">{formError}</FeedbackBanner>}

          {submittedTicket && (
            <FeedbackBanner
              tone="success"
              title={`Demo Submission Reference: ${submittedTicket.ticket_reference}`}
            >
              {submittedTicket.disclaimer}
            </FeedbackBanner>
          )}

          <button
            type="submit"
            className="min-h-[48px] px-6 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Mail className="w-4 h-4" aria-hidden="true" />
            <span>Submit Demo Support Report</span>
          </button>
        </form>

        {/* Previously recorded local demo tickets */}
        {supportTickets.length > 0 && (
          <div className="pt-4 border-t border-[#102342]/10 dark:border-[#F3E4C6]/12 space-y-2.5">
            <p className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6]">
              Your Recorded Demo Submissions ({supportTickets.length})
            </p>
            <ul className="space-y-2">
              {supportTickets.slice(0, 5).map((ticket) => (
                <li
                  key={ticket.ticket_reference}
                  className="rounded-xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="font-bold text-[#102342] dark:text-[#FFB020]"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {ticket.ticket_reference}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#15803D] dark:text-[#4ADE80] font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Demo Recorded Locally
                    </span>
                  </div>
                  <p className="text-[#102342]/80 dark:text-[#F3E4C6]/82">
                    {ticket.description}
                  </p>
                  {ticket.related_transaction_id && (
                    <p
                      className="text-[11px] text-[#102342]/65 dark:text-[#F3E4C6]/65"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      Related Tx: {ticket.related_transaction_id}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}

interface AboutVoicePayViewProps {
  onBack: () => void;
}

export function AboutVoicePayView({ onBack }: AboutVoicePayViewProps) {
  const { t } = useSettings();
  const configuredBaseUrl = getConfiguredApiBaseUrl();
  const backendConfigured = isBackendApiConfigured();

  const [probeUrl, setProbeUrl] = useState<string>(
    configuredBaseUrl || 'http://127.0.0.1:8000',
  );
  const [probing, setProbing] = useState(false);
  const [healthResult, setHealthResult] = useState<BackendHealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const handleTestHealth = async () => {
    if (probing) return;
    setProbing(true);
    setHealthError(null);
    setHealthResult(null);
    try {
      const res = await voicepayBackendApi.health(probeUrl.trim());
      setHealthResult(res);
    } catch (err) {
      setHealthError(
        err instanceof Error
          ? err.message
          : 'Unable to connect to the VoicePay Python FastAPI backend.',
      );
    } finally {
      setProbing(false);
    }
  };

  return (
    <div className="space-y-6">
      <SettingsSubHeader
        kicker="Application Information"
        title={t('settings.section.about')}
        subtitle={t('settings.section.aboutDesc')}
        onBack={onBack}
      />

      {/* Brand Hero Card */}
      <section className="rounded-3xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-8 space-y-4 shadow-md border border-[#F3E4C6]/12">
        <BrandMark variant="light" size="md" />
        <div className="space-y-1">
          <p className="text-sm font-semibold text-[#FFB020]">
            Speak. Verify. Transfer. Protect.
          </p>
          <p className="text-xs text-[#F3E4C6]/75 tabular-nums">
            Version 0.9.0-dev · Stage 9 Python FastAPI &amp; Database Integration
          </p>
        </div>
        <p className="text-sm text-[#F3E4C6]/85 leading-relaxed max-w-2xl">
          VoicePay is a voice-first INR digital wallet prototype designed to make digital
          payments clearer, safer, and faster through structured intent verification,
          explicit confirmation, persistent SQLAlchemy accounting, and modular security controls.
        </p>
      </section>

      {/* Stage 9 Backend API & Database Health Panel */}
      <section
        aria-label="Python FastAPI backend status"
        className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 space-y-4 shadow-xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6] inline-flex items-center gap-2">
              <Server className="w-4.5 h-4.5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
              <span>Python FastAPI Backend Connection</span>
            </h2>
            <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75">
              Active frontend mode:{' '}
              <strong className="text-[#102342] dark:text-[#FFB020]">
                {backendConfigured
                  ? `FastAPI REST Mode (${configuredBaseUrl})`
                  : 'Standalone Local Preview Mode (VITE_API_BASE_URL not configured)'}
              </strong>
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <label htmlFor="fastapi-health-url" className="sr-only">
            FastAPI backend URL
          </label>
          <input
            id="fastapi-health-url"
            type="url"
            value={probeUrl}
            onChange={(e) => setProbeUrl(e.target.value)}
            placeholder="http://127.0.0.1:8000"
            className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#F3E4C6]/70 dark:bg-[#0A1628]/75 border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-xs sm:text-sm text-[#102342] dark:text-[#F3E4C6]"
            style={{ fontFamily: 'var(--font-mono)' }}
          />
          <button
            type="button"
            disabled={probing || !probeUrl.trim()}
            onClick={handleTestHealth}
            className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 text-[#102342] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            {probing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Checking /health…</span>
              </>
            ) : (
              <>
                <Activity className="w-4 h-4" aria-hidden="true" />
                <span>Check Backend Health</span>
              </>
            )}
          </button>
        </div>

        {healthError && (
          <FeedbackBanner tone="error" title="Backend unreachable">
            {healthError}
          </FeedbackBanner>
        )}

        {healthResult && (
          <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0A1628]/75 border border-[#15803D]/30 p-4 space-y-2 text-xs">
            <p className="font-bold text-[#15803D] dark:text-[#4ADE80] inline-flex items-center gap-1.5">
              <Database className="w-4 h-4" aria-hidden="true" />
              <span>
                Connected: {healthResult.service} v{healthResult.version} ({healthResult.status})
              </span>
            </p>
            <p className="text-[#102342]/80 dark:text-[#F3E4C6]/80">
              Environment: <strong>{healthResult.environment}</strong> · Database connected:{' '}
              <strong>{healthResult.database_connected ? 'Yes' : 'No'}</strong> (
              {healthResult.database_dialect})
            </p>
            <p className="text-[#102342]/70 dark:text-[#F3E4C6]/70">
              Simulated Stage 9 adapters: {healthResult.simulated_integrations.join(', ')}
            </p>
          </div>
        )}
      </section>

      <FeedbackBanner tone="demo" title="Development Prototype Disclosure">
        VoicePay Stage 9 includes a standalone Python FastAPI + SQLAlchemy backend under
        `backend/` and Fetch REST integration in the frontend. Wallet credits, linked bank
        accounts, and OTP verification remain clearly labelled development simulations—no real
        bank rails, UPI networks, RBI approval, UIDAI KYC, or live money transfers exist.
      </FeedbackBanner>

      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/15 p-5 sm:p-7 divide-y divide-[#102342]/10 dark:divide-[#F3E4C6]/12 shadow-xs">
        <div className="py-4 first:pt-0 space-y-1.5">
          <h2 className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6] inline-flex items-center gap-2">
            <Info className="w-4 h-4 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
            <span>Privacy Information</span>
          </h2>
          <p className="text-xs sm:text-sm text-[#102342]/78 dark:text-[#F3E4C6]/78 leading-relaxed">
            Non-sensitive display preferences (theme, language, alert toggles) are persisted
            locally in your browser or synced to your account via `/settings`. Passwords,
            session tokens, private keys, bank passwords, and emoji sequences are never stored
            in localStorage, and bank/mobile identifiers are masked before display.
          </p>
        </div>

        <div className="py-4 space-y-1.5">
          <h2 className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6] inline-flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
            <span>Security Information</span>
          </h2>
          <p className="text-xs sm:text-sm text-[#102342]/78 dark:text-[#F3E4C6]/78 leading-relaxed">
            Every payment enforces explicit review, recipient verification, idempotency
            protection, and stronger multi-factor authorization above ₹2,000. Stage 9 Python
            FastAPI endpoints include `{SETTINGS_API_ENDPOINTS.getSettings}`, `
            {SETTINGS_API_ENDPOINTS.getDevices}`, `
            {SETTINGS_API_ENDPOINTS.getNotificationPreferences}`, and `
            {SETTINGS_API_ENDPOINTS.submitSupportTicket}`.
          </p>
        </div>

        <div className="py-4 last:pb-0 space-y-1.5">
          <h2 className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
            Terms &amp; Conditions (Development Placeholder)
          </h2>
          <p className="text-xs sm:text-sm text-[#102342]/78 dark:text-[#F3E4C6]/78 leading-relaxed">
            Formal legal Terms of Service, Grievance Redressal disclosures, and regulated
            payment partner agreements will be published prior to any production release.
            Current usage is strictly for non-financial testing and product evaluation.
          </p>
        </div>
      </section>
    </div>
  );
}
