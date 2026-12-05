import React, { useEffect } from 'react';
import { QrCode, Users, Wallet, X, ArrowDownLeft } from 'lucide-react';
import { FeedbackBanner } from '../FeedbackBanner';

interface QrPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenWallet: () => void;
  onOpenReceive: () => void;
  onOpenContacts: () => void;
}

/**
 * Separate QR payment entry point for Stage 6.
 * Intentionally kept isolated from live camera/QR scanning so a real scanner
 * adapter can plug in cleanly in a future stage without pretending to scan now.
 */
export function QrPaymentModal({
  isOpen,
  onClose,
  onOpenWallet,
  onOpenReceive,
  onOpenContacts,
}: QrPaymentModalProps) {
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#102342]/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-payment-modal-title"
    >
      <div className="w-full max-w-md rounded-3xl bg-[#FAF3E3] border border-[#102342]/16 p-5 sm:p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-[#C47F05]">
              Development Placeholder · Stage 6
            </p>
            <h2
              id="qr-payment-modal-title"
              className="text-lg font-bold tracking-tight text-[#102342]"
            >
              QR Payment Scanner
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR payment dialog"
            className="min-h-[44px] min-w-[44px] -mt-1 -mr-2 rounded-xl flex items-center justify-center text-[#102342]/70 hover:text-[#102342] hover:bg-[#102342]/8 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Honest Non-Scanning Placeholder Frame */}
        <div className="rounded-2xl bg-[#102342] text-[#F3E4C6] p-6 flex flex-col items-center text-center space-y-3">
          <span className="w-16 h-16 rounded-2xl bg-[#FFB020]/15 border border-[#FFB020]/40 text-[#FFB020] flex items-center justify-center">
            <QrCode className="w-8 h-8" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <p className="text-sm font-bold text-[#F3E4C6]">
              Camera QR scanner is not active yet
            </p>
            <p className="text-xs text-[#F3E4C6]/75 leading-relaxed max-w-xs">
              VoicePay does not simulate or pretend to scan QR codes. Live camera QR scanning
              will connect through a dedicated scanner module in an upcoming stage.
            </p>
          </div>
        </div>

        <FeedbackBanner tone="demo" title="Available payment & wallet flows">
          You can inspect your Receive Money screen, open your DEMO Wallet, or start a payment
          to a registered contact right now.
        </FeedbackBanner>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenReceive();
            }}
            className="w-full min-h-[46px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <ArrowDownLeft className="w-4 h-4" aria-hidden="true" />
            <span>Open Receive Money</span>
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenContacts();
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] font-semibold text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Users className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
              <span>Pay a Contact</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenWallet();
              }}
              className="min-h-[44px] px-4 rounded-xl border border-[#102342]/20 hover:bg-[#102342]/8 text-[#102342] font-semibold text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Wallet className="w-4 h-4 text-[#C47F05]" aria-hidden="true" />
              <span>Open Wallet</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
