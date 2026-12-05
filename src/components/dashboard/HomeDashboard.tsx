import React, { useEffect, useRef, useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { motion } from 'motion/react';
import { getFirstName } from '../../constants/navigation';
import { useAuth } from '../../context/AuthContext';
import { useSettings } from '../../context/SettingsContext';
import { getLocalizedGreeting } from '../../i18n/translations';
import { useVoiceCommandSession } from '../../hooks/useVoiceCommandSession';
import { formatInrAmount } from '../../services/voice/indianAmountParser';
import { VoicePayUser } from '../../types/auth';
import { DemoTransactionRecord } from '../../types/payment';
import { PreparedPaymentIntent, DevContact } from '../../types/voice';
import { PaymentConfirmationFlow } from '../payment/PaymentConfirmationFlow';
import { HelpTopicId } from '../settings/HelpAndAboutViews';
import { AssistantChatPanel } from './AssistantChatPanel';
import { QrScannerShortcut } from './QrScannerShortcut';
import { VoiceMicSection } from './VoiceMicSection';

interface HomeDashboardProps {
  user: VoicePayUser;
  preselectedContact?: DevContact | null;
  onPreselectedContactConsumed?: () => void;
  onOpenQrPayment?: () => void;
  onOpenWalletAddMoney?: () => void;
  onOpenHelp?: (topic?: HelpTopicId) => void;
}

export function HomeDashboard({
  user,
  preselectedContact = null,
  onPreselectedContactConsumed,
  onOpenQrPayment,
  onOpenWalletAddMoney,
  onOpenHelp,
}: HomeDashboardProps) {
  const { isAuthenticated } = useAuth();
  const { settings, t } = useSettings();
  const greeting = getLocalizedGreeting(settings.language);
  const firstName = getFirstName(user.fullName);
  const chatInputRef = useRef<HTMLInputElement | null>(null);
  const confirmationAnchorRef = useRef<HTMLDivElement | null>(null);

  const voice = useVoiceCommandSession(user.id);

  // Hold active Stage 4 confirmation flow intent independently so result screens persist until dismissed
  const [flowIntent, setFlowIntent] = useState<PreparedPaymentIntent | null>(null);

  useEffect(() => {
    if (!preselectedContact) return;
    setFlowIntent(null);
    voice.startPaymentForContact(preselectedContact);
    onPreselectedContactConsumed?.();
    window.setTimeout(() => {
      chatInputRef.current?.focus();
    }, 80);
  }, [preselectedContact, onPreselectedContactConsumed, voice.startPaymentForContact]);

  useEffect(() => {
    if (
      !flowIntent &&
      voice.preparedIntent &&
      voice.preparedIntent.status === 'READY_FOR_CONFIRMATION'
    ) {
      setFlowIntent(voice.preparedIntent);
      window.setTimeout(() => {
        confirmationAnchorRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }, 60);
    }
  }, [flowIntent, voice.preparedIntent]);

  const handleFocusTextInput = () => {
    chatInputRef.current?.focus();
    chatInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleCancelPayment = (message: string) => {
    setFlowIntent(null);
    voice.completePaymentSession(message);
  };

  const handlePaymentComplete = (transaction: DemoTransactionRecord) => {
    voice.completePaymentSession(
      `DEMO TRANSACTION — NO REAL MONEY TRANSFERRED. Demo ID ${transaction.transactionId}: ${formatInrAmount(transaction.amount)} to ${transaction.recipientName}.`,
    );
  };

  const handleResetForNewPayment = () => {
    setFlowIntent(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 pb-28 space-y-6 sm:space-y-8"
      >
        {/* Personalized Greeting + Contextual Help */}
        <section
          aria-label="Greeting"
          className="flex flex-wrap items-start justify-between gap-3"
        >
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#102342] dark:text-[#F3E4C6]">
              {greeting}, {firstName}
            </h1>
            <p className="text-sm sm:text-base text-[#102342]/75 dark:text-[#F3E4C6]/78">
              {t('home.subtitle')}
            </p>
          </div>
          {onOpenHelp && (
            <button
              type="button"
              onClick={() => onOpenHelp('how_it_works')}
              aria-label={t('home.helpTooltip')}
              title={t('home.helpTooltip')}
              className="min-h-[44px] px-3.5 rounded-xl border border-[#102342]/16 dark:border-[#F3E4C6]/20 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <HelpCircle className="w-4 h-4 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
              <span>{t('common.help')}</span>
            </button>
          )}
        </section>

        {/* Stage 4 Payment Confirmation & Authentication Panel (shown when READY_FOR_CONFIRMATION intent exists) */}
        {flowIntent && (
          <div ref={confirmationAnchorRef} className="max-w-3xl mx-auto w-full">
            <PaymentConfirmationFlow
              key={flowIntent.intent_id}
              initialIntent={flowIntent}
              user={user}
              isUserAuthenticated={isAuthenticated}
              ttsEnabled={voice.ttsEnabled}
              onCancelPayment={handleCancelPayment}
              onCompleteFlow={handlePaymentComplete}
              onResetForNewPayment={handleResetForNewPayment}
              onIntentModified={(updated) => {
                voice.updatePreparedIntent(updated);
              }}
              onOpenWalletAddMoney={onOpenWalletAddMoney}
            />
          </div>
        )}

        {/* Main Workspace: Voice Interaction + Connected Assistant Conversation */}
        {!flowIntent && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
            <div className="lg:col-span-6 flex flex-col">
              <VoiceMicSection
                micState={voice.micState}
                language={voice.language}
                ttsEnabled={voice.ttsEnabled}
                ttsSupported={voice.ttsSupported}
                interimTranscript={voice.interimTranscript}
                recognizedText={voice.recognizedText}
                statusMessage={voice.statusMessage}
                hasActiveContext={Boolean(voice.pendingDraft || voice.preparedIntent)}
                onStartListening={voice.startListening}
                onStopListening={voice.stopListening}
                onCancel={() => voice.cancelCurrentFlow(true)}
                onLanguageChange={voice.setLanguage}
                onToggleTts={voice.toggleTts}
                onFocusTextInput={handleFocusTextInput}
              />
            </div>

            <div className="lg:col-span-6 flex flex-col">
              <AssistantChatPanel
                messages={voice.messages}
                pendingDraft={voice.pendingDraft}
                activePreparedIntent={voice.preparedIntent}
                isProcessing={voice.micState === 'processing'}
                onSendMessage={voice.submitTextCommand}
                onSelectContact={voice.selectDisambiguatedContact}
                onClearIntent={voice.clearPreparedIntent}
                inputRef={chatInputRef}
              />
            </div>
          </div>
        )}
      </motion.div>

      {/* Fixed Bottom QR Shortcut (hidden while focused on active payment confirmation) */}
      {!flowIntent && <QrScannerShortcut onScanQr={onOpenQrPayment} />}
    </>
  );
}
