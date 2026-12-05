import { VoiceLanguageCode, VoiceLanguageOption } from '../types/voice';

export const DEFAULT_VOICE_LANGUAGE: VoiceLanguageCode = 'en-IN';

export const SUPPORTED_VOICE_LANGUAGES: VoiceLanguageOption[] = [
  {
    code: 'en-IN',
    label: 'English (India)',
    nativeLabel: 'English (IN)',
    shortLabel: 'EN-IN',
  },
  {
    code: 'hi-IN',
    label: 'Hindi',
    nativeLabel: 'हिन्दी',
    shortLabel: 'HI-IN',
  },
  {
    code: 'kn-IN',
    label: 'Kannada',
    nativeLabel: 'ಕನ್ನಡ',
    shortLabel: 'KN-IN',
  },
];

export function findVoiceLanguage(code: VoiceLanguageCode): VoiceLanguageOption {
  return (
    SUPPORTED_VOICE_LANGUAGES.find((item) => item.code === code) ??
    SUPPORTED_VOICE_LANGUAGES[0]
  );
}
