import React, { useState } from 'react';
import { QrCode, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { FeedbackBanner } from '../FeedbackBanner';

interface QrScannerShortcutProps {
  /** Optional future-stage hook for launching the real QR scanner */
  onScanQr?: () => void;
}

export function QrScannerShortcut({ onScanQr }: QrScannerShortcutProps) {
  const [showStageNotice, setShowStageNotice] = useState(false);

  const handleClick = () => {
    if (onScanQr) {
      onScanQr();
      return;
    }
    setShowStageNotice(true);
  };

  return (
    <div className="fixed bottom-0 inset-x-0 z-30 pointer-events-none flex flex-col items-center px-4 pb-[calc(0.9rem+env(safe-area-inset-bottom))]">
      {/* Honest Stage 2 Notice Above Shortcut */}
      <AnimatePresence>
        {showStageNotice && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-auto w-full max-w-md mb-3 shadow-lg rounded-xl"
          >
            <div className="relative">
              <FeedbackBanner tone="demo" title="QR scanner unavailable in Stage 2">
                <div className="pr-8">
                  QR payment scanning will be available in a later stage.
                </div>
              </FeedbackBanner>
              <button
                type="button"
                onClick={() => setShowStageNotice(false)}
                aria-label="Dismiss QR scanner message"
                className="absolute top-2 right-2 min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#102342]/65 hover:text-[#102342] hover:bg-[#102342]/8 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Fixed Bottom QR Shortcut Button */}
      <motion.button
        type="button"
        onClick={handleClick}
        whileHover={{ scale: 1.02 }}
        whileTap={{ scale: 0.96 }}
        transition={{ duration: 0.14 }}
        aria-label="Scan QR"
        className="pointer-events-auto min-h-[48px] px-6 rounded-full bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2.5 shadow-xl shadow-[#102342]/25 border border-[#FFB020]/35 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB020]"
      >
        <QrCode className="w-4.5 h-4.5 text-[#FFB020] shrink-0" aria-hidden="true" />
        <span>Scan QR</span>
      </motion.button>
    </div>
  );
}
