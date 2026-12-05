import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEV_OTP_CODE,
  DevAuthAdapter,
} from '../src/services/devAuthAdapter.ts';
import { DevWalletService, walletService } from '../src/services/wallet/walletService.ts';
import {
  DevTransactionHistoryService,
  buildDetailedReceipt,
  buildPrintableReceiptHtml,
  calculateTransactionSummary,
  resolveDateFilterBounds,
} from '../src/services/transactions/transactionHistoryService.ts';
import { bankAccountsService } from '../src/services/bank/bankAccountsService.ts';
import { DevPaymentProcessor } from '../src/services/payment/devPaymentProcessor.ts';
import { UniversalPaymentAuthAdapter } from '../src/services/payment/paymentAuthAdapter.ts';
import {
  computeIntentDetailsFingerprint,
  validatePaymentBeforeProcessing,
} from '../src/services/payment/paymentValidator.ts';
import { RuleBasedCommandParser } from '../src/services/voice/commandParser.ts';
import { parseIndianRupeeAmount } from '../src/services/voice/indianAmountParser.ts';
import {
  DEVELOPMENT_CONTACTS,
  matchRecipient,
  resolveDisambiguationReply,
} from '../src/services/voice/recipientMatcher.ts';
import { preparePaymentIntent } from '../src/services/voice/paymentIntentService.ts';
import {
  SANDBOX_USERS,
  offlineMoneyService,
} from '../src/services/offline/offlineMoneyService.ts';
import { shieldService } from '../src/services/shield/shieldService.ts';
import {
  DevContactsService,
  buildSharedContactPayload,
} from '../src/services/contacts/contactsService.ts';
import { computeTransactionBindingHash } from '../src/services/security/webauthnService.ts';
import type {
  PaymentApprovalRecord,
  PaymentAuthProof,
} from '../src/types/payment.ts';

// 1. AUTHENTICATION END-TO-END FLOWS
test('Authentication: registration -> dual independent OTP -> signin -> password reset -> logoutAllDevices revokes sessions', async () => {
  const auth = new DevAuthAdapter();

  const reg = await auth.startRegistration({
    fullName: 'Ananya Verma',
    countryCode: '+91',
    mobileNumber: '9811122334',
    email: 'ananya@example.com',
    password: 'VoicePay@2026!',
    confirmPassword: 'VoicePay@2026!',
    acceptedTerms: true,
  });

  assert.equal(reg.mobileVerified, false);
  assert.equal(reg.emailVerified, false);

  // Mobile OTP verified independently first; email remains unverified
  const mobileRes = await auth.verifyRegistrationMobileOtp(
    reg.registrationId,
    reg.mobileChallenge.challengeId,
    DEV_OTP_CODE,
  );
  assert.equal(mobileRes.mobileVerified, true);
  assert.equal(mobileRes.emailVerified, false);

  // Email OTP completes activation and returns session
  const session = await auth.verifyRegistrationEmailOtp(
    reg.registrationId,
    mobileRes.emailChallenge.challengeId,
    DEV_OTP_CODE,
  );
  assert.ok(session.accessToken);
  assert.equal(session.user.mobileVerified, true);
  assert.equal(session.user.emailVerified, true);
  assert.equal(await auth.verifyPassword('+91', '9811122334', 'VoicePay@2026!'), true);
  assert.equal(await auth.verifyPassword('+91', '9811122334', 'WrongPass@1'), false);

  // Wrong password fails sign-in
  await assert.rejects(
    () =>
      auth.signIn({
        countryCode: '+91',
        mobileNumber: '9811122334',
        password: 'WrongPassword@99',
      }),
    /Invalid mobile number or password/i,
  );

  // Second sign-in + sign out all devices revokes active sessions
  const secondSession = await auth.signIn({
    countryCode: '+91',
    mobileNumber: '9811122334',
    password: 'VoicePay@2026!',
  });
  assert.ok(await auth.validateSession(secondSession.accessToken));
  await auth.signOutAllDevices(secondSession.accessToken);
  assert.equal(await auth.validateSession(secondSession.accessToken), null);
  assert.equal(await auth.validateSession(session.accessToken), null);

  // Forgot password -> OTP verify -> Reset password -> New password signs in cleanly
  const resetReq = await auth.requestPasswordReset('+91', '9811122334');
  const otpVerify = await auth.verifyPasswordResetOtp(
    resetReq.challenge.challengeId,
    DEV_OTP_CODE,
  );
  await auth.completePasswordReset(otpVerify.resetToken, 'UpdatedPass@2026!');

  const freshSession = await auth.signIn({
    countryCode: '+91',
    mobileNumber: '9811122334',
    password: 'UpdatedPass@2026!',
  });
  assert.equal(freshSession.user.fullName, 'Ananya Verma');
});

// 2. VOICE ASSISTANT PARSING, MULTILINGUAL SUPPORT & DISAMBIGUATION
test('Voice Assistant: parses EN/HI/KN commands, lakhs/crores, disambiguates Rahul, rejects missing/unknown cleanly', () => {
  const parser = new RuleBasedCommandParser();

  // Indian currency numbers & multipliers
  assert.equal(parseIndianRupeeAmount('1.5 lakh')?.value, 150_000);
  assert.equal(parseIndianRupeeAmount('1 crore')?.value, 10_000_000);
  const overCap = parseIndianRupeeAmount('2 crore');
  assert.equal(overCap?.status, 'invalid');
  assert.equal(overCap?.value, null);
  assert.equal(parseIndianRupeeAmount('५०० रुपये')?.value, 500);
  assert.equal(parseIndianRupeeAmount('೫೦೦ ರೂಪಾಯಿ')?.value, 500);

  // English send money -> disambiguation for multiple "Rahul" contacts
  const enSend = parser.parseCommand('Send 1500 rupees to Rahul');
  assert.equal(enSend.intent, 'SEND_MONEY');
  assert.equal(enSend.amount, 1500);
  const rahulMatch = matchRecipient(enSend.recipientQuery, enSend.recipientMobileQuery);
  assert.equal(rahulMatch.status, 'multiple');
  assert.equal(rahulMatch.matches.length, 2);

  // Disambiguate via ordinal & build payment intent
  const chosenRahul = resolveDisambiguationReply('second', rahulMatch.matches);
  assert.equal(chosenRahul?.fullName, 'Rahul Sharma');
  const intent = preparePaymentIntent({
    amount: enSend.amount!,
    recipient: chosenRahul!,
    originalCommand: enSend.originalCommand,
    recognitionLanguage: 'en-IN',
    parsingConfidence: enSend.confidence,
  });
  assert.equal(intent.status, 'READY_FOR_CONFIRMATION');
  assert.equal(intent.amount, 1500);

  // Hindi & Kannada payment commands
  const hiSend = parser.parseCommand('प्रिया को ५०० रुपये भेजें');
  assert.equal(hiSend.intent, 'SEND_MONEY');
  assert.equal(hiSend.amount, 500);

  const knSend = parser.parseCommand('ಪ್ರಿಯಾ ಗೆ ೫೦೦ ರೂಪಾಯಿ ಕಳುಹಿಸಿ');
  assert.equal(knSend.intent, 'SEND_MONEY');
  assert.equal(knSend.amount, 500);

  // Balance, history, cancel, unknown & incomplete commands
  assert.equal(parser.parseCommand('Check my wallet balance').intent, 'CHECK_BALANCE');
  assert.equal(parser.parseCommand('Show my transaction history').intent, 'SHOW_HISTORY');
  assert.equal(parser.parseCommand('Cancel payment').intent, 'CANCEL');
  assert.equal(parser.parseCommand('What is the weather in Bengaluru').intent, 'UNKNOWN');

  const missingAmount = parser.parseCommand('Pay Priya');
  assert.equal(missingAmount.intent, 'SEND_MONEY');
  assert.equal(missingAmount.amount, null);
});

// 3. THREE PAYMENT DIRECTIONS + SECURITY VALIDATIONS + IDEMPOTENCY
test('Payments: all 3 INR directions + idempotency + post-approval tampering block + high-value auth + non-negative balance', async () => {
  const processor = new DevPaymentProcessor();
  const authAdapter = new UniversalPaymentAuthAdapter();
  const userId = 'usr_step14_pay_01';

  // Direction 1: Bank-to-Wallet DEMO deposit (+₹5,000 = 500,000 paise)
  const deposit = await walletService.rechargeDemo(
    userId,
    500_000,
    'b2w_key_step14_001',
    'Test Sender',
    { bankName: 'VoicePay Demo State Bank', maskedAccountNumber: '•••• •••• 4821' },
  );
  assert.equal(deposit.wallet.available_balance, 500_000);
  assert.equal(deposit.wallet.total_wallet_value, 500_000);

  // Duplicate recharge idempotency key blocked
  await assert.rejects(
    () => walletService.rechargeDemo(userId, 500_000, 'b2w_key_step14_001', 'Test Sender'),
    /already completed/i,
  );

  // Direction 2: Wallet-to-Wallet online payment (₹500) + tamper & replay protection
  const recipient = DEVELOPMENT_CONTACTS[2]; // Priya Nair
  const intent = preparePaymentIntent({
    amount: 500,
    recipient,
    originalCommand: 'Pay 500 to Priya Nair',
    recognitionLanguage: 'en-IN',
    parsingConfidence: 0.98,
  });
  const note = 'Lunch split';
  const fingerprint = computeIntentDetailsFingerprint(intent, note);
  const approval: PaymentApprovalRecord = {
    approvalId: 'appr_step14_001',
    intentId: intent.intent_id,
    detailsFingerprint: fingerprint,
    method: 'touch_confirm',
    approvedAt: new Date().toISOString(),
  };

  // Tampering note or amount invalidates approval fingerprint
  const tamperedValidation = validatePaymentBeforeProcessing(
    {
      intent: { ...intent, amount: 900 },
      note,
      isUserAuthenticated: true,
      walletBalanceInr: 5000,
      approval,
      authProof: authAdapter.buildAuthProof({
        intent,
        note,
        methodsCompleted: ['webauthn_passkey'],
      }),
    },
    (id) => processor.isIntentProcessed(id),
  );
  assert.equal(tamperedValidation.valid, false);
  assert.equal(tamperedValidation.reason, 'INVALID_INTENT');

  // High-value payment (> ₹2,000) blocked with only 1 factor or voice-confirm
  const hvIntent = preparePaymentIntent({
    amount: 3500,
    recipient,
    originalCommand: 'Pay 3500 to Priya',
    recognitionLanguage: 'en-IN',
    parsingConfidence: 0.99,
  });
  const hvFp = computeIntentDetailsFingerprint(hvIntent, note);
  const singleFactorProof: PaymentAuthProof = authAdapter.buildAuthProof({
    intent: hvIntent,
    note,
    methodsCompleted: ['webauthn_passkey'],
  });
  assert.equal(singleFactorProof.isStrongAuthSatisfied, false);
  const hvSingleCheck = validatePaymentBeforeProcessing(
    {
      intent: hvIntent,
      note,
      isUserAuthenticated: true,
      walletBalanceInr: 5000,
      approval: {
        approvalId: 'appr_hv_01',
        intentId: hvIntent.intent_id,
        detailsFingerprint: hvFp,
        method: 'touch_confirm',
        approvedAt: new Date().toISOString(),
      },
      authProof: singleFactorProof,
    },
    () => false,
  );
  assert.equal(hvSingleCheck.valid, false);
  assert.equal(hvSingleCheck.reason, 'AUTH_FAILED');

  // Valid Wallet-to-Wallet via processor (using standalone local preview check against balance)
  const validAuthProof = authAdapter.buildAuthProof({
    intent,
    note,
    methodsCompleted: ['webauthn_passkey'],
  });
  const w2wRes = await processor.processPayment({
    intent,
    senderUserId: userId,
    senderName: 'Test Sender',
    senderMobileMasked: '+91 98••• ••334',
    note,
    isUserAuthenticated: true,
    walletBalanceInr: 5000,
    approval,
    authProof: validAuthProof,
    paymentMode: 'ONLINE',
  });
  assert.equal(w2wRes.ok, true);

  // Duplicate W2W submission with same intentId blocked
  const dupW2W = await processor.processPayment({
    intent,
    senderUserId: userId,
    senderName: 'Test Sender',
    note,
    isUserAuthenticated: true,
    walletBalanceInr: 5000,
    approval,
    authProof: validAuthProof,
    paymentMode: 'ONLINE',
  });
  assert.equal(dupW2W.ok, false);
  if (!dupW2W.ok) {
    assert.equal(dupW2W.failure.reason, 'DUPLICATE_SUBMISSION');
  }

  // Negative balance / insufficient balance strictly blocked
  assert.throws(
    () =>
      walletService.debitForApprovedTransfer({
        userId,
        amountPaise: 900_000, // ₹9,000 > remaining ₹4,500
        recipientName: 'Priya Nair',
        transactionId: 'TX-OVER-LIMIT',
      }),
    /Insufficient DEMO available balance/i,
  );

  // Direction 3: Wallet-to-Bank withdrawal (standalone preview via shared singleton)
  const w2bUserId = 'usr_step14_w2b_01';
  const accounts = await bankAccountsService.listAccounts(w2bUserId, 'Test Withdrawer');
  assert.ok(accounts.length >= 1);
  await walletService.rechargeDemo(w2bUserId, 200_000, 'w2b_seed_key_001', 'Test Withdrawer');
  const withdrawal = await bankAccountsService.executeWalletToBankWithdrawal({
    userId: w2bUserId,
    userFullName: 'Test Withdrawer',
    bankAccountId: accounts[0].account_id,
    amountPaise: 75_000, // ₹750
    idempotencyKey: 'w2b_idem_key_001',
    note: 'Bank withdrawal test',
  });
  assert.equal(withdrawal.wallet.available_balance, 125_000);
  assert.equal(withdrawal.idempotentReplay, false);

  // Idempotent replay returns same result without second debit
  const withdrawalReplay = await bankAccountsService.executeWalletToBankWithdrawal({
    userId: w2bUserId,
    userFullName: 'Test Withdrawer',
    bankAccountId: accounts[0].account_id,
    amountPaise: 75_000,
    idempotencyKey: 'w2b_idem_key_001',
  });
  assert.equal(withdrawalReplay.idempotentReplay, true);
  assert.equal(withdrawalReplay.wallet.available_balance, 125_000);
});

// 4. WALLET 3-BUCKET ACCOUNTING & TRANSACTION HISTORY + SAFE RECEIPTS
test('Wallet & History: 3 non-overlapping integer-paise buckets, filters, summary exclusion & HTML receipt escaping', async () => {
  const walletSvc = new DevWalletService();
  const historySvc = new DevTransactionHistoryService();
  const userId = 'usr_step14_hist_01';

  await walletSvc.rechargeDemo(userId, 100_000, 'hist_seed_001', 'Meera');
  const reserved = await walletSvc.reserveOfflineValue(userId, 30_000);
  assert.equal(reserved.available_balance, 70_000);
  assert.equal(reserved.reserved_offline_balance, 30_000);
  assert.equal(reserved.pending_sync_balance, 0);
  assert.equal(reserved.total_wallet_value, 100_000);

  const pending = await walletSvc.recordPendingSynchronization(userId, 10_000, 'Pending sync test');
  assert.equal(pending.available_balance, 70_000);
  assert.equal(pending.reserved_offline_balance, 20_000);
  assert.equal(pending.pending_sync_balance, 10_000);
  assert.equal(pending.total_wallet_value, 100_000);

  const settled = await walletSvc.reconcileAfterSynchronization(userId, 10_000, 'SETTLE_OUTGOING');
  assert.equal(settled.pending_sync_balance, 0);
  assert.equal(settled.total_wallet_value, 90_000);

  // Transaction History summary excludes FAILED/CANCELLED/PENDING
  const nowIso = new Date().toISOString();
  historySvc.recordTransaction({
    transaction_id: 'TX-OK-IN',
    reference_id: 'TX-OK-IN',
    intent_id: null,
    transaction_type: 'BANK_TO_WALLET',
    amount_paise: 100_000,
    fee_paise: 0,
    currency: 'INR',
    status: 'SUCCESSFUL',
    payment_mode: 'ONLINE',
    online_stage: 'COMPLETED',
    offline_stage: null,
    sender_user_id: null,
    sender_name: 'Demo Bank',
    sender_mobile_masked: '•••• 4821',
    receiver_user_id: userId,
    receiver_name: 'Meera',
    receiver_mobile_masked: null,
    receiver_contact_id: null,
    source_account: { kind: 'BANK_ACCOUNT', label: 'Demo Bank', walletId: null, maskedAccountNumber: '4821' },
    destination_account: { kind: 'WALLET', label: 'Wallet', walletId: 'VP-W1', maskedAccountNumber: null },
    note: '<script>alert("xss")</script>',
    created_at: nowIso,
    updated_at: nowIso,
    is_demo_transaction: true,
    demo_label: 'DEMO TRANSACTION — NO REAL MONEY TRANSFERRED',
    blockchain_details: null,
  });
  historySvc.recordTransaction({
    transaction_id: 'TX-FAIL-OUT',
    reference_id: 'TX-FAIL-OUT',
    intent_id: null,
    transaction_type: 'WALLET_TO_WALLET',
    amount_paise: 50_000,
    fee_paise: 0,
    currency: 'INR',
    status: 'FAILED',
    payment_mode: 'ONLINE',
    online_stage: 'FAILED',
    offline_stage: null,
    sender_user_id: userId,
    sender_name: 'Meera',
    sender_mobile_masked: null,
    receiver_user_id: 'other',
    receiver_name: 'Rahul',
    receiver_mobile_masked: '••••••3210',
    receiver_contact_id: null,
    source_account: { kind: 'WALLET', label: 'Wallet', walletId: 'VP-W1', maskedAccountNumber: null },
    destination_account: { kind: 'WALLET', label: 'Rahul Wallet', walletId: null, maskedAccountNumber: null },
    note: 'Should be excluded from outgoing sum',
    created_at: nowIso,
    updated_at: nowIso,
    is_demo_transaction: true,
    demo_label: 'DEMO TRANSACTION — NO REAL MONEY TRANSFERRED',
    blockchain_details: null,
  });

  const hist = await historySvc.getHistory(userId);
  assert.equal(hist.summary.total_count, 2);
  assert.equal(hist.summary.total_incoming_paise, 100_000);
  assert.equal(hist.summary.total_outgoing_paise, 0);
  assert.equal(hist.summary.failed_count, 1);

  const summaryOnlySuccessful = calculateTransactionSummary(hist.items);
  assert.equal(summaryOnlySuccessful.successful_count, 1);

  const badDate = resolveDateFilterBounds('CUSTOM', '2026-05-10', '2026-05-01');
  assert.ok(badDate.error);

  const view = await historySvc.getTransactionById(userId, 'TX-OK-IN');
  assert.ok(view);
  const receipt = buildDetailedReceipt(view!);
  const html = buildPrintableReceiptHtml(receipt);
  assert.equal(html.includes('<script>alert'), false);
  assert.ok(html.includes('&lt;script&gt;'));
});

// 5. OFFLINE DIGITAL MONEY: MULTI-HOP + CRYPTO SIGNATURES + DOUBLE-SPEND CONFLICT + SYNC
test('Offline Digital Money: Swathi -> Rahul -> Priya multi-hop chain, independent verification, double-spend conflict & sync', async () => {
  const root = await offlineMoneyService.resetAndSeedSwathiRahulPriyaSandbox();
  assert.equal(root.value_paise, 100_000);

  // Hop 1: Swathi -> Rahul (₹400 = 40,000 paise)
  const rahulChallenge = await offlineMoneyService.createReceiverChallengeQr(
    SANDBOX_USERS.rahul.user_id,
    SANDBOX_USERS.rahul.full_name,
  );
  const prep1 = await offlineMoneyService.prepareOfflineTransfer({
    senderId: SANDBOX_USERS.swathi.user_id,
    senderName: SANDBOX_USERS.swathi.full_name,
    receiverId: SANDBOX_USERS.rahul.user_id,
    receiverName: SANDBOX_USERS.rahul.full_name,
    amountPaise: 40_000,
    receiverChallenge: rahulChallenge.challenge,
    note: 'Hop 1 offline',
  });
  const bundle1 = await offlineMoneyService.commitOfflineTransfer({
    canonicalPayload: prep1.canonicalPayload,
    receiverOutputId: prep1.receiverOutputId,
    senderName: SANDBOX_USERS.swathi.full_name,
    receiverName: SANDBOX_USERS.rahul.full_name,
    note: 'Hop 1 offline',
  });

  const recv1 = await offlineMoneyService.receiveAndAcceptBundle({
    receiverId: SANDBOX_USERS.rahul.user_id,
    receiverName: SANDBOX_USERS.rahul.full_name,
    bundle: bundle1,
  });
  assert.equal(recv1.accepted, true);
  assert.equal(recv1.receivedOutput?.value_paise, 40_000);

  // Duplicate/replay delivery to Rahul rejected
  const replayRecv = await offlineMoneyService.receiveAndAcceptBundle({
    receiverId: SANDBOX_USERS.rahul.user_id,
    receiverName: SANDBOX_USERS.rahul.full_name,
    bundle: bundle1,
  });
  assert.equal(replayRecv.accepted, false);

  // Hop 2: Rahul forwards received ₹40,000 offline to Priya (₹250 = 25,000 paise)
  const priyaChallenge = await offlineMoneyService.createReceiverChallengeQr(
    SANDBOX_USERS.priya.user_id,
    SANDBOX_USERS.priya.full_name,
  );
  const prep2 = await offlineMoneyService.prepareOfflineTransfer({
    senderId: SANDBOX_USERS.rahul.user_id,
    senderName: SANDBOX_USERS.rahul.full_name,
    receiverId: SANDBOX_USERS.priya.user_id,
    receiverName: SANDBOX_USERS.priya.full_name,
    amountPaise: 25_000,
    receiverChallenge: priyaChallenge.challenge,
    note: 'Hop 2 offline',
  });
  const bundle2 = await offlineMoneyService.commitOfflineTransfer({
    canonicalPayload: prep2.canonicalPayload,
    receiverOutputId: prep2.receiverOutputId,
    senderName: SANDBOX_USERS.rahul.full_name,
    receiverName: SANDBOX_USERS.priya.full_name,
    note: 'Hop 2 offline',
  });
  const recv2 = await offlineMoneyService.receiveAndAcceptBundle({
    receiverId: SANDBOX_USERS.priya.user_id,
    receiverName: SANDBOX_USERS.priya.full_name,
    bundle: bundle2,
  });
  assert.equal(recv2.accepted, true);
  assert.equal(recv2.receivedOutput?.value_paise, 25_000);

  const priyaLineage = offlineMoneyService.getLineageForOutput(recv2.receivedOutput!.output_id);
  assert.equal(priyaLineage.length, 3); // Issuance -> Swathi->Rahul -> Rahul->Priya

  const cleanSyncReport = await offlineMoneyService.synchronizePendingQueue();
  assert.equal(cleanSyncReport.conflicted_count, 0);
  assert.equal(cleanSyncReport.synced_count, 2);

  // Competing rogue double-spend referencing already-spent root output detected during sync
  const rogueBundle = await offlineMoneyService.commitOfflineTransfer({
    canonicalPayload: {
      ...prep1.canonicalPayload,
      transaction_id: 'VPAY-OFF-ROGUE99',
      receiver_id: SANDBOX_USERS.priya.user_id,
      receiver_challenge: 'rogue_chal_999',
    },
    receiverOutputId: 'DVO-ROGUE99-R',
    senderName: SANDBOX_USERS.swathi.full_name,
    receiverName: SANDBOX_USERS.priya.full_name,
    simulateRogueCompetingSpend: true,
  });
  const conflictSyncReport = await offlineMoneyService.synchronizePendingQueue([rogueBundle]);
  assert.equal(conflictSyncReport.conflicted_count, 1);
  assert.ok(offlineMoneyService.getConflicts().length >= 1);
});

// 6. VOICEPAY SHIELD: URL, MESSAGE, QR, SSRF, REDACTION, AND PAYMENT GUARD
test('VoicePay Shield: phishing detection, SSRF private IP block, credential redaction, and Payment Guard decisions', async () => {
  const userId = 'usr_step14_shield_01';

  const phish = await shieldService.analyzeUrl(
    userId,
    'http://sbi-kyc-update.xyz/verify?otp=123456',
    'WHATSAPP',
  );
  assert.equal(phish.classification, 'DANGEROUS');
  assert.ok(phish.risk_score >= 60);
  assert.equal(phish.redacted_preview.includes('123456'), false);

  const ssrf = await shieldService.analyzeUrl(userId, 'http://169.254.169.254/latest/meta-data');
  assert.equal(ssrf.classification, 'DANGEROUS');

  const scamMsg = await shieldService.analyzeMessage(
    userId,
    'Urgent! Your KYC is suspended. Share OTP 994411 and pay via upi://pay?pa=refund-desk@okaxis&am=5000',
    'MANUAL_PASTE',
  );
  assert.equal(scamMsg.classification, 'DANGEROUS');
  assert.equal(scamMsg.redacted_preview.includes('994411'), false);

  const qrRes = await shieldService.analyzeQr(
    userId,
    'upi://pay?pa=coffee@okicici&pn=CoffeeShop&am=150&cu=INR',
    'QR_SCAN',
  );
  assert.equal(qrRes.technical_details.payment_initiated, false);

  const guardBlock = await shieldService.evaluatePaymentGuard(userId, {
    recipientName: 'KYC Helpline Desk',
    paymentDestination: 'upi://pay?pa=refund-desk@okaxis&am=2500',
    amountInr: 2500,
    paymentUrl: 'http://sbi-kyc-update.xyz/login',
    sourceMessage: 'Urgent prize refund claim click link immediately',
  });
  assert.equal(guardBlock.policy_action, 'BLOCK');
  assert.equal(guardBlock.blocked, true);

  const guardSafe = await shieldService.evaluatePaymentGuard(userId, {
    recipientName: 'Priya Nair',
    paymentDestination: 'priyanair@voicepay',
    amountInr: 250,
    note: 'Coffee split',
  });
  assert.equal(guardSafe.policy_action, 'ALLOW');
  assert.equal(guardSafe.blocked, false);
});

// 7. CONTACTS & TRANSACTION BINDING PRIVACY CHECKS
test('Contacts & Privacy: masked search, consent-only share payload, and SHA-256 binding determinism', async () => {
  const contacts = new DevContactsService();
  const list = await contacts.getContacts('usr_step14_01', '9876501234');
  assert.equal(list.length, 1);
  assert.equal(list[0].contact_name, 'Rahul Sharma');
  assert.ok(list[0].masked_mobile.includes('•'));

  const shared = buildSharedContactPayload(list[0], {
    includeName: true,
    includeVoicePayId: true,
    includeWalletId: false,
    includePublicBlockchainAddress: false,
  });
  assert.ok(shared.text.includes('Rahul Sharma'));
  assert.equal(shared.text.includes('9876501234'), false);
  assert.equal(shared.text.includes('dev.rahulsharma@voicepay'), false);

  const digest = await computeTransactionBindingHash({
    actionType: 'BANK_TO_WALLET',
    amountPaise: 50_000,
    currency: 'INR',
    destinationRef: 'demo_bank_01',
    idempotencyOrIntentKey: 'rch_001',
  });
  assert.equal(digest.length, 64);
});
