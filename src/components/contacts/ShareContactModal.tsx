import React, { useEffect, useState } from 'react';
import { Check, Copy, Share2, ShieldAlert, X } from 'lucide-react';
import { buildSharedContactPayload } from '../../services/contacts/contactsService';
import { ShareableContactFields, VoicePayContact } from '../../types/profile';
import { FeedbackBanner } from '../FeedbackBanner';

interface ShareContactModalProps {
  contact: VoicePayContact;
  isOpen: boolean;
  onClose: () => void;
}

export function ShareContactModal({
  contact,
  isOpen,
  onClose,
}: ShareContactModalProps) {
  const [selection, setSelection] = useState<ShareableContactFields>({
    includeName: true,
    includeVoicePayId: true,
    includeWalletId: Boolean(contact.wallet_id),
    includePublicBlockchainAddress: Boolean(contact.public_blockchain_address),
  });
  const [hasConsent, setHasConsent] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSelection({
        includeName: true,
        includeVoicePayId: true,
        includeWalletId: Boolean(contact.wallet_id),
        includePublicBlockchainAddress: Boolean(contact.public_blockchain_address),
      });
      setHasConsent(false);
      setFeedback(null);
      setCopied(false);
    }
  }, [contact, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const payload = buildSharedContactPayload(contact, selection);
  const canShare = hasConsent && payload.selectedCount > 0;
  const nativeShareAvailable =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleCopy = async () => {
    if (!canShare) return;
    setFeedback(null);
    try {
      await navigator.clipboard.writeText(payload.text);
      setCopied(true);
      setFeedback({
        tone: 'success',
        message: 'Selected public contact details copied to clipboard.',
      });
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setFeedback({
        tone: 'error',
        message: 'Clipboard copy is not available in this browser context.',
      });
    }
  };

  const handleNativeShare = async () => {
    if (!canShare || !nativeShareAvailable) return;
    setFeedback(null);
    try {
      await navigator.share({
        title: payload.title,
        text: payload.text,
      });
      setFeedback({
        tone: 'success',
        message: 'Contact details shared via your device share sheet.',
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setFeedback({
        tone: 'error',
        message: 'Unable to open native share sheet. Use Copy Details instead.',
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#102342]/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-contact-title"
    >
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-[#FAF3E3] border border-[#102342]/16 p-5 sm:p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-[#C47F05]">Explicit Consent Required</p>
            <h2
              id="share-contact-title"
              className="text-lg font-bold tracking-tight text-[#102342]"
            >
              Share {contact.contact_name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="min-h-[44px] min-w-[44px] -mt-1 -mr-2 rounded-xl flex items-center justify-center text-[#102342]/70 hover:text-[#102342] hover:bg-[#102342]/8 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Permitted Fields Checklist */}
        <fieldset className="space-y-2.5">
          <legend className="text-xs font-semibold text-[#102342]">
            Select permitted public fields to share
          </legend>

          <label className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#F3E4C6]/70 border border-[#102342]/12 flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={selection.includeName}
              onChange={(e) =>
                setSelection((prev) => ({ ...prev, includeName: e.target.checked }))
              }
              className="w-4 h-4 accent-[#102342]"
            />
            <span className="text-sm text-[#102342]">
              <span className="font-semibold">Name:</span> {contact.contact_name}
            </span>
          </label>

          <label className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#F3E4C6]/70 border border-[#102342]/12 flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={selection.includeVoicePayId}
              onChange={(e) =>
                setSelection((prev) => ({ ...prev, includeVoicePayId: e.target.checked }))
              }
              className="w-4 h-4 accent-[#102342]"
            />
            <span className="text-sm text-[#102342] min-w-0">
              <span className="font-semibold">VoicePay ID:</span>{' '}
              <span className="text-xs break-all" style={{ fontFamily: 'var(--font-mono)' }}>
                {contact.user_id}
              </span>
            </span>
          </label>

          <label
            className={`min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#F3E4C6]/70 border border-[#102342]/12 flex items-center gap-3 ${
              contact.wallet_id ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
            }`}
          >
            <input
              type="checkbox"
              disabled={!contact.wallet_id}
              checked={selection.includeWalletId && Boolean(contact.wallet_id)}
              onChange={(e) =>
                setSelection((prev) => ({ ...prev, includeWalletId: e.target.checked }))
              }
              className="w-4 h-4 accent-[#102342]"
            />
            <span className="text-sm text-[#102342] min-w-0">
              <span className="font-semibold">Development Wallet ID:</span>{' '}
              <span className="text-xs break-all" style={{ fontFamily: 'var(--font-mono)' }}>
                {contact.wallet_id ?? 'Not available'}
              </span>
            </span>
          </label>

          <label
            className={`min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#F3E4C6]/70 border border-[#102342]/12 flex items-center gap-3 ${
              contact.public_blockchain_address
                ? 'cursor-pointer'
                : 'opacity-60 cursor-not-allowed'
            }`}
          >
            <input
              type="checkbox"
              disabled={!contact.public_blockchain_address}
              checked={
                selection.includePublicBlockchainAddress &&
                Boolean(contact.public_blockchain_address)
              }
              onChange={(e) =>
                setSelection((prev) => ({
                  ...prev,
                  includePublicBlockchainAddress: e.target.checked,
                }))
              }
              className="w-4 h-4 accent-[#102342]"
            />
            <span className="text-sm text-[#102342]">
              <span className="font-semibold">Public Blockchain Address:</span>{' '}
              {contact.public_blockchain_address ?? 'Not linked'}
            </span>
          </label>
        </fieldset>

        {/* Privacy Protection Disclosure */}
        <div className="rounded-2xl bg-[#102342]/6 border border-[#102342]/12 p-3.5 flex items-start gap-2.5 text-xs text-[#102342]/80">
          <ShieldAlert className="w-4 h-4 text-[#C47F05] shrink-0 mt-0.5" aria-hidden="true" />
          <p>
            Private details such as unmasked mobile numbers, email addresses, account
            balances, and authentication info are never shared.
          </p>
        </div>

        {/* Preview */}
        {payload.selectedCount > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#102342]/70">Share preview</p>
            <pre
              className="rounded-2xl bg-[#102342] text-[#F3E4C6] p-3.5 text-xs whitespace-pre-wrap break-words leading-relaxed"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {payload.text}
            </pre>
          </div>
        )}

        {/* Explicit Consent Gate */}
        <label className="min-h-[44px] flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={hasConsent}
            onChange={(e) => setHasConsent(e.target.checked)}
            className="w-4 h-4 mt-0.5 accent-[#102342]"
          />
          <span className="text-xs font-medium text-[#102342] leading-relaxed">
            I confirm that I want to share the selected public VoicePay contact fields above.
          </span>
        </label>

        {feedback && <FeedbackBanner tone={feedback.tone}>{feedback.message}</FeedbackBanner>}

        {/* Actions */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
          {nativeShareAvailable && (
            <button
              type="button"
              disabled={!canShare}
              onClick={handleNativeShare}
              className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 disabled:cursor-not-allowed text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Share2 className="w-4 h-4" aria-hidden="true" />
              <span>Share Contact</span>
            </button>
          )}

          <button
            type="button"
            disabled={!canShare}
            onClick={handleCopy}
            className={`flex-1 min-h-[46px] px-4 rounded-xl font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              nativeShareAvailable
                ? 'bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6]'
                : 'bg-[#FFB020] hover:bg-[#ECA014] text-[#102342]'
            }`}
          >
            {copied ? (
              <>
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>Copied Details</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" aria-hidden="true" />
                <span>Copy Details</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
