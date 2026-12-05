import { VoiceLanguageCode } from '../../types/voice';

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

export function cancelSpeechSynthesis(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Graceful no-op when synthesis API throws in restricted environments
  }
}

export function speakAssistantMessage(
  text: string,
  language: VoiceLanguageCode,
  enabled: boolean,
): void {
  if (!enabled || !text.trim() || !isSpeechSynthesisSupported()) {
    return;
  }

  try {
    window.speechSynthesis.cancel();

    const utterance = new window.SpeechSynthesisUtterance(text.trim());
    utterance.lang = language;
    utterance.rate = 1.0;
    utterance.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    if (voices.length > 0) {
      const exactMatch = voices.find(
        (v) => v.lang.toLowerCase() === language.toLowerCase(),
      );
      const prefix = language.split('-')[0].toLowerCase();
      const familyMatch = voices.find((v) =>
        v.lang.toLowerCase().startsWith(prefix),
      );
      if (exactMatch) {
        utterance.voice = exactMatch;
      } else if (familyMatch) {
        utterance.voice = familyMatch;
      }
    }

    window.speechSynthesis.speak(utterance);
  } catch {
    // Graceful silent fallback if browser blocks or fails speech synthesis
  }
}
