import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Globe,
  HelpCircle,
  Keyboard,
  Loader2,
  Mic,
  MicOff,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  findVoiceLanguage,
  SUPPORTED_VOICE_LANGUAGES,
} from '../../constants/voice';
import { MicState, VoiceLanguageCode } from '../../types/voice';
import { FeedbackBanner } from '../FeedbackBanner';

interface VoiceMicSectionProps {
  micState: MicState;
  language: VoiceLanguageCode;
  ttsEnabled: boolean;
  ttsSupported: boolean;
  interimTranscript: string;
  recognizedText: string | null;
  statusMessage: string | null;
  hasActiveContext: boolean;
  onStartListening: () => void;
  onStopListening: () => void;
  onCancel: () => void;
  onLanguageChange: (language: VoiceLanguageCode) => void;
  onToggleTts: () => void;
  onFocusTextInput: () => void;
}

const SOUND_WAVE_BARS = [
  { id: 0, baseHeight: 14, peakScale: 1.75, delay: 0 },
  { id: 1, baseHeight: 24, peakScale: 1.55, delay: 0.12 },
  { id: 2, baseHeight: 30, peakScale: 1.45, delay: 0.24 },
  { id: 3, baseHeight: 20, peakScale: 1.7, delay: 0.36 },
  { id: 4, baseHeight: 28, peakScale: 1.48, delay: 0.18 },
  { id: 5, baseHeight: 18, peakScale: 1.65, delay: 0.3 },
  { id: 6, baseHeight: 14, peakScale: 1.6, delay: 0.08 },
];

const STATE_LABELS: Record<MicState, string> = {
  idle: 'Ready to listen',
  requesting_permission: 'Requesting microphone permission',
  listening: 'Listening now',
  processing: 'Interpreting command',
  recognized: 'Command recognized',
  clarification_required: 'Clarification needed',
  unsupported: 'Voice recognition unsupported',
  permission_denied: 'Microphone permission denied',
  error: 'Recognition issue',
};

export function VoiceMicSection({
  micState,
  language,
  ttsEnabled,
  ttsSupported,
  interimTranscript,
  recognizedText,
  statusMessage,
  hasActiveContext,
  onStartListening,
  onStopListening,
  onCancel,
  onLanguageChange,
  onToggleTts,
  onFocusTextInput,
}: VoiceMicSectionProps) {
  const isListening = micState === 'listening';
  const isRequesting = micState === 'requesting_permission';
  const isProcessing = micState === 'processing';
  const isBlocked = micState === 'unsupported' || micState === 'permission_denied';
  const isClarifying = micState === 'clarification_required';
  const isBusy = isRequesting || isProcessing;

  const selectedLangMeta = findVoiceLanguage(language);

  const handlePrimaryMicTap = () => {
    if (isListening) {
      onStopListening();
      return;
    }
    if (isBusy) return;
    onStartListening();
  };

  const micButtonClasses = isListening
    ? 'bg-[#102342] text-[#FFB020] ring-4 ring-[#FFB020] shadow-xl shadow-[#FFB020]/25'
    : isClarifying
      ? 'bg-[#102342] hover:bg-[#162F57] text-[#FFB020] ring-4 ring-[#FFB020]/70 shadow-xl shadow-[#102342]/20'
      : isBlocked
        ? 'bg-[#102342]/65 text-[#F3E4C6]/80 ring-4 ring-[#F3E4C6]'
        : 'bg-[#102342] hover:bg-[#162F57] text-[#FFB020] ring-4 ring-[#F3E4C6] shadow-xl shadow-[#102342]/22';

  const statusTone =
    micState === 'error' || micState === 'permission_denied'
      ? 'error'
      : micState === 'unsupported'
        ? 'info'
        : micState === 'clarification_required'
          ? 'demo'
          : micState === 'recognized'
            ? 'success'
            : null;

  return (
    <section
      aria-label="Voice recognition controls"
      className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/12 dark:border-[#F3E4C6]/16 px-4 py-6 sm:px-7 sm:py-8 flex flex-col justify-between space-y-6 shadow-sm h-full"
    >
      {/* Top Toolbar: Language Selector + Voice Responses Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12">
        <div className="flex items-center gap-2 min-w-0">
          <Globe className="w-4 h-4 text-[#102342]/70 dark:text-[#FFB020] shrink-0" aria-hidden="true" />
          <label htmlFor="voice-language-select" className="sr-only">
            Voice recognition language
          </label>
          <select
            id="voice-language-select"
            value={language}
            disabled={isListening || isRequesting}
            onChange={(e) => onLanguageChange(e.target.value as VoiceLanguageCode)}
            className="min-h-[42px] px-3 pr-7 rounded-xl bg-[#F3E4C6] dark:bg-[#0A1628] text-[#102342] dark:text-[#F3E4C6] text-xs sm:text-sm font-semibold border border-[#102342]/18 dark:border-[#F3E4C6]/22 hover:border-[#102342]/35 dark:hover:border-[#FFB020] focus:outline-none focus:ring-2 focus:ring-[#FFB020] disabled:opacity-60 cursor-pointer"
          >
            {SUPPORTED_VOICE_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label} ({lang.code})
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={onToggleTts}
          disabled={!ttsSupported}
          aria-pressed={ttsEnabled && ttsSupported}
          aria-label={
            !ttsSupported
              ? 'Voice responses unavailable in this browser'
              : ttsEnabled
                ? 'Disable spoken voice responses'
                : 'Enable spoken voice responses'
          }
          className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
            ttsEnabled && ttsSupported
              ? 'bg-[#102342] text-[#F3E4C6] border-[#102342]'
              : 'bg-[#F3E4C6] text-[#102342] border-[#102342]/18 hover:border-[#102342]/35'
          }`}
        >
          {ttsEnabled && ttsSupported ? (
            <Volume2 className="w-3.5 h-3.5 text-[#FFB020] shrink-0" aria-hidden="true" />
          ) : (
            <VolumeX className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{ttsSupported ? (ttsEnabled ? 'Voice replies on' : 'Voice replies off') : 'Audio unavailable'}</span>
        </button>
      </div>

      {/* Center Interactive Microphone Area */}
      <div className="flex flex-col items-center text-center space-y-5 my-auto">
        {/* Current State Line */}
        <div
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-2 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]"
        >
          {isListening && (
            <span className="w-2 h-2 rounded-full bg-[#FFB020] animate-ping" aria-hidden="true" />
          )}
          {micState === 'recognized' && (
            <CheckCircle2 className="w-4 h-4 text-[#15803D] dark:text-[#4ADE80]" aria-hidden="true" />
          )}
          {isClarifying && (
            <HelpCircle className="w-4 h-4 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
          )}
          {(micState === 'error' || micState === 'permission_denied') && (
            <AlertCircle className="w-4 h-4 text-[#B42318] dark:text-[#FCA5A5]" aria-hidden="true" />
          )}
          <span>{STATE_LABELS[micState]}</span>
          <span aria-hidden="true" className="text-[#102342]/35 dark:text-[#F3E4C6]/40">
            ·
          </span>
          <span className="text-[#102342]/65 dark:text-[#F3E4C6]/72 font-medium">{selectedLangMeta.shortLabel}</span>
        </div>

        {/* Circular Microphone Button + Conditional Listening Rings */}
        <div className="relative flex items-center justify-center w-44 h-44 sm:w-48 sm:h-48">
          {/* Animated Outer Rings ONLY when actively listening */}
          {isListening ? (
            <>
              <motion.span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full border-2 border-[#FFB020]/55"
                animate={{ scale: [0.85, 1.12, 0.85], opacity: [0.75, 0.08, 0.75] }}
                transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
              />
              <motion.span
                aria-hidden="true"
                className="pointer-events-none absolute inset-3.5 rounded-full border-2 border-[#102342]/30"
                animate={{ scale: [0.9, 1.09, 0.9], opacity: [0.65, 0.15, 0.65] }}
                transition={{
                  duration: 1.25,
                  repeat: Infinity,
                  ease: 'easeInOut',
                  delay: 0.25,
                }}
              />
            </>
          ) : (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-4 rounded-full border border-[#102342]/12"
            />
          )}

          <motion.button
            type="button"
            onClick={handlePrimaryMicTap}
            disabled={isBusy}
            whileHover={isBusy ? undefined : { scale: 1.04 }}
            whileTap={isBusy ? undefined : { scale: 0.94 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
            aria-label={
              isListening
                ? 'Stop listening and process speech'
                : 'Tap the microphone and speak naturally'
            }
            className={`relative z-10 w-28 h-28 sm:w-32 sm:h-32 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:cursor-wait focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-[#FFB020] ${micButtonClasses}`}
          >
            {isRequesting || isProcessing ? (
              <Loader2 className="w-10 h-10 animate-spin" aria-hidden="true" />
            ) : isBlocked ? (
              <MicOff className="w-10 h-10" aria-hidden="true" />
            ) : (
              <Mic className="w-11 h-11 sm:w-12 sm:h-12 stroke-[2.2]" aria-hidden="true" />
            )}
          </motion.button>
        </div>

        {/* Sound-Wave Indicator: animates ONLY when actively listening */}
        <div
          aria-hidden="true"
          className="flex items-center justify-center gap-1.5 h-8"
        >
          {SOUND_WAVE_BARS.map((bar) =>
            isListening ? (
              <motion.span
                key={bar.id}
                style={{ height: `${bar.baseHeight}px` }}
                className={`w-1 rounded-full origin-center ${
                  bar.id === 2 || bar.id === 4 ? 'bg-[#FFB020]' : 'bg-[#102342]'
                }`}
                animate={{ scaleY: [0.45, bar.peakScale, 0.5, 1.25, 0.45] }}
                transition={{
                  duration: 0.95,
                  repeat: Infinity,
                  ease: 'easeInOut',
                  delay: bar.delay,
                }}
              />
            ) : (
              <span
                key={bar.id}
                style={{ height: '6px' }}
                className="w-1 rounded-full bg-[#102342]/20"
              />
            ),
          )}
        </div>

        {/* Live Interim Transcript or Last Recognized Speech */}
        {isListening && interimTranscript && (
          <div className="w-full max-w-md rounded-xl bg-[#F3E4C6] dark:bg-[#0A1628] border border-[#102342]/14 dark:border-[#F3E4C6]/18 px-4 py-2.5 text-sm text-[#102342] dark:text-[#F3E4C6]">
            <span className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020] block mb-0.5">
              Hearing live…
            </span>
            <span className="italic">&ldquo;{interimTranscript}&rdquo;</span>
          </div>
        )}

        {!isListening && recognizedText && (micState === 'recognized' || isClarifying) && (
          <div className="w-full max-w-md rounded-xl bg-[#F3E4C6]/75 dark:bg-[#0A1628]/80 border border-[#102342]/12 dark:border-[#F3E4C6]/18 px-4 py-2.5 text-sm text-[#102342] dark:text-[#F3E4C6]">
            <span className="text-xs font-medium text-[#102342]/65 dark:text-[#F3E4C6]/68 block mb-0.5">
              Recognized command
            </span>
            <span className="font-semibold">&ldquo;{recognizedText}&rdquo;</span>
          </div>
        )}

        {/* Active Listening Controls: Stop Listening + Cancel */}
        {(isListening || isRequesting || hasActiveContext) && (
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {isListening && (
              <button
                type="button"
                onClick={onStopListening}
                className="min-h-[44px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.98] text-[#102342] font-semibold text-sm inline-flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true" />
                <span>Stop Listening</span>
              </button>
            )}

            <button
              type="button"
              onClick={onCancel}
              className="min-h-[44px] px-4 rounded-xl border border-[#102342]/22 dark:border-[#F3E4C6]/25 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 active:scale-[0.98] text-[#102342] dark:text-[#F3E4C6] font-semibold text-sm inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
            >
              <X className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Cancel</span>
            </button>
          </div>
        )}

        {/* Primary Instructions */}
        <div className="space-y-1.5 max-w-sm pt-1">
          <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#102342] dark:text-[#F3E4C6]">
            Tap the microphone and speak naturally.
          </h2>
          <p className="text-sm text-[#102342]/80 dark:text-[#F3E4C6]/80">
            Example:{' '}
            <span className="font-semibold text-[#102342] dark:text-[#FFB020]">
              &ldquo;Pay 500 rupees to Rahul.&rdquo;
            </span>
          </p>
        </div>
      </div>

      {/* Contextual Error / Fallback / Clarification Notice */}
      {statusMessage && statusTone && (
        <div className="text-left space-y-2.5">
          <FeedbackBanner tone={statusTone}>{statusMessage}</FeedbackBanner>

          {(micState === 'unsupported' ||
            micState === 'permission_denied' ||
            micState === 'error') && (
            <button
              type="button"
              onClick={onFocusTextInput}
              className="w-full min-h-[44px] px-4 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Keyboard className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
              <span>Use text input fallback</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
}
