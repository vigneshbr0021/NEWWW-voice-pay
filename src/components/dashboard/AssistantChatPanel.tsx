import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  MessageSquare,
  Mic,
  Send,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { formatInrAmount } from '../../services/voice/indianAmountParser';
import {
  DevContact,
  PendingPaymentDraft,
  PreparedPaymentIntent,
  VoiceConversationItem,
} from '../../types/voice';

interface AssistantChatPanelProps {
  messages: VoiceConversationItem[];
  pendingDraft: PendingPaymentDraft | null;
  activePreparedIntent: PreparedPaymentIntent | null;
  isProcessing: boolean;
  onSendMessage: (text: string) => void;
  onSelectContact: (contact: DevContact) => void;
  onClearIntent: () => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

export function AssistantChatPanel({
  messages,
  pendingDraft,
  activePreparedIntent,
  isProcessing,
  onSendMessage,
  onSelectContact,
  onClearIntent,
  inputRef,
}: AssistantChatPanelProps) {
  const [draft, setDraft] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, isProcessing]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (isProcessing) return;

    const trimmed = draft.trim();
    if (!trimmed) {
      setValidationError('Please enter a message or payment command before sending.');
      return;
    }

    setValidationError(null);
    setDraft('');
    onSendMessage(trimmed);
  };

  const isAwaitingDisambiguation = pendingDraft?.awaiting === 'disambiguation';

  return (
    <section
      aria-label="VoicePay Assistant conversation"
      className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/16 flex flex-col overflow-hidden shadow-sm h-full"
    >
      {/* Conversation Header */}
      <div className="px-5 py-4 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span
            aria-hidden="true"
            className="w-9 h-9 rounded-xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] flex items-center justify-center shrink-0"
          >
            <MessageSquare className="w-4.5 h-4.5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6] truncate">
              VoicePay Assistant
            </h2>
            <p className="text-xs text-[#102342]/65 dark:text-[#F3E4C6]/68 truncate">
              Voice &amp; text command pipeline · Stage 3
            </p>
          </div>
        </div>
      </div>

      {/* Scrollable Conversation Area */}
      <div
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        className="flex-1 min-h-[280px] max-h-[420px] lg:max-h-[480px] overflow-y-auto px-4 sm:px-5 py-4 space-y-4 bg-[#F3E4C6]/45 dark:bg-[#0A1628]/70"
      >
        {messages.map((msg) => {
          // 1. System status message (distinct from user & assistant)
          if (msg.sender === 'system') {
            return (
              <div key={msg.id} className="flex justify-center">
                <div className="max-w-[92%] rounded-xl bg-[#FAF3E3]/90 dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/16 px-3.5 py-2 text-xs text-[#102342]/75 dark:text-[#F3E4C6]/78 text-center leading-relaxed">
                  <span className="font-semibold text-[#102342] dark:text-[#FFB020]">System: </span>
                  {msg.text}
                </div>
              </div>
            );
          }

          const isUser = msg.sender === 'user';

          return (
            <div
              key={msg.id}
              className={`flex flex-col space-y-2 ${isUser ? 'items-end' : 'items-start'}`}
            >
              {/* Message Bubble */}
              <div
                className={`max-w-[90%] sm:max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed break-words ${
                  isUser
                    ? 'bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342] rounded-br-sm'
                    : 'bg-[#FAF3E3] dark:bg-[#172E54] text-[#102342] dark:text-[#F3E4C6] border border-[#102342]/12 dark:border-[#F3E4C6]/15 rounded-bl-sm'
                }`}
              >
                {!isUser && msg.intentTag && (
                  <p className="text-[11px] font-semibold tracking-wide text-[#C47F05] dark:text-[#FFB020] mb-1">
                    Intent: {msg.intentTag}
                  </p>
                )}
                <p>{msg.text}</p>
              </div>

              {/* Selectable Contact Disambiguation Cards */}
              {msg.contactOptions && msg.contactOptions.length > 0 && (
                <div className="w-full max-w-[92%] sm:max-w-[88%] space-y-2 pt-0.5">
                  <p className="text-[11px] font-medium text-[#102342]/65 px-1">
                    Development contacts · Tap to select recipient
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {msg.contactOptions.map((contact) => (
                      <button
                        key={contact.id}
                        type="button"
                        disabled={!isAwaitingDisambiguation}
                        onClick={() => onSelectContact(contact)}
                        className="min-h-[54px] px-3.5 py-2.5 rounded-xl bg-[#FAF3E3] hover:bg-[#FFF9EB] disabled:opacity-55 disabled:cursor-not-allowed border border-[#102342]/18 hover:border-[#FFB020] text-left flex items-center gap-3 transition-all cursor-pointer active:scale-[0.98]"
                      >
                        <span
                          aria-hidden="true"
                          className="w-9 h-9 rounded-full bg-[#102342] text-[#FFB020] flex items-center justify-center shrink-0"
                        >
                          <UserCheck className="w-4 h-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-[#102342] truncate">
                            {contact.fullName}
                          </span>
                          <span
                            className="block text-xs text-[#102342]/70 tabular-nums truncate"
                            style={{ fontFamily: 'var(--font-mono)' }}
                          >
                            {contact.maskedMobile}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Structured Prepared Payment Intent Card (Stage 3 output for Stage 4) */}
              {msg.preparedIntent && (
                <PreparedIntentCard
                  intent={msg.preparedIntent}
                  isActive={activePreparedIntent?.intent_id === msg.preparedIntent.intent_id}
                  onClear={onClearIntent}
                />
              )}

              {/* Metadata line */}
              <span className="px-1 text-[11px] text-[#102342]/55 dark:text-[#F3E4C6]/55 tabular-nums inline-flex items-center gap-1">
                {isUser ? (
                  <>
                    {msg.source === 'voice' && (
                      <Mic className="w-3 h-3 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
                    )}
                    <span>You ({msg.source === 'voice' ? 'Voice' : 'Typed'})</span>
                  </>
                ) : (
                  <span>VoicePay Assistant</span>
                )}
                <span aria-hidden="true">·</span>
                <span>{msg.timestamp}</span>
              </span>
            </div>
          );
        })}

        {isProcessing && (
          <div className="flex flex-col items-start">
            <div className="rounded-2xl rounded-bl-sm px-4 py-3 bg-[#FAF3E3] dark:bg-[#172E54] border border-[#102342]/12 dark:border-[#F3E4C6]/15 text-xs font-medium text-[#102342]/70 dark:text-[#F3E4C6]/75">
              Interpreting command…
            </div>
          </div>
        )}

        <div ref={listEndRef} />
      </div>

      {/* Text Command Input Bar */}
      <form
        onSubmit={handleSubmit}
        noValidate
        className="p-3.5 sm:p-4 border-t border-[#102342]/10 dark:border-[#F3E4C6]/12 bg-[#FAF3E3] dark:bg-[#102342] space-y-1.5"
      >
        <div className="flex items-center gap-2">
          <label htmlFor="voicepay-chat-input" className="sr-only">
            Type a command or reply to VoicePay Assistant
          </label>
          <input
            ref={inputRef}
            id="voicepay-chat-input"
            type="text"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (validationError) setValidationError(null);
            }}
            disabled={isProcessing}
            placeholder={
              pendingDraft?.awaiting === 'amount'
                ? 'Type amount (e.g., 500 rupees)…'
                : pendingDraft?.awaiting === 'recipient'
                  ? 'Type recipient name or mobile…'
                  : pendingDraft?.awaiting === 'disambiguation'
                    ? 'Select a contact above or type full name…'
                    : 'Type a command (e.g., Pay 500 to Rahul)…'
            }
            aria-invalid={Boolean(validationError)}
            aria-describedby={validationError ? 'voicepay-chat-error' : undefined}
            className={`flex-1 min-w-0 min-h-[46px] px-4 rounded-xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/80 text-[#102342] dark:text-[#F3E4C6] placeholder:text-[#102342]/45 dark:placeholder:text-[#F3E4C6]/45 text-sm border transition-colors focus:outline-none focus:ring-2 focus:ring-[#FFB020] ${
              validationError
                ? 'border-[#B42318]'
                : 'border-[#102342]/16 dark:border-[#F3E4C6]/20 hover:border-[#102342]/30 focus:border-[#102342] dark:focus:border-[#FFB020]'
            }`}
          />

          <button
            type="submit"
            disabled={isProcessing}
            aria-label="Send command"
            className="min-h-[46px] min-w-[46px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.97] disabled:opacity-60 text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </div>

        {validationError && (
          <p
            id="voicepay-chat-error"
            role="alert"
            className="text-xs font-medium text-[#B42318] px-1"
          >
            {validationError}
          </p>
        )}
      </form>
    </section>
  );
}

function PreparedIntentCard({
  intent,
  isActive,
  onClear,
}: {
  intent: PreparedPaymentIntent;
  isActive: boolean;
  onClear: () => void;
}) {
  return (
    <div className="w-full max-w-[94%] sm:max-w-[90%] rounded-2xl bg-[#102342] text-[#F3E4C6] p-4 sm:p-5 space-y-3.5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FFB020]">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{intent.status}</span>
          </div>
          <p className="text-2xl font-bold tracking-tight tabular-nums text-[#F3E4C6]">
            {formatInrAmount(intent.amount)}
          </p>
        </div>

        {isActive && (
          <button
            type="button"
            onClick={onClear}
            aria-label="Cancel prepared payment intent"
            className="min-h-[40px] px-3 rounded-xl border border-[#F3E4C6]/25 hover:bg-[#F3E4C6]/10 text-xs font-semibold text-[#F3E4C6] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Cancel</span>
          </button>
        )}
      </div>

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs border-t border-[#F3E4C6]/15 pt-3">
        <div>
          <dt className="text-[#F3E4C6]/60">Recipient</dt>
          <dd className="font-semibold text-[#F3E4C6]">{intent.recipient_name}</dd>
        </div>
        <div>
          <dt className="text-[#F3E4C6]/60">Mobile (masked)</dt>
          <dd
            className="font-semibold text-[#F3E4C6] tabular-nums"
            style={{ fontFamily: 'var(--font-mono)' }}
          >
            {intent.recipient_mobile_masked}
          </dd>
        </div>
        <div>
          <dt className="text-[#F3E4C6]/60">Intent &amp; Currency</dt>
          <dd className="font-semibold text-[#F3E4C6]">
            {intent.intent_type} · {intent.currency}
          </dd>
        </div>
        <div>
          <dt className="text-[#F3E4C6]/60">Language &amp; Confidence</dt>
          <dd className="font-semibold text-[#F3E4C6] tabular-nums">
            {intent.recognition_language} · {Math.round(intent.parsing_confidence * 100)}%
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-[#F3E4C6]/60">Intent ID</dt>
          <dd
            className="font-medium text-[#F3E4C6]/85 break-all"
            style={{ fontFamily: 'var(--font-mono)' }}
          >
            {intent.intent_id}
          </dd>
        </div>
      </dl>

      <div className="pt-2.5 border-t border-[#F3E4C6]/15 flex items-start gap-2 text-[11px] text-[#F3E4C6]/75 leading-relaxed">
        <ShieldCheck className="w-4 h-4 text-[#FFB020] shrink-0 mt-0.5" aria-hidden="true" />
        <span>
          Prepared payment intent only. Stage 4 will handle final confirmation and payment
          authentication. No funds have been deducted or transferred.
        </span>
      </div>
    </div>
  );
}
