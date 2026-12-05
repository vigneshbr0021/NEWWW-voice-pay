import type {
  LivenessChallengeSession,
  LivenessState,
  LivenessStepProgress,
  LivenessVerificationSummary,
} from '../../types/security';
import { isBackendApiConfigured } from '../api/apiClient';
import { voicepayBackendApi } from '../api/voicepayBackendApi';
import { generateRandomToken } from '../crypto';
import { securityEventsService } from './securityEventsService';

/**
 * VoicePay Active Face-Liveness Verification Engine
 * -------------------------------------------------
 * Pure, framework-independent state machine implementing all 13 required states:
 *   WAITING_FOR_CAMERA
 *   FACE_NOT_FOUND
 *   FACE_DETECTED
 *   CENTRE_FACE
 *   BLINK_1
 *   BLINK_2
 *   BLINK_3
 *   TURN_LEFT
 *   RETURN_CENTRE_1
 *   TURN_RIGHT
 *   RETURN_CENTRE_2
 *   VERIFICATION_SUCCESS
 *   VERIFICATION_FAILED
 *
 * SECURITY PROPERTIES:
 * - Processes camera frames strictly locally; never uploads or stores face photos/videos.
 * - Requires 3 distinct OPEN -> CLOSED -> OPEN blink transitions (continuous eye closure cannot advance).
 * - Requires left turn -> centre -> right turn -> centre head-pose sequence.
 * - Rejects multiple faces (`faceCount > 1 -> VERIFICATION_FAILED`).
 * - Binds to a single-use challenge nonce with hard timeout expiry and replay protection.
 * - Demonstration-grade biometric liveness layer (never sole authorization for real payments).
 */

export const LIVENESS_STATE_MESSAGES: Record<LivenessState, string> = {
  WAITING_FOR_CAMERA: 'Requesting front camera permission…',
  FACE_NOT_FOUND: 'Position your face inside the oval guide.',
  FACE_DETECTED: 'Face detected. Keep your face centred inside the guide.',
  CENTRE_FACE: 'Face centred. Hold steady to begin blink checks.',
  BLINK_1: 'Blink your eyes once clearly (1 of 3).',
  BLINK_2: 'Great! Blink your eyes a second time (2 of 3).',
  BLINK_3: 'One more clear blink (3 of 3).',
  TURN_LEFT: 'Slowly turn your head to the left.',
  RETURN_CENTRE_1: 'Good. Now return your head to the centre.',
  TURN_RIGHT: 'Slowly turn your head to the right.',
  RETURN_CENTRE_2: 'Almost done. Return your head to the centre.',
  VERIFICATION_SUCCESS: 'Active face-liveness verification complete.',
  VERIFICATION_FAILED: 'Active face-liveness verification failed.',
};

export interface FaceFrameObservation {
  faceCount: number;
  /** Normalized [-0.5, 0.5] horizontal offset from frame center (0 = centered) */
  centreOffsetX: number;
  /** Normalized [-0.5, 0.5] vertical offset from frame center (0 = centered) */
  centreOffsetY: number;
  /** Width of face bounding box divided by frame width (0..1) */
  faceWidthRatio: number;
  /** Average Eye Aspect Ratio (typically ~0.27-0.38 open, <0.19 closed) */
  eyeAspectRatio: number;
  /** Optional MediaPipe eyeBlink score (0..1, higher = more closed) */
  blendshapeBlinkScore?: number;
  /** Normalized head yaw: negative = left turn, ~0 = centre, positive = right turn */
  headYaw: number;
  /** Monotonic timestamp in ms */
  timestampMs: number;
}

export interface NormalizedLandmarkPoint {
  x: number;
  y: number;
  z?: number;
}

const consumedNonces = new Set<string>();

export function resetConsumedLivenessNoncesForTest(): void {
  consumedNonces.clear();
}

function dist2D(a: NormalizedLandmarkPoint, b: NormalizedLandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function computeEyeAspectRatio(
  landmarks: NormalizedLandmarkPoint[],
  indices: [number, number, number, number, number, number],
): number {
  const [p1, p2, p3, p4, p5, p6] = indices.map((i) => landmarks[i]);
  if (!p1 || !p2 || !p3 || !p4 || !p5 || !p6) return 0.3;
  const vertical1 = dist2D(p2, p6);
  const vertical2 = dist2D(p3, p5);
  const horizontal = dist2D(p1, p4);
  if (horizontal <= 1e-6) return 0.3;
  return (vertical1 + vertical2) / (2 * horizontal);
}

/**
 * Extracts normalized centering, EAR, and head yaw from a single MediaPipe 468/478 landmark array.
 */
export function extractFaceObservationFromLandmarks(
  landmarks: NormalizedLandmarkPoint[],
  faceCount: number,
  timestampMs: number,
  blendshapeBlinkScore?: number,
): FaceFrameObservation {
  if (faceCount <= 0 || landmarks.length < 455) {
    return {
      faceCount,
      centreOffsetX: 0,
      centreOffsetY: 0,
      faceWidthRatio: 0,
      eyeAspectRatio: 0.3,
      blendshapeBlinkScore,
      headYaw: 0,
      timestampMs,
    };
  }

  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const pt of landmarks) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const faceWidthRatio = Math.max(0, maxX - minX);

  const leftEar = computeEyeAspectRatio(landmarks, [33, 160, 158, 133, 153, 144]);
  const rightEar = computeEyeAspectRatio(landmarks, [362, 385, 387, 263, 373, 380]);
  const eyeAspectRatio = (leftEar + rightEar) / 2;

  // Nose tip (1) relative to left temple/cheek (234) and right temple/cheek (454).
  // Front camera mirrors image visually, so check relative displacement:
  // When user turns head left (user's left), nose moves toward user's left side of face.
  const nose = landmarks[1];
  const leftCheek = landmarks[234];
  const rightCheek = landmarks[454];
  let headYaw = 0;
  if (nose && leftCheek && rightCheek) {
    const faceMidX = (leftCheek.x + rightCheek.x) / 2;
    const halfSpan = Math.max(0.05, Math.abs(rightCheek.x - leftCheek.x) / 2);
    // In front-facing raw video coordinates, user's left turn shifts nose toward higher x;
    // invert sign so negative = user turns left, positive = user turns right.
    headYaw = -((nose.x - faceMidX) / halfSpan);
  }

  return {
    faceCount,
    centreOffsetX: centerX - 0.5,
    centreOffsetY: centerY - 0.5,
    faceWidthRatio,
    eyeAspectRatio,
    blendshapeBlinkScore,
    headYaw,
    timestampMs,
  };
}

export async function createLivenessChallenge(): Promise<LivenessChallengeSession> {
  if (isBackendApiConfigured()) {
    try {
      const res = await voicepayBackendApi.issueLivenessChallenge();
      return {
        challengeId: res.challenge_id,
        nonce: res.nonce,
        expiresAt: res.expires_at,
        maxDurationSeconds: res.max_duration_seconds,
        issuedByBackend: true,
        consumed: false,
      };
    } catch {
      // Fall through cleanly if unauthenticated (e.g. Sign-In screen pre-auth demo)
    }
  }

  const maxDurationSeconds = 45;
  return {
    challengeId: `liv_${generateRandomToken(10)}`,
    nonce: generateRandomToken(24),
    expiresAt: new Date(Date.now() + maxDurationSeconds * 1000).toISOString(),
    maxDurationSeconds,
    issuedByBackend: false,
    consumed: false,
  };
}

export class ActiveFaceLivenessEngine {
  readonly challenge: LivenessChallengeSession;
  private state: LivenessState = 'WAITING_FOR_CAMERA';
  private readonly stateHistory: LivenessState[] = ['WAITING_FOR_CAMERA'];
  private readonly expiresAtMs: number;
  private blinksCompleted = 0;
  private leftTurnCompleted = false;
  private returnCentre1Completed = false;
  private rightTurnCompleted = false;
  private returnCentre2Completed = false;
  private multiFaceDetected = false;
  private failureReason: string | null = null;

  private eyePhase: 'UNKNOWN' | 'OPEN' | 'CLOSED' = 'UNKNOWN';
  private lastBlinkCompletedMs = 0;
  private centeredFrameStreak = 0;
  private readonly minBlinkCooldownMs: number;

  constructor(
    challenge: LivenessChallengeSession,
    options?: { minBlinkCooldownMs?: number },
  ) {
    if (challenge.consumed || consumedNonces.has(challenge.nonce)) {
      this.challenge = challenge;
      this.expiresAtMs = new Date(challenge.expiresAt).getTime();
      this.minBlinkCooldownMs = options?.minBlinkCooldownMs ?? 140;
      this.fail('This face-liveness challenge nonce has already been used (replay blocked).');
      return;
    }

    consumedNonces.add(challenge.nonce);
    this.challenge = challenge;
    this.expiresAtMs = new Date(challenge.expiresAt).getTime();
    this.minBlinkCooldownMs = options?.minBlinkCooldownMs ?? 140;
  }

  getState(): LivenessState {
    return this.state;
  }

  getInstruction(): string {
    if (this.state === 'VERIFICATION_FAILED' && this.failureReason) {
      return this.failureReason;
    }
    return LIVENESS_STATE_MESSAGES[this.state];
  }

  getStateHistory(): LivenessState[] {
    return [...this.stateHistory];
  }

  getFailureReason(): string | null {
    return this.failureReason;
  }

  markCameraReady(): LivenessState {
    if (this.isTerminal()) return this.state;
    this.transitionTo('FACE_NOT_FOUND');
    return this.state;
  }

  fail(reason: string): LivenessState {
    if (this.state === 'VERIFICATION_SUCCESS') return this.state;
    this.failureReason = reason;
    this.challenge.consumed = true;
    this.transitionTo('VERIFICATION_FAILED');
    return this.state;
  }

  isTerminal(): boolean {
    return (
      this.state === 'VERIFICATION_SUCCESS' || this.state === 'VERIFICATION_FAILED'
    );
  }

  processFrame(obs: FaceFrameObservation): LivenessState {
    if (this.isTerminal()) return this.state;

    // 1. Timeout / expiry check
    if (obs.timestampMs > this.expiresAtMs) {
      return this.fail(
        'Liveness verification timed out. Start a fresh single-use challenge to try again.',
      );
    }

    // 2. Multi-face rejection
    if (obs.faceCount > 1) {
      this.multiFaceDetected = true;
      return this.fail(
        'Multiple faces detected in camera frame. Only one person may be visible.',
      );
    }

    // 3. No face detected
    if (obs.faceCount <= 0) {
      this.centeredFrameStreak = 0;
      if (this.state === 'WAITING_FOR_CAMERA' || this.state === 'FACE_DETECTED' || this.state === 'CENTRE_FACE') {
        this.transitionTo('FACE_NOT_FOUND');
      }
      return this.state;
    }

    const isCentered =
      Math.abs(obs.centreOffsetX) <= 0.18 &&
      Math.abs(obs.centreOffsetY) <= 0.2 &&
      obs.faceWidthRatio >= 0.14;

    if (this.state === 'WAITING_FOR_CAMERA' || this.state === 'FACE_NOT_FOUND') {
      this.transitionTo('FACE_DETECTED');
    }

    if (this.state === 'FACE_DETECTED') {
      if (isCentered) {
        this.centeredFrameStreak += 1;
        this.transitionTo('CENTRE_FACE');
      }
      return this.state;
    }

    if (this.state === 'CENTRE_FACE') {
      if (!isCentered) {
        this.centeredFrameStreak = 0;
        this.transitionTo('FACE_DETECTED');
        return this.state;
      }
      this.centeredFrameStreak += 1;
      if (this.centeredFrameStreak >= 2) {
        this.eyePhase = 'UNKNOWN';
        this.transitionTo('BLINK_1');
      }
      return this.state;
    }

    // 4. Blink checks (BLINK_1 -> BLINK_2 -> BLINK_3 -> TURN_LEFT)
    if (
      this.state === 'BLINK_1' ||
      this.state === 'BLINK_2' ||
      this.state === 'BLINK_3'
    ) {
      const eyesClosed =
        obs.blendshapeBlinkScore !== undefined
          ? obs.blendshapeBlinkScore >= 0.55 || obs.eyeAspectRatio <= 0.19
          : obs.eyeAspectRatio <= 0.19;
      const eyesOpen =
        obs.blendshapeBlinkScore !== undefined
          ? obs.blendshapeBlinkScore <= 0.35 && obs.eyeAspectRatio >= 0.23
          : obs.eyeAspectRatio >= 0.23;

      if (this.eyePhase === 'UNKNOWN') {
        if (eyesOpen) {
          this.eyePhase = 'OPEN';
        }
        return this.state;
      }

      if (this.eyePhase === 'OPEN') {
        if (eyesClosed) {
          this.eyePhase = 'CLOSED';
        }
        return this.state;
      }

      // Transition OPEN -> CLOSED -> OPEN registers 1 distinct blink (debounce prevents double count)
      if (this.eyePhase === 'CLOSED' && eyesOpen) {
        if (obs.timestampMs - this.lastBlinkCompletedMs >= this.minBlinkCooldownMs) {
          this.lastBlinkCompletedMs = obs.timestampMs;
          this.eyePhase = 'OPEN';
          this.blinksCompleted += 1;
          if (this.blinksCompleted === 1) {
            this.transitionTo('BLINK_2');
          } else if (this.blinksCompleted === 2) {
            this.transitionTo('BLINK_3');
          } else if (this.blinksCompleted >= 3) {
            this.transitionTo('TURN_LEFT');
          }
        }
      }
      return this.state;
    }

    // 5. Head turns & center returns
    if (this.state === 'TURN_LEFT') {
      if (obs.headYaw <= -0.18) {
        this.leftTurnCompleted = true;
        this.transitionTo('RETURN_CENTRE_1');
      }
      return this.state;
    }

    if (this.state === 'RETURN_CENTRE_1') {
      if (Math.abs(obs.headYaw) <= 0.09) {
        this.returnCentre1Completed = true;
        this.transitionTo('TURN_RIGHT');
      }
      return this.state;
    }

    if (this.state === 'TURN_RIGHT') {
      if (obs.headYaw >= 0.18) {
        this.rightTurnCompleted = true;
        this.transitionTo('RETURN_CENTRE_2');
      }
      return this.state;
    }

    if (this.state === 'RETURN_CENTRE_2') {
      if (Math.abs(obs.headYaw) <= 0.09) {
        this.returnCentre2Completed = true;
        this.challenge.consumed = true;
        this.transitionTo('VERIFICATION_SUCCESS');
      }
      return this.state;
    }

    return this.state;
  }

  getStepProgress(): LivenessStepProgress[] {
    const faceReady = ![
      'WAITING_FOR_CAMERA',
      'FACE_NOT_FOUND',
      'VERIFICATION_FAILED',
    ].includes(this.state);

    return [
      {
        id: 'face',
        label: 'Position face inside guide',
        completed: faceReady && this.state !== 'FACE_DETECTED',
        active: this.state === 'FACE_NOT_FOUND' || this.state === 'FACE_DETECTED' || this.state === 'CENTRE_FACE',
      },
      {
        id: 'blink1',
        label: 'Blink 1',
        completed: this.blinksCompleted >= 1,
        active: this.state === 'BLINK_1',
      },
      {
        id: 'blink2',
        label: 'Blink 2',
        completed: this.blinksCompleted >= 2,
        active: this.state === 'BLINK_2',
      },
      {
        id: 'blink3',
        label: 'Blink 3',
        completed: this.blinksCompleted >= 3,
        active: this.state === 'BLINK_3',
      },
      {
        id: 'turnLeft',
        label: 'Turn head left',
        completed: this.leftTurnCompleted,
        active: this.state === 'TURN_LEFT',
      },
      {
        id: 'centre1',
        label: 'Return to centre',
        completed: this.returnCentre1Completed,
        active: this.state === 'RETURN_CENTRE_1',
      },
      {
        id: 'turnRight',
        label: 'Turn head right',
        completed: this.rightTurnCompleted,
        active: this.state === 'TURN_RIGHT',
      },
      {
        id: 'centre2',
        label: 'Return to centre',
        completed: this.returnCentre2Completed,
        active: this.state === 'RETURN_CENTRE_2',
      },
    ];
  }

  buildSummary(verifiedByBackend = false): LivenessVerificationSummary {
    return {
      challengeId: this.challenge.challengeId,
      nonce: this.challenge.nonce,
      status:
        this.state === 'VERIFICATION_SUCCESS'
          ? 'VERIFICATION_SUCCESS'
          : 'VERIFICATION_FAILED',
      blinksCompleted: this.blinksCompleted,
      leftTurnCompleted: this.leftTurnCompleted,
      returnCentre1Completed: this.returnCentre1Completed,
      rightTurnCompleted: this.rightTurnCompleted,
      returnCentre2Completed: this.returnCentre2Completed,
      multiFaceDetected: this.multiFaceDetected,
      failureReason: this.failureReason,
      completedAt: new Date().toISOString(),
      verifiedByBackend,
      demoNotice:
        'Demonstration-grade active camera liveness verification. Frames are processed locally and never stored. This check adds presence assurance and is never used alone to authorize financial transfers.',
    };
  }

  async finalizeWithBackend(userId?: string | null): Promise<LivenessVerificationSummary> {
    let verifiedByBackend = false;
    if (isBackendApiConfigured() && this.challenge.issuedByBackend) {
      try {
        await voicepayBackendApi.verifyLivenessChallenge({
          challenge_id: this.challenge.challengeId,
          nonce: this.challenge.nonce,
          blinks_completed: this.blinksCompleted,
          left_turn_completed: this.leftTurnCompleted,
          return_centre_1_completed: this.returnCentre1Completed,
          right_turn_completed: this.rightTurnCompleted,
          return_centre_2_completed: this.returnCentre2Completed,
          multi_face_detected: this.multiFaceDetected,
          state_sequence: this.getStateHistory(),
        });
        verifiedByBackend = this.state === 'VERIFICATION_SUCCESS';
      } catch {
        verifiedByBackend = false;
      }
    }

    const summary = this.buildSummary(verifiedByBackend);
    securityEventsService.setLastLivenessSummary(summary);
    securityEventsService.recordEvent({
      userId: userId ?? null,
      kind: summary.status === 'VERIFICATION_SUCCESS' ? 'LIVENESS_PASSED' : 'LIVENESS_FAILED',
      outcome: summary.status === 'VERIFICATION_SUCCESS' ? 'SUCCESS' : 'FAILURE',
      summary:
        summary.status === 'VERIFICATION_SUCCESS'
          ? 'Completed 3-blink and left/right head-pose active face-liveness challenge.'
          : summary.failureReason || 'Active face-liveness verification did not complete.',
    });
    return summary;
  }

  private transitionTo(next: LivenessState): void {
    if (this.state === next) return;
    this.state = next;
    this.stateHistory.push(next);
  }
}
