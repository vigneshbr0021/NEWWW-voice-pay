import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  QrCode,
  ShieldAlert,
  Wallet as WalletIcon,
} from 'lucide-react';
import { motion } from 'motion/react';
import { VoicePayUser } from '../../types/auth';
import { Wallet } from '../../types/wallet';
import { FeedbackBanner } from '../FeedbackBanner';

interface ReceiveMoneyViewProps {
  user: VoicePayUser;
  wallet: Wallet;
  onBackToWallet: () => void;
}

export function ReceiveMoneyView({
  user,
  wallet,
  onBackToWallet,
}: ReceiveMoneyViewProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyWalletId = async () => {
    if (!wallet.wallet_id) return;
    try {
      await navigator.clipboard.writeText(wallet.wallet_id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable in this context
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-6"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToWallet}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] hover:bg-[#102342]/8 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Wallet</span>
        </button>

        <span className="text-xs font-semibold text-[#C47F05]">
          Wallet-to-Wallet Receive
        </span>
      </div>

      {/* Main Receive Card */}
      <section
        aria-label="Receive money details"
        className="rounded-3xl bg-[#FAF3E3] border border-[#102342]/12 p-5 sm:p-7 space-y-6 shadow-xs"
      >
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#C47F05]">VoicePay Wallet Receive</p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#102342]">
            Receive Money
          </h1>
          <p className="text-sm text-[#102342]/75">
            Account holder: <strong className="text-[#102342]">{user.fullName}</strong>
          </p>
        </div>

        {wallet.wallet_id ? (
          <div className="space-y-5">
            {/* Valid Wallet Identifier Card */}
            <div className="rounded-2xl bg-[#102342] text-[#F3E4C6] p-6 flex flex-col items-center text-center space-y-4">
              <div className="w-40 h-40 rounded-2xl bg-[#FAF3E3] text-[#102342] p-4 flex flex-col items-center justify-center gap-2">
                <QrCode className="w-16 h-16 text-[#102342]" aria-hidden="true" />
                <span className="text-[11px] font-semibold text-[#102342]/75">
                  VoicePay QR Placeholder
                </span>
              </div>
              <div className="space-y-1">
                <p className="text-xs text-[#F3E4C6]/65">VoicePay Wallet ID</p>
                <p
                  className="text-sm sm:text-base font-bold text-[#FFB020] break-all"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {wallet.wallet_id}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyWalletId}
                className="min-h-[44px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>Wallet ID Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                    <span>Copy Wallet Identifier</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          /* Honest Setup Required State — Never fabricates a wallet ID or arbitrary QR */
          <div className="rounded-2xl bg-[#102342] text-[#F3E4C6] p-6 sm:p-7 flex flex-col items-center text-center space-y-4">
            <span className="w-16 h-16 rounded-2xl bg-[#FFB020]/15 border border-[#FFB020]/35 text-[#FFB020] flex items-center justify-center">
              <WalletIcon className="w-8 h-8" aria-hidden="true" />
            </span>
            <div className="space-y-1.5 max-w-md">
              <p className="text-xs font-semibold text-[#FFB020]">
                Wallet setup required
              </p>
              <h2 className="text-lg font-bold text-[#F3E4C6]">
                No VoicePay Wallet ID has been provisioned yet
              </h2>
              <p className="text-xs sm:text-sm text-[#F3E4C6]/75 leading-relaxed">
                VoicePay does not generate arbitrary payment QR codes or fabricated wallet
                IDs. Your receive QR code and shareable wallet identifier will activate once
                wallet provisioning is connected via the backend.
              </p>
            </div>
          </div>
        )}

        {/* Receive Instructions */}
        <div className="rounded-2xl bg-[#F3E4C6]/70 border border-[#102342]/12 p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#102342]">How receiving funds will work</h3>
          <ol className="list-decimal list-inside space-y-1.5 text-xs sm:text-sm text-[#102342]/80 leading-relaxed">
            <li>
              Once your VoicePay Wallet ID is provisioned, share your Wallet ID or receive QR
              code with another registered VoicePay user.
            </li>
            <li>
              Incoming wallet-to-wallet credits will appear inside your Wallet Activity list
              after backend settlement is connected.
            </li>
            <li>
              Private account credentials (password, OTPs, and unmasked contact info) are
              never needed to receive funds.
            </li>
          </ol>
        </div>

        <FeedbackBanner tone="info" title="External network disclaimer">
          <span className="inline-flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#102342]" aria-hidden="true" />
            <span>
              This screen is prepared for future VoicePay wallet-to-wallet transfers only.
              Receiving money through external UPI, NEFT, IMPS, or card networks is not active.
            </span>
          </span>
        </FeedbackBanner>
      </section>
    </motion.div>
  );
}
