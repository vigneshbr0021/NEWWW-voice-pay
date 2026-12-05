/**
 * Stage 13 VoicePay Shield Service (FastAPI-First + Honest Local Heuristic Preview)
 * ---------------------------------------------------------------------------------
 * - When `VITE_API_BASE_URL` is configured and reachable with an active session,
 *   delegates directly to the Python FastAPI `/shield/*` engine.
 * - When running in standalone browser preview mode, applies the exact same
 *   deterministic rule-based URL, domain-similarity (Levenshtein), SSRF/private-IP,
 *   homograph, QR UPI/URL, multi-signal message, and Payment Guard checks locally,
 *   clearly labeled `LOCAL_PREVIEW_HEURISTIC` (never claims an untrained model is trained).
 * - Never reads other apps in the background; redacts OTPs, PINs, passwords, keys,
 *   and bank/card numbers before saving any local summary.
 */

import { ApiClientError, isBackendApiConfigured } from '../api/apiClient';
import { voicepayBackendApi } from '../api/voicepayBackendApi';
import { generateRandomToken } from '../crypto';
import {
  ShieldAnalysisReport,
  ShieldClassification,
  ShieldFeedbackResponse,
  ShieldFeedbackType,
  ShieldIndicator,
  ShieldPaymentDeepLinkDetails,
  ShieldPaymentGuardResult,
  ShieldPolicyAction,
  ShieldSecuritySummary,
  ShieldSettings,
  ShieldSourceChannel,
} from '../../types/shield';

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const SHIELD_REPORTS_KEY_PREFIX = 'voicepay_stage13_shield_reports_v1_';
const SHIELD_SETTINGS_KEY_PREFIX = 'voicepay_stage13_shield_settings_v1_';
const SHIELD_FEEDBACK_COUNT_KEY_PREFIX = 'voicepay_stage13_shield_fb_count_v1_';

const DEFAULT_SETTINGS: ShieldSettings = {
  shield_enabled: true,
  payment_guard_enabled: true,
  block_dangerous_payments: true,
  warn_on_suspicious_payments: true,
  allow_unknown_with_caution: true,
  enable_live_url_inspection: false,
  store_analysis_history: true,
  retention_days: 30,
  updated_at: new Date().toISOString(),
};

const SCORE_DISCLAIMER =
  'Risk score (0–100) reflects weighted heuristic indicators, not a statistically calibrated probability. SAFE means no significant warning indicators were detected by available checks — it is not a guarantee.';

const PRIVACY_NOTICE =
  'VoicePay Shield analyzes only links, messages, and QR codes you explicitly submit. It never reads WhatsApp, Telegram, SMS, LinkedIn, or email in the background, and automatically redacts OTPs, PINs, passwords, and card/account numbers before saving summaries.';

const PROTECTED_BRAND_DOMAINS: Record<string, string> = {
  'voicepay.in': 'VoicePay',
  'voicepay.app': 'VoicePay',
  'sbi.co.in': 'State Bank of India (SBI)',
  'onlinesbi.sbi': 'State Bank of India (SBI)',
  'hdfcbank.com': 'HDFC Bank',
  'icicibank.com': 'ICICI Bank',
  'axisbank.com': 'Axis Bank',
  'kotak.com': 'Kotak Mahindra Bank',
  'npci.org.in': 'NPCI / UPI',
  'rbi.org.in': 'Reserve Bank of India (RBI)',
  'paytm.com': 'Paytm',
  'phonepe.com': 'PhonePe',
  'pay.google.com': 'Google Pay',
  'paypal.com': 'PayPal',
  'amazon.in': 'Amazon',
  'amazon.com': 'Amazon',
  'flipkart.com': 'Flipkart',
  'whatsapp.com': 'WhatsApp',
  'telegram.org': 'Telegram',
  'linkedin.com': 'LinkedIn',
  'uidai.gov.in': 'UIDAI / Aadhaar',
  'incometax.gov.in': 'Income Tax India',
};

const PROTECTED_BRAND_TOKENS: Record<string, string[]> = {
  VoicePay: ['voicepay'],
  SBI: ['onlinesbi', 'sbibank', 'yono', 'sbi'],
  'HDFC Bank': ['hdfcbank', 'hdfc'],
  'ICICI Bank': ['icicibank', 'icici'],
  'Axis Bank': ['axisbank'],
  'Kotak Bank': ['kotakbank', 'kotak'],
  'NPCI / UPI': ['npci', 'bhimupi'],
  Paytm: ['paytm'],
  PhonePe: ['phonepe'],
  'Google Pay': ['googlepay', 'gpay'],
  PayPal: ['paypal'],
  Amazon: ['amazon'],
  'UIDAI / Aadhaar': ['uidai', 'aadhaar'],
};

const SHORTENER_DOMAINS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'buff.ly',
  'cutt.ly',
  'rb.gy',
  'rebrand.ly',
  'shorturl.at',
  'tiny.cc',
  'lnkd.in',
  's.id',
  'bitly.com',
]);

const SUSPICIOUS_TLDS = new Set([
  'xyz',
  'top',
  'click',
  'gq',
  'tk',
  'ml',
  'cf',
  'ga',
  'buzz',
  'work',
  'loan',
  'icu',
  'cfd',
  'sbs',
  'rest',
  'quest',
  'zip',
  'mov',
  'support',
  'vip',
]);

const UNSAFE_SCHEMES = new Set([
  'javascript',
  'data',
  'file',
  'vbscript',
  'gopher',
  'ftp',
  'blob',
  'chrome',
  'about',
  'intent',
]);

const SUSPICIOUS_PATH_KEYWORDS = [
  'login',
  'signin',
  'verify',
  'kyc',
  'update-kyc',
  'otp',
  'mpin',
  'pin',
  'refund',
  'claim',
  'reward',
  'prize',
  'lottery',
  'unlock',
  'suspend',
  'blocked',
  'cashback',
  'apk',
  'anydesk',
  'quicksupport',
];

const PAYMENT_DEEP_LINK_SCHEMES = new Set(['upi', 'phonepe', 'tez', 'paytmmp', 'bhim']);
const REDIRECT_QUERY_KEYS = [
  'url',
  'redirect',
  'redirect_uri',
  'redirect_url',
  'next',
  'callback',
  'return_url',
  'target',
];
const SUSPICIOUS_VPA_KEYWORDS = [
  'refund-desk',
  'refunddesk',
  'refund',
  'kyc',
  'lottery',
  'prize',
  'support-desk',
  'supportdesk',
  'customercare',
  'helpline',
  'claim',
  'cashback',
  'verify-pin',
  'unlock',
  'rbi-officer',
  'rbihelp',
];
const CAUTION_PAYMENT_BANNER = 'CAUTION: This payment request contains suspicious indicators.';

export interface ParsedSharedLinkIntake {
  sharedUrl: string;
  sharedText: string;
  sourceApp: ShieldSourceChannel;
}

export function parseSharedLinkIntake(search: string, hash: string): ParsedSharedLinkIntake | null {
  const combinedQueries: string[] = [];
  if (search && search.includes('?')) {
    combinedQueries.push(search.slice(search.indexOf('?') + 1));
  } else if (search) {
    combinedQueries.push(search.replace(/^\?/, ''));
  }
  if (hash && hash.includes('?')) {
    combinedQueries.push(hash.slice(hash.indexOf('?') + 1));
  }

  const merged = new URLSearchParams();
  for (const q of combinedQueries) {
    const p = new URLSearchParams(q);
    p.forEach((value, key) => {
      if (value.trim()) merged.set(key, value.trim());
    });
  }

  const sharedUrl = merged.get('shared_url') || merged.get('url') || '';
  const sharedText = merged.get('shared_text') || merged.get('text') || '';
  const rawSource = (merged.get('source_app') || merged.get('source') || '').toUpperCase().trim();

  if (!sharedUrl && !sharedText) {
    return null;
  }

  const allowedChannels = new Set<ShieldSourceChannel>([
    'SHARE_TO_VOICEPAY',
    'WEB_BROWSER',
    'WHATSAPP',
    'TELEGRAM',
    'SMS',
    'LINKEDIN',
    'EMAIL',
    'MANUAL_PASTE',
  ]);
  const sourceApp: ShieldSourceChannel = allowedChannels.has(rawSource as ShieldSourceChannel)
    ? (rawSource as ShieldSourceChannel)
    : 'SHARE_TO_VOICEPAY';

  return { sharedUrl, sharedText, sourceApp };
}

export function parseAndInspectPaymentDeepLink(rawInput: string): {
  details: ShieldPaymentDeepLinkDetails | null;
  indicators: ShieldIndicator[];
} {
  const cleaned = (rawInput || '').trim();
  if (!cleaned) return { details: null, indicators: [] };

  const schemeMatch = cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//);
  const scheme = schemeMatch ? schemeMatch[1].toLowerCase() : '';
  const isNativePaymentScheme = PAYMENT_DEEP_LINK_SCHEMES.has(scheme);

  const queryStart = cleaned.indexOf('?');
  const queryStr = queryStart >= 0 ? cleaned.slice(queryStart + 1) : '';
  const params = new URLSearchParams(queryStr);

  const pa = params.get('pa')?.trim() || null;
  const pn = params.get('pn')?.trim() || null;
  const am = params.get('am')?.trim() || null;
  const cu = params.get('cu')?.trim() || (scheme === 'upi' ? 'INR' : null);
  const tn = params.get('tn')?.trim() || null;
  const tr = params.get('tr')?.trim() || null;
  const mc = params.get('mc')?.trim() || null;

  const redirectUrls: string[] = [];
  for (const key of REDIRECT_QUERY_KEYS) {
    const val = params.get(key)?.trim();
    if (val && !redirectUrls.includes(val)) {
      redirectUrls.push(val);
    }
  }

  const isWebPaymentHint =
    (scheme === 'http' || scheme === 'https') &&
    (Boolean(pa || am || tn) ||
      redirectUrls.length > 0 ||
      /(upi|pay|checkout|invoice|mandate|refund|verify-kyc|cashback)/i.test(cleaned));

  if (!isNativePaymentScheme && !isWebPaymentHint) {
    return { details: null, indicators: [] };
  }

  const indicators: ShieldIndicator[] = [];
  const suspiciousVpaFlags: string[] = [];
  const suspiciousIndicatorMessages: string[] = [];
  const lowerCleaned = cleaned.toLowerCase();

  let linkKind: ShieldPaymentDeepLinkDetails['link_kind'] = 'PAYMENT_WEB_URL';
  if (scheme === 'upi') {
    linkKind = lowerCleaned.startsWith('upi://mandate') ? 'UPI_MANDATE' : 'UPI_PAY';
  } else if (isNativePaymentScheme) {
    linkKind = 'PAYMENT_APP_DEEP_LINK';
  }

  if (linkKind === 'UPI_MANDATE') {
    indicators.push({
      code: 'UPI_MANDATE_AUTO_DEBIT_REQUEST',
      category: 'PAYMENT_FRAUD',
      severity: 'HIGH',
      weight: 35,
      title: 'UPI AutoPay / Mandate creation link detected',
      explanation:
        'A upi://mandate link authorizes recurring automatic debits from your account. Verify the merchant independently before proceeding.',
      evidence: 'upi://mandate',
    });
    suspiciousIndicatorMessages.push('Requests recurring UPI Mandate authorization.');
  } else if (isNativePaymentScheme && scheme !== 'upi') {
    indicators.push({
      code: 'PAYMENT_APP_DEEP_LINK',
      category: 'PAYMENT_FRAUD',
      severity: 'MEDIUM',
      weight: 22,
      title: `Direct payment app deep link (${scheme}://)`,
      explanation:
        'Deep links can open external payment apps directly with prefilled amounts or recipients. Inspect the payee and note carefully.',
      evidence: `${scheme}://`,
    });
    suspiciousIndicatorMessages.push(`Uses direct app deep-link scheme '${scheme}://'.`);
  }

  if (scheme === 'upi' && (!pa || !/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,40}$/.test(pa))) {
    indicators.push({
      code: 'QR_MALFORMED_UPI_VPA',
      category: 'QR',
      severity: 'HIGH',
      weight: 40,
      title: 'Malformed or missing UPI payee address (VPA)',
      explanation: 'This UPI request does not contain a valid payee VPA (name@bank).',
      evidence: pa || 'missing pa',
    });
    suspiciousVpaFlags.push(pa ? 'malformed_vpa' : 'missing_vpa');
    suspiciousIndicatorMessages.push('Missing or malformed Payee VPA.');
  }

  if (pa) {
    const localPart = pa.split('@')[0]?.toLowerCase() ?? pa.toLowerCase();
    const matchedKeywords = SUSPICIOUS_VPA_KEYWORDS.filter((kw) => localPart.includes(kw));
    if (matchedKeywords.length > 0) {
      indicators.push({
        code: 'SUSPICIOUS_UPI_VPA',
        category: 'IMPERSONATION',
        severity: 'HIGH',
        weight: 45,
        title: `Suspicious payee UPI address (${pa})`,
        explanation:
          'This VPA mimics a refund desk, KYC support, helpline, or prize department. Scammers use fake corporate handles to steal transfers.',
        evidence: pa,
      });
      suspiciousVpaFlags.push(...matchedKeywords);
      suspiciousIndicatorMessages.push(`Suspicious VPA handle '${pa}' (${matchedKeywords.join(', ')}).`);
    }
  }

  if (tn && /\b(receive\s+money|claim\s+prize|refund|cashback|lottery|kyc|unlock|verify\s+pin|enter\s+pin)\b/i.test(tn)) {
    indicators.push({
      code: 'QR_DECEPTIVE_RECEIVE_CLAIM',
      category: 'PAYMENT_FRAUD',
      severity: 'CRITICAL',
      weight: 65,
      title: "Deceptive payment claim ('refund', 'prize', or 'receive money')",
      explanation:
        'Approving a UPI pay link or QR ALWAYS sends money OUT of your account. Never approve a payment request to receive refunds or prizes.',
      evidence: tn.slice(0, 80),
    });
    suspiciousIndicatorMessages.push('Contains deceptive receive/refund/prize claim in transaction note.');
  }

  if (/\b(upi[_-]?pin|mpin|atm[_-]?pin|cvv|otp|password|enter[_-]?pin)\b/i.test(queryStr)) {
    indicators.push({
      code: 'PAYMENT_CREDENTIAL_PROMPT',
      category: 'CREDENTIAL_THEFT',
      severity: 'CRITICAL',
      weight: 60,
      title: 'Link query references PIN, OTP, or banking credential',
      explanation:
        'Payment links and websites should never request your UPI PIN, OTP, CVV, or password via URL parameters.',
      evidence: 'Sensitive credential keyword in link parameters',
    });
    suspiciousIndicatorMessages.push('Contains PIN/OTP/credential parameter.');
  }

  if (am) {
    const num = Number(am);
    if (!Number.isFinite(num) || num <= 0) {
      indicators.push({
        code: 'QR_INVALID_UPI_AMOUNT',
        category: 'QR',
        severity: 'MEDIUM',
        weight: 25,
        title: 'Invalid payment amount in deep link',
        explanation: 'The payment link contains a malformed or non-positive amount parameter.',
        evidence: am.slice(0, 32),
      });
      suspiciousIndicatorMessages.push(`Malformed amount '${am}'.`);
    } else if (num >= 10_000) {
      indicators.push({
        code: 'QR_HIGH_PRESET_AMOUNT',
        category: 'PAYMENT_FRAUD',
        severity: 'MEDIUM',
        weight: 22,
        title: `High preset payment amount (₹${num.toLocaleString('en-IN')})`,
        explanation:
          'Verify the recipient VPA and exact amount carefully before confirming any high-value payment link.',
        evidence: `am=${am}`,
      });
      suspiciousIndicatorMessages.push(`High preset payment amount (${cu || 'INR'} ${am}).`);
    }
  }

  for (const rUrl of redirectUrls) {
    const blocked = (() => {
      try {
        const u = new URL(rUrl);
        return isPrivateOrBlockedHost(u.hostname);
      } catch {
        return null;
      }
    })();
    indicators.push({
      code: blocked ? 'SSRF_INTERNAL_ADDRESS_BLOCKED' : 'PAYMENT_LINK_REDIRECT_PARAM',
      category: blocked ? 'SECURITY' : 'PHISHING',
      severity: blocked ? 'CRITICAL' : 'HIGH',
      weight: blocked ? 80 : 32,
      title: blocked
        ? 'Payment redirect points to internal/blocked host'
        : 'Embedded redirect target inside payment link',
      explanation:
        blocked ||
        'Attackers hide secondary phishing destinations inside redirect/callback query parameters.',
      evidence: rUrl.slice(0, 100),
    });
    suspiciousIndicatorMessages.push(`Embeds redirect target '${rUrl.slice(0, 80)}'.`);
  }

  return {
    details: {
      is_payment_deep_link: true,
      scheme,
      link_kind: linkKind,
      payee_vpa: pa,
      payee_name: pn,
      amount: am,
      currency: cu,
      note: tn,
      transaction_ref: tr,
      merchant_code: mc,
      redirect_urls: redirectUrls,
      suspicious_vpa_flags: Array.from(new Set(suspiciousVpaFlags)),
      suspicious_indicators: suspiciousIndicatorMessages,
      caution_banner: indicators.length > 0 ? CAUTION_PAYMENT_BANNER : null,
      payment_initiated: false,
    },
    indicators,
  };
}

const CONFUSABLE_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'l',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '\u0430': 'a',
  '\u0435': 'e',
  '\u043e': 'o',
  '\u0440': 'p',
  '\u0441': 'c',
  '\u0443': 'y',
  '\u0445': 'x',
  '\u0456': 'i',
};

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = prev[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + cost);
      diag = temp;
    }
  }
  return prev[b.length];
}

function normalizeConfusables(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .split('')
    .map((ch) => CONFUSABLE_MAP[ch] ?? ch)
    .join('');
}

export function redactSensitivePreview(raw: string, maxLength = 240): { text: string; count: number } {
  let cleaned = (raw || '').trim();
  let count = 0;
  const rules: Array<[RegExp, string]> = [
    [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi, '[REDACTED_PRIVATE_KEY]'],
    [/\b0x[a-fA-F0-9]{64}\b/g, '[REDACTED_HEX_KEY]'],
    [/\b(password|passwd|pwd|passcode|mpin|upi\s*pin|atm\s*pin|pin)\s*[:=\-is ]+\s*([^\s,;]{3,40})/gi, '$1: [REDACTED_SECRET]'],
    [/\b(otp|one[\s-]*time[\s-]*password|verification\s*code|security\s*code|cvv|cvc)\b([^\d]{0,18})(\d{3,8})\b/gi, '$1$2[REDACTED_CODE]'],
    [/\b(?:\d[ -]?){12,19}\b/g, '[REDACTED_ACCOUNT_OR_CARD]'],
  ];

  for (const [regex, replacement] of rules) {
    cleaned = cleaned.replace(regex, (...args) => {
      count += 1;
      return replacement
        .replace('$1', String(args[1] ?? ''))
        .replace('$2', String(args[2] ?? ''));
    });
  }

  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  if (cleaned.length > maxLength) {
    cleaned = `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
  }
  return { text: cleaned, count };
}

function isPrivateOrBlockedHost(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === 'localhost.localdomain' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return `Localhost or internal metadata host '${host}' is blocked for SSRF protection.`;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127) return `Loopback IP (${host}) is blocked for SSRF protection.`;
    if (a === 10) return `Private network IP (${host}) is blocked for SSRF protection.`;
    if (a === 172 && b >= 16 && b <= 31) return `Private network IP (${host}) is blocked for SSRF protection.`;
    if (a === 192 && b === 168) return `Private network IP (${host}) is blocked for SSRF protection.`;
    if (a === 169 && b === 254) return `Link-local / cloud metadata IP (${host}) is blocked for SSRF protection.`;
    if (a === 100 && b >= 64 && b <= 127) return `Carrier-grade NAT IP (${host}) is blocked for SSRF protection.`;
    if (a === 0) return `Unspecified IP (${host}) is blocked for SSRF protection.`;
  }

  if (/^\d+$/.test(host)) {
    return 'Integer-encoded IP address is blocked for SSRF protection.';
  }

  return null;
}

function extractRegistrableDomain(hostname: string): { registrable: string; tld: string; subdomains: string[] } {
  const parts = hostname.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (parts.length <= 1) return { registrable: hostname, tld: '', subdomains: [] };
  const lastTwo = parts.slice(-2).join('.');
  const multiPart = new Set(['co.in', 'org.in', 'gov.in', 'ac.in', 'co.uk', 'org.uk']);
  if (multiPart.has(lastTwo) && parts.length >= 3) {
    return {
      registrable: parts.slice(-3).join('.'),
      tld: lastTwo,
      subdomains: parts.slice(0, -3),
    };
  }
  return {
    registrable: lastTwo,
    tld: parts[parts.length - 1],
    subdomains: parts.slice(0, -2),
  };
}

function scoreAndClassify(
  indicators: ShieldIndicator[],
  insufficientEvidence = false,
): { riskScore: number; classification: ShieldClassification } {
  if (insufficientEvidence && indicators.length === 0) {
    return { riskScore: 0, classification: 'UNKNOWN' };
  }
  const byCode = new Map<string, ShieldIndicator>();
  for (const ind of indicators) {
    const prev = byCode.get(ind.code);
    if (!prev || ind.weight > prev.weight) {
      byCode.set(ind.code, ind);
    }
  }
  const unique = Array.from(byCode.values());
  let score = Math.min(100, unique.reduce((acc, item) => acc + Math.max(0, item.weight), 0));
  const hasCritical = unique.some((i) => i.severity === 'CRITICAL');
  if (hasCritical && score < 60) score = 60;

  if (score >= 60) return { riskScore: score, classification: 'DANGEROUS' };
  if (score >= 20) return { riskScore: score, classification: 'SUSPICIOUS' };
  if (insufficientEvidence) return { riskScore: score, classification: 'UNKNOWN' };
  return { riskScore: score, classification: 'SAFE' };
}

function buildRecommendedAction(classification: ShieldClassification, type: string): string {
  if (classification === 'DANGEROUS') {
    return type === 'PAYMENT_GUARD'
      ? 'Payment blocked by VoicePay Payment Guard. Do not transfer money, share OTPs/PINs, or open the linked destination. Verify the payee independently.'
      : 'Do NOT open this link, install any app, or send money. Never share OTPs, UPI PINs, or passwords.';
  }
  if (classification === 'SUSPICIOUS') {
    return type === 'PAYMENT_GUARD'
      ? 'Proceed with caution only if you independently verified the recipient. Additional confirmation is required.'
      : 'Pause before clicking or paying. Verify the sender through an official app or trusted phone number.';
  }
  if (classification === 'UNKNOWN') {
    return 'Insufficient evidence for a reliable assessment. Only proceed if you directly trust the source.';
  }
  return 'No significant warning indicators were detected by available checks. This is not a guarantee of safety — still verify the sender and recipient.';
}

async function analyzeUrlLocally(
  rawUrl: string,
  sourceChannel: ShieldSourceChannel = 'MANUAL_PASTE',
): Promise<ShieldAnalysisReport> {
  const trimmed = (rawUrl || '').trim();
  const indicators: ShieldIndicator[] = [];
  const analyzedAt = new Date().toISOString();
  const analysisId = `shd_${generateRandomToken(8)}`;
  const inputHash = await sha256Hex(trimmed);

  if (!trimmed || trimmed.length > 2048 || /[\x00-\x1f\x7f]/.test(trimmed)) {
    return {
      analysis_id: analysisId,
      analysis_type: 'URL',
      source_channel: sourceChannel,
      classification: 'UNKNOWN',
      risk_score: 0,
      reasons: ['Input could not be parsed as a valid URL.'],
      indicators: [],
      recommended_action: buildRecommendedAction('UNKNOWN', 'URL'),
      analyzed_at: analyzedAt,
      classifier_mode: 'RULE_BASED_HEURISTIC',
      classifier_is_trained: false,
      score_disclaimer: SCORE_DISCLAIMER,
      normalized_url: null,
      domain: null,
      redacted_preview: redactSensitivePreview(trimmed, 200).text,
      input_hash_sha256: inputHash,
      technical_details: { valid_url: false },
      execution_source: 'LOCAL_PREVIEW_HEURISTIC',
    };
  }

  const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  let candidate = trimmed;
  if (!schemeMatch) {
    if (trimmed.includes(' ') || !trimmed.includes('.')) {
      return {
        analysis_id: analysisId,
        analysis_type: 'URL',
        source_channel: sourceChannel,
        classification: 'UNKNOWN',
        risk_score: 0,
        reasons: ['Input does not appear to be a valid web URL.'],
        indicators: [],
        recommended_action: buildRecommendedAction('UNKNOWN', 'URL'),
        analyzed_at: analyzedAt,
        classifier_mode: 'RULE_BASED_HEURISTIC',
        classifier_is_trained: false,
        score_disclaimer: SCORE_DISCLAIMER,
        normalized_url: null,
        domain: null,
        redacted_preview: redactSensitivePreview(trimmed, 200).text,
        input_hash_sha256: inputHash,
        technical_details: { valid_url: false },
        execution_source: 'LOCAL_PREVIEW_HEURISTIC',
      };
    }
    candidate = `https://${trimmed}`;
  }

  const explicitScheme = (schemeMatch?.[1] ?? 'https').toLowerCase();
  if (PAYMENT_DEEP_LINK_SCHEMES.has(explicitScheme)) {
    const inspected = parseAndInspectPaymentDeepLink(candidate);
    indicators.push(...inspected.indicators);
    for (const rUrl of inspected.details?.redirect_urls ?? []) {
      if (/^https?:\/\//i.test(rUrl)) {
        const redirRes = await analyzeUrlLocally(rUrl, sourceChannel);
        indicators.push(...redirRes.indicators);
      }
    }
    const { riskScore, classification } = scoreAndClassify(indicators, false);
    const payReasons =
      indicators.length > 0
        ? indicators.map((i) => `${i.title}: ${i.explanation}`)
        : ['Payment deep link decoded safely for inspection. Always verify payee identity before approving.'];

    return {
      analysis_id: analysisId,
      analysis_type: 'URL',
      source_channel: sourceChannel,
      classification,
      risk_score: riskScore,
      reasons: payReasons,
      indicators,
      recommended_action: buildRecommendedAction(classification, 'URL'),
      analyzed_at: analyzedAt,
      classifier_mode: 'RULE_BASED_HEURISTIC',
      classifier_is_trained: false,
      score_disclaimer: SCORE_DISCLAIMER,
      normalized_url: candidate,
      domain: inspected.details?.payee_vpa?.split('@')[1] ?? `${explicitScheme}-deep-link`,
      redacted_preview: redactSensitivePreview(candidate, 220).text,
      input_hash_sha256: inputHash,
      technical_details: {
        scheme: explicitScheme,
        ssrf_allowed: true,
        payment_link_details: inspected.details,
        upi_details: inspected.details
          ? {
              payee_vpa: inspected.details.payee_vpa,
              payee_name: inspected.details.payee_name,
              amount: inspected.details.amount,
              currency: inspected.details.currency,
              note: inspected.details.note,
            }
          : null,
        payment_initiated: false,
      },
      execution_source: 'LOCAL_PREVIEW_HEURISTIC',
    };
  }

  if (UNSAFE_SCHEMES.has(explicitScheme)) {
    indicators.push({
      code: 'UNSAFE_URL_SCHEME',
      category: 'SECURITY',
      severity: 'CRITICAL',
      weight: 85,
      title: `Dangerous URL scheme (${explicitScheme}:)`,
      explanation: `Links using '${explicitScheme}:' can run scripts or access local files and are blocked by VoicePay Shield.`,
      evidence: explicitScheme,
    });
    return {
      analysis_id: analysisId,
      analysis_type: 'URL',
      source_channel: sourceChannel,
      classification: 'DANGEROUS',
      risk_score: 85,
      reasons: indicators.map((i) => `${i.title}: ${i.explanation}`),
      indicators,
      recommended_action: buildRecommendedAction('DANGEROUS', 'URL'),
      analyzed_at: analyzedAt,
      classifier_mode: 'RULE_BASED_HEURISTIC',
      classifier_is_trained: false,
      score_disclaimer: SCORE_DISCLAIMER,
      normalized_url: candidate,
      domain: null,
      redacted_preview: redactSensitivePreview(candidate, 200).text,
      input_hash_sha256: inputHash,
      technical_details: { scheme: explicitScheme, ssrf_allowed: false },
      execution_source: 'LOCAL_PREVIEW_HEURISTIC',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      analysis_id: analysisId,
      analysis_type: 'URL',
      source_channel: sourceChannel,
      classification: 'UNKNOWN',
      risk_score: 0,
      reasons: ['Malformed URL syntax; insufficient information to classify reliably.'],
      indicators: [],
      recommended_action: buildRecommendedAction('UNKNOWN', 'URL'),
      analyzed_at: analyzedAt,
      classifier_mode: 'RULE_BASED_HEURISTIC',
      classifier_is_trained: false,
      score_disclaimer: SCORE_DISCLAIMER,
      normalized_url: null,
      domain: null,
      redacted_preview: redactSensitivePreview(trimmed, 200).text,
      input_hash_sha256: inputHash,
      technical_details: { valid_url: false },
      execution_source: 'LOCAL_PREVIEW_HEURISTIC',
    };
  }

  const scheme = parsed.protocol.replace(':', '').toLowerCase();
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const ssrfReason = isPrivateOrBlockedHost(hostname);
  if (ssrfReason) {
    indicators.push({
      code: 'SSRF_INTERNAL_ADDRESS_BLOCKED',
      category: 'SECURITY',
      severity: 'CRITICAL',
      weight: 80,
      title: 'Local, private, or cloud metadata address blocked',
      explanation: ssrfReason,
      evidence: hostname,
    });
  }

  const isIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname) || hostname.includes(':');
  if (isIp) {
    indicators.push({
      code: 'IP_ADDRESS_URL',
      category: 'DOMAIN',
      severity: 'HIGH',
      weight: 35,
      title: 'Direct IP address link instead of a domain name',
      explanation: 'Legitimate banks and payment providers rarely ask users to visit raw IP addresses.',
      evidence: hostname,
    });
  }

  const { registrable, tld, subdomains } = extractRegistrableDomain(hostname);

  // Homograph / Punycode check
  if (hostname.includes('xn--') || /[^\x00-\x7f]/.test(hostname)) {
    indicators.push({
      code: 'HOMOGRAPH_OR_PUNYCODE',
      category: 'DOMAIN',
      severity: 'HIGH',
      weight: 45,
      title: 'Internationalized / Punycode characters in domain',
      explanation: 'Non-ASCII or punycode domains are often used to mimic trusted bank names.',
      evidence: hostname,
    });
  }

  // Lookalike brand detection
  if (!isIp && !PROTECTED_BRAND_DOMAINS[hostname] && !PROTECTED_BRAND_DOMAINS[registrable]) {
    const regLabel = registrable.split('.')[0] ?? '';
    const regNorm = normalizeConfusables(regLabel);
    let matchedBrand: string | null = null;
    let matchedExplain: string | null = null;

    for (const [official, brand] of Object.entries(PROTECTED_BRAND_DOMAINS)) {
      const offLabel = official.split('.')[0] ?? '';
      if (offLabel.length < 4) continue;
      const dist = levenshtein(regNorm, offLabel);
      const maxDist = offLabel.length <= 5 ? 1 : 2;
      if (regNorm === offLabel || (dist >= 1 && dist <= maxDist)) {
        matchedBrand = brand;
        matchedExplain = `Domain '${registrable}' closely imitates ${brand} (${official}, edit distance ${dist}).`;
        break;
      }
    }

    if (!matchedBrand) {
      const fullNorm = normalizeConfusables(`${subdomains.join('.')}.${regLabel}`);
      for (const [brand, tokens] of Object.entries(PROTECTED_BRAND_TOKENS)) {
        for (const token of tokens) {
          const re = new RegExp(`(^|[-_.])${token}($|[-_.])`, 'i');
          if (re.test(fullNorm)) {
            matchedBrand = brand;
            matchedExplain = `Domain '${hostname}' references '${brand}' outside its official domain.`;
            break;
          }
        }
        if (matchedBrand) break;
      }
    }

    if (matchedBrand) {
      indicators.push({
        code: 'LOOKALIKE_BRAND_DOMAIN',
        category: 'PHISHING',
        severity: 'CRITICAL',
        weight: 55,
        title: `Possible impersonation of ${matchedBrand}`,
        explanation: matchedExplain ?? `Domain resembles ${matchedBrand}.`,
        evidence: hostname,
      });
    }
  }

  if (SHORTENER_DOMAINS.has(hostname) || SHORTENER_DOMAINS.has(registrable)) {
    indicators.push({
      code: 'SHORTENED_URL',
      category: 'URL',
      severity: 'MEDIUM',
      weight: 25,
      title: 'Shortened link hides the true destination',
      explanation: 'Shortened URLs mask the final website and are frequently used in phishing messages.',
      evidence: registrable,
    });
  }

  if (SUSPICIOUS_TLDS.has(tld)) {
    indicators.push({
      code: 'SUSPICIOUS_TLD',
      category: 'DOMAIN',
      severity: 'MEDIUM',
      weight: 20,
      title: `Frequently abused domain extension (.${tld})`,
      explanation: 'This TLD is commonly associated with short-lived phishing websites.',
      evidence: `.${tld}`,
    });
  }

  if (subdomains.length >= 3) {
    indicators.push({
      code: 'EXCESSIVE_SUBDOMAINS',
      category: 'DOMAIN',
      severity: 'MEDIUM',
      weight: 18,
      title: 'Unusually deep subdomain chain',
      explanation: 'Attackers stack subdomains to hide the real root domain.',
      evidence: hostname,
    });
  }

  if (parsed.username || candidate.includes('@')) {
    indicators.push({
      code: 'URL_USERINFO_OBFUSCATION',
      category: 'PHISHING',
      severity: 'HIGH',
      weight: 45,
      title: "Deceptive '@' symbol in web address",
      explanation: "Characters before '@' are ignored while the browser navigates to the domain after '@'.",
      evidence: hostname,
    });
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    indicators.push({
      code: 'UNUSUAL_PORT',
      category: 'URL',
      severity: 'MEDIUM',
      weight: 20,
      title: `Non-standard network port (:${parsed.port})`,
      explanation: 'Standard banking and payment sites run on default ports (443/80).',
      evidence: parsed.port,
    });
  }

  if (scheme === 'http') {
    indicators.push({
      code: 'INSECURE_HTTP_NO_TLS',
      category: 'TRANSPORT',
      severity: 'MEDIUM',
      weight: 18,
      title: 'Unencrypted HTTP link (no HTTPS/TLS)',
      explanation: 'Never enter passwords, OTPs, or payment details on unencrypted HTTP pages.',
      evidence: 'http://',
    });
  }

  const pathQuery = `${parsed.pathname} ${parsed.search}`.toLowerCase();
  const pathHits = SUSPICIOUS_PATH_KEYWORDS.filter((kw) => pathQuery.includes(kw));
  if (pathHits.length >= 2) {
    indicators.push({
      code: 'SUSPICIOUS_URL_PATH_KEYWORDS',
      category: 'PHISHING',
      severity: 'HIGH',
      weight: 30,
      title: 'Multiple sensitive banking or verification terms in link path',
      explanation: 'The link path combines terms frequently used on phishing pages.',
      evidence: pathHits.slice(0, 4).join(', '),
    });
  }

  const paymentDeepLink = parseAndInspectPaymentDeepLink(parsed.toString());
  if (paymentDeepLink.indicators.length > 0) {
    indicators.push(...paymentDeepLink.indicators);
  }
  if (paymentDeepLink.details?.redirect_urls.length) {
    for (const rUrl of paymentDeepLink.details.redirect_urls) {
      if (/^https?:\/\//i.test(rUrl) && rUrl !== parsed.toString()) {
        const redirUrl = (() => {
          try {
            return new URL(rUrl);
          } catch {
            return null;
          }
        })();
        if (redirUrl) {
          const { registrable: rReg, tld: rTld } = extractRegistrableDomain(redirUrl.hostname);
          if (SUSPICIOUS_TLDS.has(rTld) || SHORTENER_DOMAINS.has(rReg)) {
            indicators.push({
              code: 'PAYMENT_REDIRECT_SUSPICIOUS_TARGET',
              category: 'PHISHING',
              severity: 'HIGH',
              weight: 35,
              title: 'Redirect target uses suspicious domain or shortener',
              explanation: `Redirect URL '${redirUrl.hostname}' exhibits high-risk domain characteristics.`,
              evidence: redirUrl.hostname,
            });
          }
        }
      }
    }
  }

  const { riskScore, classification } = scoreAndClassify(indicators, false);
  const finalPaymentDetails = paymentDeepLink.details
    ? {
        ...paymentDeepLink.details,
        caution_banner:
          classification === 'SUSPICIOUS' || classification === 'DANGEROUS' || indicators.length > 0
            ? CAUTION_PAYMENT_BANNER
            : null,
      }
    : null;
  const reasons =
    indicators.length > 0
      ? indicators.map((i) => `${i.title}: ${i.explanation}`)
      : ['No significant phishing, lookalike, SSRF, or suspicious domain indicators were detected.'];

  return {
    analysis_id: analysisId,
    analysis_type: 'URL',
    source_channel: sourceChannel,
    classification,
    risk_score: riskScore,
    reasons,
    indicators,
    recommended_action: buildRecommendedAction(classification, 'URL'),
    analyzed_at: analyzedAt,
    classifier_mode: 'RULE_BASED_HEURISTIC',
    classifier_is_trained: false,
    score_disclaimer: SCORE_DISCLAIMER,
    normalized_url: parsed.toString(),
    domain: hostname,
    redacted_preview: redactSensitivePreview(parsed.toString(), 220).text,
    input_hash_sha256: inputHash,
    technical_details: {
      scheme,
      registrable_domain: registrable,
      tld,
      ssrf_allowed: ssrfReason === null,
      ssrf_reason: ssrfReason,
      live_inspection_performed: false,
      payment_link_details: finalPaymentDetails,
      upi_details: finalPaymentDetails?.payee_vpa
        ? {
            payee_vpa: finalPaymentDetails.payee_vpa,
            payee_name: finalPaymentDetails.payee_name,
            amount: finalPaymentDetails.amount,
            currency: finalPaymentDetails.currency,
            note: finalPaymentDetails.note,
          }
        : null,
      payment_initiated: false,
    },
    execution_source: 'LOCAL_PREVIEW_HEURISTIC',
  };
}

const LOCAL_MESSAGE_RULES: Array<{
  code: string;
  category: string;
  severity: 'MEDIUM' | 'HIGH' | 'CRITICAL';
  weight: number;
  title: string;
  explanation: string;
  patterns: RegExp[];
}> = [
  {
    code: 'OTP_OR_PIN_REQUEST',
    category: 'CREDENTIAL_THEFT',
    severity: 'CRITICAL',
    weight: 48,
    title: 'Requests your OTP, UPI PIN, or MPIN',
    explanation: 'Legitimate banks, UPI apps, and VoicePay support never ask you to share an OTP, PIN, or password.',
    patterns: [
      /\b(share|send|tell|give|enter|verify|forward|confirm)\b.{0,30}\b(otp|one[\s-]*time[\s-]*password|upi\s*pin|mpin|atm\s*pin|cvv)\b/i,
      /\b(otp|upi\s*pin|mpin|cvv)\b.{0,25}\b(to\s+receive|to\s+claim|for\s+refund|immediately|now|here)\b/i,
    ],
  },
  {
    code: 'CREDENTIAL_SHARING_REQUEST',
    category: 'CREDENTIAL_THEFT',
    severity: 'HIGH',
    weight: 40,
    title: 'Requests banking password or sensitive credentials',
    explanation: 'Messages asking for passwords, card numbers, or banking logins are strong phishing indicators.',
    patterns: [
      /\b(share|send|provide|enter|update)\b.{0,30}\b(password|net\s*banking|debit\s*card|credit\s*card|card\s*number|bank\s*login)\b/i,
    ],
  },
  {
    code: 'ACCOUNT_SUSPENSION_THREAT',
    category: 'SOCIAL_ENGINEERING',
    severity: 'HIGH',
    weight: 30,
    title: 'Threatens account suspension, KYC block, or freeze',
    explanation: 'Scammers create fear of account suspension or KYC expiry to pressure victims.',
    patterns: [
      /\b(account|wallet|kyc|pan|card|sim|upi)\b.{0,35}\b(suspended|blocked|frozen|deactivated|closed|expire|expired|locked)\b/i,
      /\b(avoid\s+suspension|prevent\s+blocking|reactivate\s+your\s+account|complete\s+kyc\s+immediately)\b/i,
    ],
  },
  {
    code: 'URGENT_PAYMENT_PRESSURE',
    category: 'SOCIAL_ENGINEERING',
    severity: 'MEDIUM',
    weight: 24,
    title: 'Creates urgent pressure to pay or transfer money',
    explanation: 'Artificial deadlines paired with payment requests are a hallmark of social-engineering scams.',
    patterns: [
      /\b(urgent|immediately|within\s+\d+\s*(?:min|mins|minutes|hour|hours)|act\s+now|last\s+warning|final\s+notice)\b.{0,45}\b(pay|transfer|send\s+money|deposit|upi|link|click|verify)\b/i,
      /\b(pay|transfer|send)\b.{0,30}\b(right\s+now|immediately|urgently|within\s+\d+\s*(?:min|minutes|hours))\b/i,
    ],
  },
  {
    code: 'LOTTERY_OR_PRIZE_SCAM',
    category: 'SCAM',
    severity: 'HIGH',
    weight: 35,
    title: 'Unsolicited lottery, cashback, or prize claim offer',
    explanation: 'Messages claiming you won a prize or refund requiring a click or fee are classic scams.',
    patterns: [
      /\b(congratulations|you\s+have\s+won|winner|lucky\s+draw|lottery|jackpot|unclaimed\s+prize)\b.{0,50}\b(claim|rs\.?|inr|₹|lakh|crore|click|fee|upi|transfer)\b/i,
      /\b(claim\s+your\s+(?:prize|reward|cashback|bonus|refund))\b/i,
    ],
  },
  {
    code: 'UNKNOWN_APP_INSTALL_REQUEST',
    category: 'MALWARE',
    severity: 'CRITICAL',
    weight: 45,
    title: 'Asks you to install an APK or remote-control app',
    explanation: 'Installing unknown APK files or remote screen-sharing apps (AnyDesk, TeamViewer, QuickSupport) can expose your bank accounts.',
    patterns: [
      /\b(install|download|open)\b.{0,35}\b(\.apk|apk\s*file|anydesk|teamviewer|quicksupport|rustdesk|screen\s*share)\b/i,
    ],
  },
  {
    code: 'SUSPICIOUS_PAYMENT_INSTRUCTION',
    category: 'PAYMENT_FRAUD',
    severity: 'HIGH',
    weight: 30,
    title: 'Deceptive payment instruction (pay or enter PIN to receive money)',
    explanation: 'You never need to enter a UPI PIN, scan a payment QR, or pay a fee to receive money.',
    patterns: [
      /\b(enter\s+(?:your\s+)?(?:upi\s*)?pin|scan\s+(?:this\s+)?qr|pay\s+(?:rs\.?|₹|inr)?\s*\d+)\b.{0,35}\b(to\s+receive|to\s+get\s+(?:refund|money|cashback|prize)|unlock\s+payment)\b/i,
      /\b(processing\s+fee|registration\s+fee|advance\s+fee|release\s+fee)\b.{0,35}\b(transfer|pay|upi|receive|prize|loan)\b/i,
    ],
  },
  {
    code: 'FAKE_CUSTOMER_SUPPORT',
    category: 'IMPERSONATION',
    severity: 'MEDIUM',
    weight: 25,
    title: 'Possible fake customer support or refund agent',
    explanation: 'Impersonators pose as helpline agents to collect OTPs, PINs, or remote access.',
    patterns: [
      /\b(customer\s*(?:care|support)|helpline|support\s*team|refund\s*department)\b.{0,45}\b(call\s+now|whatsapp|download|install|otp|pin|refund\s+link|remote)\b/i,
    ],
  },
];

async function analyzeMessageLocally(
  message: string,
  sourceChannel: ShieldSourceChannel = 'MANUAL_PASTE',
): Promise<ShieldAnalysisReport> {
  const cleaned = (message || '').trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  const urlMatches =
    cleaned.match(
      /\b(?:https?|upi|phonepe|tez|paytmmp|bhim):\/\/[^\s<>"'()]+|\bwww\.[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s<>"'()]*)?/gi,
    ) ?? [];
  const extractedUrls = Array.from(
    new Set(
      urlMatches.map((u) => {
        const stripped = u.replace(/[.,;:!?)\]}"']+$/, '');
        return stripped.toLowerCase().startsWith('www.') ? `https://${stripped}` : stripped;
      }),
    ),
  ).slice(0, 5);

  const indicators: ShieldIndicator[] = [];
  for (const rule of LOCAL_MESSAGE_RULES) {
    for (const pat of rule.patterns) {
      const m = cleaned.match(pat);
      if (m) {
        indicators.push({
          code: rule.code,
          category: rule.category,
          severity: rule.severity,
          weight: rule.weight,
          title: rule.title,
          explanation: rule.explanation,
          evidence: m[0].slice(0, 85),
        });
        break;
      }
    }
  }

  let primaryUrl: string | null = null;
  let primaryDomain: string | null = null;
  let firstPaymentLinkDetails: ShieldPaymentDeepLinkDetails | null = null;
  for (const u of extractedUrls) {
    if (/^(?:upi|phonepe|tez|paytmmp|bhim):\/\//i.test(u)) {
      const qrRes = await analyzeQrLocally(u);
      indicators.push(...qrRes.indicators);
      if (!primaryUrl) primaryUrl = u;
      if (!firstPaymentLinkDetails && qrRes.technical_details?.payment_link_details) {
        firstPaymentLinkDetails = qrRes.technical_details
          .payment_link_details as ShieldPaymentDeepLinkDetails;
      }
    } else {
      const urlRes = await analyzeUrlLocally(u, sourceChannel);
      if (!primaryUrl) {
        primaryUrl = urlRes.normalized_url ?? u;
        primaryDomain = urlRes.domain ?? null;
      }
      if (!firstPaymentLinkDetails && urlRes.technical_details?.payment_link_details) {
        firstPaymentLinkDetails = urlRes.technical_details
          .payment_link_details as ShieldPaymentDeepLinkDetails;
      }
      indicators.push(...urlRes.indicators);
    }
  }

  if (indicators.length >= 2) {
    indicators.push({
      code: 'MULTI_TACTIC_FRAUD_COMBINATION',
      category: 'SOCIAL_ENGINEERING',
      severity: 'HIGH',
      weight: 18,
      title: 'Multiple fraud tactics combined in one message',
      explanation: 'Combining threats, urgency, credential requests, or links strongly increases scam likelihood.',
      evidence: `${indicators.length} signals detected`,
    });
  }

  const insufficient = (cleaned.length < 6 || (words.length <= 2 && cleaned.length < 18)) && extractedUrls.length === 0 && indicators.length === 0;
  const { riskScore, classification } = scoreAndClassify(indicators, insufficient);
  const redacted = redactSensitivePreview(cleaned, 240);

  return {
    analysis_id: `shd_${generateRandomToken(8)}`,
    analysis_type: 'MESSAGE',
    source_channel: sourceChannel,
    classification,
    risk_score: riskScore,
    reasons:
      indicators.length > 0
        ? indicators.map((i) => `${i.title}: ${i.explanation}`)
        : insufficient
          ? ['Message is too brief or ambiguous to assess reliably.']
          : ['No multi-signal scam, OTP theft, or malicious link indicators were detected.'],
    indicators,
    recommended_action: buildRecommendedAction(classification, 'MESSAGE'),
    analyzed_at: new Date().toISOString(),
    classifier_mode: 'RULE_BASED_HEURISTIC',
    classifier_is_trained: false,
    score_disclaimer: SCORE_DISCLAIMER,
    normalized_url: primaryUrl,
    domain: primaryDomain,
    redacted_preview: redacted.text,
    input_hash_sha256: await sha256Hex(cleaned),
    technical_details: {
      source_channel: sourceChannel,
      extracted_urls_count: extractedUrls.length,
      redactions_applied: redacted.count,
      payment_link_details: firstPaymentLinkDetails,
    },
    execution_source: 'LOCAL_PREVIEW_HEURISTIC',
  };
}

async function analyzeQrLocally(
  rawPayload: string,
  sourceChannel: 'QR_SCAN' | 'QR_UPLOAD' | 'MANUAL_PASTE' = 'QR_SCAN',
): Promise<ShieldAnalysisReport> {
  const cleaned = (rawPayload || '').trim();
  const lower = cleaned.toLowerCase();
  const indicators: ShieldIndicator[] = [];
  let qrPayloadType = 'PLAIN_TEXT';
  let extractedUrl: string | null = null;
  let upiDetails: Record<string, string | null> | null = null;
  let decodedSummary = cleaned.slice(0, 140);

  if (!cleaned) {
    return {
      analysis_id: `shd_${generateRandomToken(8)}`,
      analysis_type: 'QR',
      source_channel: sourceChannel,
      classification: 'UNKNOWN',
      risk_score: 0,
      reasons: ['Empty QR payload.'],
      indicators: [],
      recommended_action: buildRecommendedAction('UNKNOWN', 'QR'),
      analyzed_at: new Date().toISOString(),
      classifier_mode: 'RULE_BASED_HEURISTIC',
      classifier_is_trained: false,
      score_disclaimer: SCORE_DISCLAIMER,
      redacted_preview: '',
      input_hash_sha256: await sha256Hex(''),
      technical_details: {
        qr_payload_type: 'SUSPICIOUS_OR_UNSUPPORTED',
        payment_initiated: false,
        requires_explicit_user_confirmation: true,
      },
      execution_source: 'LOCAL_PREVIEW_HEURISTIC',
    };
  }

  let paymentLinkDetails: ShieldPaymentDeepLinkDetails | null = null;
  const qrSchemeMatch = lower.match(/^([a-z][a-z0-9+.-]*):\/\//);
  const qrScheme = qrSchemeMatch?.[1] ?? '';

  if (PAYMENT_DEEP_LINK_SCHEMES.has(qrScheme)) {
    qrPayloadType = qrScheme === 'upi' ? 'UPI_PAYMENT_ADDRESS' : 'PAYMENT_URL';
    const inspected = parseAndInspectPaymentDeepLink(cleaned);
    paymentLinkDetails = inspected.details;
    indicators.push(...inspected.indicators);

    const pa = inspected.details?.payee_vpa ?? null;
    const pn = inspected.details?.payee_name ?? null;
    const am = inspected.details?.amount ?? null;
    const tn = inspected.details?.note ?? null;
    const urlParam = inspected.details?.redirect_urls[0] ?? null;

    upiDetails = {
      payee_vpa: pa,
      payee_name: pn,
      amount: am,
      currency: inspected.details?.currency ?? 'INR',
      note: tn,
    };
    decodedSummary = `${qrScheme.toUpperCase()} Payment Request to ${pn || 'Unnamed payee'} (${pa || 'missing VPA'})${am ? ` for ₹${am}` : ''}`;

    for (const rUrl of inspected.details?.redirect_urls ?? []) {
      if (/^https?:\/\//i.test(rUrl)) {
        if (!extractedUrl) extractedUrl = rUrl;
        const urlRes = await analyzeUrlLocally(rUrl, sourceChannel);
        indicators.push(...urlRes.indicators);
      }
    }
  } else if (/^([a-zA-Z][a-zA-Z0-9+.-]*):/.test(cleaned) && UNSAFE_SCHEMES.has(cleaned.split(':')[0].toLowerCase())) {
    const scheme = cleaned.split(':')[0].toLowerCase();
    qrPayloadType = 'SUSPICIOUS_OR_UNSUPPORTED';
    indicators.push({
      code: 'QR_UNSAFE_SCHEME',
      category: 'QR',
      severity: 'CRITICAL',
      weight: 85,
      title: `Dangerous QR payload scheme (${scheme}:)`,
      explanation: 'This QR payload uses a non-web execution or local-resource URI blocked by VoicePay Shield.',
      evidence: scheme,
    });
  } else if (/^https?:\/\//i.test(cleaned) || /^www\./i.test(cleaned) || (!cleaned.includes(' ') && cleaned.includes('.'))) {
    const urlRes = await analyzeUrlLocally(cleaned, sourceChannel);
    extractedUrl = urlRes.normalized_url ?? cleaned;
    qrPayloadType = /(pay|upi|checkout|invoice|payment|razorpay|voicepay|paypal)/i.test(extractedUrl)
      ? 'PAYMENT_URL'
      : 'NORMAL_URL';
    decodedSummary = `${qrPayloadType === 'PAYMENT_URL' ? 'Payment URL' : 'Web URL'}: ${urlRes.domain || extractedUrl.slice(0, 80)}`;
    indicators.push(...urlRes.indicators);
    paymentLinkDetails =
      (urlRes.technical_details?.payment_link_details as ShieldPaymentDeepLinkDetails | null) ?? null;
  } else {
    const msgRes = await analyzeMessageLocally(cleaned, sourceChannel);
    indicators.push(...msgRes.indicators);
    decodedSummary = `Plain text QR (${cleaned.length} chars)`;
  }

  const { riskScore, classification } = scoreAndClassify(indicators, false);
  if (paymentLinkDetails) {
    paymentLinkDetails = {
      ...paymentLinkDetails,
      caution_banner:
        classification === 'SUSPICIOUS' || classification === 'DANGEROUS' || indicators.length > 0
          ? CAUTION_PAYMENT_BANNER
          : null,
    };
  }
  return {
    analysis_id: `shd_${generateRandomToken(8)}`,
    analysis_type: 'QR',
    source_channel: sourceChannel,
    classification,
    risk_score: riskScore,
    reasons:
      indicators.length > 0
        ? indicators.map((i) => `${i.title}: ${i.explanation}`)
        : ['No suspicious QR or embedded URL indicators were detected. Review details before any action.'],
    indicators,
    recommended_action: buildRecommendedAction(classification, 'QR'),
    analyzed_at: new Date().toISOString(),
    classifier_mode: 'RULE_BASED_HEURISTIC',
    classifier_is_trained: false,
    score_disclaimer: SCORE_DISCLAIMER,
    normalized_url: extractedUrl,
    domain: extractedUrl ? (() => { try { return new URL(extractedUrl).hostname; } catch { return null; } })() : null,
    redacted_preview: redactSensitivePreview(decodedSummary, 220).text,
    input_hash_sha256: await sha256Hex(cleaned),
    technical_details: {
      qr_payload_type: qrPayloadType,
      decoded_summary: decodedSummary,
      extracted_url: extractedUrl,
      upi_details: upiDetails,
      payment_link_details: paymentLinkDetails,
      payment_initiated: false,
      requires_explicit_user_confirmation: true,
    },
    execution_source: 'LOCAL_PREVIEW_HEURISTIC',
  };
}

function loadLocalSettings(userId: string): ShieldSettings {
  try {
    const raw = localStorage.getItem(`${SHIELD_SETTINGS_KEY_PREFIX}${userId}`);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveLocalSettings(userId: string, next: ShieldSettings): ShieldSettings {
  const stamped = { ...next, updated_at: new Date().toISOString() };
  try {
    localStorage.setItem(`${SHIELD_SETTINGS_KEY_PREFIX}${userId}`, JSON.stringify(stamped));
  } catch {
    // Ignore storage quota issues
  }
  return stamped;
}

function loadLocalReports(userId: string): ShieldAnalysisReport[] {
  try {
    const raw = localStorage.getItem(`${SHIELD_REPORTS_KEY_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalReport(userId: string, report: ShieldAnalysisReport): void {
  const cfg = loadLocalSettings(userId);
  if (!cfg.store_analysis_history) return;
  const existing = loadLocalReports(userId);
  const updated = [report, ...existing.filter((r) => r.analysis_id !== report.analysis_id)].slice(0, 50);
  try {
    localStorage.setItem(`${SHIELD_REPORTS_KEY_PREFIX}${userId}`, JSON.stringify(updated));
  } catch {
    // Ignore storage quota issues
  }
}

function shouldFallbackToLocal(err: unknown): boolean {
  return (
    err instanceof ApiClientError &&
    (err.isNetworkUnavailable || err.kind === 'NOT_CONFIGURED' || err.status === 401)
  );
}

export const shieldService = {
  async analyzeUrl(
    userId: string,
    url: string,
    sourceChannel: ShieldSourceChannel = 'MANUAL_PASTE',
  ): Promise<ShieldAnalysisReport> {
    if (isBackendApiConfigured()) {
      try {
        const res = await voicepayBackendApi.analyzeShieldUrl({
          url,
          source_channel: sourceChannel,
        });
        return { ...res, execution_source: 'PYTHON_FASTAPI_BACKEND' };
      } catch (err) {
        if (!shouldFallbackToLocal(err)) throw err;
      }
    }
    const local = await analyzeUrlLocally(url, sourceChannel);
    saveLocalReport(userId, local);
    return local;
  },

  async analyzeMessage(
    userId: string,
    message: string,
    sourceChannel: ShieldSourceChannel = 'MANUAL_PASTE',
  ): Promise<ShieldAnalysisReport> {
    if (isBackendApiConfigured()) {
      try {
        const res = await voicepayBackendApi.analyzeShieldMessage({
          message,
          source_channel: sourceChannel,
        });
        return { ...res, execution_source: 'PYTHON_FASTAPI_BACKEND' };
      } catch (err) {
        if (!shouldFallbackToLocal(err)) throw err;
      }
    }
    const local = await analyzeMessageLocally(message, sourceChannel);
    saveLocalReport(userId, local);
    return local;
  },

  async analyzeQr(
    userId: string,
    qrPayload: string,
    sourceChannel: 'QR_SCAN' | 'QR_UPLOAD' | 'MANUAL_PASTE' = 'QR_SCAN',
  ): Promise<ShieldAnalysisReport> {
    if (isBackendApiConfigured()) {
      try {
        const res = await voicepayBackendApi.analyzeShieldQr({
          qr_payload: qrPayload,
          source_channel: sourceChannel,
        });
        return { ...res, execution_source: 'PYTHON_FASTAPI_BACKEND' };
      } catch (err) {
        if (!shouldFallbackToLocal(err)) throw err;
      }
    }
    const local = await analyzeQrLocally(qrPayload, sourceChannel);
    saveLocalReport(userId, local);
    return local;
  },

  async evaluatePaymentGuard(
    userId: string,
    params: {
      recipientName: string;
      paymentDestination: string;
      amountInr: number;
      note?: string;
      paymentUrl?: string;
      sourceMessage?: string;
    },
  ): Promise<ShieldPaymentGuardResult> {
    if (isBackendApiConfigured()) {
      try {
        const res = await voicepayBackendApi.evaluateShieldPaymentGuard({
          recipient_name: params.recipientName,
          payment_destination: params.paymentDestination,
          amount_inr: params.amountInr,
          note: params.note ?? '',
          payment_url: params.paymentUrl || undefined,
          source_message: params.sourceMessage || undefined,
        });
        return {
          ...res,
          analysis: { ...res.analysis, execution_source: 'PYTHON_FASTAPI_BACKEND' },
        };
      } catch (err) {
        if (!shouldFallbackToLocal(err)) throw err;
      }
    }

    const cfg = loadLocalSettings(userId);
    const indicators: ShieldIndicator[] = [];
    let urlResult: ShieldAnalysisReport | null = null;

    if (params.paymentUrl?.trim()) {
      urlResult = await analyzeUrlLocally(params.paymentUrl.trim(), 'PAYMENT_REQUEST');
      indicators.push(...urlResult.indicators);
    }
    if (params.sourceMessage?.trim()) {
      const msgRes = await analyzeMessageLocally(params.sourceMessage.trim(), 'PAYMENT_REQUEST');
      indicators.push(...msgRes.indicators);
    }
    if (params.note?.trim()) {
      const noteRes = await analyzeMessageLocally(params.note.trim(), 'PAYMENT_REQUEST');
      indicators.push(...noteRes.indicators);
    }
    if (/^(https?|upi):\/\//i.test(params.paymentDestination.trim())) {
      const destRes = await analyzeQrLocally(params.paymentDestination.trim(), 'MANUAL_PASTE');
      indicators.push(...destRes.indicators);
    }
    const recLower = params.recipientName.trim().toLowerCase();
    if (
      ['kyc helpline', 'lottery claim', 'prize desk', 'refund agent', 'rbi officer'].some((term) =>
        recLower.includes(term),
      )
    ) {
      indicators.push({
        code: 'SUSPICIOUS_RECIPIENT_IMPERSONATION',
        category: 'IMPERSONATION',
        severity: 'HIGH',
        weight: 40,
        title: 'Recipient name resembles an impersonation scam',
        explanation: 'Official banks, RBI, and support desks never collect transfers via personal wallets.',
        evidence: params.recipientName.slice(0, 60),
      });
    }

    const insufficient = !params.recipientName.trim() && !params.paymentDestination.trim() && !params.paymentUrl?.trim();
    const { riskScore, classification } = scoreAndClassify(indicators, insufficient);

    let policyAction: ShieldPolicyAction = 'ALLOW';
    if (!cfg.shield_enabled || !cfg.payment_guard_enabled) {
      policyAction = 'ALLOW';
    } else if (classification === 'DANGEROUS') {
      policyAction = cfg.block_dangerous_payments ? 'BLOCK' : 'WARN_AND_CONFIRM';
    } else if (classification === 'SUSPICIOUS') {
      policyAction = cfg.warn_on_suspicious_payments ? 'WARN_AND_CONFIRM' : 'ALLOW';
    } else if (classification === 'UNKNOWN') {
      policyAction = cfg.allow_unknown_with_caution ? 'CAUTION_ALLOW' : 'BLOCK';
    }

    const analysis: ShieldAnalysisReport = {
      analysis_id: `shd_${generateRandomToken(8)}`,
      analysis_type: 'PAYMENT_GUARD',
      source_channel: 'PAYMENT_REQUEST',
      classification,
      risk_score: riskScore,
      reasons:
        indicators.length > 0
          ? indicators.map((i) => `${i.title}: ${i.explanation}`)
          : insufficient
            ? ['Verification is incomplete due to missing payment destination details.']
            : ['No significant warning indicators detected for this recipient or payment details.'],
      indicators,
      recommended_action: buildRecommendedAction(classification, 'PAYMENT_GUARD'),
      analyzed_at: new Date().toISOString(),
      classifier_mode: 'RULE_BASED_HEURISTIC',
      classifier_is_trained: false,
      score_disclaimer: SCORE_DISCLAIMER,
      normalized_url: urlResult?.normalized_url ?? null,
      domain: urlResult?.domain ?? null,
      redacted_preview: redactSensitivePreview(
        `Payment to ${params.recipientName || 'unknown'} (₹${params.amountInr.toFixed(2)})`,
        180,
      ).text,
      input_hash_sha256: await sha256Hex(`${params.recipientName}|${params.paymentDestination}|${params.amountInr}`),
      technical_details: {
        amount_inr: params.amountInr,
        has_payment_url: Boolean(params.paymentUrl?.trim()),
        has_source_message: Boolean(params.sourceMessage?.trim()),
      },
      execution_source: 'LOCAL_PREVIEW_HEURISTIC',
    };

    return {
      policy_action: policyAction,
      blocked: policyAction === 'BLOCK',
      requires_additional_confirmation:
        policyAction === 'WARN_AND_CONFIRM' || policyAction === 'CAUTION_ALLOW',
      analysis,
    };
  },

  async listReports(userId: string): Promise<ShieldAnalysisReport[]> {
    if (isBackendApiConfigured()) {
      try {
        const res = await voicepayBackendApi.listShieldReports({ limit: 50 });
        return res.reports.map((r) => ({ ...r, execution_source: 'PYTHON_FASTAPI_BACKEND' }));
      } catch (err) {
        if (!shouldFallbackToLocal(err)) throw err;
      }
    }
    return loadLocalReports(userId);
  },

  async clearReports(userId: string): Promise<number> {
    if (isBackendApiConfigured()) {
      try {
        const res = await voicepayBackendApi.clearShieldReports();
        return res.deleted_count;
      } catch (err) {
        if (!shouldFallbackToLocal(err)) throw err;
      }
    }
    const count = loadLocalReports(userId).length;
    try {
      localStorage.removeItem(`${SHIELD_REPORTS_KEY_PREFIX}${userId}`);
    } catch {
      // ignore
    }
    return count;
  },

  async submitFeedback(
    userId: string,
    reportId: string,
    feedbackType: ShieldFeedbackType,
    note?: string,
  ): Promise<ShieldFeedbackResponse> {
    if (isBackendApiConfigured()) {
      try {
        return await voicepayBackendApi.submitShieldFeedback({
          report_id: reportId,
          feedback_type: feedbackType,
          note,
        });
      } catch (err) {
        if (!shouldFallbackToLocal(err)) throw err;
      }
    }

    const reports = loadLocalReports(userId);
    const updated = reports.map((r) =>
      r.analysis_id === reportId && (feedbackType === 'REPORT_SUSPICIOUS' || feedbackType === 'CONFIRMED_SCAM')
        ? { ...r, user_reported_suspicious: true }
        : r,
    );
    try {
      localStorage.setItem(`${SHIELD_REPORTS_KEY_PREFIX}${userId}`, JSON.stringify(updated));
      const prevCount = Number(localStorage.getItem(`${SHIELD_FEEDBACK_COUNT_KEY_PREFIX}${userId}`) || '0');
      localStorage.setItem(`${SHIELD_FEEDBACK_COUNT_KEY_PREFIX}${userId}`, String(prevCount + 1));
    } catch {
      // ignore
    }
    return {
      ok: true,
      feedback_id: `fb_${generateRandomToken(6)}`,
      report_id: reportId,
      feedback_type: feedbackType,
      message: 'Your redacted feedback was saved for Shield review.',
    };
  },

  async getSettings(userId: string): Promise<ShieldSettings> {
    if (isBackendApiConfigured()) {
      try {
        return await voicepayBackendApi.getShieldSettings();
      } catch (err) {
        if (!shouldFallbackToLocal(err)) throw err;
      }
    }
    return loadLocalSettings(userId);
  },

  async updateSettings(userId: string, updates: Partial<ShieldSettings>): Promise<ShieldSettings> {
    if (isBackendApiConfigured()) {
      try {
        return await voicepayBackendApi.updateShieldSettings(updates);
      } catch (err) {
        if (!shouldFallbackToLocal(err)) throw err;
      }
    }
    const merged = { ...loadLocalSettings(userId), ...updates };
    return saveLocalSettings(userId, merged);
  },

  async getSecuritySummary(userId: string): Promise<ShieldSecuritySummary> {
    if (isBackendApiConfigured()) {
      try {
        const res = await voicepayBackendApi.getShieldSecuritySummary();
        return { ...res, execution_source: 'PYTHON_FASTAPI_BACKEND' };
      } catch (err) {
        if (!shouldFallbackToLocal(err)) throw err;
      }
    }

    const cfg = loadLocalSettings(userId);
    const reports = loadLocalReports(userId);
    const fbCount = Number(localStorage.getItem(`${SHIELD_FEEDBACK_COUNT_KEY_PREFIX}${userId}`) || '0');
    return {
      shield_enabled: cfg.shield_enabled,
      payment_guard_enabled: cfg.payment_guard_enabled,
      total_scans: reports.length,
      safe_count: reports.filter((r) => r.classification === 'SAFE').length,
      suspicious_count: reports.filter((r) => r.classification === 'SUSPICIOUS').length,
      dangerous_count: reports.filter((r) => r.classification === 'DANGEROUS').length,
      unknown_count: reports.filter((r) => r.classification === 'UNKNOWN').length,
      url_scans: reports.filter((r) => r.analysis_type === 'URL').length,
      message_scans: reports.filter((r) => r.analysis_type === 'MESSAGE').length,
      qr_scans: reports.filter((r) => r.analysis_type === 'QR').length,
      payment_guard_checks: reports.filter((r) => r.analysis_type === 'PAYMENT_GUARD').length,
      feedback_submitted: fbCount,
      classifier_status: {
        model_version: 'shield-rules-v1.0-untrained',
        model_family: 'RULE_BASED_HEURISTIC',
        is_trained: false,
        honesty_notice:
          'Running in deterministic rule-based & lexical heuristic mode. No verified external ML training dataset has been loaded yet; no accuracy claims are fabricated.',
      },
      privacy_notice: PRIVACY_NOTICE,
      execution_source: 'LOCAL_PREVIEW_HEURISTIC',
    };
  },
};
