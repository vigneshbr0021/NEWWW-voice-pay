import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  Bluetooth,
  CheckCircle2,
  KeyRound,
  Nfc,
  QrCode,
  Send,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { contactsService } from '../../services/contacts/contactsService';
import { offlineMoneyService } from '../../services/offline/offlineMoneyService';
import {
  encodeOfflineQrPayload,
  OFFLINE_TRANSPORTS,
  parseReceiverQrPayload,
  parseTransferBundleQrPayload,
} from '../../services/offline/offlineTransportService';
import {
  CanonicalOfflineTransferPayload,
  DigitalValueOutput,
  OFFLINE_DEMO_VALUE_DISCLAIMER,
  OFFLINE_SECURITY_LIMITATION_NOTICE,
  OfflineParticipant,
  OfflineTransferBundle,
  OfflineVerificationResult,
  ReceiverQrPayload,
} from '../../types/offline';
import { formatPaiseAsInr, parseRupeeInputToPaise } from '../../utils/money';
import { FeedbackBanner } from '../FeedbackBanner';
import { OfflineQrDisplay, OfflineQrScannerInput } from './OfflineQrPanel';

interface OfflineSendViewProps {
  activeActor: OfflineParticipant;
  loggedInUserParticipant: OfflineParticipant;
  onBack: () => void;
  onTransferCommitted: (bundle: OfflineTransferBundle) => void;
}

export function OfflineSendView({
  activeActor,
  loggedInUserParticipant,
  onBack,
  onTransferCommitted,
}: OfflineSendViewProps) {
  const [directoryContacts, setDirectoryContacts] = useState<OfflineParticipant[]>([]);
  const [selectedReceiverId, setSelectedReceiverId] = useState<string>('');
  const [amountInput, setAmountInput] = useState('300');
  const [noteInput, setNoteInput] = useState('');
  const [receiverQrInput, setReceiverQrInput] = useState('');
  const [parsedReceiverQr, setParsedReceiverQr] = useState<ReceiverQrPayload | null>(null);

  const [prepared, setPrepared] = useState<{
    canonicalPayload: CanonicalOfflineTransferPayload;
    payloadSha256: string;
    selectedInputs: DigitalValueOutput[];
    receiverOutputId: string;
    changeAmountPaise: number;
    receiverName: string;
  } | null>(null);

  const [confirmChecked, setConfirmChecked] = useState(false);
  const [authPasscode, setAuthPasscode] = useState('');
  const [committedBundle, setCommittedBundle] = useState<OfflineTransferBundle | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isOfflineReady = offlineMoneyService.isDeviceCurrentlyOffline();
  const actorSummary = offlineMoneyService.getOfflineWalletSummary(
    activeActor.user_id,
    activeActor.full_name,
  );

  useEffect(() => {
    contactsService
      .getContacts(loggedInUserParticipant.user_id)
      .then((list) => {
        setDirectoryContacts(
          list.map((c) => ({
            user_id: c.user_id,
            full_name: c.contact_name,
            masked_mobile: c.masked_mobile,
            role_label: 'Registered VoicePay Contact (DEV)',
            is_sandbox_persona: false,
          })),
        );
      })
      .catch(() => {
        setDirectoryContacts([]);
      });
  }, [loggedInUserParticipant.user_id]);

  const recipientOptions = useMemo(() => {
    const base: OfflineParticipant[] = [
      loggedInUserParticipant,
      ...offlineMoneyService.getSandboxParticipants(),
      ...directoryContacts,
    ];
    const seen = new Set<string>();
    return base.filter((p) => {
      if (p.user_id === activeActor.user_id || seen.has(p.user_id)) return false;
      seen.add(p.user_id);
      return true;
    });
  }, [activeActor.user_id, directoryContacts, loggedInUserParticipant]);

  useEffect(() => {
    if (!selectedReceiverId && recipientOptions.length > 0) {
      // Helpful default: Swathi -> Rahul, Rahul -> Priya
      const preferred =
        activeActor.user_id === 'vpay_sandbox_swathi'
          ? recipientOptions.find((r) => r.user_id === 'vpay_sandbox_rahul')
          : activeActor.user_id === 'vpay_sandbox_rahul'
            ? recipientOptions.find((r) => r.user_id === 'vpay_sandbox_priya')
            : recipientOptions[0];
      setSelectedReceiverId((preferred ?? recipientOptions[0]).user_id);
    }
  }, [activeActor.user_id, recipientOptions, selectedReceiverId]);

  const selectedReceiver = recipientOptions.find((r) => r.user_id === selectedReceiverId) ?? null;

  const handleParseReceiverQr = (raw: string) => {
    setReceiverQrInput(raw);
    if (!raw.trim()) {
      setParsedReceiverQr(null);
      return;
    }
    const res = parseReceiverQrPayload(raw);
    if (!res.ok) {
      setParsedReceiverQr(null);
      setErrorMsg(res.error);
      return;
    }
    setErrorMsg(null);
    setParsedReceiverQr(res.payload);
    setSelectedReceiverId(res.payload.receiver_id);
  };

  const handleGenerateSandboxChallenge = async () => {
    if (!selectedReceiver) return;
    setErrorMsg(null);
    try {
      const challengeQr = await offlineMoneyService.createReceiverChallengeQr(
        selectedReceiver.user_id,
        selectedReceiver.full_name,
      );
      const raw = encodeOfflineQrPayload(challengeQr);
      setReceiverQrInput(raw);
      setParsedReceiverQr(challengeQr);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate receiver challenge.');
    }
  };

  const handlePrepare = async () => {
    setErrorMsg(null);
    setPrepared(null);
    setConfirmChecked(false);

    if (!isOfflineReady) {
      setErrorMsg(
        'Offline Mode or Offline Simulation Mode must be enabled before creating an offline transfer.',
      );
      return;
    }

    const receiverId = parsedReceiverQr?.receiver_id ?? selectedReceiver?.user_id;
    const receiverName = parsedReceiverQr?.receiver_name ?? selectedReceiver?.full_name;
    if (!receiverId || !receiverName) {
      setErrorMsg('Select a registered recipient or scan a Receiver Challenge QR first.');
      return;
    }

    const parsedAmount = parseRupeeInputToPaise(amountInput);
    if (!parsedAmount.ok) {
      setErrorMsg(parsedAmount.error);
      return;
    }

    setBusy(true);
    try {
      const prep = await offlineMoneyService.prepareOfflineTransfer({
        senderId: activeActor.user_id,
        senderName: activeActor.full_name,
        receiverId,
        receiverName,
        amountPaise: parsedAmount.paise,
        receiverChallenge: parsedReceiverQr?.challenge,
        note: noteInput.trim() || undefined,
      });
      setPrepared({ ...prep, receiverName });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to prepare offline transfer.');
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!prepared) return;
    if (!confirmChecked) {
      setErrorMsg('Please confirm the recipient, amount, and offline spend details first.');
      return;
    }
    if (authPasscode.trim().length < 4) {
      setErrorMsg(
        'Enter your 4+ character confirmation authorization phrase or demo passcode to sign this transfer.',
      );
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const bundle = await offlineMoneyService.commitOfflineTransfer({
        canonicalPayload: prepared.canonicalPayload,
        receiverOutputId: prepared.receiverOutputId,
        senderName: activeActor.full_name,
        receiverName: prepared.receiverName,
        note: noteInput.trim() || undefined,
      });
      setCommittedBundle(bundle);
      setPrepared(null);
      setAuthPasscode('');
      onTransferCommitted(bundle);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign and commit offline transfer.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Offline Wallet</span>
        </button>

        <span className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020] tabular-nums">
          Sender: {activeActor.full_name} · Spendable Offline:{' '}
          {formatPaiseAsInr(actorSummary.available_offline_value_paise)}
        </span>
      </div>

      {!isOfflineReady && (
        <FeedbackBanner tone="error" title="Offline Mode required">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              Your device is online and Offline Simulation Mode is off. Enable Offline Simulation
              Mode to build and sign a Stage 10 offline transfer.
            </span>
            <button
              type="button"
              onClick={() => offlineMoneyService.setOfflineSimulationMode(true)}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#102342] text-[#FFB020] text-xs font-semibold cursor-pointer"
            >
              Enable Offline Simulation Mode
            </button>
          </div>
        </FeedbackBanner>
      )}

      {errorMsg && (
        <FeedbackBanner tone="error" title="Offline transfer check">
          {errorMsg}
        </FeedbackBanner>
      )}

      {committedBundle ? (
        <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#15284A] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-5">
          <div className="flex items-start gap-3">
            <span className="w-11 h-11 rounded-2xl bg-[#15803D]/15 text-[#15803D] dark:text-[#4ADE80] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#15803D] dark:text-[#4ADE80]">
                SIGNED OFFLINE TRANSFER CREATED · LOCALLY VALIDATED (AWAITING SYNC)
              </p>
              <h2 className="text-xl font-bold text-[#102342] dark:text-[#F3E4C6]">
                {formatPaiseAsInr(committedBundle.canonical_payload.transfer_amount_paise)} prepared
                for {committedBundle.receiver_name}
              </h2>
              <p className="text-xs text-[#102342]/75 dark:text-[#F3E4C6]/75">
                Inputs have been consumed locally (SPENT) and your change output (
                {committedBundle.canonical_payload.change_output
                  ? formatPaiseAsInr(committedBundle.canonical_payload.change_output.amount_paise)
                  : '₹0.00'}
                ) is immediately available. Show or send this QR payload to{' '}
                <strong>{committedBundle.receiver_name}</strong> so they can independently verify
                and accept it.
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0B172B]/80 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4">
            <div>
              <dt className="text-[#102342]/65 dark:text-[#F3E4C6]/65">Transaction ID</dt>
              <dd
                className="font-bold text-[#102342] dark:text-[#F3E4C6] break-all"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {committedBundle.transaction_id}
              </dd>
            </div>
            <div>
              <dt className="text-[#102342]/65 dark:text-[#F3E4C6]/65">Signature Algorithm</dt>
              <dd className="font-bold text-[#102342] dark:text-[#F3E4C6]">
                {committedBundle.signature_algorithm}
              </dd>
            </div>
            <div>
              <dt className="text-[#102342]/65 dark:text-[#F3E4C6]/65">Receiver Output ID</dt>
              <dd
                className="font-bold text-[#102342] dark:text-[#F3E4C6] break-all"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {committedBundle.receiver_output_id}
              </dd>
            </div>
            <div>
              <dt className="text-[#102342]/65 dark:text-[#F3E4C6]/65">Payload SHA-256</dt>
              <dd
                className="font-bold text-[#102342] dark:text-[#F3E4C6] break-all"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {committedBundle.payload_sha256.slice(0, 24)}…
              </dd>
            </div>
          </dl>

          <OfflineQrDisplay
            title={`Sender Transaction QR → ${committedBundle.receiver_name}`}
            subtitle="Have the receiver scan or paste this signed payload on the Receive Offline Money screen."
            payload={committedBundle}
          />

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                setCommittedBundle(null);
                setReceiverQrInput('');
                setParsedReceiverQr(null);
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#F3E4C6] text-xs font-semibold cursor-pointer"
            >
              Create Another Offline Transfer
            </button>
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-4 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 text-[#102342] dark:text-[#F3E4C6] text-xs font-semibold cursor-pointer"
            >
              Return to Offline Dashboard
            </button>
          </div>
        </section>
      ) : (
        <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#15284A] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-5">
          <div className="space-y-1 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12 pb-3">
            <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
              Stage 10 Peer-to-Peer Offline Transfer
            </p>
            <h2 className="text-xl font-bold text-[#102342] dark:text-[#F3E4C6]">
              Send Offline Money (DEMO INR)
            </h2>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
              Select a registered recipient, enter an INR amount, optionally bind the receiver&apos;s
              fresh Challenge QR, review the UTXO inputs &amp; change output, and explicitly sign.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="offline-recipient-select"
                className="block text-xs font-bold text-[#102342] dark:text-[#F3E4C6]"
              >
                Registered Recipient
              </label>
              <select
                id="offline-recipient-select"
                value={selectedReceiverId}
                onChange={(e) => {
                  setSelectedReceiverId(e.target.value);
                  setParsedReceiverQr(null);
                  setReceiverQrInput('');
                  setPrepared(null);
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F3E4C6]/70 dark:bg-[#0B172B] border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6]"
              >
                {recipientOptions.map((p) => (
                  <option key={p.user_id} value={p.user_id}>
                    {p.full_name} ({p.masked_mobile}) {p.is_sandbox_persona ? '· Sandbox' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="offline-send-amount"
                className="block text-xs font-bold text-[#102342] dark:text-[#F3E4C6]"
              >
                Amount (Simulated INR)
              </label>
              <input
                id="offline-send-amount"
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setPrepared(null);
                }}
                placeholder="e.g. 300"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F3E4C6]/70 dark:bg-[#0B172B] border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm font-bold tabular-nums text-[#102342] dark:text-[#F3E4C6]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="offline-send-note"
              className="block text-xs font-bold text-[#102342] dark:text-[#F3E4C6]"
            >
              Optional Note
            </label>
            <input
              id="offline-send-note"
              type="text"
              maxLength={120}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="e.g. Tea & snacks offline split"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F3E4C6]/70 dark:bg-[#0B172B] border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-sm text-[#102342] dark:text-[#F3E4C6]"
            />
          </div>

          {/* Receiver Challenge QR Binding */}
          <div className="rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0B172B]/65 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6]">
                  Step 1: Receiver Challenge QR (Replay-Resistant Nonce)
                </p>
                <p className="text-[11px] text-[#102342]/70 dark:text-[#F3E4C6]/70">
                  Scan or paste the receiver&apos;s Challenge QR, or generate a fresh challenge for{' '}
                  {selectedReceiver?.full_name ?? 'recipient'} when testing on one device.
                </p>
              </div>
              <button
                type="button"
                onClick={handleGenerateSandboxChallenge}
                className="min-h-[40px] px-3 rounded-xl bg-[#102342] hover:bg-[#1B345E] text-[#FFB020] text-xs font-semibold cursor-pointer"
              >
                Use Fresh Receiver Challenge
              </button>
            </div>

            <OfflineQrScannerInput
              label="Scan or Paste Receiver Challenge QR JSON (Optional if using fresh challenge)"
              placeholder='{"kind":"VPAY_OFFLINE_RECEIVER_CHALLENGE", ...}'
              value={receiverQrInput}
              onChange={handleParseReceiverQr}
              onScanComplete={handleParseReceiverQr}
            />

            {parsedReceiverQr && (
              <p className="text-xs font-semibold text-[#15803D] dark:text-[#4ADE80]">
                Receiver challenge verified for {parsedReceiverQr.receiver_name} (Challenge:{' '}
                <span style={{ fontFamily: 'var(--font-mono)' }}>
                  {parsedReceiverQr.challenge}
                </span>
                )
              </p>
            )}
          </div>

          {!prepared ? (
            <button
              type="button"
              disabled={busy || !isOfflineReady}
              onClick={handlePrepare}
              className="w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 text-[#102342] font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              <span>Prepare &amp; Review Offline Transfer</span>
            </button>
          ) : (
            <div className="rounded-2xl bg-[#102342] text-[#F3E4C6] p-5 space-y-4 border border-[#FFB020]/35">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#FFB020]">
                  EXPLICIT REVIEW &amp; AUTHORIZATION REQUIRED
                </p>
                <h3 className="text-lg font-bold">
                  Sign transfer of{' '}
                  {formatPaiseAsInr(prepared.canonicalPayload.transfer_amount_paise)} to{' '}
                  {prepared.receiverName}
                </h3>
                <p className="text-xs text-[#F3E4C6]/75">
                  No offline value moves until you approve below. Signing consumes the selected
                  input UTXO outputs locally and creates a cryptographic ECDSA P-256 signature.
                </p>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-[#F3E4C6]/10 rounded-xl p-3.5">
                <div>
                  <dt className="text-[#F3E4C6]/65">Consumed Input Output(s)</dt>
                  <dd className="font-bold break-all" style={{ fontFamily: 'var(--font-mono)' }}>
                    {prepared.selectedInputs
                      .map((o) => `${o.output_id} (${formatPaiseAsInr(o.value_paise)})`)
                      .join(', ')}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#F3E4C6]/65">Change Returned to {activeActor.full_name}</dt>
                  <dd className="font-bold text-[#FFB020] tabular-nums">
                    {formatPaiseAsInr(prepared.changeAmountPaise)}
                    {prepared.canonicalPayload.change_output
                      ? ` (${prepared.canonicalPayload.change_output.output_id})`
                      : ' (Exact spend)'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#F3E4C6]/65">Sequence Number</dt>
                  <dd className="font-bold tabular-nums">
                    #{prepared.canonicalPayload.sequence_number}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#F3E4C6]/65">Canonical 9-Field SHA-256</dt>
                  <dd className="font-bold break-all" style={{ fontFamily: 'var(--font-mono)' }}>
                    {prepared.payloadSha256.slice(0, 22)}…
                  </dd>
                </div>
              </dl>

              <label className="flex items-start gap-2.5 text-xs text-[#F3E4C6]/90 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmChecked}
                  onChange={(e) => setConfirmChecked(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#FFB020]"
                />
                <span>
                  I confirm the recipient ({prepared.receiverName}), simulated INR amount (
                  {formatPaiseAsInr(prepared.canonicalPayload.transfer_amount_paise)}), and
                  understand this offline transfer awaits synchronization.
                </span>
              </label>

              <div className="space-y-1.5">
                <label
                  htmlFor="offline-auth-confirm"
                  className="flex items-center gap-1.5 text-xs font-semibold text-[#FFB020]"
                >
                  <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>User Authorization Passphrase / Demo PIN (4+ chars)</span>
                </label>
                <input
                  id="offline-auth-confirm"
                  type="password"
                  value={authPasscode}
                  onChange={(e) => setAuthPasscode(e.target.value)}
                  placeholder="Enter demo passcode (e.g. 1234)"
                  className="w-full sm:max-w-xs min-h-[44px] px-3.5 rounded-xl bg-[#0B172B] border border-[#F3E4C6]/25 text-sm text-[#F3E4C6]"
                />
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCommit}
                  className="min-h-[48px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-50 text-[#102342] font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>Sign &amp; Generate Offline Transfer QR</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrepared(null)}
                  className="min-h-[48px] px-4 rounded-xl border border-[#F3E4C6]/25 text-[#F3E4C6] text-xs font-semibold cursor-pointer"
                >
                  Cancel Review
                </button>
              </div>
            </div>
          )}

          {/* Transport Architecture Transparency (QR active; Bluetooth & NFC prepared interfaces only) */}
          <div className="pt-3 border-t border-[#102342]/10 dark:border-[#F3E4C6]/12 space-y-2.5">
            <p className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6]">
              Offline Local Transport Channels
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {OFFLINE_TRANSPORTS.map((tr) => {
                const Icon =
                  tr.id === 'qr' ? QrCode : tr.id === 'bluetooth' ? Bluetooth : Nfc;
                return (
                  <div
                    key={tr.id}
                    className={`rounded-xl p-3 border text-xs space-y-1 ${
                      tr.available
                        ? 'bg-[#15803D]/10 border-[#15803D]/30 text-[#102342] dark:text-[#F3E4C6]'
                        : 'bg-[#F3E4C6]/50 dark:bg-[#0B172B]/55 border-[#102342]/12 dark:border-[#F3E4C6]/14 text-[#102342]/70 dark:text-[#F3E4C6]/65'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold">
                      <Icon className="w-4 h-4 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
                      <span>{tr.label}</span>
                    </div>
                    <p className="text-[11px] leading-snug">{tr.statusNotice}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

interface OfflineReceiveViewProps {
  activeActor: OfflineParticipant;
  latestSentBundle: OfflineTransferBundle | null;
  onBack: () => void;
  onReceivedSuccess: () => void;
}

export function OfflineReceiveView({
  activeActor,
  latestSentBundle,
  onBack,
  onReceivedSuccess,
}: OfflineReceiveViewProps) {
  const [challengeQr, setChallengeQr] = useState<ReceiverQrPayload | null>(null);
  const [incomingQrText, setIncomingQrText] = useState('');
  const [parsedBundle, setParsedBundle] = useState<OfflineTransferBundle | null>(null);
  const [verification, setVerification] = useState<OfflineVerificationResult | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const regenerateChallenge = async () => {
    const qr = await offlineMoneyService.createReceiverChallengeQr(
      activeActor.user_id,
      activeActor.full_name,
    );
    setChallengeQr(qr);
  };

  useEffect(() => {
    void regenerateChallenge();
    setIncomingQrText('');
    setParsedBundle(null);
    setVerification(null);
    setStatusFeedback(null);
  }, [activeActor.user_id, activeActor.full_name]);

  const unreceivedForActor = useMemo(() => {
    const queue = offlineMoneyService.getAllQueueRecords();
    const ownedIds = new Set(
      offlineMoneyService.getAllOutputs().map((o) => o.output_id),
    );
    const matches = queue.filter(
      (q) =>
        q.receiver_id === activeActor.user_id &&
        !ownedIds.has(q.bundle.receiver_output_id),
    );
    if (matches.length > 0) return matches[0].bundle;
    if (
      latestSentBundle &&
      latestSentBundle.canonical_payload.receiver_id === activeActor.user_id &&
      !ownedIds.has(latestSentBundle.receiver_output_id)
    ) {
      return latestSentBundle;
    }
    return null;
  }, [activeActor.user_id, latestSentBundle]);

  const inspectBundleText = async (rawText: string) => {
    setIncomingQrText(rawText);
    setStatusFeedback(null);
    setParsedBundle(null);
    setVerification(null);

    if (!rawText.trim()) return;
    const parsed = parseTransferBundleQrPayload(rawText);
    if (!parsed.ok) {
      setStatusFeedback({ tone: 'error', message: parsed.error });
      return;
    }

    setParsedBundle(parsed.bundle);
    const ver = await offlineMoneyService.verifyTransferBundle(parsed.bundle, {
      allowSenderOwnAlreadyRecordedTx: true,
    });
    setVerification(ver);
  };

  const handleLoadLatestForActor = async () => {
    if (!unreceivedForActor) return;
    const raw = encodeOfflineQrPayload(unreceivedForActor);
    await inspectBundleText(raw);
  };

  const handleAccept = async () => {
    if (!parsedBundle || busy) return;
    setBusy(true);
    setStatusFeedback(null);
    try {
      const res = await offlineMoneyService.receiveAndAcceptBundle({
        receiverId: activeActor.user_id,
        receiverName: activeActor.full_name,
        bundle: parsedBundle,
      });
      setVerification(res.verification);
      setStatusFeedback({
        tone: res.accepted ? 'success' : 'error',
        message: res.message,
      });
      if (res.accepted) {
        onReceivedSuccess();
      }
    } catch (err) {
      setStatusFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Unable to accept offline transfer.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-3.5 -ml-2 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-[#102342] dark:text-[#F3E4C6] hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Offline Wallet</span>
        </button>

        <span className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
          Receiving as: {activeActor.full_name}
        </span>
      </div>

      {/* Step 1: Receiver Challenge QR */}
      {challengeQr && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">
              1. Your Receiver Challenge QR
            </h2>
            <button
              type="button"
              onClick={regenerateChallenge}
              className="min-h-[38px] px-3 rounded-xl border border-[#102342]/18 dark:border-[#F3E4C6]/20 text-xs font-semibold text-[#102342] dark:text-[#F3E4C6] cursor-pointer"
            >
              Generate Fresh Nonce
            </button>
          </div>
          <OfflineQrDisplay
            title={`Receiver Challenge QR — ${activeActor.full_name}`}
            subtitle="Sender scans this QR to bind a fresh challenge nonce against replay attacks."
            payload={challengeQr}
            compact
          />
        </div>
      )}

      {/* Step 2: Scan or Paste Sender Transaction QR */}
      <section className="rounded-3xl bg-[#FAF3E3] dark:bg-[#15284A] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#102342]/10 dark:border-[#F3E4C6]/12 pb-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
              Independent Receiver Cryptographic Verification
            </p>
            <h2 className="text-lg font-bold text-[#102342] dark:text-[#F3E4C6]">
              2. Scan or Paste Sender Transaction QR
            </h2>
            <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
              VoicePay never trusts the sender&apos;s screen. Every SHA-256 digest, ECDSA P-256
              signature, issuer signature, parent UTXO lineage, expiry, and duplicate check runs
              independently before you can accept.
            </p>
          </div>

          {unreceivedForActor && (
            <button
              type="button"
              onClick={handleLoadLatestForActor}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowDownLeft className="w-4 h-4" aria-hidden="true" />
              <span>
                Load Pending QR ({formatPaiseAsInr(unreceivedForActor.canonical_payload.transfer_amount_paise)} from{' '}
                {unreceivedForActor.sender_name})
              </span>
            </button>
          )}
        </div>

        <OfflineQrScannerInput
          label="Sender Transaction QR Payload"
          placeholder='{"kind":"VPAY_OFFLINE_TRANSFER", ...}'
          value={incomingQrText}
          onChange={inspectBundleText}
          onScanComplete={inspectBundleText}
        />

        {statusFeedback && (
          <FeedbackBanner tone={statusFeedback.tone}>{statusFeedback.message}</FeedbackBanner>
        )}

        {/* Pre-Acceptance Details & Verification Checklist */}
        {parsedBundle && verification && (
          <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0B172B]/85 border border-[#102342]/16 dark:border-[#F3E4C6]/18 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
                  INSPECT BEFORE ACCEPTANCE · {verification.classification}
                </p>
                <h3 className="text-xl font-bold text-[#102342] dark:text-[#F3E4C6] tabular-nums">
                  {formatPaiseAsInr(parsedBundle.canonical_payload.transfer_amount_paise)} from{' '}
                  {parsedBundle.sender_name}
                </h3>
                <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">
                  Addressed to: <strong>{parsedBundle.receiver_name}</strong> · Tx ID:{' '}
                  <span style={{ fontFamily: 'var(--font-mono)' }}>
                    {parsedBundle.transaction_id}
                  </span>
                </p>
              </div>

              <span
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                  verification.valid
                    ? 'bg-[#15803D]/15 text-[#15803D] dark:text-[#4ADE80]'
                    : 'bg-[#B42318]/15 text-[#B42318] dark:text-[#FDA29B]'
                }`}
              >
                {verification.valid ? 'CRYPTOGRAPHICALLY VALID' : 'VERIFICATION FAILED'}
              </span>
            </div>

            <div className="space-y-1.5 text-xs">
              {verification.checks.map((c) => (
                <div
                  key={c}
                  className="flex items-start gap-2 text-[#15803D] dark:text-[#4ADE80]"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{c}</span>
                </div>
              ))}
              {verification.errors.map((err) => (
                <div
                  key={err}
                  className="flex items-start gap-2 text-[#B42318] dark:text-[#FDA29B] font-semibold"
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{err}</span>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={
                  busy ||
                  !verification.valid ||
                  parsedBundle.canonical_payload.receiver_id !== activeActor.user_id
                }
                onClick={handleAccept}
                className="min-h-[48px] px-5 rounded-xl bg-[#102342] hover:bg-[#1B345E] dark:bg-[#FFB020] dark:hover:bg-[#ECA014] disabled:opacity-45 text-[#F3E4C6] dark:text-[#102342] font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>Confirm Receipt &amp; Save Offline Value</span>
              </button>

              {parsedBundle.canonical_payload.receiver_id !== activeActor.user_id && (
                <p className="text-xs font-semibold text-[#B42318] dark:text-[#FDA29B] inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Switch active persona to {parsedBundle.receiver_name} to receive this transfer.
                  </span>
                </p>
              )}
            </div>

            <p className="text-[11px] text-[#102342]/65 dark:text-[#F3E4C6]/65 leading-relaxed border-t border-[#102342]/10 dark:border-[#F3E4C6]/12 pt-3">
              {OFFLINE_DEMO_VALUE_DISCLAIMER} {OFFLINE_SECURITY_LIMITATION_NOTICE}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
