import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ActiveFaceLivenessEngine,
  createLivenessChallenge,
  extractFaceObservationFromLandmarks,
  LIVENESS_STATE_MESSAGES,
} from '../../services/security/faceLivenessEngine';
import type {
  LivenessState,
  LivenessStepProgress,
  LivenessVerificationSummary,
} from '../../types/security';

interface FaceLivenessModalProps {
  isOpen: boolean;
  userId?: string | null;
  title?: string;
  onClose: () => void;
  onComplete?: (summary: LivenessVerificationSummary) => void;
}

export function FaceLivenessModal({
  isOpen,
  userId,
  title = 'Active Face-Liveness Verification',
  onClose,
  onComplete,
}: FaceLivenessModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const engineRef = useRef<ActiveFaceLivenessEngine | null>(null);
  const landmarkerRef = useRef<{
    detectForVideo: (
      video: HTMLVideoElement,
      timestamp: number,
    ) => {
      faceLandmarks?: Array<Array<{ x: number; y: number; z?: number }>>;
      faceBlendshapes?: Array<{
        categories?: Array<{ categoryName: string; score: number }>;
      }>;
    };
    close?: () => void;
  } | null>(null);

  const [hasStarted, setHasStarted] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [livenessState, setLivenessState] =
    useState<LivenessState>('WAITING_FOR_CAMERA');
  const [instruction, setInstruction] = useState<string>(
    'Click "Enable Front Camera" to start your live single-use liveness challenge.',
  );
  const [steps, setSteps] = useState<LivenessStepProgress[]>([]);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(45);
  const [summary, setSummary] = useState<LivenessVerificationSummary | null>(null);

  const stopCameraAndLoop = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (landmarkerRef.current && typeof landmarkerRef.current.close === 'function') {
      try {
        landmarkerRef.current.close();
      } catch {
        // Ignore landmarker teardown errors
      }
      landmarkerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopCameraAndLoop();
      setHasStarted(false);
      setIsInitializing(false);
      setSummary(null);
      setLivenessState('WAITING_FOR_CAMERA');
      setInstruction(
        'Click "Enable Front Camera" to start your live single-use liveness challenge.',
      );
      setSteps([]);
    }
    return () => {
      stopCameraAndLoop();
    };
  }, [isOpen, stopCameraAndLoop]);

  const finalizeChallenge = useCallback(
    async (engine: ActiveFaceLivenessEngine) => {
      stopCameraAndLoop();
      const result = await engine.finalizeWithBackend(userId);
      setSummary(result);
      onComplete?.(result);
    },
    [onComplete, stopCameraAndLoop, userId],
  );

  // Expiry timer display while challenge is active
  useEffect(() => {
    if (!isOpen || !hasStarted || !engineRef.current || summary) return;
    const timer = window.setInterval(() => {
      const engine = engineRef.current;
      if (!engine || engine.isTerminal()) return;
      const expMs = new Date(engine.challenge.expiresAt).getTime();
      const secsLeft = Math.max(0, Math.ceil((expMs - Date.now()) / 1000));
      setRemainingSeconds(secsLeft);
      if (secsLeft <= 0) {
        engine.fail(
          'Liveness challenge expired after timeout. Please start a fresh single-use challenge.',
        );
        setLivenessState(engine.getState());
        setInstruction(engine.getInstruction());
        setSteps(engine.getStepProgress());
        void finalizeChallenge(engine);
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [finalizeChallenge, hasStarted, isOpen, summary]);

  const startLivenessSession = useCallback(async () => {
    stopCameraAndLoop();
    setSummary(null);
    setHasStarted(true);
    setIsInitializing(true);
    setLivenessState('WAITING_FOR_CAMERA');
    setInstruction(LIVENESS_STATE_MESSAGES.WAITING_FOR_CAMERA);

    const challenge = await createLivenessChallenge();
    const engine = new ActiveFaceLivenessEngine(challenge);
    engineRef.current = engine;
    setSteps(engine.getStepProgress());
    setRemainingSeconds(challenge.maxDurationSeconds);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      engine.fail('Front camera access is not supported in this browser environment.');
      setLivenessState(engine.getState());
      setInstruction(engine.getInstruction());
      setIsInitializing(false);
      await finalizeChallenge(engine);
      return;
    }

    let mediaStream: MediaStream;
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      streamRef.current = mediaStream;
    } catch (err) {
      engine.fail(
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Front camera permission was denied. Enable camera access to complete face liveness.'
          : 'No front camera could be opened on this device.',
      );
      setLivenessState(engine.getState());
      setInstruction(engine.getInstruction());
      setIsInitializing(false);
      await finalizeChallenge(engine);
      return;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = mediaStream;
      await videoRef.current.play().catch(() => undefined);
    }

    // Load MediaPipe FaceLandmarker cleanly
    try {
      const vision = await import('@mediapipe/tasks-vision');
      const fileset = await vision.FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm',
      );
      const landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numFaces: 2,
        outputFaceBlendshapes: true,
      });
      landmarkerRef.current = landmarker;
    } catch {
      engine.fail(
        'Could not load on-device MediaPipe FaceLandmarker model in this network context. Real biometric inference was not faked.',
      );
      setLivenessState(engine.getState());
      setInstruction(engine.getInstruction());
      setIsInitializing(false);
      await finalizeChallenge(engine);
      return;
    }

    engine.markCameraReady();
    setLivenessState(engine.getState());
    setInstruction(engine.getInstruction());
    setSteps(engine.getStepProgress());
    setIsInitializing(false);

    let lastVideoTime = -1;
    const tick = () => {
      const video = videoRef.current;
      const landmarker = landmarkerRef.current;
      const currentEngine = engineRef.current;
      if (!video || !landmarker || !currentEngine || currentEngine.isTerminal()) {
        return;
      }

      if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime;
        const nowMs = Date.now();
        const result = landmarker.detectForVideo(video, performance.now());
        const faces = result.faceLandmarks ?? [];
        const faceCount = faces.length;

        let blendshapeBlink: number | undefined;
        const categories = result.faceBlendshapes?.[0]?.categories;
        if (categories && categories.length > 0) {
          const leftBlink =
            categories.find((c) => c.categoryName === 'eyeBlinkLeft')?.score ?? 0;
          const rightBlink =
            categories.find((c) => c.categoryName === 'eyeBlinkRight')?.score ?? 0;
          blendshapeBlink = (leftBlink + rightBlink) / 2;
        }

        const obs = extractFaceObservationFromLandmarks(
          faces[0] ?? [],
          faceCount,
          nowMs,
          blendshapeBlink,
        );

        const nextState = currentEngine.processFrame(obs);
        setLivenessState(nextState);
        setInstruction(currentEngine.getInstruction());
        setSteps(currentEngine.getStepProgress());

        if (currentEngine.isTerminal()) {
          void finalizeChallenge(currentEngine);
          return;
        }
      }

      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, [finalizeChallenge, stopCameraAndLoop]);

  const guideBorderClass =
    livenessState === 'VERIFICATION_SUCCESS'
      ? 'border-[#15803D] shadow-[0_0_0_4px_rgba(21,128,61,0.22)]'
      : livenessState === 'VERIFICATION_FAILED'
        ? 'border-[#B42318] shadow-[0_0_0_4px_rgba(180,35,24,0.22)]'
        : livenessState === 'FACE_NOT_FOUND' || livenessState === 'WAITING_FOR_CAMERA'
          ? 'border-[#FFB020] border-dashed'
          : 'border-[#4ADE80]';

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="face-liveness-modal-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-[#0A1628]/80 backdrop-blur-xs"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            className="relative z-10 w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-3xl bg-[#FAF3E3] dark:bg-[#102342] text-[#102342] dark:text-[#F3E4C6] border border-[#102342]/18 dark:border-[#F3E4C6]/18 p-5 sm:p-7 shadow-2xl space-y-5"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="w-11 h-11 rounded-2xl bg-[#102342] dark:bg-[#172E54] text-[#FFB020] flex items-center justify-center shrink-0">
                  <Camera className="w-5 h-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-semibold text-[#C47F05] dark:text-[#FFB020]">
                    Local Camera Liveness · Demonstration-Grade
                  </p>
                  <h2
                    id="face-liveness-modal-title"
                    className="text-lg sm:text-xl font-bold tracking-tight"
                  >
                    {title}
                  </h2>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close face liveness verification"
                className="min-h-[44px] min-w-[44px] -mt-1 -mr-2 rounded-xl flex items-center justify-center text-[#102342]/70 dark:text-[#F3E4C6]/75 hover:bg-[#102342]/8 dark:hover:bg-[#F3E4C6]/10 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {/* Camera viewport + oval face guide */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
              <div className="md:col-span-7 space-y-3">
                <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-[#0A1628] border border-[#102342]/20 flex items-center justify-center">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="w-full h-full object-cover -scale-x-100"
                  />

                  {/* Oval face alignment overlay */}
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div
                      className={`w-44 h-56 sm:w-48 sm:h-60 rounded-[999px] border-3 transition-colors duration-200 ${guideBorderClass}`}
                    />
                  </div>

                  {!hasStarted && (
                    <div className="absolute inset-0 bg-[#0A1628]/88 flex flex-col items-center justify-center p-6 text-center space-y-3">
                      <Camera className="w-9 h-9 text-[#FFB020]" aria-hidden="true" />
                      <p className="text-sm font-semibold text-[#FAF3E3]">
                        Front Camera Liveness Check
                      </p>
                      <p className="text-xs text-[#F3E4C6]/80 max-w-xs">
                        You will be guided to centre your face, blink 3 times, turn left,
                        and turn right. Frames stay strictly in browser memory.
                      </p>
                      <button
                        type="button"
                        onClick={startLivenessSession}
                        className="min-h-[44px] px-5 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] text-[#102342] font-semibold text-sm inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" aria-hidden="true" />
                        <span>Enable Front Camera</span>
                      </button>
                    </div>
                  )}

                  {isInitializing && (
                    <div className="absolute inset-0 bg-[#0A1628]/75 flex flex-col items-center justify-center gap-2 text-[#FAF3E3]">
                      <Loader2 className="w-6 h-6 animate-spin text-[#FFB020]" />
                      <span className="text-xs font-medium">
                        Initializing camera &amp; face landmarker…
                      </span>
                    </div>
                  )}

                  {hasStarted && !summary && (
                    <div className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-[#0A1628]/80 text-[#FFB020] text-xs font-semibold tabular-nums">
                      {remainingSeconds}s
                    </div>
                  )}
                </div>

                {/* Live instruction bar */}
                <div
                  className={`rounded-2xl p-3.5 border text-sm font-semibold flex items-center gap-2.5 ${
                    livenessState === 'VERIFICATION_SUCCESS'
                      ? 'bg-[#ECFDF3] dark:bg-[#15803D]/20 border-[#15803D]/30 text-[#15803D] dark:text-[#4ADE80]'
                      : livenessState === 'VERIFICATION_FAILED'
                        ? 'bg-[#FEF3F2] dark:bg-[#B42318]/20 border-[#B42318]/30 text-[#B42318] dark:text-[#FDA29B]'
                        : 'bg-[#F3E4C6]/80 dark:bg-[#0A1628]/75 border-[#102342]/14 dark:border-[#F3E4C6]/14 text-[#102342] dark:text-[#F3E4C6]'
                  }`}
                >
                  {livenessState === 'VERIFICATION_SUCCESS' ? (
                    <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
                  ) : livenessState === 'VERIFICATION_FAILED' ? (
                    <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle
                      className="w-4.5 h-4.5 text-[#FFB020] shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="text-[11px] opacity-75 uppercase tracking-wider">
                      State: {livenessState}
                    </p>
                    <p>{instruction}</p>
                  </div>
                </div>
              </div>

              {/* Progress checklist */}
              <div className="md:col-span-5 rounded-2xl bg-[#F3E4C6]/65 dark:bg-[#0A1628]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-4 space-y-3">
                <p className="text-xs font-bold uppercase tracking-wider text-[#102342]/70 dark:text-[#F3E4C6]/75">
                  Challenge Progress
                </p>
                <ul className="space-y-2">
                  {(steps.length > 0
                    ? steps
                    : [
                        { id: 'face', label: 'Position face inside guide', completed: false, active: false },
                        { id: 'blink1', label: 'Blink 1', completed: false, active: false },
                        { id: 'blink2', label: 'Blink 2', completed: false, active: false },
                        { id: 'blink3', label: 'Blink 3', completed: false, active: false },
                        { id: 'turnLeft', label: 'Turn head left', completed: false, active: false },
                        { id: 'centre1', label: 'Return to centre', completed: false, active: false },
                        { id: 'turnRight', label: 'Turn head right', completed: false, active: false },
                        { id: 'centre2', label: 'Return to centre', completed: false, active: false },
                      ]
                  ).map((step) => (
                    <li
                      key={step.id}
                      className={`flex items-center gap-2.5 text-xs font-medium px-2.5 py-1.5 rounded-xl ${
                        step.completed
                          ? 'bg-[#ECFDF3] dark:bg-[#15803D]/20 text-[#15803D] dark:text-[#4ADE80]'
                          : step.active
                            ? 'bg-[#FFB020]/20 text-[#102342] dark:text-[#FFB020] font-semibold'
                            : 'text-[#102342]/65 dark:text-[#F3E4C6]/65'
                      }`}
                    >
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          step.completed
                            ? 'bg-[#15803D] dark:bg-[#4ADE80]'
                            : step.active
                              ? 'bg-[#FFB020]'
                              : 'bg-[#102342]/20 dark:bg-[#F3E4C6]/25'
                        }`}
                      />
                      <span>{step.label}</span>
                    </li>
                  ))}
                </ul>

                {summary && (
                  <button
                    type="button"
                    onClick={startLivenessSession}
                    className="w-full min-h-[42px] px-4 rounded-xl border border-[#102342]/20 dark:border-[#F3E4C6]/22 hover:bg-[#102342]/8 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Run Fresh Challenge</span>
                  </button>
                )}
              </div>
            </div>

            {/* Privacy & Honest Scope Disclosure */}
            <div className="rounded-2xl bg-[#F3E4C6]/75 dark:bg-[#0A1628]/70 border border-[#102342]/12 dark:border-[#F3E4C6]/14 p-3.5 flex items-start gap-2.5 text-xs text-[#102342]/80 dark:text-[#F3E4C6]/80">
              <ShieldCheck
                className="w-4 h-4 text-[#15803D] dark:text-[#4ADE80] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>
                Camera frames are processed locally inside your browser session and are never
                uploaded or saved. This active face-liveness screen is demonstration-grade
                presence verification and is never used alone to authorize payments.
              </span>
            </div>

            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-5 rounded-xl bg-[#102342] dark:bg-[#FFB020] text-[#FAF3E3] dark:text-[#102342] text-sm font-semibold cursor-pointer"
              >
                {summary?.status === 'VERIFICATION_SUCCESS' ? 'Done' : 'Close'}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
