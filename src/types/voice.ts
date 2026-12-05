export type VoiceLanguageCode = 'en-IN' | 'hi-IN' | 'kn-IN';

export interface VoiceLanguageOption {
  code: VoiceLanguageCode;
  label: string;
  nativeLabel: string;
  shortLabel: string;
}

export type MicState =
  | 'idle'
  | 'requesting_permission'
  | 'listening'
  | 'processing'
  | 'recognized'
  | 'clarification_required'
  | 'unsupported'
  | 'permission_denied'
  | 'error';

export type CommandIntentType =
  | 'SEND_MONEY'
  | 'CHECK_BALANCE'
  | 'SHOW_HISTORY'
  | 'CANCEL'
  | 'UNKNOWN';

export interface AmountParseResult {
  status: 'valid' | 'missing' | 'invalid';
  value: number | null;
  rawExpression: string | null;
  error: string | null;
}

export interface ParsedCommand {
  intent: CommandIntentType;
  amount: number | null;
  amountExpression: string | null;
  amountError: string | null;
  currency: 'INR';
  recipientQuery: string | null;
  recipientMobileQuery: string | null;
  originalCommand: string;
  missingFields: Array<'amount' | 'recipient'>;
  confidence: number;
  needsClarification: boolean;
}

export interface DevContact {
  id: string;
  fullName: string;
  countryCode: string;
  mobileNumber: string;
  maskedMobile: string;
  isDevelopmentContact: true;
}

export interface RecipientMatchResult {
  status: 'unique' | 'multiple' | 'none' | 'missing';
  matches: DevContact[];
  query: string | null;
}

export interface PreparedPaymentIntent {
  intent_id: string;
  intent_type: 'SEND_MONEY';
  amount: number;
  currency: 'INR';
  recipient_id: string | null;
  recipient_name: string;
  recipient_mobile_masked: string;
  original_command: string;
  recognition_language: VoiceLanguageCode;
  parsing_confidence: number;
  created_at: string;
  status: 'READY_FOR_CONFIRMATION';
}

export interface PendingPaymentDraft {
  originalCommand: string;
  amount: number | null;
  amountExpression: string | null;
  recipientQuery: string | null;
  recipient: DevContact | null;
  candidateRecipients: DevContact[];
  awaiting: 'amount' | 'recipient' | 'disambiguation' | 'amount_and_recipient';
  confidence: number;
}

export interface VoiceConversationItem {
  id: string;
  sender: 'assistant' | 'user' | 'system';
  text: string;
  timestamp: string;
  source?: 'voice' | 'text';
  intentTag?: CommandIntentType;
  contactOptions?: DevContact[];
  preparedIntent?: PreparedPaymentIntent;
}
