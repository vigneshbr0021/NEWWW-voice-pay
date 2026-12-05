import { findVoiceLanguage } from '../../constants/voice';
import { VoiceLanguageCode } from '../../types/voice';

export type SpeechRecognitionErrorKind =
  | 'unsupported'
  | 'permission_denied'
  | 'hardware_unavailable'
  | 'language_not_supported'
  | 'network'
  | 'no_speech'
  | 'unknown';

export interface SpeechRecognitionCallbacks {
  onPermissionRequesting: () => void;
  onStart: () => void;
  onInterimResult: (transcript: string) => void;
  onFinalResult: (transcript: string, confidence: number | null) => void;
  onError: (kind: SpeechRecognitionErrorKind, message: string) => void;
  onEnd: (hadFinalResult: boolean, wasCancelled: boolean) => void;
}

interface BrowserSpeechRecognitionResultItem {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: BrowserSpeechRecognitionResultItem;
}

interface BrowserSpeechRecognitionEvent extends Event {
  readonly resultIndex: number;
  readonly results: {
    readonly length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent extends Event {
  readonly error: string;
  readonly message?: string;
}

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: ((this: BrowserSpeechRecognition, ev: Event) => void) | null;
  onresult:
    | ((this: BrowserSpeechRecognition, ev: BrowserSpeechRecognitionEvent) => void)
    | null;
  onerror:
    | ((this: BrowserSpeechRecognition, ev: BrowserSpeechRecognitionErrorEvent) => void)
    | null;
  onend: ((this: BrowserSpeechRecognition, ev: Event) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionConstructor(): BrowserSpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionConstructor() !== null;
}

export class SpeechRecognitionController {
  private recognition: BrowserSpeechRecognition | null = null;
  private isActive = false;
  private wasCancelled = false;
  private deliveredFinal = false;
  private latestInterim = '';

  get active(): boolean {
    return this.isActive;
  }

  async start(
    language: VoiceLanguageCode,
    callbacks: SpeechRecognitionCallbacks,
  ): Promise<void> {
    // Prevent multiple simultaneous recognition sessions
    if (this.isActive) {
      return;
    }

    const RecognitionCtor = getSpeechRecognitionConstructor();
    if (!RecognitionCtor) {
      callbacks.onError(
        'unsupported',
        'Voice recognition is not supported in this browser. Please use the text input below to type your command.',
      );
      return;
    }

    this.isActive = true;
    this.wasCancelled = false;
    this.deliveredFinal = false;
    this.latestInterim = '';

    // Request microphone permission explicitly only after user taps the microphone
    callbacks.onPermissionRequesting();

    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        // Release hardware capture immediately so Web Speech API can attach cleanly
        stream.getTracks().forEach((track) => track.stop());
      } catch (err) {
        this.isActive = false;
        const domErr = err as { name?: string };
        const name = domErr?.name ?? '';

        if (
          name === 'NotAllowedError' ||
          name === 'PermissionDeniedError' ||
          name === 'SecurityError'
        ) {
          callbacks.onError(
            'permission_denied',
            'Microphone access was denied. Enable microphone permission in your browser settings to speak, or type your command below.',
          );
          return;
        }

        if (
          name === 'NotFoundError' ||
          name === 'DevicesNotFoundError' ||
          name === 'NotReadableError' ||
          name === 'TrackStartError'
        ) {
          callbacks.onError(
            'hardware_unavailable',
            'No working microphone hardware was found or the microphone is busy in another app. You can type your command below.',
          );
          return;
        }

        callbacks.onError(
          'unknown',
          'Could not access your microphone right now. Please try again or type your command below.',
        );
        return;
      }
    }

    // If user cancelled while permission prompt was open, exit cleanly
    if (this.wasCancelled) {
      this.isActive = false;
      callbacks.onEnd(false, true);
      return;
    }

    try {
      const recognition = new RecognitionCtor();
      recognition.lang = language;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        if (!this.wasCancelled) {
          callbacks.onStart();
        }
      };

      recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
        if (this.wasCancelled || this.deliveredFinal) return;

        let interimChunk = '';
        let finalChunk = '';
        let finalConfidence: number | null = null;

        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const primary = result[0];
          if (!primary) continue;

          if (result.isFinal) {
            finalChunk += primary.transcript;
            if (typeof primary.confidence === 'number' && primary.confidence > 0) {
              finalConfidence = primary.confidence;
            }
          } else {
            interimChunk += primary.transcript;
          }
        }

        if (interimChunk.trim()) {
          this.latestInterim = interimChunk.trim();
          callbacks.onInterimResult(this.latestInterim);
        }

        if (finalChunk.trim()) {
          this.deliveredFinal = true;
          callbacks.onFinalResult(finalChunk.trim(), finalConfidence);
        }
      };

      recognition.onerror = (event: BrowserSpeechRecognitionErrorEvent) => {
        const errorCode = event.error;

        if (errorCode === 'aborted' && this.wasCancelled) {
          return;
        }

        const langLabel = findVoiceLanguage(language).label;

        switch (errorCode) {
          case 'not-allowed':
          case 'service-not-allowed':
            callbacks.onError(
              'permission_denied',
              'Microphone permission was denied by the browser. Please allow microphone access or type your command below.',
            );
            break;
          case 'audio-capture':
            callbacks.onError(
              'hardware_unavailable',
              'No microphone was detected. Connect a microphone or type your command in the chat box below.',
            );
            break;
          case 'language-not-supported':
            callbacks.onError(
              'language_not_supported',
              `Your browser does not support voice recognition for ${langLabel}. Try another language or type your command below.`,
            );
            break;
          case 'network':
            callbacks.onError(
              'network',
              'Speech recognition could not reach the browser speech service. Check your connection or type your command below.',
            );
            break;
          case 'no-speech':
            callbacks.onError(
              'no_speech',
              'No speech was detected. Tap the microphone and speak clearly, or type your command below.',
            );
            break;
          default:
            callbacks.onError(
              'unknown',
              'Voice recognition encountered an unexpected issue. Please try again or type your command below.',
            );
            break;
        }
      };

      recognition.onend = () => {
        const hadFinal = this.deliveredFinal;
        const cancelled = this.wasCancelled;
        const fallbackInterim = this.latestInterim;

        this.cleanupInstance();
        this.isActive = false;

        // If user pressed Stop while an interim transcript was captured but browser did not emit final
        if (!hadFinal && !cancelled && fallbackInterim) {
          this.deliveredFinal = true;
          callbacks.onFinalResult(fallbackInterim, null);
          callbacks.onEnd(true, false);
          return;
        }

        callbacks.onEnd(hadFinal, cancelled);
      };

      this.recognition = recognition;
      recognition.start();
    } catch {
      this.cleanupInstance();
      this.isActive = false;
      callbacks.onError(
        'unknown',
        'Unable to start browser speech recognition. Please try again or type your command below.',
      );
    }
  }

  stop(): void {
    if (!this.isActive) return;
    try {
      this.recognition?.stop();
    } catch {
      this.cleanupInstance();
      this.isActive = false;
    }
  }

  abort(): void {
    this.wasCancelled = true;
    try {
      this.recognition?.abort();
    } catch {
      // Ignore browser abort race conditions
    } finally {
      this.cleanupInstance();
      this.isActive = false;
    }
  }

  dispose(): void {
    this.wasCancelled = true;
    try {
      this.recognition?.abort();
    } catch {
      // Ignore cleanup error
    }
    this.cleanupInstance();
    this.isActive = false;
  }

  private cleanupInstance(): void {
    if (!this.recognition) return;
    this.recognition.onstart = null;
    this.recognition.onresult = null;
    this.recognition.onerror = null;
    this.recognition.onend = null;
    this.recognition = null;
  }
}
