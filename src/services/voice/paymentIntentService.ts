import {
  DevContact,
  PreparedPaymentIntent,
  VoiceLanguageCode,
} from '../../types/voice';
import { generateRandomToken } from '../crypto';

export interface PreparePaymentIntentInput {
  amount: number;
  recipient: DevContact;
  originalCommand: string;
  recognitionLanguage: VoiceLanguageCode;
  parsingConfidence: number;
}

/**
 * Prepares a structured Stage 3 payment intent object ready for Stage 4
 * confirmation and authentication.
 *
 * IMPORTANT:
 * - Never deducts wallet balance or transfers funds.
 * - Never creates a transaction ID or claims payment completion.
 * - Only produces `READY_FOR_CONFIRMATION` when a valid positive INR amount
 *   and a single uniquely resolved recipient are present.
 */
export function preparePaymentIntent(
  input: PreparePaymentIntentInput,
): PreparedPaymentIntent {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error('Cannot prepare payment intent without a valid positive INR amount.');
  }

  if (!input.recipient || !input.recipient.fullName) {
    throw new Error('Cannot prepare payment intent without a uniquely resolved recipient.');
  }

  const clampedConfidence = Math.max(
    0,
    Math.min(1, Math.round(input.parsingConfidence * 100) / 100),
  );

  return {
    intent_id: `pi_dev_${generateRandomToken(8)}`,
    intent_type: 'SEND_MONEY',
    amount: input.amount,
    currency: 'INR',
    recipient_id: input.recipient.id,
    recipient_name: input.recipient.fullName,
    recipient_mobile_masked: input.recipient.maskedMobile,
    original_command: input.originalCommand.trim(),
    recognition_language: input.recognitionLanguage,
    parsing_confidence: clampedConfidence,
    created_at: new Date().toISOString(),
    status: 'READY_FOR_CONFIRMATION',
  };
}
