import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_VOICE_LANGUAGE, findVoiceLanguage } from '../constants/voice';
import {
  commandParser,
  extractStandaloneRecipient,
} from '../services/voice/commandParser';
import {
  formatInrAmount,
  parseIndianRupeeAmount,
} from '../services/voice/indianAmountParser';
import { preparePaymentIntent } from '../services/voice/paymentIntentService';
import {
  matchRecipient,
  resolveDisambiguationReply,
} from '../services/voice/recipientMatcher';
import {
  isSpeechRecognitionSupported,
  SpeechRecognitionController,
  SpeechRecognitionErrorKind,
} from '../services/voice/speechRecognitionService';
import {
  cancelSpeechSynthesis,
  isSpeechSynthesisSupported,
  speakAssistantMessage,
} from '../services/voice/speechSynthesisService';
import {
  CommandIntentType,
  DevContact,
  MicState,
  PendingPaymentDraft,
  PreparedPaymentIntent,
  VoiceConversationItem,
  VoiceLanguageCode,
} from '../types/voice';
import { formatPaiseAsInr, rupeesToPaise } from '../utils/money';
import { validateTransferLimitsAgainstPolicy } from '../services/wallet/walletPolicyService';
import { walletService } from '../services/wallet/walletService';
import { transactionHistoryService } from '../services/transactions/transactionHistoryService';

const INITIAL_ASSISTANT_MESSAGE =
  "Hello! I'm your VoicePay Assistant. Tap the microphone or type a command such as \"Pay 500 rupees to Rahul\". What would you like to do?";

function formatNow(): string {
  return new Date().toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function makeMessageId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function useVoiceCommandSession(userId?: string) {
  const speechSupported = isSpeechRecognitionSupported();
  const ttsSupported = isSpeechSynthesisSupported();

  const [language, setLanguageState] = useState<VoiceLanguageCode>(
    DEFAULT_VOICE_LANGUAGE,
  );
  const [ttsEnabled, setTtsEnabled] = useState<boolean>(ttsSupported);
  const [micState, setMicState] = useState<MicState>(
    speechSupported ? 'idle' : 'unsupported',
  );
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [recognizedText, setRecognizedText] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(
    speechSupported
      ? null
      : 'Voice recognition is not supported in this browser. Use the text input to type commands.',
  );
  const [messages, setMessages] = useState<VoiceConversationItem[]>(() => [
    {
      id: 'welcome-assistant-msg',
      sender: 'assistant',
      text: INITIAL_ASSISTANT_MESSAGE,
      timestamp: formatNow(),
    },
  ]);
  const [pendingDraft, setPendingDraft] = useState<PendingPaymentDraft | null>(null);
  const [preparedIntent, setPreparedIntent] = useState<PreparedPaymentIntent | null>(null);

  const controllerRef = useRef<SpeechRecognitionController | null>(null);
  const pendingDraftRef = useRef<PendingPaymentDraft | null>(null);
  const languageRef = useRef<VoiceLanguageCode>(language);
  const ttsEnabledRef = useRef<boolean>(ttsEnabled);

  pendingDraftRef.current = pendingDraft;
  languageRef.current = language;
  ttsEnabledRef.current = ttsEnabled;

  // Initialize and clean up speech recognition + synthesis listeners on unmount
  useEffect(() => {
    controllerRef.current = new SpeechRecognitionController();
    return () => {
      controllerRef.current?.dispose();
      controllerRef.current = null;
      cancelSpeechSynthesis();
    };
  }, []);

  const appendMessage = useCallback(
    (item: Omit<VoiceConversationItem, 'id' | 'timestamp'>) => {
      setMessages((prev) => [
        ...prev,
        {
          ...item,
          id: makeMessageId(item.sender),
          timestamp: formatNow(),
        },
      ]);
    },
    [],
  );

  const speak = useCallback((text: string) => {
    speakAssistantMessage(text, languageRef.current, ttsEnabledRef.current);
  }, []);

  const finalizePreparedIntent = useCallback(
    (params: {
      amount: number;
      amountExpression: string | null;
      recipient: DevContact;
      originalCommand: string;
      confidence: number;
      spokenPrefix?: string;
    }) => {
      try {
        // Stage 6 policy limit check before preparing payment intent (never deducts funds)
        if (userId) {
          const amountPaise = rupeesToPaise(params.amount);
          const dailyUsedPaise = walletService.getDailyTransferredPaise(userId);
          const policyCheck = validateTransferLimitsAgainstPolicy(
            amountPaise,
            dailyUsedPaise,
          );
          if (!policyCheck.allowed) {
            const limitMessage =
              policyCheck.error ??
              'This transfer amount exceeds your DEMO wallet policy limits.';
            setPendingDraft(null);
            setPreparedIntent(null);
            setMicState('error');
            setStatusMessage(limitMessage);
            appendMessage({
              sender: 'assistant',
              text: `${limitMessage} Please enter a smaller amount within your DEMO Wallet limits.`,
              intentTag: 'SEND_MONEY',
            });
            speak(limitMessage);
            return;
          }
        }

        const intent = preparePaymentIntent({
          amount: params.amount,
          recipient: params.recipient,
          originalCommand: params.originalCommand,
          recognitionLanguage: languageRef.current,
          parsingConfidence: params.confidence,
        });

        setPendingDraft(null);
        setPreparedIntent(intent);
        setMicState('recognized');
        setStatusMessage(
          `Prepared payment intent for ${formatInrAmount(intent.amount)} to ${intent.recipient_name}.`,
        );

        const formattedAmount = formatInrAmount(intent.amount);
        const replyText = `I understood your request to send ${formattedAmount} to ${intent.recipient_name}. Please review and confirm the payment details in the confirmation card. No funds have been transferred.`;

        appendMessage({
          sender: 'assistant',
          text: replyText,
          intentTag: 'SEND_MONEY',
          preparedIntent: intent,
        });
      } catch {
        setMicState('error');
        setStatusMessage('Unable to prepare payment intent from the provided details.');
        appendMessage({
          sender: 'assistant',
          text: 'Something went wrong while preparing the payment details. Please try stating your command again.',
        });
      }
    },
    [appendMessage, speak, userId],
  );

  const askForRecipientDisambiguation = useCallback(
    (
      candidates: DevContact[],
      queryLabel: string,
      draft: Omit<PendingPaymentDraft, 'awaiting' | 'candidateRecipients'>,
      spokenPrefix?: string,
    ) => {
      setPendingDraft({
        ...draft,
        candidateRecipients: candidates,
        awaiting: 'disambiguation',
      });
      setPreparedIntent(null);
      setMicState('clarification_required');

      const prompt = `I found ${candidates.length} matching contacts. Which ${queryLabel} would you like to pay?`;
      setStatusMessage(prompt);

      appendMessage({
        sender: 'assistant',
        text: prompt,
        intentTag: 'SEND_MONEY',
        contactOptions: candidates,
      });

      const ttsPrompt = spokenPrefix ? `${spokenPrefix} ${prompt}` : prompt;
      speak(ttsPrompt);
    },
    [appendMessage, speak],
  );

  const cancelCurrentFlow = useCallback(
    (announceInChat = true) => {
      controllerRef.current?.abort();
      cancelSpeechSynthesis();
      setInterimTranscript('');
      setPendingDraft(null);
      setPreparedIntent(null);
      setMicState(speechSupported ? 'idle' : 'unsupported');
      setStatusMessage('Command cancelled.');

      if (announceInChat) {
        appendMessage({
          sender: 'assistant',
          text: 'Command cancelled. Temporary recipient and amount details have been cleared. No payment was made.',
          intentTag: 'CANCEL',
        });
        speak('Command cancelled.');
      }
    },
    [appendMessage, speak, speechSupported],
  );

  const handleRecipientResolution = useCallback(
    (params: {
      amount: number;
      amountExpression: string | null;
      recipientQuery: string | null;
      recipientMobileQuery: string | null;
      originalCommand: string;
      confidence: number;
      spokenPrefix?: string;
    }) => {
      const match = matchRecipient(
        params.recipientQuery,
        params.recipientMobileQuery,
      );

      if (match.status === 'unique' && match.matches[0]) {
        finalizePreparedIntent({
          amount: params.amount,
          amountExpression: params.amountExpression,
          recipient: match.matches[0],
          originalCommand: params.originalCommand,
          confidence: params.confidence,
          spokenPrefix: params.spokenPrefix,
        });
        return;
      }

      if (match.status === 'multiple') {
        const displayQuery = params.recipientQuery ?? 'contact';
        askForRecipientDisambiguation(
          match.matches,
          displayQuery,
          {
            originalCommand: params.originalCommand,
            amount: params.amount,
            amountExpression: params.amountExpression,
            recipientQuery: params.recipientQuery,
            recipient: null,
            confidence: params.confidence,
          },
          params.spokenPrefix,
        );
        return;
      }

      // No matching contact found -> keep amount in context so user doesn't have to repeat it
      const unknownLabel = params.recipientMobileQuery ?? params.recipientQuery ?? 'that recipient';
      const formattedAmount = formatInrAmount(params.amount);
      setPendingDraft({
        originalCommand: params.originalCommand,
        amount: params.amount,
        amountExpression: params.amountExpression,
        recipientQuery: null,
        recipient: null,
        candidateRecipients: [],
        awaiting: 'recipient',
        confidence: params.confidence,
      });
      setPreparedIntent(null);
      setMicState('clarification_required');

      const errorReply = `I couldn't find "${unknownLabel}" in the development contacts list. Who would you like to send ${formattedAmount} to? Available development contacts: Rahul Kumar, Rahul Sharma, Priya Nair, Amit Kumar, and Sneha Rao.`;
      setStatusMessage(`No matching contact found for "${unknownLabel}".`);

      appendMessage({
        sender: 'assistant',
        text: errorReply,
        intentTag: 'SEND_MONEY',
      });
      speak(`I could not find ${unknownLabel}. Who would you like to send ${formattedAmount} to?`);
    },
    [appendMessage, askForRecipientDisambiguation, finalizePreparedIntent, speak],
  );

  const processUserInput = useCallback(
    (
      rawText: string,
      source: 'voice' | 'text',
      speechConfidence: number | null = null,
    ) => {
      const trimmed = rawText.trim();
      if (!trimmed) return;

      setMicState('processing');
      setInterimTranscript('');
      setRecognizedText(trimmed);

      appendMessage({
        sender: 'user',
        text: trimmed,
        source,
      });

      const spokenPrefix = source === 'voice' ? `I heard: ${trimmed}.` : undefined;

      try {
        const parsed = commandParser.parseCommand(trimmed);
        const activeDraft = pendingDraftRef.current;

        // 1. Always respect cancellation immediately
        if (parsed.intent === 'CANCEL') {
          cancelCurrentFlow(true);
          return;
        }

        // 2. Handle follow-up replies when a clarification draft is active
        const isFreshStandaloneCommand =
          parsed.intent === 'CHECK_BALANCE' ||
          parsed.intent === 'SHOW_HISTORY' ||
          (parsed.intent === 'SEND_MONEY' &&
            /\b(?:pay|send|transfer|give|remit)\b/i.test(trimmed) &&
            parsed.amount !== null &&
            Boolean(parsed.recipientQuery || parsed.recipientMobileQuery));

        if (activeDraft && !isFreshStandaloneCommand) {
          // 2a. Waiting for user to choose among multiple matching contacts
          if (activeDraft.awaiting === 'disambiguation') {
            const chosen = resolveDisambiguationReply(
              trimmed,
              activeDraft.candidateRecipients,
            );

            if (!chosen) {
              setMicState('clarification_required');
              const retryMsg =
                'Please select one of the matching contacts below, say their full name, or say "Cancel".';
              setStatusMessage(retryMsg);
              appendMessage({
                sender: 'assistant',
                text: retryMsg,
                contactOptions: activeDraft.candidateRecipients,
              });
              speak('Please choose one of the matching contacts or say cancel.');
              return;
            }

            if (activeDraft.amount !== null) {
              finalizePreparedIntent({
                amount: activeDraft.amount,
                amountExpression: activeDraft.amountExpression,
                recipient: chosen,
                originalCommand: `${activeDraft.originalCommand} -> ${chosen.fullName}`,
                confidence: Math.max(activeDraft.confidence, 0.92),
                spokenPrefix,
              });
            } else {
              setPendingDraft({
                ...activeDraft,
                recipient: chosen,
                candidateRecipients: [],
                awaiting: 'amount',
              });
              setMicState('clarification_required');
              const prompt = `How much would you like to send to ${chosen.fullName}?`;
              setStatusMessage(prompt);
              appendMessage({
                sender: 'assistant',
                text: prompt,
                intentTag: 'SEND_MONEY',
              });
              speak(prompt);
            }
            return;
          }

          // 2b. Waiting for missing amount
          if (activeDraft.awaiting === 'amount') {
            const amountResult = parseIndianRupeeAmount(trimmed);
            if (amountResult.status === 'invalid') {
              setMicState('clarification_required');
              const errMsg = amountResult.error ?? 'Please enter a valid positive INR amount.';
              setStatusMessage(errMsg);
              appendMessage({
                sender: 'assistant',
                text: errMsg,
                intentTag: 'SEND_MONEY',
              });
              speak(errMsg);
              return;
            }

            if (amountResult.status === 'missing' || amountResult.value === null) {
              setMicState('clarification_required');
              const targetName =
                activeDraft.recipient?.fullName ?? activeDraft.recipientQuery ?? 'the recipient';
              const prompt = `I didn't catch an amount. How much would you like to send to ${targetName}?`;
              setStatusMessage(prompt);
              appendMessage({
                sender: 'assistant',
                text: prompt,
                intentTag: 'SEND_MONEY',
              });
              speak(`How much would you like to send to ${targetName}?`);
              return;
            }

            const combinedCommand = `${activeDraft.originalCommand} (${trimmed})`;
            if (activeDraft.recipient) {
              finalizePreparedIntent({
                amount: amountResult.value,
                amountExpression: amountResult.rawExpression,
                recipient: activeDraft.recipient,
                originalCommand: combinedCommand,
                confidence: Math.max(activeDraft.confidence, 0.92),
                spokenPrefix,
              });
              return;
            }

            handleRecipientResolution({
              amount: amountResult.value,
              amountExpression: amountResult.rawExpression,
              recipientQuery: activeDraft.recipientQuery,
              recipientMobileQuery: null,
              originalCommand: combinedCommand,
              confidence: Math.max(activeDraft.confidence, 0.9),
              spokenPrefix,
            });
            return;
          }

          // 2c. Waiting for missing recipient (amount already known)
          if (activeDraft.awaiting === 'recipient' && activeDraft.amount !== null) {
            const { recipientQuery, recipientMobileQuery } =
              extractStandaloneRecipient(trimmed);
            if (!recipientQuery && !recipientMobileQuery) {
              setMicState('clarification_required');
              const prompt = `Who would you like to send ${formatInrAmount(activeDraft.amount)} to?`;
              setStatusMessage(prompt);
              appendMessage({
                sender: 'assistant',
                text: prompt,
                intentTag: 'SEND_MONEY',
              });
              speak(prompt);
              return;
            }

            handleRecipientResolution({
              amount: activeDraft.amount,
              amountExpression: activeDraft.amountExpression,
              recipientQuery,
              recipientMobileQuery,
              originalCommand: `${activeDraft.originalCommand} -> ${trimmed}`,
              confidence: Math.max(activeDraft.confidence, 0.9),
              spokenPrefix,
            });
            return;
          }

          // 2d. Waiting for both recipient and amount (after "Send money.")
          if (activeDraft.awaiting === 'amount_and_recipient') {
            const amountResult = parseIndianRupeeAmount(trimmed);
            if (amountResult.status === 'invalid') {
              setMicState('clarification_required');
              const errMsg = amountResult.error ?? 'Please provide a valid INR amount.';
              setStatusMessage(errMsg);
              appendMessage({
                sender: 'assistant',
                text: errMsg,
                intentTag: 'SEND_MONEY',
              });
              speak(errMsg);
              return;
            }

            const reparsed = commandParser.parseCommand(`pay ${trimmed}`);
            const recipientQuery =
              reparsed.recipientQuery ??
              (amountResult.status === 'missing'
                ? extractStandaloneRecipient(trimmed).recipientQuery
                : null);
            const recipientMobileQuery =
              reparsed.recipientMobileQuery ??
              extractStandaloneRecipient(trimmed).recipientMobileQuery;

            if (amountResult.status === 'valid' && amountResult.value !== null) {
              if (recipientQuery || recipientMobileQuery) {
                handleRecipientResolution({
                  amount: amountResult.value,
                  amountExpression: amountResult.rawExpression,
                  recipientQuery,
                  recipientMobileQuery,
                  originalCommand: `${activeDraft.originalCommand} -> ${trimmed}`,
                  confidence: 0.9,
                  spokenPrefix,
                });
                return;
              }
              setPendingDraft({
                ...activeDraft,
                amount: amountResult.value,
                amountExpression: amountResult.rawExpression,
                awaiting: 'recipient',
              });
              setMicState('clarification_required');
              const prompt = `Who would you like to send ${formatInrAmount(amountResult.value)} to?`;
              setStatusMessage(prompt);
              appendMessage({
                sender: 'assistant',
                text: prompt,
                intentTag: 'SEND_MONEY',
              });
              speak(prompt);
              return;
            }

            if (recipientQuery || recipientMobileQuery) {
              const match = matchRecipient(recipientQuery, recipientMobileQuery);
              if (match.status === 'none') {
                setMicState('clarification_required');
                const err = `I couldn't find "${recipientMobileQuery ?? recipientQuery}" in the development contacts list. Please tell me a valid recipient and amount.`;
                setStatusMessage(err);
                appendMessage({
                  sender: 'assistant',
                  text: err,
                  intentTag: 'SEND_MONEY',
                });
                speak('I could not find that contact. Please tell me the recipient and amount.');
                return;
              }

              setPendingDraft({
                ...activeDraft,
                recipientQuery: recipientQuery ?? recipientMobileQuery,
                recipient: match.status === 'unique' ? match.matches[0] : null,
                candidateRecipients: match.status === 'multiple' ? match.matches : [],
                awaiting: 'amount',
              });
              setMicState('clarification_required');
              const targetLabel =
                match.status === 'unique'
                  ? match.matches[0].fullName
                  : (recipientQuery ?? 'them');
              const prompt = `How much would you like to send to ${targetLabel}?`;
              setStatusMessage(prompt);
              appendMessage({
                sender: 'assistant',
                text: prompt,
                intentTag: 'SEND_MONEY',
              });
              speak(prompt);
              return;
            }

            setMicState('clarification_required');
            const prompt = 'Please tell me the recipient and amount (for example, "500 to Priya").';
            setStatusMessage(prompt);
            appendMessage({
              sender: 'assistant',
              text: prompt,
              intentTag: 'SEND_MONEY',
            });
            speak('Please tell me the recipient and amount.');
            return;
          }
        }

        // 3. Fresh command handling
        const blendedConfidence =
          speechConfidence !== null
            ? Math.round(((parsed.confidence * 0.7 + speechConfidence * 0.3) + Number.EPSILON) * 100) / 100
            : parsed.confidence;

        if (parsed.intent === 'CHECK_BALANCE') {
          setPendingDraft(null);
          setPreparedIntent(null);
          setMicState('recognized');
          setStatusMessage('Intent recognized: CHECK_BALANCE');

          if (userId) {
            const snapshot = walletService.getWalletSnapshot(userId);
            const availableText = formatPaiseAsInr(snapshot.available_balance);
            const totalText = formatPaiseAsInr(snapshot.total_wallet_value);
            const msg = `DEMO WALLET BALANCE — Available: ${availableText}, Reserved Offline: ${formatPaiseAsInr(snapshot.reserved_offline_balance)}, Pending Sync: ${formatPaiseAsInr(snapshot.pending_sync_balance)}, Total Wallet Value: ${totalText}. (Development DEMO INR credits only — no real money.)`;
            appendMessage({
              sender: 'assistant',
              text: msg,
              intentTag: 'CHECK_BALANCE',
            });
            speak(
              spokenPrefix
                ? `${spokenPrefix} Your demo wallet available balance is ${availableText}.`
                : `Your demo wallet available balance is ${availableText}.`,
            );
            return;
          }

          const msg =
            'I understood that you want to check your balance (CHECK_BALANCE). Open the Wallet screen from the menu to view your DEMO INR balance.';
          appendMessage({
            sender: 'assistant',
            text: msg,
            intentTag: 'CHECK_BALANCE',
          });
          speak(
            spokenPrefix
              ? `${spokenPrefix} Open the Wallet screen to view your demo balance.`
              : 'Open the Wallet screen to view your demo balance.',
          );
          return;
        }

        if (parsed.intent === 'SHOW_HISTORY') {
          setPendingDraft(null);
          setPreparedIntent(null);
          setMicState('recognized');
          setStatusMessage('Intent recognized: SHOW_HISTORY');

          const count = userId
            ? transactionHistoryService.getUserTransactionCountSnapshot(userId)
            : 0;
          const msg =
            count === 0
              ? 'You have 0 recorded DEMO transactions right now. Open Transaction History from the menu after adding DEMO credits or completing a payment.'
              : `You have ${count} recorded DEMO ${count === 1 ? 'transaction' : 'transactions'} on your account. Open Transaction History from the navigation menu to search, filter, and view receipts.`;

          appendMessage({
            sender: 'assistant',
            text: msg,
            intentTag: 'SHOW_HISTORY',
          });
          speak(
            spokenPrefix
              ? `${spokenPrefix} You have ${count} recorded demo ${count === 1 ? 'transaction' : 'transactions'}. Open Transaction History from the menu to inspect them.`
              : `You have ${count} recorded demo ${count === 1 ? 'transaction' : 'transactions'}. Open Transaction History from the menu to inspect them.`,
          );
          return;
        }

        if (parsed.intent === 'SEND_MONEY') {
          // 3a. Explicit invalid amount (zero, negative, >2 decimals, over limit, malformed)
          if (parsed.amountError) {
            setPendingDraft(null);
            setPreparedIntent(null);
            setMicState('error');
            setStatusMessage(parsed.amountError);
            appendMessage({
              sender: 'assistant',
              text: parsed.amountError,
              intentTag: 'SEND_MONEY',
            });
            speak(parsed.amountError);
            return;
          }

          const hasAmount = parsed.amount !== null;
          const hasRecipient = Boolean(
            parsed.recipientQuery || parsed.recipientMobileQuery,
          );

          // 3b. Missing both recipient and amount ("Send money.")
          if (!hasAmount && !hasRecipient) {
            setPendingDraft({
              originalCommand: trimmed,
              amount: null,
              amountExpression: null,
              recipientQuery: null,
              recipient: null,
              candidateRecipients: [],
              awaiting: 'amount_and_recipient',
              confidence: blendedConfidence,
            });
            setPreparedIntent(null);
            setMicState('clarification_required');
            const prompt = 'Please tell me the recipient and amount.';
            setStatusMessage(prompt);
            appendMessage({
              sender: 'assistant',
              text: prompt,
              intentTag: 'SEND_MONEY',
            });
            speak(spokenPrefix ? `${spokenPrefix} ${prompt}` : prompt);
            return;
          }

          // 3c. Recipient present, amount missing ("Pay Rahul." / "Pay Priya.")
          if (!hasAmount && hasRecipient) {
            const match = matchRecipient(
              parsed.recipientQuery,
              parsed.recipientMobileQuery,
            );
            if (match.status === 'none') {
              const unknownLabel = parsed.recipientMobileQuery ?? parsed.recipientQuery ?? 'that recipient';
              setPendingDraft(null);
              setPreparedIntent(null);
              setMicState('clarification_required');
              const errMsg = `I couldn't find "${unknownLabel}" in the development contacts list. Try Rahul Kumar, Rahul Sharma, Priya Nair, Amit Kumar, or Sneha Rao.`;
              setStatusMessage(`No matching contact for "${unknownLabel}".`);
              appendMessage({
                sender: 'assistant',
                text: errMsg,
                intentTag: 'SEND_MONEY',
              });
              speak(`I could not find ${unknownLabel} in your development contacts.`);
              return;
            }

            const targetDisplay =
              match.status === 'unique'
                ? match.matches[0].fullName
                : (parsed.recipientQuery ?? 'this contact');

            setPendingDraft({
              originalCommand: trimmed,
              amount: null,
              amountExpression: null,
              recipientQuery: parsed.recipientQuery ?? parsed.recipientMobileQuery,
              recipient: match.status === 'unique' ? match.matches[0] : null,
              candidateRecipients: match.status === 'multiple' ? match.matches : [],
              awaiting: 'amount',
              confidence: blendedConfidence,
            });
            setPreparedIntent(null);
            setMicState('clarification_required');

            const prompt = `How much would you like to send to ${targetDisplay}?`;
            setStatusMessage(prompt);
            appendMessage({
              sender: 'assistant',
              text: prompt,
              intentTag: 'SEND_MONEY',
            });
            speak(spokenPrefix ? `${spokenPrefix} ${prompt}` : prompt);
            return;
          }

          // 3d. Amount present, recipient missing ("Pay 500 rupees.")
          if (hasAmount && parsed.amount !== null && !hasRecipient) {
            setPendingDraft({
              originalCommand: trimmed,
              amount: parsed.amount,
              amountExpression: parsed.amountExpression,
              recipientQuery: null,
              recipient: null,
              candidateRecipients: [],
              awaiting: 'recipient',
              confidence: blendedConfidence,
            });
            setPreparedIntent(null);
            setMicState('clarification_required');

            const prompt = `Who would you like to send ${formatInrAmount(parsed.amount)} to?`;
            setStatusMessage(prompt);
            appendMessage({
              sender: 'assistant',
              text: prompt,
              intentTag: 'SEND_MONEY',
            });
            speak(spokenPrefix ? `${spokenPrefix} ${prompt}` : prompt);
            return;
          }

          // 3e. Both amount and recipient present
          if (hasAmount && parsed.amount !== null && hasRecipient) {
            handleRecipientResolution({
              amount: parsed.amount,
              amountExpression: parsed.amountExpression,
              recipientQuery: parsed.recipientQuery,
              recipientMobileQuery: parsed.recipientMobileQuery,
              originalCommand: trimmed,
              confidence: blendedConfidence,
              spokenPrefix,
            });
            return;
          }
        }

        // 4. Unknown command
        setMicState('recognized');
        setStatusMessage('Command not recognized as a payment instruction.');
        const unknownIntent: CommandIntentType = 'UNKNOWN';
        const unknownMsg =
          'I did not recognize a payment command. Try saying or typing "Pay 500 rupees to Rahul", "Send 250 to Priya", "Check balance", "Show history", or "Cancel".';
        appendMessage({
          sender: 'assistant',
          text: unknownMsg,
          intentTag: unknownIntent,
        });
        speak(
          spokenPrefix
            ? `${spokenPrefix} I did not recognize that command. Please try again.`
            : 'I did not recognize that command. Please try again.',
        );
      } catch {
        setMicState('error');
        setStatusMessage('An unexpected error occurred while processing your command.');
        appendMessage({
          sender: 'system',
          text: 'An unexpected error occurred while interpreting your command. Please try again.',
        });
      }
    },
    [
      appendMessage,
      cancelCurrentFlow,
      finalizePreparedIntent,
      handleRecipientResolution,
      speak,
    ],
  );

  const selectDisambiguatedContact = useCallback(
    (contact: DevContact) => {
      const draft = pendingDraftRef.current;
      if (!draft) return;

      appendMessage({
        sender: 'user',
        text: `Selected ${contact.fullName} (${contact.maskedMobile})`,
        source: 'text',
      });

      if (draft.amount !== null) {
        finalizePreparedIntent({
          amount: draft.amount,
          amountExpression: draft.amountExpression,
          recipient: contact,
          originalCommand: `${draft.originalCommand} -> ${contact.fullName}`,
          confidence: Math.max(draft.confidence, 0.94),
        });
      } else {
        setPendingDraft({
          ...draft,
          recipient: contact,
          candidateRecipients: [],
          awaiting: 'amount',
        });
        setMicState('clarification_required');
        const prompt = `How much would you like to send to ${contact.fullName}?`;
        setStatusMessage(prompt);
        appendMessage({
          sender: 'assistant',
          text: prompt,
          intentTag: 'SEND_MONEY',
        });
        speak(prompt);
      }
    },
    [appendMessage, finalizePreparedIntent, speak],
  );

  const startListening = useCallback(async () => {
    if (!speechSupported) {
      setMicState('unsupported');
      const msg =
        'Voice recognition is not supported in this browser. Please type your command in the chat panel instead.';
      setStatusMessage(msg);
      appendMessage({ sender: 'system', text: msg });
      return;
    }

    const controller = controllerRef.current;
    if (!controller || controller.active) return;

    // Silence any active speech synthesis before opening the microphone
    cancelSpeechSynthesis();
    setInterimTranscript('');
    setStatusMessage(null);

    await controller.start(languageRef.current, {
      onPermissionRequesting: () => {
        setMicState('requesting_permission');
        setStatusMessage('Requesting microphone permission…');
      },
      onStart: () => {
        setMicState('listening');
        setStatusMessage(
          `Listening (${findVoiceLanguage(languageRef.current).label})… Speak naturally.`,
        );
      },
      onInterimResult: (transcript) => {
        setInterimTranscript(transcript);
      },
      onFinalResult: (transcript, confidence) => {
        processUserInput(transcript, 'voice', confidence);
      },
      onError: (kind: SpeechRecognitionErrorKind, message: string) => {
        setInterimTranscript('');
        if (kind === 'unsupported') {
          setMicState('unsupported');
        } else if (kind === 'permission_denied') {
          setMicState('permission_denied');
        } else {
          setMicState('error');
        }
        setStatusMessage(message);
        appendMessage({ sender: 'system', text: message });
      },
      onEnd: (hadFinalResult, wasCancelled) => {
        setInterimTranscript('');
        if (wasCancelled) {
          setMicState(speechSupported ? 'idle' : 'unsupported');
          return;
        }
        // Only reset to idle if recognition ended silently without result or error
        if (!hadFinalResult) {
          setMicState((current) =>
            current === 'listening' || current === 'requesting_permission'
              ? 'idle'
              : current,
          );
        }
      },
    });
  }, [appendMessage, processUserInput, speechSupported]);

  const stopListening = useCallback(() => {
    controllerRef.current?.stop();
  }, []);

  const setLanguage = useCallback(
    (nextLang: VoiceLanguageCode) => {
      if (controllerRef.current?.active) {
        controllerRef.current.abort();
        setMicState(speechSupported ? 'idle' : 'unsupported');
      }
      setLanguageState(nextLang);
      const langMeta = findVoiceLanguage(nextLang);
      setStatusMessage(`Recognition language set to ${langMeta.label} (${langMeta.code}).`);
      appendMessage({
        sender: 'system',
        text: `Voice recognition language switched to ${langMeta.label} (${langMeta.code}).`,
      });
    },
    [appendMessage, speechSupported],
  );

  const toggleTts = useCallback(() => {
    setTtsEnabled((prev) => {
      const next = !prev;
      if (!next) {
        cancelSpeechSynthesis();
      }
      return next;
    });
  }, []);

  const clearPreparedIntent = useCallback(() => {
    cancelCurrentFlow(true);
  }, [cancelCurrentFlow]);

  const completePaymentSession = useCallback(
    (summaryText: string) => {
      setPendingDraft(null);
      setPreparedIntent(null);
      setMicState(speechSupported ? 'idle' : 'unsupported');
      setStatusMessage(summaryText);
      appendMessage({
        sender: 'system',
        text: summaryText,
      });
    },
    [appendMessage, speechSupported],
  );

  const updatePreparedIntent = useCallback((updatedIntent: PreparedPaymentIntent) => {
    setPreparedIntent(updatedIntent);
  }, []);

  const startPaymentForContact = useCallback(
    (contact: DevContact) => {
      controllerRef.current?.abort();
      cancelSpeechSynthesis();
      setInterimTranscript('');
      setPreparedIntent(null);
      setRecognizedText(`Send money to ${contact.fullName}`);
      setPendingDraft({
        originalCommand: `Send money to ${contact.fullName}`,
        amount: null,
        amountExpression: null,
        recipientQuery: contact.fullName,
        recipient: contact,
        candidateRecipients: [],
        awaiting: 'amount',
        confidence: 1,
      });
      setMicState('clarification_required');

      const prompt = `Selected ${contact.fullName} (${contact.maskedMobile}) from My Contacts. How much would you like to send to ${contact.fullName}? Say or type an INR amount to prepare your payment for confirmation.`;
      setStatusMessage(`Recipient selected: ${contact.fullName}. Waiting for amount.`);
      appendMessage({
        sender: 'assistant',
        text: prompt,
        intentTag: 'SEND_MONEY',
      });
    },
    [appendMessage],
  );

  return {
    speechSupported,
    ttsSupported,
    language,
    ttsEnabled,
    micState,
    interimTranscript,
    recognizedText,
    statusMessage,
    messages,
    pendingDraft,
    preparedIntent,
    startListening,
    stopListening,
    cancelCurrentFlow,
    submitTextCommand: (text: string) => processUserInput(text, 'text', null),
    selectDisambiguatedContact,
    startPaymentForContact,
    setLanguage,
    toggleTts,
    clearPreparedIntent,
    completePaymentSession,
    updatePreparedIntent,
  };
}
