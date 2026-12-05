/**
 * Stage 13: VoicePay Shield Frontend Types
 * ----------------------------------------
 * Mirrors `/backend/app/schemas/shield.py` 1-to-1.
 */

export type ShieldClassification = 'SAFE' | 'SUSPICIOUS' | 'DANGEROUS' | 'UNKNOWN';

export type ShieldAnalysisType = 'URL' | 'MESSAGE' | 'QR' | 'PAYMENT_GUARD' | 'USER_REPORT';

export type ShieldSourceChannel =
  | 'MANUAL_PASTE'
  | 'SHARE_TO_VOICEPAY'
  | 'WEB_BROWSER'
  | 'SMS'
  | 'WHATSAPP'
  | 'TELEGRAM'
  | 'LINKEDIN'
  | 'EMAIL'
  | 'QR_SCAN'
  | 'QR_UPLOAD'
  | 'PAYMENT_REQUEST';

export type ShieldFeedbackType = 'FALSE_POSITIVE' | 'CONFIRMED_SCAM' | 'REPORT_SUSPICIOUS';

export type ShieldPolicyAction = 'ALLOW' | 'WARN_AND_CONFIRM' | 'BLOCK' | 'CAUTION_ALLOW';

export interface ShieldPaymentDeepLinkDetails {
  is_payment_deep_link: boolean;
  scheme: string;
  link_kind: 'UPI_PAY' | 'UPI_MANDATE' | 'PAYMENT_APP_DEEP_LINK' | 'PAYMENT_WEB_URL';
  payee_vpa: string | null;
  payee_name: string | null;
  amount: string | null;
  currency: string | null;
  note: string | null;
  transaction_ref: string | null;
  merchant_code: string | null;
  redirect_urls: string[];
  suspicious_vpa_flags: string[];
  suspicious_indicators: string[];
  caution_banner: string | null;
  payment_initiated: false;
}

export interface ShieldIndicator {
  code: string;
  category: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | string;
  weight: number;
  title: string;
  explanation: string;
  evidence?: string | null;
}

export interface ShieldAnalysisReport {
  analysis_id: string;
  analysis_type: ShieldAnalysisType | string;
  source_channel?: ShieldSourceChannel | string | null;
  classification: ShieldClassification;
  risk_score: number; // 0–100 heuristic score (not a calibrated probability)
  reasons: string[];
  indicators: ShieldIndicator[];
  recommended_action: string;
  analyzed_at: string;
  classifier_mode: string;
  classifier_is_trained: boolean;
  score_disclaimer: string;
  normalized_url?: string | null;
  domain?: string | null;
  redacted_preview: string;
  input_hash_sha256: string;
  user_reported_suspicious?: boolean;
  technical_details: Record<string, unknown>;
  /** Indicates whether result came from Python FastAPI backend or standalone local heuristic */
  execution_source?: 'PYTHON_FASTAPI_BACKEND' | 'LOCAL_PREVIEW_HEURISTIC';
}

export interface ShieldPaymentGuardResult {
  policy_action: ShieldPolicyAction;
  blocked: boolean;
  requires_additional_confirmation: boolean;
  analysis: ShieldAnalysisReport;
}

export interface ShieldSettings {
  shield_enabled: boolean;
  payment_guard_enabled: boolean;
  block_dangerous_payments: boolean;
  warn_on_suspicious_payments: boolean;
  allow_unknown_with_caution: boolean;
  enable_live_url_inspection: boolean;
  store_analysis_history: boolean;
  retention_days: number;
  updated_at: string;
}

export interface ShieldSecuritySummary {
  shield_enabled: boolean;
  payment_guard_enabled: boolean;
  total_scans: number;
  safe_count: number;
  suspicious_count: number;
  dangerous_count: number;
  unknown_count: number;
  url_scans: number;
  message_scans: number;
  qr_scans: number;
  payment_guard_checks: number;
  feedback_submitted: number;
  classifier_status: {
    model_version: string;
    model_family: string;
    is_trained: boolean;
    honesty_notice: string;
    [key: string]: unknown;
  };
  privacy_notice: string;
  execution_source?: 'PYTHON_FASTAPI_BACKEND' | 'LOCAL_PREVIEW_HEURISTIC';
}

export interface ShieldReportsListResponse {
  total: number;
  reports: ShieldAnalysisReport[];
}

export interface ShieldFeedbackResponse {
  ok: boolean;
  feedback_id: string;
  report_id: string;
  feedback_type: ShieldFeedbackType;
  message: string;
}

export function formatShieldClassificationLabel(classification: ShieldClassification): string {
  switch (classification) {
    case 'SAFE':
      return 'No Warnings Detected';
    case 'SUSPICIOUS':
      return 'Suspicious';
    case 'DANGEROUS':
      return 'Dangerous';
    case 'UNKNOWN':
      return 'Unknown / Incomplete';
  }
}
