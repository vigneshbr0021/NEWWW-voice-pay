import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  Fingerprint,
  KeyRound,
  Link2,
  Loader2,
  Mic,
  ShieldAlert,
  ShieldCheck,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { getUserInitials } from '../../constants/navigation';
import { useSettings } from '../../context/SettingsContext';
import { generateRandomToken } from '../../services/crypto';
import { ApiClientError, isBackendApiConfigured } from '../../services/api/apiClient';
import { voicepayBackendApi } from '../../services/api/voicepayBackendApi';
import { paymentProcessor } from '../../services/payment/devPaymentProcessor';
import {
  paymentAuthAdapter,
  WebAuthnCapabilityReport,
} from '../../services/payment/paymentAuthAdapter';
import {
  buildVoiceConfirmationPrompt,
  computeIntentDetailsFingerprint,
  getCurrentPaymentMode,
  isHighValueTransaction,
  parseVoiceConfirmationResponse,
  validatePaymentBeforeProcessing,
} from '../../services/payment/paymentValidator';
import {
  formatInrAmount,
  parseIndianRupeeAmount,
} from '../../services/voice/indianAmountParser';
import { preparePaymentIntent } from '../../services/voice/paymentIntentService';
import { DEVELOPMENT_CONTACTS } from '../../services/voice/recipientMatcher';
import {
  isSpeechRecognitionSupported,
  SpeechRecognitionController,
} from '../../services/voice/speechRecognitionService';
import {
  cancelSpeechSynthesis,
  speakAssistantMessage,
} from '../../services/voice/speechSynthesisService';
import { VoicePayUser } from '../../types/auth';
import {
  DemoTransactionRecord,
  PAYMENT_POLICY_CONFIG,
  PaymentApprovalRecord,
  PaymentAuthMethod,
  PaymentFailureResult,
  PaymentMode,
  PaymentWorkflowStep,
} from '../../types/payment';
import { PreparedPaymentIntent } from '../../types/voice';
import { Wallet } from '../../types/wallet';
import { formatPaiseAsInr, paiseToRupees, rupeesToPaise } from '../../utils/money';
import { maskMobileNumber } from '../../utils/validation';
import {
  DEMO_TRANSACTION_DISCLAIMER,
  transactionHistoryService,
} from '../../services/transactions/transactionHistoryService';
import { securityEventsService } from '../../services/security/securityEventsService';
import { shieldService } from '../../services/shield/shieldService';
import { walletService } from '../../services/wallet/walletService';
import type { WebAuthnAssertionProof } from '../../types/security';
import { ShieldPaymentGuardResult } from '../../types/shield';
import { FeedbackBanner } from '../FeedbackBanner';
import { PasswordInput } from '../PasswordInput';
import { PaymentResultView } from './PaymentResultView';
import { SymbolSequenceAuth } from './SymbolSequenceAuth';

interface PaymentConfirmationFlowProps {
  initialIntent: PreparedPaymentIntent;
  user: VoicePayUser;
  isUserAuthenticated: boolean;
  ttsEnabled: boolean;
  onCancelPayment: (message: string) => void;
  onCompleteFlow: (transaction: DemoTransactionRecord) => void;
  onResetForNewPayment: () => void;
  onIntentModified: (updatedIntent: PreparedPaymentIntent) => void;
  onOpenWalletAddMoney?: () => void;
}

export function PaymentConfirmationFlow({
  initialIntent,
  user,
  isUserAuthenticated,
  ttsEnabled,
  onCancelPayment,
  onCompleteFlow,
  onResetForNewPayment,
  onIntentModified,
  onOpenWalletAddMoney,
}: PaymentConfirmationFlowProps) {
  const { settings } = useSettings();
  const [activeIntent, setActiveIntent] = useState<PreparedPaymentIntent>(initialIntent);
  const [note, setNote] = useState<string>('Personal transfer');
  const [step, setStep] = useState<PaymentWorkflowStep>('review');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>(() => getCurrentPaymentMode());
  const [walletSnapshot, setWalletSnapshot] = useState<Wallet>(() =>
    walletService.getWalletSnapshot(user.id),
  );

  useEffect(() => {
    setWalletSnapshot(walletService.getWalletSnapshot(user.id));
    if (isBackendApiConfigured()) {
      void walletService
        .getWallet(user.id)
        .then((fresh) => {
          if (!unmountedRef.current) {
            setWalletSnapshot(fresh);
          }
        })
        .catch(() => {
          // Handled cleanly on payment submission
        });
    }
    return walletService.subscribe((updatedUserId) => {
      if (updatedUserId === user.id) {
        setWalletSnapshot(walletService.getWalletSnapshot(user.id));
      }
    });
  }, [user.id]);

  // Edit details state (forces reconfirmation & invalidates earlier approval)
  const [isEditing, setIsEditing] = useState(false);
  const [editRecipientId, setEditRecipientId] = useState<string>(
    initialIntent.recipient_id ?? DEVELOPMENT_CONTACTS[0].id,
  );
  const [editAmountText, setEditAmountText] = useState<string>(String(initialIntent.amount));
  const [editNoteText, setEditNoteText] = useState<string>('Personal transfer');
  const [editError, setEditError] = useState<string | null>(null);
  const [reconfirmNotice, setReconfirmNotice] = useState<string | null>(null);

  // Voice confirmation state (active ONLY during `review` step)
  const [isListeningConfirm, setIsListeningConfirm] = useState(false);
  const [voiceConfirmMessage, setVoiceConfirmMessage] = useState<string | null>(null);
  const [voiceConfirmTone, setVoiceConfirmTone] = useState<'info' | 'error' | 'demo'>('info');

  // Bound approval & authentication state
  const [approval, setApproval] = useState<PaymentApprovalRecord | null>(null);
  const [webAuthnReport, setWebAuthnReport] = useState<WebAuthnCapabilityReport | null>(null);
  const [selectedStandardMethod, setSelectedStandardMethod] = useState<
    'webauthn_passkey' | 'symbol_sequence' | 'dev_password_fallback'
  >('webauthn_passkey');
  const [passkeyVerified, setPasskeyVerified] = useState(false);
  const [passkeyProof, setPasskeyProof] = useState<WebAuthnAssertionProof | null>(null);
  const [backendAuthToken, setBackendAuthToken] = useState<string | null>(null);
  const [isVerifyingPasskey, setIsVerifyingPasskey] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const [symbolVerified, setSymbolVerified] = useState(false);
  const [passwordVerified, setPasswordVerified] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isVerifyingPassword, setIsVerifyingPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Final result state
  const [completedTransaction, setCompletedTransaction] =
    useState<DemoTransactionRecord | null>(null);
  const [failureResult, setFailureResult] = useState<PaymentFailureResult | null>(null);

  // Stage 13: VoicePay Payment Guard state
  const [guardPaymentUrl, setGuardPaymentUrl] = useState('');
  const [guardSourceMessage, setGuardSourceMessage] = useState('');
  const [showGuardInputs, setShowGuardInputs] = useState(false);
  const [paymentGuard, setPaymentGuard] = useState<ShieldPaymentGuardResult | null>(null);
  const [isEvaluatingGuard, setIsEvaluatingGuard] = useState(false);
  const [guardAdditionalConfirmed, setGuardAdditionalConfirmed] = useState(false);

  const confirmSpeechRef = useRef<SpeechRecognitionController | null>(null);
  const submitLockRef = useRef(false);
  const unmountedRef = useRef(false);
  const lastSpokenIntentRef = useRef<string | null>(null);

  const symbolAuthEnabled = settings.auth.symbolAuthEnabled;
  const highValue =
    settings.auth.strongerAuthAbove2000 && isHighValueTransaction(activeIntent.amount);
  const speechSupported = isSpeechRecognitionSupported();
  const currentFingerprint = computeIntentDetailsFingerprint(activeIntent, note);
  const isGuardBlocked = Boolean(paymentGuard?.blocked);
  const isGuardNeedsAdditionalConfirm = Boolean(
    paymentGuard?.requires_additional_confirmation && !guardAdditionalConfirmed,
  );
  const isGuardHoldingConfirmation = isGuardBlocked || isGuardNeedsAdditionalConfirm;

  useEffect(() => {
    if (
      webAuthnReport &&
      !webAuthnReport.browserSupportsWebAuthn &&
      selectedStandardMethod === 'webauthn_passkey'
    ) {
      setSelectedStandardMethod(
        symbolAuthEnabled ? 'symbol_sequence' : 'dev_password_fallback',
      );
    }
  }, [webAuthnReport, symbolAuthEnabled, selectedStandardMethod]);

  // Track real browser online/offline mode
  useEffect(() => {
    const syncMode = () => setPaymentMode(getCurrentPaymentMode());
    window.addEventListener('online', syncMode);
    window.addEventListener('offline', syncMode);
    return () => {
      window.removeEventListener('online', syncMode);
      window.removeEventListener('offline', syncMode);
    };
  }, []);

  // Inspect real WebAuthn browser capability once
  useEffect(() => {
    let active = true;
    paymentAuthAdapter.inspectWebAuthnCapability().then((report) => {
      if (active) setWebAuthnReport(report);
    });
    return () => {
      active = false;
    };
  }, []);

  // Cleanup on unmount: abort any voice confirmation & prevent background processing
  useEffect(() => {
    confirmSpeechRef.current = new SpeechRecognitionController();
    return () => {
      unmountedRef.current = true;
      confirmSpeechRef.current?.dispose();
      cancelSpeechSynthesis();
    };
  }, []);

  // Stage 13: Real-time VoicePay Payment Guard evaluation during review
  useEffect(() => {
    if (step !== 'review') return;
    let cancelled = false;
    setGuardAdditionalConfirmed(false);
    setIsEvaluatingGuard(true);

    const timer = window.setTimeout(() => {
      shieldService
        .evaluatePaymentGuard(user.id, {
          recipientName: activeIntent.recipient_name,
          paymentDestination:
            activeIntent.recipient_mobile_masked || activeIntent.recipient_id || '',
          amountInr: activeIntent.amount,
          note,
          paymentUrl: guardPaymentUrl.trim() || undefined,
          sourceMessage: guardSourceMessage.trim() || undefined,
        })
        .then((res) => {
          if (!cancelled && !unmountedRef.current) {
            setPaymentGuard(res);
            setIsEvaluatingGuard(false);
          }
        })
        .catch(() => {
          if (!cancelled && !unmountedRef.current) {
            setIsEvaluatingGuard(false);
          }
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    step,
    user.id,
    activeIntent.recipient_name,
    activeIntent.recipient_mobile_masked,
    activeIntent.recipient_id,
    activeIntent.amount,
    note,
    guardPaymentUrl,
    guardSourceMessage,
  ]);

  // Speak voice confirmation prompt when entering review for a new intent
  useEffect(() => {
    if (step !== 'review' || isEditing) return;
    const key = `${activeIntent.intent_id}:${currentFingerprint}`;
    if (lastSpokenIntentRef.current === key) return;
    lastSpokenIntentRef.current = key;

    const prompt = buildVoiceConfirmationPrompt(activeIntent);
    speakAssistantMessage(prompt, activeIntent.recognition_language, ttsEnabled);
  }, [activeIntent, currentFingerprint, isEditing, step, ttsEnabled]);

  const invalidateApprovalAndAuth = useCallback(() => {
    setApproval(null);
    setPasskeyVerified(false);
    setPasskeyProof(null);
    setBackendAuthToken(null);
    setPasskeyError(null);
    setSymbolVerified(false);
    setPasswordVerified(false);
    setPasswordInput('');
    setPasswordError(null);
    setAuthError(null);
  }, []);

  const handleCancel = useCallback(
    (reasonText = 'Payment cancelled. No funds were moved.') => {
      confirmSpeechRef.current?.abort();
      cancelSpeechSynthesis();
      setIsListeningConfirm(false);
      invalidateApprovalAndAuth();

      if (activeIntent.amount > 0) {
        const nowIso = new Date().toISOString();
        transactionHistoryService.recordTransaction({
          transaction_id: `DEMO-CAN-${generateRandomToken(5).toUpperCase()}`,
          reference_id: activeIntent.intent_id,
          intent_id: activeIntent.intent_id,
          transaction_type: 'WALLET_TO_WALLET',
          amount_paise: rupeesToPaise(activeIntent.amount),
          fee_paise: null,
          currency: 'INR',
          status: 'CANCELLED',
          payment_mode: paymentMode,
          online_stage: paymentMode === 'ONLINE' ? 'CREATED_ONLINE' : null,
          offline_stage: paymentMode === 'OFFLINE' ? 'CREATED_OFFLINE' : null,
          sender_user_id: user.id,
          sender_name: user.fullName,
          sender_mobile_masked: maskMobileNumber(user.countryCode, user.mobileNumber),
          receiver_user_id: activeIntent.recipient_id,
          receiver_name: activeIntent.recipient_name,
          receiver_mobile_masked: activeIntent.recipient_mobile_masked,
          receiver_contact_id: activeIntent.recipient_id,
          source_account: {
            kind: 'WALLET',
            label: 'VoicePay DEMO Wallet',
            walletId: walletSnapshot.wallet_id,
            maskedAccountNumber: null,
          },
          destination_account: {
            kind: 'WALLET',
            label: `${activeIntent.recipient_name}'s VoicePay Wallet (DEMO)`,
            walletId: null,
            maskedAccountNumber: null,
          },
          note: note.trim() ? note.trim() : null,
          created_at: nowIso,
          updated_at: nowIso,
          is_demo_transaction: true,
          demo_label: DEMO_TRANSACTION_DISCLAIMER,
          blockchain_details: null,
        });
      }

      onCancelPayment(reasonText);
    },
    [
      activeIntent,
      invalidateApprovalAndAuth,
      note,
      onCancelPayment,
      paymentMode,
      user.countryCode,
      user.fullName,
      user.id,
      user.mobileNumber,
      walletSnapshot.wallet_id,
    ],
  );

  const proceedToAuthWithApproval = useCallback(
    (method: 'voice_yes' | 'touch_confirm') => {
      // Stage 13: VoicePay Payment Guard hard block & explicit confirmation gate
      if (isGuardBlocked) {
        setVoiceConfirmTone('error');
        setVoiceConfirmMessage(
          'VoicePay Shield blocked this payment because dangerous fraud indicators were detected. Cancel this payment unless independently verified.',
        );
        return;
      }

      if (isGuardNeedsAdditionalConfirm) {
        setVoiceConfirmTone('error');
        setVoiceConfirmMessage(
          'VoicePay Shield flagged warning indicators. Please review the warning and check the additional confirmation box before proceeding.',
        );
        return;
      }

      if (paymentGuard?.requires_additional_confirmation && method === 'voice_yes') {
        setVoiceConfirmTone('error');
        setVoiceConfirmMessage(
          'Payments with VoicePay Shield warnings cannot be confirmed by voice alone. Please confirm manually via touch.',
        );
        return;
      }

      // High-value protection: never allow voice confirmation alone above ₹2,000
      if (highValue && method === 'voice_yes') {
        setVoiceConfirmTone('error');
        setVoiceConfirmMessage(
          `Transactions above ${formatInrAmount(PAYMENT_POLICY_CONFIG.highValueThresholdInr)} cannot be approved by voice alone. Please tap Confirm Payment and complete multi-factor authentication.`,
        );
        return;
      }

      confirmSpeechRef.current?.abort();
      setIsListeningConfirm(false);
      setVoiceConfirmMessage(null);

      const record: PaymentApprovalRecord = {
        approvalId: `appr_dev_${generateRandomToken(8)}`,
        intentId: activeIntent.intent_id,
        detailsFingerprint: computeIntentDetailsFingerprint(activeIntent, note),
        method,
        approvedAt: new Date().toISOString(),
      };

      setApproval(record);
      setPasskeyVerified(false);
      setPasskeyProof(null);
      setBackendAuthToken(null);
      setPasskeyError(null);
      setSymbolVerified(false);
      setPasswordVerified(false);
      setPasswordInput('');
      setPasswordError(null);
      setAuthError(null);
      setStep('authenticating');
    },
    [
      activeIntent,
      highValue,
      isGuardBlocked,
      isGuardNeedsAdditionalConfirm,
      note,
      paymentGuard?.requires_additional_confirmation,
    ],
  );

  const handleStartVoiceConfirmation = async () => {
    if (
      step !== 'review' ||
      isEditing ||
      highValue ||
      isGuardBlocked ||
      paymentGuard?.requires_additional_confirmation
    ) {
      return;
    }
    const controller = confirmSpeechRef.current;
    if (!controller || controller.active) return;

    cancelSpeechSynthesis();
    setVoiceConfirmMessage('Listening for YES, NO, or CANCEL…');
    setVoiceConfirmTone('info');

    await controller.start(activeIntent.recognition_language, {
      onPermissionRequesting: () => {
        setVoiceConfirmMessage('Requesting microphone permission…');
      },
      onStart: () => {
        setIsListeningConfirm(true);
        setVoiceConfirmMessage('Listening… Say "YES" to confirm, or "NO" / "CANCEL" to cancel.');
      },
      onInterimResult: (interim) => {
        setVoiceConfirmMessage(`Hearing: "${interim}"`);
      },
      onFinalResult: (transcript) => {
        setIsListeningConfirm(false);
        const decision = parseVoiceConfirmationResponse(transcript);

        if (decision === 'YES') {
          proceedToAuthWithApproval('voice_yes');
          return;
        }

        if (decision === 'NO' || decision === 'CANCEL') {
          handleCancel(
            `Payment cancelled after you said "${transcript}". No money was transferred.`,
          );
          return;
        }

        // Strict safety: ambiguous or unrelated speech NEVER approves
        setVoiceConfirmTone('error');
        setVoiceConfirmMessage(
          `Heard "${transcript}". That is not an unambiguous YES, so no approval was recorded. Say "YES" clearly, tap Confirm Payment, or say "CANCEL".`,
        );
        speakAssistantMessage(
          'I did not hear a clear yes. Please say yes to confirm, or cancel to stop.',
          activeIntent.recognition_language,
          ttsEnabled,
        );
      },
      onError: (_kind, message) => {
        setIsListeningConfirm(false);
        setVoiceConfirmTone('error');
        setVoiceConfirmMessage(message);
      },
      onEnd: () => {
        setIsListeningConfirm(false);
      },
    });
  };

  const handleSaveModifiedDetails = (e: React.FormEvent) => {
    e.preventDefault();
    setEditError(null);

    const parsedAmount = parseIndianRupeeAmount(editAmountText);
    if (parsedAmount.status !== 'valid' || parsedAmount.value === null) {
      setEditError(parsedAmount.error ?? 'Please enter a valid positive INR amount.');
      return;
    }

    const chosenContact = DEVELOPMENT_CONTACTS.find((c) => c.id === editRecipientId);
    if (!chosenContact) {
      setEditError('Please choose a valid recipient.');
      return;
    }

    const updatedIntent = preparePaymentIntent({
      amount: parsedAmount.value,
      recipient: chosenContact,
      originalCommand: `${activeIntent.original_command} [modified in review]`,
      recognitionLanguage: activeIntent.recognition_language,
      parsingConfidence: 1,
    });

    // Invalidate all previous approvals and bind to the new unique intent ID
    invalidateApprovalAndAuth();
    setActiveIntent(updatedIntent);
    setNote(editNoteText.trim());
    setIsEditing(false);
    setVoiceConfirmMessage(null);
    setReconfirmNotice(
      'Payment details were updated and a new intent ID was generated. Any previous approval has been invalidated — please verify and confirm again.',
    );
    onIntentModified(updatedIntent);
  };

  const handleVerifyPasskey = async () => {
    if (isVerifyingPasskey) return;
    setPasskeyError(null);
    setAuthError(null);
    setIsVerifyingPasskey(true);
    try {
      const res = await paymentAuthAdapter.authenticateWithPasskey({
        user,
        intent: activeIntent,
        note,
      });
      setPasskeyProof(res.webauthnProof);
      setBackendAuthToken(res.backendAuthToken);
      setPasskeyVerified(true);
      securityEventsService.recordEvent({
        userId: user.id,
        kind: 'PAYMENT_BIOMETRIC_APPROVED',
        outcome: 'SUCCESS',
        summary: `Authorized ${formatInrAmount(activeIntent.amount)} to ${activeIntent.recipient_name} via WebAuthn passkey.`,
        bindingHash: res.webauthnProof.transactionBindingHash ?? null,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Biometric passkey verification failed. Transaction remains unsubmitted.';
      setPasskeyError(msg);
      securityEventsService.recordEvent({
        userId: user.id,
        kind: 'PAYMENT_BIOMETRIC_FAILED',
        outcome: 'FAILURE',
        summary: `Passkey verification failed for ${formatInrAmount(activeIntent.amount)} to ${activeIntent.recipient_name}: ${msg}`,
      });
    } finally {
      setIsVerifyingPasskey(false);
    }
  };

  const handleVerifyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isVerifyingPassword) return;
    setPasswordError(null);
    setAuthError(null);

    if (!passwordInput) {
      setPasswordError('Please enter your VoicePay account password.');
      return;
    }

    setIsVerifyingPassword(true);
    try {
      const ok = await paymentAuthAdapter.verifyAccountPassword(user, passwordInput);
      setPasswordInput('');
      if (!ok) {
        setPasswordError(
          'Password did not match. Authentication failed — payment remains blocked.',
        );
        securityEventsService.recordEvent({
          userId: user.id,
          kind: 'PAYMENT_BIOMETRIC_FAILED',
          outcome: 'FAILURE',
          summary: `Password verification failed for ${formatInrAmount(activeIntent.amount)} to ${activeIntent.recipient_name}.`,
        });
        return;
      }
      setPasswordVerified(true);
    } finally {
      setIsVerifyingPassword(false);
    }
  };

  const completedMethods: PaymentAuthMethod[] = [];
  if (passkeyVerified) completedMethods.push('webauthn_passkey');
  if (symbolVerified) completedMethods.push('symbol_sequence');
  if (passwordVerified) completedMethods.push('dev_password_fallback');

  const isAuthReady = highValue
    ? (passkeyVerified && (symbolVerified || passwordVerified)) ||
      (symbolVerified && passwordVerified)
    : selectedStandardMethod === 'webauthn_passkey'
      ? passkeyVerified
      : selectedStandardMethod === 'symbol_sequence'
        ? symbolVerified
        : passwordVerified;

  const handleAuthorizeAndProcess = async () => {
    if (submitLockRef.current || step !== 'authenticating') return;
    setAuthError(null);

    if (!isAuthReady) {
      setAuthError(
        highValue
          ? 'Complete two authentication factors (e.g., Passkey + Password/Symbol, or Symbol + Password) to authorize this high-value payment.'
          : 'Complete the selected authentication step before authorizing.',
      );
      return;
    }

    // Verify approval still matches exact active intent & note fingerprint
    if (
      !approval ||
      approval.intentId !== activeIntent.intent_id ||
      approval.detailsFingerprint !== currentFingerprint
    ) {
      setFailureResult({
        reason: 'INVALID_INTENT',
        title: 'Reconfirmation required',
        message: 'Payment details changed after approval. Please confirm the updated details.',
        intentId: activeIntent.intent_id,
        failedAt: new Date().toISOString(),
      });
      setStep('failure');
      return;
    }

    submitLockRef.current = true;
    setStep('processing');

    try {
      const authProof = paymentAuthAdapter.buildAuthProof({
        intent: activeIntent,
        note,
        methodsCompleted: completedMethods,
        webauthnProof: passkeyProof,
        backendAuthToken,
      });

      if (isBackendApiConfigured() && paymentMode === 'ONLINE') {
        const precheck = validatePaymentBeforeProcessing(
          {
            intent: activeIntent,
            note,
            isUserAuthenticated,
            walletBalanceInr: paiseToRupees(walletSnapshot.available_balance),
            approval,
            authProof,
          },
          (id) => paymentProcessor.isIntentProcessed(id),
        );

        if (!precheck.valid) {
          setFailureResult({
            reason: precheck.reason ?? 'INVALID_INTENT',
            title: 'Payment blocked',
            message: precheck.error ?? 'Payment validation failed.',
            intentId: activeIntent.intent_id,
            failedAt: new Date().toISOString(),
          });
          setStep('failure');
          return;
        }

        try {
          const matchedContact = DEVELOPMENT_CONTACTS.find(
            (c) => c.id === activeIntent.recipient_id,
          );
          const recipientMobile = matchedContact
            ? `${matchedContact.countryCode}${matchedContact.mobileNumber}`
            : undefined;
          const isRealUuidRecipient =
            Boolean(activeIntent.recipient_id) &&
            !activeIntent.recipient_id!.startsWith('dev_contact_');

          const apiRes = await voicepayBackendApi.walletToWallet({
            recipient_user_id: isRealUuidRecipient ? activeIntent.recipient_id! : undefined,
            recipient_mobile: !isRealUuidRecipient ? recipientMobile : undefined,
            amount_paise: rupeesToPaise(activeIntent.amount),
            idempotency_key: activeIntent.intent_id,
            note: note.trim() || undefined,
            transaction_auth_token: backendAuthToken ?? undefined,
          });

          const freshWallet = await walletService.getWallet(user.id).catch(() => null);
          if (freshWallet && !unmountedRef.current) {
            setWalletSnapshot(freshWallet);
          }

          if (unmountedRef.current) return;

          const txRecord: DemoTransactionRecord = {
            transactionId: apiRes.transaction.transaction_id,
            intentId: activeIntent.intent_id,
            senderUserId: user.id,
            recipientId: activeIntent.recipient_id,
            recipientName: apiRes.transaction.receiver_name,
            recipientMobileMasked: apiRes.transaction.receiver_masked_ref,
            amount: paiseToRupees(apiRes.transaction.amount_paise),
            currency: 'INR',
            note: apiRes.transaction.note ?? null,
            paymentMode: 'ONLINE',
            status: 'DEMO_SUCCESS',
            demoLabel: DEMO_TRANSACTION_DISCLAIMER,
            authMethodsUsed: authProof.methodsCompleted,
            createdAt: apiRes.transaction.created_at,
          };

          setCompletedTransaction(txRecord);
          setStep('success');
          onCompleteFlow(txRecord);
          speakAssistantMessage(
            `Demo payment of ${formatInrAmount(txRecord.amount)} to ${txRecord.recipientName} completed in demo mode.`,
            activeIntent.recognition_language,
            ttsEnabled,
          );
        } catch (err) {
          if (unmountedRef.current) return;
          const apiErr = err instanceof ApiClientError ? err : null;
          const failureReason: PaymentFailureResult['reason'] =
            apiErr?.kind === 'UNAUTHORIZED' || apiErr?.kind === 'FORBIDDEN'
              ? 'AUTH_FAILED'
              : apiErr?.kind === 'CONFLICT'
                ? 'DUPLICATE_SUBMISSION'
                : apiErr?.detail.toLowerCase().includes('insufficient')
                  ? 'INSUFFICIENT_BALANCE'
                  : 'PROCESSING_FAILURE';
          setFailureResult({
            reason: failureReason,
            title: 'Backend payment declined',
            message:
              err instanceof Error
                ? err.message
                : 'Unable to complete Wallet-to-Wallet transfer on the FastAPI backend.',
            intentId: activeIntent.intent_id,
            failedAt: new Date().toISOString(),
          });
          setStep('failure');
        }
        return;
      }

      const liveWallet = walletService.getWalletSnapshot(user.id);
      const response = await paymentProcessor.processPayment({
        intent: activeIntent,
        senderUserId: user.id,
        senderName: user.fullName,
        senderMobileMasked: maskMobileNumber(user.countryCode, user.mobileNumber),
        note,
        isUserAuthenticated,
        walletBalanceInr: paiseToRupees(liveWallet.available_balance),
        approval,
        authProof,
        paymentMode,
      });

      if (unmountedRef.current) return;

      if (response.ok) {
        setCompletedTransaction(response.transaction);
        setStep('success');
        onCompleteFlow(response.transaction);
        speakAssistantMessage(
          `Demo payment of ${formatInrAmount(response.transaction.amount)} to ${response.transaction.recipientName} completed in demo mode.`,
          activeIntent.recognition_language,
          ttsEnabled,
        );
      } else {
        setFailureResult(response.failure);
        setStep('failure');
      }
    } finally {
      submitLockRef.current = false;
    }
  };

  if (step === 'success' && completedTransaction) {
    return (
      <PaymentResultView
        transaction={completedTransaction}
        onBackToHome={onResetForNewPayment}
        onStartAnother={onResetForNewPayment}
      />
    );
  }

  if (step === 'failure') {
    return (
      <PaymentResultView
        failure={failureResult}
        onBackToHome={onResetForNewPayment}
        onStartAnother={onResetForNewPayment}
      />
    );
  }

  const recipientInitials = getUserInitials(activeIntent.recipient_name);

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      aria-label="Payment confirmation and authentication"
      className="rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] border border-[#102342]/16 dark:border-[#F3E4C6]/18 p-5 sm:p-7 space-y-6 shadow-md"
    >
      {/* Top Step Bar */}
      <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
            {step === 'review'
              ? 'Step 1 of 3 · Payment review & explicit approval'
              : step === 'authenticating'
                ? 'Step 2 of 3 · Secure payment authorization'
                : 'Step 3 of 3 · Processing demo transaction'}
          </p>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#102342] dark:text-[#F3E4C6]">
            {step === 'review'
              ? 'Please verify the payment details carefully.'
              : step === 'authenticating'
                ? 'Authenticate to authorize payment'
                : 'Processing demo payment…'}
          </h2>
        </div>

        {step !== 'processing' && (
          <button
            type="button"
            onClick={() => handleCancel()}
            aria-label="Cancel payment"
            className="min-h-[44px] min-w-[44px] -mt-1 -mr-2 rounded-xl flex items-center justify-center text-[#102342]/70 dark:text-[#F3E4C6]/75 hover:text-[#102342] dark:hover:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* High-Value Warning (> ₹2,000) */}
      {highValue && (
        <FeedbackBanner
          tone="demo"
          title={`High-value transaction protection (above ${formatInrAmount(PAYMENT_POLICY_CONFIG.highValueThresholdInr)})`}
        >
          Voice confirmation alone is disabled for this amount. You must confirm via touch
          and complete two stronger authentication factors (Passkey + Password/Symbol, or
          Private Symbol Sequence + Account Password).
        </FeedbackBanner>
      )}

      {/* STEP 1: PAYMENT REVIEW & EXPLICIT APPROVAL */}
      {step === 'review' && (
        <div className="space-y-5">
          {reconfirmNotice && (
            <FeedbackBanner tone="info" title="Reconfirmation required">
              {reconfirmNotice}
            </FeedbackBanner>
          )}

          {/* Recipient & Amount Summary Surface */}
          <div className="rounded-2xl bg-[#102342] text-[#F3E4C6] p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <span
                  aria-hidden="true"
                  className="w-12 h-12 rounded-2xl bg-[#FFB020] text-[#102342] font-bold text-base flex items-center justify-center shrink-0"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {recipientInitials}
                </span>
                <div className="min-w-0">
                  <p className="text-xs text-[#F3E4C6]/65">Recipient (development contact)</p>
                  <p className="text-lg font-bold text-[#F3E4C6] truncate">
                    {activeIntent.recipient_name}
                  </p>
                  <p
                    className="text-xs text-[#F3E4C6]/80 tabular-nums"
                    style={{ fontFamily: 'var(--font-mono)' }}
                  >
                    {activeIntent.recipient_mobile_masked}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setEditRecipientId(
                    activeIntent.recipient_id ?? DEVELOPMENT_CONTACTS[0].id,
                  );
                  setEditAmountText(String(activeIntent.amount));
                  setEditNoteText(note);
                  setEditError(null);
                  setIsEditing((prev) => !prev);
                }}
                className="min-h-[42px] px-3 rounded-xl border border-[#F3E4C6]/25 hover:bg-[#F3E4C6]/10 text-xs font-semibold text-[#F3E4C6] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Edit3 className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                <span>{isEditing ? 'Close edit' : 'Edit details'}</span>
              </button>
            </div>

            <div className="pt-4 border-t border-[#F3E4C6]/15 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs text-[#F3E4C6]/65">Amount</p>
                <p className="text-3xl sm:text-4xl font-bold tracking-tight tabular-nums text-[#FFB020]">
                  {formatInrAmount(activeIntent.amount)}
                </p>
              </div>

              <div className="text-right space-y-0.5 text-xs text-[#F3E4C6]/80">
                <p className="inline-flex items-center gap-1.5 font-semibold">
                  {paymentMode === 'ONLINE' ? (
                    <Wifi className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                  ) : (
                    <WifiOff className="w-3.5 h-3.5 text-[#FFB020]" aria-hidden="true" />
                  )}
                  Mode: {paymentMode}
                </p>
                <p className="text-[#F3E4C6]/75 tabular-nums">
                  DEMO Available: {formatPaiseAsInr(walletSnapshot.available_balance)}
                </p>
              </div>
            </div>

            {rupeesToPaise(activeIntent.amount) > walletSnapshot.available_balance && (
              <div className="rounded-xl bg-[#FFB020]/15 border border-[#FFB020]/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#F3E4C6]">
                <span>
                  Insufficient DEMO available balance ({formatPaiseAsInr(walletSnapshot.available_balance)}). Add DEMO credits before authorizing.
                </span>
                {onOpenWalletAddMoney && (
                  <button
                    type="button"
                    onClick={onOpenWalletAddMoney}
                    className="min-h-[34px] px-3 rounded-lg bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Add DEMO Money
                  </button>
                )}
              </div>
            )}

            <dl className="pt-3 border-t border-[#F3E4C6]/15 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-[#F3E4C6]/60">Payment note</dt>
                <dd className="font-semibold text-[#F3E4C6] mt-0.5">
                  {note.trim() || 'No note added'}
                </dd>
              </div>
              <div>
                <dt className="text-[#F3E4C6]/60">Wallet ID</dt>
                <dd
                  className="font-medium text-[#F3E4C6]/80 mt-0.5 break-all"
                  style={{ fontFamily: walletSnapshot.wallet_id ? 'var(--font-mono)' : undefined }}
                >
                  {walletSnapshot.wallet_id ?? 'Not yet provisioned (Demo Wallet)'}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[#F3E4C6]/60">Bound Intent ID</dt>
                <dd
                  className="font-medium text-[#F3E4C6]/80 break-all mt-0.5"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {activeIntent.intent_id}
                </dd>
              </div>
            </dl>
          </div>

          {/* Modify Details Form (invalidates any previous approval) */}
          {isEditing && (
            <form
              onSubmit={handleSaveModifiedDetails}
              noValidate
              className="rounded-2xl bg-[#F3E4C6]/75 border border-[#102342]/16 p-4 sm:p-5 space-y-4"
            >
              <div className="space-y-0.5">
                <p className="text-sm font-bold text-[#102342]">Modify payment details</p>
                <p className="text-xs text-[#102342]/70">
                  Saving changes generates a new intent ID and requires fresh confirmation.
                </p>
              </div>

              {editError && <FeedbackBanner tone="error">{editError}</FeedbackBanner>}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1">
                  <label
                    htmlFor="edit-payment-recipient"
                    className="block text-xs font-semibold text-[#102342]"
                  >
                    Recipient
                  </label>
                  <select
                    id="edit-payment-recipient"
                    value={editRecipientId}
                    onChange={(e) => setEditRecipientId(e.target.value)}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#FAF3E3] border border-[#102342]/18 text-sm font-medium text-[#102342]"
                  >
                    {DEVELOPMENT_CONTACTS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName} ({c.maskedMobile})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="edit-payment-amount"
                    className="block text-xs font-semibold text-[#102342]"
                  >
                    Amount (INR)
                  </label>
                  <input
                    id="edit-payment-amount"
                    type="text"
                    inputMode="decimal"
                    value={editAmountText}
                    onChange={(e) => setEditAmountText(e.target.value)}
                    placeholder="e.g., 500"
                    className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#FAF3E3] border border-[#102342]/18 text-sm font-semibold tabular-nums text-[#102342]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="edit-payment-note"
                  className="block text-xs font-semibold text-[#102342]"
                >
                  Optional payment note
                </label>
                <input
                  id="edit-payment-note"
                  type="text"
                  maxLength={80}
                  value={editNoteText}
                  onChange={(e) => setEditNoteText(e.target.value)}
                  placeholder="Personal transfer"
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#FAF3E3] border border-[#102342]/18 text-sm text-[#102342]"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-[#102342]/20 text-xs font-semibold text-[#102342] hover:bg-[#102342]/8 cursor-pointer"
                >
                  Cancel edit
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-xs font-semibold text-[#102342] cursor-pointer"
                >
                  Update &amp; Reconfirm
                </button>
              </div>
            </form>
          )}

          {/* Stage 13: VoicePay Payment Guard */}
          {!isEditing && (
            <div
              className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                paymentGuard?.analysis.classification === 'DANGEROUS'
                  ? 'bg-[#FEF2F2] border-[#DC2626]/35 text-[#7F1D1D]'
                  : paymentGuard?.analysis.classification === 'SUSPICIOUS'
                    ? 'bg-[#FFFBEB] border-[#D97706]/40 text-[#78350F]'
                    : paymentGuard?.analysis.classification === 'UNKNOWN'
                      ? 'bg-[#F8FAFC] border-[#102342]/20 text-[#102342]'
                      : 'bg-[#F0FDF4] border-[#15803D]/25 text-[#14532D]'
              }`}
              role="region"
              aria-label="VoicePay Payment Guard"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5 min-w-0">
                  {isEvaluatingGuard ? (
                    <Loader2 className="w-4.5 h-4.5 animate-spin shrink-0 mt-0.5 text-[#102342]" aria-hidden="true" />
                  ) : paymentGuard?.analysis.classification === 'DANGEROUS' ? (
                    <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-[#DC2626]" aria-hidden="true" />
                  ) : paymentGuard?.analysis.classification === 'SUSPICIOUS' ? (
                    <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[#D97706]" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5 text-[#15803D]" aria-hidden="true" />
                  )}

                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-bold tracking-tight">
                        {isEvaluatingGuard
                          ? 'VoicePay Payment Guard · Checking payment safety…'
                          : paymentGuard?.blocked
                            ? 'Payment Blocked by VoicePay Shield'
                            : paymentGuard?.analysis.classification === 'SUSPICIOUS'
                              ? 'VoicePay Payment Guard · Suspicious Indicators'
                              : paymentGuard?.analysis.classification === 'UNKNOWN'
                                ? 'VoicePay Payment Guard · Verification Incomplete'
                                : 'VoicePay Payment Guard · No Warning Indicators Detected'}
                      </p>
                      {paymentGuard && !isEvaluatingGuard && (
                        <span
                          className="text-[11px] font-semibold tabular-nums opacity-80"
                          style={{ fontFamily: 'var(--font-mono)' }}
                        >
                          Score {paymentGuard.analysis.risk_score}/100
                        </span>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed opacity-90">
                      {paymentGuard
                        ? paymentGuard.analysis.recommended_action
                        : 'Checking recipient, note, and any attached payment link or request message.'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowGuardInputs((prev) => !prev)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-current/20 hover:bg-black/5 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{showGuardInputs ? 'Hide check inputs' : 'Check a link or message'}</span>
                  {showGuardInputs ? (
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>

              {/* Reasons list when suspicious, dangerous, or unknown */}
              {paymentGuard &&
                paymentGuard.analysis.classification !== 'SAFE' &&
                paymentGuard.analysis.reasons.length > 0 && (
                  <ul className="list-disc pl-5 space-y-1 text-xs leading-relaxed">
                    {paymentGuard.analysis.reasons.slice(0, 4).map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                )}

              {/* Optional paste box for payment link or message */}
              {showGuardInputs && (
                <div className="pt-2 border-t border-current/15 space-y-2.5">
                  <p className="text-[11px] opacity-85">
                    Did this payment request come from a link, SMS, WhatsApp, or email? Paste it
                    below so VoicePay Shield can check it before you authorize payment.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={guardPaymentUrl}
                      onChange={(e) => setGuardPaymentUrl(e.target.value)}
                      placeholder="Optional payment URL (e.g. https://...)"
                      aria-label="Optional payment URL to inspect"
                      className="w-full min-h-[42px] px-3 rounded-xl bg-white border border-[#102342]/20 text-xs text-[#102342] placeholder:text-[#102342]/45"
                    />
                    <input
                      type="text"
                      value={guardSourceMessage}
                      onChange={(e) => setGuardSourceMessage(e.target.value)}
                      placeholder="Optional request message text..."
                      aria-label="Optional payment request message to inspect"
                      className="w-full min-h-[42px] px-3 rounded-xl bg-white border border-[#102342]/20 text-xs text-[#102342] placeholder:text-[#102342]/45"
                    />
                  </div>
                </div>
              )}

              {/* Mandatory explicit confirmation checkbox for WARN_AND_CONFIRM / CAUTION_ALLOW */}
              {paymentGuard?.requires_additional_confirmation && !paymentGuard.blocked && (
                <label className="flex items-start gap-2.5 pt-2 border-t border-current/15 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={guardAdditionalConfirmed}
                    onChange={(e) => setGuardAdditionalConfirmed(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#102342] cursor-pointer"
                  />
                  <span className="text-xs font-semibold leading-snug">
                    I have independently verified this recipient and payment request, and I want to
                    continue to authentication.
                  </span>
                </label>
              )}
            </div>
          )}

          {/* Voice Confirmation Box */}
          {!isEditing && (
            <div className="rounded-2xl bg-[#F3E4C6]/65 border border-[#102342]/12 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-[#102342]">Voice confirmation prompt</p>
                  <p className="text-sm text-[#102342]/85 leading-relaxed">
                    &ldquo;{buildVoiceConfirmationPrompt(activeIntent)}&rdquo;
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    speakAssistantMessage(
                      buildVoiceConfirmationPrompt(activeIntent),
                      activeIntent.recognition_language,
                      true,
                    )
                  }
                  aria-label="Read confirmation details aloud"
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-[#FAF3E3] border border-[#102342]/15 hover:bg-[#102342]/8 flex items-center justify-center text-[#102342] shrink-0 cursor-pointer"
                >
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {!highValue &&
                speechSupported &&
                !isGuardBlocked &&
                !paymentGuard?.requires_additional_confirmation && (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={
                        isListeningConfirm
                          ? () => confirmSpeechRef.current?.stop()
                          : handleStartVoiceConfirmation
                      }
                      className={`min-h-[44px] px-4 rounded-xl font-semibold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                        isListeningConfirm
                          ? 'bg-[#FFB020] text-[#102342]'
                          : 'bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6]'
                      }`}
                    >
                      <Mic className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>
                        {isListeningConfirm
                          ? 'Listening… Tap to stop'
                          : 'Respond by Voice (YES / NO / CANCEL)'}
                      </span>
                    </button>
                    <span className="text-xs text-[#102342]/65">
                      Only an unambiguous YES proceeds.
                    </span>
                  </div>
                )}

              {voiceConfirmMessage && (
                <FeedbackBanner tone={voiceConfirmTone}>{voiceConfirmMessage}</FeedbackBanner>
              )}
            </div>
          )}

          {/* Explicit Touch Confirmation & Cancellation Controls */}
          {!isEditing && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              <button
                type="button"
                disabled={isGuardHoldingConfirmation || isEvaluatingGuard}
                onClick={() => proceedToAuthWithApproval('touch_confirm')}
                className="flex-1 min-h-[50px] px-6 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:bg-[#102342]/15 disabled:text-[#102342]/45 disabled:cursor-not-allowed active:scale-[0.99] text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
              >
                {isGuardBlocked ? (
                  <ShieldAlert className="w-4.5 h-4.5 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-4.5 h-4.5 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isGuardBlocked
                    ? 'Blocked by VoicePay Shield'
                    : isGuardNeedsAdditionalConfirm
                      ? 'Confirm Shield Warning Above First'
                      : 'Confirm Payment'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleCancel()}
                className="min-h-[50px] px-6 rounded-xl border border-[#102342]/22 hover:bg-[#102342]/8 active:scale-[0.99] text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
              >
                <X className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Cancel Payment</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* STEP 2: SECURE PAYMENT AUTHENTICATION */}
      {step === 'authenticating' && (
        <div className="space-y-5">
          {/* Compact Bound Intent Bar */}
          <div className="rounded-2xl bg-[#102342] text-[#F3E4C6] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs text-[#F3E4C6]/65">Explicitly approved for</p>
              <p className="text-base font-bold text-[#F3E4C6]">
                {formatInrAmount(activeIntent.amount)} to {activeIntent.recipient_name}
              </p>
              <p
                className="text-xs text-[#F3E4C6]/75 tabular-nums"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {activeIntent.recipient_mobile_masked}
                {note.trim() ? ` · ${note.trim()}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                invalidateApprovalAndAuth();
                setStep('review');
              }}
              className="min-h-[40px] px-3 rounded-xl border border-[#F3E4C6]/25 hover:bg-[#F3E4C6]/10 text-xs font-semibold text-[#F3E4C6] cursor-pointer whitespace-nowrap"
            >
              Back to review
            </button>
          </div>

          {/* WebAuthn / Passkey Status Disclosure */}
          <FeedbackBanner tone="info" title="Biometric / WebAuthn Passkey status">
            {webAuthnReport
              ? webAuthnReport.statusSummary
              : 'Checking browser WebAuthn/passkey support…'}
          </FeedbackBanner>

          {/* Standard (≤ ₹2,000) method selector vs High-Value (> ₹2,000) dual factor */}
          {!highValue ? (
            <div className="space-y-4">
              <div
                role="tablist"
                aria-label="Choose payment authentication method"
                className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#F3E4C6] dark:bg-[#0A1628] border border-[#102342]/12 dark:border-[#F3E4C6]/14"
              >
                <button
                  type="button"
                  role="tab"
                  disabled={!webAuthnReport?.browserSupportsWebAuthn}
                  aria-selected={selectedStandardMethod === 'webauthn_passkey'}
                  onClick={() => {
                    if (webAuthnReport?.browserSupportsWebAuthn) {
                      setSelectedStandardMethod('webauthn_passkey');
                    }
                  }}
                  className={`min-h-[44px] px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors ${
                    !webAuthnReport?.browserSupportsWebAuthn
                      ? 'opacity-45 cursor-not-allowed text-[#102342]/60 dark:text-[#F3E4C6]/50'
                      : selectedStandardMethod === 'webauthn_passkey'
                        ? 'bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342] cursor-pointer'
                        : 'text-[#102342]/75 dark:text-[#F3E4C6]/75 hover:text-[#102342] dark:hover:text-[#F3E4C6] cursor-pointer'
                  }`}
                >
                  Passkey / Biometrics
                </button>
                <button
                  type="button"
                  role="tab"
                  disabled={!symbolAuthEnabled}
                  aria-selected={selectedStandardMethod === 'symbol_sequence'}
                  onClick={() => {
                    if (symbolAuthEnabled) setSelectedStandardMethod('symbol_sequence');
                  }}
                  className={`min-h-[44px] px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors ${
                    !symbolAuthEnabled
                      ? 'opacity-45 cursor-not-allowed text-[#102342]/60 dark:text-[#F3E4C6]/50'
                      : selectedStandardMethod === 'symbol_sequence'
                        ? 'bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342] cursor-pointer'
                        : 'text-[#102342]/75 dark:text-[#F3E4C6]/75 hover:text-[#102342] dark:hover:text-[#F3E4C6] cursor-pointer'
                  }`}
                >
                  Private Symbol{!symbolAuthEnabled ? ' (Off)' : ''}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedStandardMethod === 'dev_password_fallback'}
                  onClick={() => setSelectedStandardMethod('dev_password_fallback')}
                  className={`min-h-[44px] px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    selectedStandardMethod === 'dev_password_fallback'
                      ? 'bg-[#102342] dark:bg-[#FFB020] text-[#F3E4C6] dark:text-[#102342]'
                      : 'text-[#102342]/75 dark:text-[#F3E4C6]/75 hover:text-[#102342] dark:hover:text-[#F3E4C6]'
                  }`}
                >
                  Account Password
                </button>
              </div>

              {selectedStandardMethod === 'webauthn_passkey' &&
              webAuthnReport?.browserSupportsWebAuthn ? (
                <PasskeyFactorCard
                  verified={passkeyVerified}
                  proof={passkeyProof}
                  error={passkeyError}
                  isBusy={isVerifyingPasskey}
                  onTrigger={handleVerifyPasskey}
                />
              ) : selectedStandardMethod === 'symbol_sequence' && symbolAuthEnabled ? (
                <SymbolSequenceAuth
                  userId={user.id}
                  isVerified={symbolVerified}
                  onVerified={() => setSymbolVerified(true)}
                />
              ) : (
                <PasswordFactorCard
                  verified={passwordVerified}
                  password={passwordInput}
                  error={passwordError}
                  isBusy={isVerifyingPassword}
                  onPasswordChange={(val) => {
                    setPasswordInput(val);
                    setPasswordError(null);
                  }}
                  onSubmit={handleVerifyPassword}
                />
              )}
            </div>
          ) : (
            /* High-Value (> ₹2,000): Require 2 distinct factors (Passkey + fallback OR Symbol + Password) */
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 px-1 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-[#C47F05]" aria-hidden="true" />
                  Stronger authentication required (complete any 2 factors)
                </span>
                <span className="tabular-nums">
                  {(passkeyVerified ? 1 : 0) +
                    (symbolVerified ? 1 : 0) +
                    (passwordVerified ? 1 : 0)}{' '}
                  / 2 completed
                </span>
              </div>

              {webAuthnReport?.browserSupportsWebAuthn && (
                <PasskeyFactorCard
                  verified={passkeyVerified}
                  proof={passkeyProof}
                  error={passkeyError}
                  isBusy={isVerifyingPasskey}
                  onTrigger={handleVerifyPasskey}
                />
              )}

              <SymbolSequenceAuth
                userId={user.id}
                isVerified={symbolVerified}
                onVerified={() => setSymbolVerified(true)}
              />

              <PasswordFactorCard
                verified={passwordVerified}
                password={passwordInput}
                error={passwordError}
                isBusy={isVerifyingPassword}
                onPasswordChange={(val) => {
                  setPasswordInput(val);
                  setPasswordError(null);
                }}
                onSubmit={handleVerifyPassword}
              />
            </div>
          )}

          {authError && <FeedbackBanner tone="error">{authError}</FeedbackBanner>}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
            <button
              type="button"
              disabled={!isAuthReady}
              onClick={handleAuthorizeAndProcess}
              className="flex-1 min-h-[50px] px-6 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="w-4.5 h-4.5 shrink-0" aria-hidden="true" />
              <span>Authorize &amp; Process Demo Payment</span>
            </button>

            <button
              type="button"
              onClick={() => handleCancel()}
              className="min-h-[50px] px-6 rounded-xl border border-[#102342]/22 hover:bg-[#102342]/8 text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <X className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: PROCESSING STATE */}
      {step === 'processing' && (
        <div className="py-10 flex flex-col items-center justify-center text-center space-y-4">
          <span className="w-14 h-14 rounded-full bg-[#102342] text-[#FFB020] flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <p className="text-base font-bold text-[#102342]">
              Validating approval and processing demo payment…
            </p>
            <p className="text-xs text-[#102342]/70">
              DEMO TRANSACTION — NO REAL MONEY TRANSFERRED
            </p>
          </div>
        </div>
      )}
    </motion.section>
  );
}

function PasswordFactorCard({
  verified,
  password,
  error,
  isBusy,
  onPasswordChange,
  onSubmit,
}: {
  verified: boolean;
  password: string;
  error: string | null;
  isBusy: boolean;
  onPasswordChange: (val: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  if (verified) {
    return (
      <div className="rounded-2xl bg-[#F0FDF4] border border-[#15803D]/25 px-4 py-3.5 flex items-center gap-2.5">
        <CheckCircle2 className="w-5 h-5 text-[#15803D] shrink-0" aria-hidden="true" />
        <div>
          <p className="text-sm font-semibold text-[#14532D]">
            Account password verified
          </p>
          <p className="text-xs text-[#14532D]/80">
            Development password fallback complete for this payment intent.
          </p>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="rounded-2xl bg-[#F3E4C6]/65 border border-[#102342]/14 p-4 sm:p-5 space-y-4"
    >
      <div className="flex items-start gap-2.5">
        <KeyRound className="w-4.5 h-4.5 text-[#C47F05] mt-0.5 shrink-0" aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="text-sm font-bold text-[#102342]">
            Account password verification (development fallback)
          </p>
          <p className="text-xs text-[#102342]/70">
            Re-enter your registered VoicePay account password. Verified against your salted
            hash without storing plaintext.
          </p>
        </div>
      </div>

      {error && (
        <FeedbackBanner tone="error">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {error}
          </span>
        </FeedbackBanner>
      )}

      <PasswordInput
        id="payment-auth-password"
        label="VoicePay account password"
        value={password}
        onChange={onPasswordChange}
        placeholder="Enter your password"
        autoComplete="current-password"
        disabled={isBusy}
      />

      <button
        type="submit"
        disabled={isBusy}
        className="w-full min-h-[46px] px-5 rounded-xl bg-[#102342] hover:bg-[#1B345E] disabled:opacity-60 text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
      >
        {isBusy ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span>Verifying password…</span>
          </>
        ) : (
          <span>Verify Password</span>
        )}
      </button>
    </form>
  );
}

function PasskeyFactorCard({
  verified,
  proof,
  error,
  isBusy,
  onTrigger,
}: {
  verified: boolean;
  proof: WebAuthnAssertionProof | null;
  error: string | null;
  isBusy: boolean;
  onTrigger: () => void;
}) {
  if (verified && proof) {
    return (
      <div className="rounded-2xl bg-[#F0FDF4] border border-[#15803D]/25 px-4 py-3.5 flex items-center gap-2.5">
        <CheckCircle2 className="w-5 h-5 text-[#15803D] shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#14532D]">
            Biometric Passkey Verified &amp; Bound
          </p>
          <p className="text-xs text-[#14532D]/80 truncate">
            Credential {proof.credentialId.slice(0, 14)}…
            {proof.transactionBindingHash
              ? ` · SHA-256 ${proof.transactionBindingHash.slice(0, 12)}…`
              : ''}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/65 border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-4 sm:p-5 space-y-3.5">
      <div className="flex items-start gap-2.5">
        <Fingerprint className="w-5 h-5 text-[#C47F05] mt-0.5 shrink-0" aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="text-sm font-bold text-[#102342] dark:text-[#F3E4C6]">
            Device Biometrics / Passkey Confirmation
          </p>
          <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75">
            Verify using your device&apos;s fingerprint, face authentication, or screen lock.
            Cryptographically bound to this exact payment intent.
          </p>
        </div>
      </div>

      {error && (
        <FeedbackBanner tone="error">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {error}
          </span>
        </FeedbackBanner>
      )}

      <button
        type="button"
        onClick={onTrigger}
        disabled={isBusy}
        className="w-full min-h-[46px] px-5 rounded-xl bg-[#102342] hover:bg-[#1B345E] dark:bg-[#FFB020] dark:hover:bg-[#ECA014] disabled:opacity-60 text-[#FAF3E3] dark:text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
      >
        {isBusy ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span>Waiting for device biometric prompt…</span>
          </>
        ) : (
          <>
            <Fingerprint className="w-4 h-4" aria-hidden="true" />
            <span>Verify with Device Passkey</span>
          </>
        )}
      </button>
    </div>
  );
}

