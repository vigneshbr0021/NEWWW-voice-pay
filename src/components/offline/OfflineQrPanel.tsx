import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, Copy, QrCode, X } from 'lucide-react';
import {
  encodeOfflineQrPayload,
  generateOfflineQrDataUrl,
} from '../../services/offline/offlineTransportService';
import { OfflineTransferBundle, ReceiverQrPayload } from '../../types/offline';

interface OfflineQrDisplayProps {
  title: string;
  subtitle: string;
  payload: ReceiverQrPayload | OfflineTransferBundle;
  compact?: boolean;
}

export function OfflineQrDisplay({
  title,
  subtitle,
  payload,
  compact = false,
}: OfflineQrDisplayProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const encodedJson = React.useMemo(() => {
    try {
      return encodeOfflineQrPayload(payload);
    } catch {
      return '';
    }
  }, [payload]);

  useEffect(() => {
    let active = true;
    setQrError(null);
    generateOfflineQrDataUrl(payload)
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch((err) => {
        if (active) {
          setQrError(err instanceof Error ? err.message : 'Unable to generate offline QR code.');
        }
      });
    return () => {
      active = false;
    };
  }, [payload]);

  const handleCopyPayload = async () => {
    if (!encodedJson) return;
    try {
      await navigator.clipboard.writeText(encodedJson);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="rounded-2xl bg-[#FAF3E3] dark:bg-[#15284A] border border-[#102342]/14 dark:border-[#F3E4C6]/16 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
            Local Offline QR · Protocol {payload.protocol_version}
          </p>
          <h3 className="text-base font-bold text-[#102342] dark:text-[#F3E4C6]">{title}</h3>
          <p className="text-xs text-[#102342]/70 dark:text-[#F3E4C6]/70">{subtitle}</p>
        </div>

        <button
          type="button"
          onClick={handleCopyPayload}
          className="min-h-[44px] px-3.5 rounded-xl bg-[#102342] hover:bg-[#1B345E] dark:bg-[#FFB020] dark:hover:bg-[#ECA014] text-[#F3E4C6] dark:text-[#102342] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0"
        >
          {copied ? (
            <>
              <Check className="w-4 h-4" aria-hidden="true" />
              <span>Copied JSON</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4" aria-hidden="true" />
              <span>Copy QR Payload</span>
            </>
          )}
        </button>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-4">
        <div
          className={`rounded-2xl bg-[#FAF3E3] border-2 border-[#102342]/18 p-3 flex items-center justify-center shrink-0 ${
            compact ? 'w-44 h-44' : 'w-56 h-56'
          }`}
        >
          {qrError ? (
            <p className="text-xs text-[#B42318] text-center font-medium px-2">{qrError}</p>
          ) : qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={title}
              className="w-full h-full object-contain rounded-lg"
            />
          ) : (
            <QrCode className="w-10 h-10 text-[#102342]/40 animate-pulse" aria-hidden="true" />
          )}
        </div>

        <div className="flex-1 min-w-0 w-full space-y-2">
          <p className="text-xs font-semibold text-[#102342] dark:text-[#F3E4C6]">
            Offline QR Payload (Public &amp; Signed Data Only — Zero Private Keys)
          </p>
          <textarea
            readOnly
            value={encodedJson}
            rows={compact ? 5 : 6}
            aria-label={`${title} JSON payload`}
            className="w-full rounded-xl bg-[#F3E4C6]/75 dark:bg-[#0B172B] border border-[#102342]/16 dark:border-[#F3E4C6]/18 p-3 text-[11px] text-[#102342] dark:text-[#F3E4C6]/90 break-all resize-none"
            style={{ fontFamily: 'var(--font-mono)' }}
          />
          <p className="text-[11px] text-[#102342]/65 dark:text-[#F3E4C6]/65">
            Generated 100% locally in-device without internet calls. Passwords, private keys, PINs,
            and auth tokens are strictly excluded.
          </p>
        </div>
      </div>
    </div>
  );
}

interface OfflineQrScannerInputProps {
  label: string;
  placeholder: string;
  value: string;
  onChange: (next: string) => void;
  onScanComplete?: (decoded: string) => void;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

export function OfflineQrScannerInput({
  label,
  placeholder,
  value,
  onChange,
  onScanComplete,
}: OfflineQrScannerInputProps) {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraNotice, setCameraNotice] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopCamera = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const handleStartCameraScan = async () => {
    setCameraNotice(null);
    const DetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
      }
    ).BarcodeDetector;

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraNotice(
        'Camera access is unavailable in this browser context. Paste the copied QR JSON payload below instead.',
      );
      return;
    }

    if (!DetectorCtor) {
      setCameraNotice(
        'Native browser BarcodeDetector QR scanning is not supported in this browser. Paste the copied QR JSON payload below for identical offline verification.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraOpen(true);

      window.setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        video.play().catch(() => {
          // Autoplay handled by muted + playsInline
        });

        const detector = new DetectorCtor({ formats: ['qr_code'] });
        const tick = async () => {
          if (!videoRef.current || !streamRef.current) return;
          try {
            if (videoRef.current.readyState >= 2) {
              const codes = await detector.detect(videoRef.current);
              const first = codes.find((c) => Boolean(c.rawValue));
              if (first?.rawValue) {
                onChange(first.rawValue);
                onScanComplete?.(first.rawValue);
                stopCamera();
                return;
              }
            }
          } catch {
            // Continue scanning frames
          }
          rafRef.current = window.requestAnimationFrame(() => {
            void tick();
          });
        };
        rafRef.current = window.requestAnimationFrame(() => {
          void tick();
        });
      }, 120);
    } catch {
      setCameraNotice(
        'Camera permission was denied or no camera was detected. Paste the copied QR JSON payload below instead.',
      );
      stopCamera();
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-bold text-[#102342] dark:text-[#F3E4C6]">{label}</label>
        {cameraOpen ? (
          <button
            type="button"
            onClick={stopCamera}
            className="min-h-[40px] px-3 rounded-xl border border-[#B42318]/35 text-[#B42318] dark:text-[#FDA29B] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Close Camera</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleStartCameraScan}
            className="min-h-[40px] px-3 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 text-[#102342] dark:text-[#F3E4C6] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5 text-[#C47F05] dark:text-[#FFB020]" aria-hidden="true" />
            <span>Scan QR with Camera</span>
          </button>
        )}
      </div>

      {cameraOpen && (
        <div className="rounded-2xl overflow-hidden border border-[#102342]/20 bg-[#0B172B] p-2 space-y-2">
          <video
            ref={videoRef}
            muted
            playsInline
            className="w-full max-h-60 object-cover rounded-xl"
          />
          <p className="text-xs text-center text-[#F3E4C6]/80">
            Point camera at a VoicePay Offline QR code…
          </p>
        </div>
      )}

      {cameraNotice && (
        <p className="text-xs text-[#9A3412] dark:text-[#FDBA74] bg-[#FEF3C7]/70 dark:bg-[#451A03]/45 border border-[#C47F05]/25 rounded-xl px-3 py-2">
          {cameraNotice}
        </p>
      )}

      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={4}
        placeholder={placeholder}
        className="w-full rounded-xl bg-[#FAF3E3] dark:bg-[#0B172B] border border-[#102342]/18 dark:border-[#F3E4C6]/20 p-3 text-xs text-[#102342] dark:text-[#F3E4C6] placeholder:text-[#102342]/45 dark:placeholder:text-[#F3E4C6]/45"
        style={{ fontFamily: 'var(--font-mono)' }}
      />
    </div>
  );
}
