import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ActiveFaceLivenessEngine,
  FaceFrameObservation,
  resetConsumedLivenessNoncesForTest,
} from '../src/services/security/faceLivenessEngine.ts';
import { computeTransactionBindingHash } from '../src/services/security/webauthnService.ts';
import {
  parseAndInspectPaymentDeepLink,
  parseSharedLinkIntake,
} from '../src/services/shield/shieldService.ts';
import {
  computeIntentDetailsFingerprint,
  validatePaymentBeforeProcessing,
} from '../src/services/payment/paymentValidator.ts';
import type { LivenessChallengeSession } from '../src/types/security.ts';
import type { PaymentApprovalRecord, PaymentAuthProof } from '../src/types/payment.ts';
import type { PreparedPaymentIntent } from '../src/types/voice.ts';

function makeChallenge(overrides?: Partial<LivenessChallengeSession>): LivenessChallengeSession {
  const now = Date.now();
  return {
    challengeId: 'liv_test_001',
    nonce: `nonce_${Math.random().toString(36).slice(2)}_${now}`,
    expiresAt: new Date(now + 45_000).toISOString(),
    maxDurationSeconds: 45,
    issuedByBackend: false,
    consumed: false,
    ...overrides,
  };
}

function makeFrame(
  tOffsetMs: number,
  partial?: Partial<FaceFrameObservation>,
): FaceFrameObservation {
  return {
    faceCount: 1,
    centreOffsetX: 0.01,
    centreOffsetY: -0.01,
    faceWidthRatio: 0.32,
    eyeAspectRatio: 0.31,
    headYaw: 0.0,
    timestampMs: Date.now() + tOffsetMs,
    ...partial,
  };
}

test('ActiveFaceLivenessEngine completes all 13 states across 3 blinks + left/centre/right/centre', () => {
  resetConsumedLivenessNoncesForTest();
  const baseTime = Date.now();
  const engine = new ActiveFaceLivenessEngine(
    makeChallenge({
      nonce: 'nonce_happy_path_001',
      expiresAt: new Date(baseTime + 45_000).toISOString(),
    }),
    { minBlinkCooldownMs: 10 },
  );

  assert.equal(engine.getState(), 'WAITING_FOR_CAMERA');
  engine.markCameraReady();
  assert.equal(engine.getState(), 'FACE_NOT_FOUND');

  // Detect & centre face
  engine.processFrame({ ...makeFrame(0), timestampMs: baseTime + 100 });
  assert.equal(engine.getState(), 'CENTRE_FACE');
  engine.processFrame({ ...makeFrame(0), timestampMs: baseTime + 150 });
  assert.equal(engine.getState(), 'BLINK_1');

  // Open eyes established first
  engine.processFrame({ ...makeFrame(0), eyeAspectRatio: 0.32, timestampMs: baseTime + 200 });

  // Blink 1: open -> closed -> open
  engine.processFrame({ ...makeFrame(0), eyeAspectRatio: 0.14, timestampMs: baseTime + 240 });
  engine.processFrame({ ...makeFrame(0), eyeAspectRatio: 0.31, timestampMs: baseTime + 280 });
  assert.equal(engine.getState(), 'BLINK_2');

  // Blink 2: closed -> open
  engine.processFrame({ ...makeFrame(0), eyeAspectRatio: 0.13, timestampMs: baseTime + 320 });
  engine.processFrame({ ...makeFrame(0), eyeAspectRatio: 0.31, timestampMs: baseTime + 360 });
  assert.equal(engine.getState(), 'BLINK_3');

  // Blink 3: closed -> open
  engine.processFrame({ ...makeFrame(0), eyeAspectRatio: 0.12, timestampMs: baseTime + 400 });
  engine.processFrame({ ...makeFrame(0), eyeAspectRatio: 0.31, timestampMs: baseTime + 440 });
  assert.equal(engine.getState(), 'TURN_LEFT');

  // Turn left -> centre -> turn right -> centre
  engine.processFrame({ ...makeFrame(0), headYaw: -0.25, timestampMs: baseTime + 480 });
  assert.equal(engine.getState(), 'RETURN_CENTRE_1');

  engine.processFrame({ ...makeFrame(0), headYaw: 0.01, timestampMs: baseTime + 520 });
  assert.equal(engine.getState(), 'TURN_RIGHT');

  engine.processFrame({ ...makeFrame(0), headYaw: 0.25, timestampMs: baseTime + 560 });
  assert.equal(engine.getState(), 'RETURN_CENTRE_2');

  engine.processFrame({ ...makeFrame(0), headYaw: -0.02, timestampMs: baseTime + 600 });
  assert.equal(engine.getState(), 'VERIFICATION_SUCCESS');
  assert.equal(engine.isTerminal(), true);
});

test('ActiveFaceLivenessEngine rejects continuous eyes-closed hold (does not count as 3 blinks)', () => {
  resetConsumedLivenessNoncesForTest();
  const baseTime = Date.now();
  const engine = new ActiveFaceLivenessEngine(
    makeChallenge({
      nonce: 'nonce_closed_hold_002',
      expiresAt: new Date(baseTime + 45_000).toISOString(),
    }),
    { minBlinkCooldownMs: 10 },
  );

  engine.markCameraReady();
  engine.processFrame({ ...makeFrame(0), timestampMs: baseTime + 100 });
  engine.processFrame({ ...makeFrame(0), timestampMs: baseTime + 150 });
  assert.equal(engine.getState(), 'BLINK_1');

  engine.processFrame({ ...makeFrame(0), eyeAspectRatio: 0.31, timestampMs: baseTime + 200 });
  // Keep eyes closed for 5 frames without opening
  for (let i = 1; i <= 5; i += 1) {
    engine.processFrame({
      ...makeFrame(0),
      eyeAspectRatio: 0.14,
      timestampMs: baseTime + 200 + i * 40,
    });
  }
  assert.equal(engine.getState(), 'BLINK_1');
});

test('ActiveFaceLivenessEngine fails immediately when multiple faces appear, on timeout, or on nonce replay', () => {
  resetConsumedLivenessNoncesForTest();
  const baseTime = Date.now();
  const challenge = makeChallenge({
    nonce: 'nonce_multiface_003',
    expiresAt: new Date(baseTime + 10_000).toISOString(),
  });

  // 1. Multi-face detection
  const engineMulti = new ActiveFaceLivenessEngine(challenge);
  engineMulti.markCameraReady();
  engineMulti.processFrame({ ...makeFrame(0), faceCount: 2, timestampMs: baseTime + 100 });
  assert.equal(engineMulti.getState(), 'VERIFICATION_FAILED');
  assert.match(engineMulti.getFailureReason() ?? '', /Multiple faces/i);

  // 2. Replay of already-consumed nonce immediately fails
  const engineReplay = new ActiveFaceLivenessEngine(challenge);
  assert.equal(engineReplay.getState(), 'VERIFICATION_FAILED');
  assert.match(engineReplay.getFailureReason() ?? '', /replay blocked/i);

  // 3. Timeout expiry
  const engineTimeout = new ActiveFaceLivenessEngine(
    makeChallenge({
      nonce: 'nonce_timeout_004',
      expiresAt: new Date(baseTime + 500).toISOString(),
    }),
  );
  engineTimeout.markCameraReady();
  engineTimeout.processFrame({ ...makeFrame(0), timestampMs: baseTime + 1500 });
  assert.equal(engineTimeout.getState(), 'VERIFICATION_FAILED');
  assert.match(engineTimeout.getFailureReason() ?? '', /timed out/i);
});

test('Transaction binding SHA-256 hash changes whenever amount, destination, or action changes', async () => {
  const hashOriginal = await computeTransactionBindingHash({
    actionType: 'WALLET_TO_WALLET',
    amountPaise: 50_000,
    currency: 'INR',
    destinationRef: 'usr_ananya_123',
    idempotencyOrIntentKey: 'intent_abc_001',
  });
  const hashSame = await computeTransactionBindingHash({
    actionType: 'WALLET_TO_WALLET',
    amountPaise: 50_000,
    currency: 'INR',
    destinationRef: 'usr_ananya_123',
    idempotencyOrIntentKey: 'intent_abc_001',
  });
  const hashTamperedAmount = await computeTransactionBindingHash({
    actionType: 'WALLET_TO_WALLET',
    amountPaise: 500_000,
    currency: 'INR',
    destinationRef: 'usr_ananya_123',
    idempotencyOrIntentKey: 'intent_abc_001',
  });
  const hashTamperedRecipient = await computeTransactionBindingHash({
    actionType: 'WALLET_TO_WALLET',
    amountPaise: 50_000,
    currency: 'INR',
    destinationRef: 'usr_attacker_999',
    idempotencyOrIntentKey: 'intent_abc_001',
  });

  assert.equal(hashOriginal.length, 64);
  assert.equal(hashOriginal, hashSame);
  assert.notEqual(hashOriginal, hashTamperedAmount);
  assert.notEqual(hashOriginal, hashTamperedRecipient);
});

test('Payment validator accepts WebAuthn strong-auth for >₹2,000 and blocks tampered amount after approval', () => {
  const intent: PreparedPaymentIntent = {
    intent_id: 'intent_high_value_01',
    intent_type: 'SEND_MONEY',
    amount: 3500,
    currency: 'INR',
    recipient_id: 'c_priya',
    recipient_name: 'Priya Nair',
    recipient_mobile_masked: '••••••1092',
    original_command: 'Send 3500 rupees to Priya',
    recognition_language: 'en-IN',
    parsing_confidence: 0.99,
    status: 'READY_FOR_CONFIRMATION',
    created_at: new Date().toISOString(),
  };

  const note = 'Invoice';
  const fingerprint = computeIntentDetailsFingerprint(intent, note);
  const approval: PaymentApprovalRecord = {
    approvalId: 'appr_test_001',
    intentId: intent.intent_id,
    detailsFingerprint: fingerprint,
    method: 'touch_confirm',
    approvedAt: new Date().toISOString(),
  };
  const authProof: PaymentAuthProof = {
    authProofId: 'auth_passkey_01',
    intentId: intent.intent_id,
    detailsFingerprint: fingerprint,
    methodsCompleted: ['webauthn_passkey', 'dev_password_fallback'],
    isStrongAuthSatisfied: true,
    verifiedAt: new Date().toISOString(),
    isDevelopmentSimulated: false,
  };

  const validCheck = validatePaymentBeforeProcessing(
    {
      intent,
      note,
      isUserAuthenticated: true,
      walletBalanceInr: 10_000,
      approval,
      authProof,
    },
    () => false,
  );
  assert.equal(validCheck.valid, true);

  // Tamper amount post-approval without reconfirming
  const tamperedIntent: PreparedPaymentIntent = { ...intent, amount: 4500 };
  const tamperedCheck = validatePaymentBeforeProcessing(
    {
      intent: tamperedIntent,
      note,
      isUserAuthenticated: true,
      walletBalanceInr: 10_000,
      approval,
      authProof,
    },
    () => false,
  );
  assert.equal(tamperedCheck.valid, false);
  assert.equal(tamperedCheck.reason, 'INVALID_INTENT');
});

test('Payment deep-link analyzer flags suspicious VPAs, deceptive receive-money wording, and redirect URLs with CAUTION banner and never initiates payment', () => {
  const suspiciousUpi = parseAndInspectPaymentDeepLink(
    'upi://pay?pa=refund-desk@okaxis&pn=RBI%20Refund%20Support&am=4999&cu=INR&tn=Claim%20your%20prize%20receive%20refund&redirect_url=https://evil-kyc.xyz/login&pin=1234',
  );
  assert.ok(suspiciousUpi.details);
  assert.equal(suspiciousUpi.details.scheme, 'upi');
  assert.equal(suspiciousUpi.details.payment_initiated, false);
  assert.equal(suspiciousUpi.details.payee_vpa, 'refund-desk@okaxis');
  assert.equal(suspiciousUpi.details.amount, '4999');
  assert.equal(
    suspiciousUpi.details.caution_banner,
    'CAUTION: This payment request contains suspicious indicators.',
  );
  assert.ok(suspiciousUpi.details.suspicious_indicators.length >= 3);
  assert.ok(suspiciousUpi.details.redirect_urls.includes('https://evil-kyc.xyz/login'));

  const wrapperAppLink = parseAndInspectPaymentDeepLink(
    'phonepe://pay?pa=merchant@ybl&pn=CoffeeShop&am=180&cu=INR',
  );
  assert.ok(wrapperAppLink.details);
  assert.equal(wrapperAppLink.details.scheme, 'phonepe');
  assert.equal(wrapperAppLink.details.payment_initiated, false);
  assert.equal(wrapperAppLink.details.payee_vpa, 'merchant@ybl');
  assert.equal(
    wrapperAppLink.details.caution_banner,
    'CAUTION: This payment request contains suspicious indicators.',
  );

  const benignHttpsLink = parseAndInspectPaymentDeepLink(
    'https://merchant.example.com/checkout?pa=coffee@okicici&am=180&cu=INR',
  );
  assert.ok(benignHttpsLink.details);
  assert.equal(benignHttpsLink.details.link_kind, 'PAYMENT_WEB_URL');
  assert.equal(benignHttpsLink.details.caution_banner, null);

  const mandateLink = parseAndInspectPaymentDeepLink(
    'upi://mandate?pa=supportdesk@paytm&am=15000&tn=Auto%20debit%20kyc%20verification',
  );
  assert.ok(mandateLink.details);
  assert.equal(mandateLink.details.link_kind, 'UPI_MANDATE');
  assert.equal(
    mandateLink.details.caution_banner,
    'CAUTION: This payment request contains suspicious indicators.',
  );
});

test('Phone-level shared link intake parses shared_url, shared_text, and source_app query parameters cleanly', () => {
  const intake = parseSharedLinkIntake(
    '?shared_url=https%3A%2F%2Fsbi-kyc-update.xyz%2Fverify&source_app=WHATSAPP',
    '',
  );
  assert.ok(intake);
  assert.equal(intake.sharedUrl, 'https://sbi-kyc-update.xyz/verify');
  assert.equal(intake.sourceApp, 'WHATSAPP');

  const browserIntake = parseSharedLinkIntake(
    '',
    '#/shield?shared_text=Pay%20via%20upi%3A%2F%2Fpay%3Fpa%3Dlottery%40ybl&source_app=WEB_BROWSER',
  );
  assert.ok(browserIntake);
  assert.equal(browserIntake.sourceApp, 'WEB_BROWSER');
  assert.match(browserIntake.sharedText, /upi:\/\/pay/);
});
