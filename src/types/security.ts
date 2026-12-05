/**
 * VoicePay Step 13 Continuation — Universal Biometrics, Active Liveness & Security Centre Types
 */

export type BiometricRuntimePlatform =
  | 'web-passkey-supported'
  | 'web-passkey-unavailable'
  | 'android-native-bridge-detected'
  | 'android-native-bridge-unlinked';

export interface NativeBiometricBridgeStatus {
  platform: BiometricRuntimePlatform;
  runtimeLabel: string;
  supportsWebAuthn: boolean;
  platformAuthenticatorAvailable: boolean;
  nativeAndroidBridgeAvailable: boolean;
  /** True only when a verified Android WebView/Capacitor/JNI bridge exposes AndroidX BiometricPrompt */
  canInvokeNativeAndroidPrompt: boolean;
  documentedAndroidRequirements: string[];
  honestDisclosure: string;
}

export interface NativeAndroidBiometricResult {
  authenticated: boolean;
  authenticatorType: 'ANDROID_BIOMETRIC_STRONG' | 'ANDROID_DEVICE_CREDENTIAL' | 'UNAVAILABLE';
  keystoreAlias?: string;
  signatureBase64?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface NativeBiometricBridge {
  isAvailable(): Promise<boolean>;
  authenticateWithAndroidBiometricPrompt(request: {
    title: string;
    subtitle: string;
    challengeBase64Url: string;
    allowDeviceCredentialFallback: boolean;
  }): Promise<NativeAndroidBiometricResult>;
}

export interface PasskeyCredentialRecord {
  credentialId: string;
  userId: string;
  userNameMasked: string;
  deviceLabel: string;
  rpId: string;
  transports: string[];
  authenticatorAttachment: string;
  signCount: number;
  createdAt: string;
  lastUsedAt?: string | null;
  verifiedByBackend: boolean;
}

export interface WebAuthnAssertionProof {
  credentialId: string;
  challenge: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
  userHandle?: string | null;
  verifiedByBackend: boolean;
  verifiedAt: string;
  transactionBindingHash?: string;
}

export type TransactionActionType =
  | 'BANK_TO_WALLET'
  | 'WALLET_TO_WALLET'
  | 'WALLET_TO_BANK'
  | 'LINK_BANK_ACCOUNT'
  | 'UNLINK_BANK_ACCOUNT'
  | 'SENSITIVE_PROFILE_UPDATE'
  | 'REVOKE_DEVICE'
  | 'LOGOUT_ALL_DEVICES';

export interface TransactionBindingContext {
  actionType: TransactionActionType;
  amountPaise: number;
  currency: 'INR';
  destinationRef: string;
  idempotencyOrIntentKey: string;
}

export interface TransactionAuthorizationProof {
  proofId: string;
  bindingHash: string;
  actionType: TransactionActionType;
  amountPaise: number;
  currency: 'INR';
  destinationRef: string;
  methodUsed: 'webauthn_passkey' | 'symbol_sequence' | 'dev_password_fallback';
  strongAuthSatisfied: boolean;
  webauthnProof?: WebAuthnAssertionProof | null;
  backendAuthToken?: string | null;
  authorizedAt: string;
}

export type LivenessState =
  | 'WAITING_FOR_CAMERA'
  | 'FACE_NOT_FOUND'
  | 'FACE_DETECTED'
  | 'CENTRE_FACE'
  | 'BLINK_1'
  | 'BLINK_2'
  | 'BLINK_3'
  | 'TURN_LEFT'
  | 'RETURN_CENTRE_1'
  | 'TURN_RIGHT'
  | 'RETURN_CENTRE_2'
  | 'VERIFICATION_SUCCESS'
  | 'VERIFICATION_FAILED';

export interface LivenessStepProgress {
  id: 'face' | 'blink1' | 'blink2' | 'blink3' | 'turnLeft' | 'centre1' | 'turnRight' | 'centre2';
  label: string;
  completed: boolean;
  active: boolean;
}

export interface LivenessChallengeSession {
  challengeId: string;
  nonce: string;
  expiresAt: string;
  maxDurationSeconds: number;
  issuedByBackend: boolean;
  consumed: boolean;
}

export interface LivenessVerificationSummary {
  challengeId: string;
  nonce: string;
  status: 'VERIFICATION_SUCCESS' | 'VERIFICATION_FAILED';
  blinksCompleted: number;
  leftTurnCompleted: boolean;
  returnCentre1Completed: boolean;
  rightTurnCompleted: boolean;
  returnCentre2Completed: boolean;
  multiFaceDetected: boolean;
  failureReason?: string | null;
  completedAt: string;
  verifiedByBackend: boolean;
  demoNotice: string;
}

export type SecurityEventKind =
  | 'PASSKEY_ENROLLED'
  | 'PASSKEY_DELETED'
  | 'BIOMETRIC_LOGIN_SUCCESS'
  | 'BIOMETRIC_LOGIN_FAILED'
  | 'PAYMENT_BIOMETRIC_APPROVED'
  | 'PAYMENT_BIOMETRIC_FAILED'
  | 'PAYMENT_BINDING_INVALIDATED'
  | 'SENSITIVE_ACTION_VERIFIED'
  | 'LIVENESS_PASSED'
  | 'LIVENESS_FAILED'
  | 'DEVICE_REVOKED'
  | 'LOGOUT_ALL_DEVICES';

export interface BiometricSecurityEvent {
  eventId: string;
  userId?: string | null;
  kind: SecurityEventKind;
  outcome: 'SUCCESS' | 'FAILURE' | 'INFO';
  summary: string;
  deviceLabel?: string | null;
  bindingHash?: string | null;
  createdAt: string;
}

export interface SecurityDeviceSummary {
  deviceId: string;
  deviceName: string;
  deviceType: string;
  isActive: boolean;
  isCurrentDevice: boolean;
  hasPasskey: boolean;
  attestationStatus: string;
  registeredAt: string;
  lastActiveAt: string;
  revokedAt?: string | null;
}

export interface SecurityCentreStatus {
  biometricEnrolled: boolean;
  passkeyCount: number;
  activeDeviceCount: number;
  maxDevices: number;
  activeSessionCount: number;
  failedAuthAttemptsRecent: number;
  lastLivenessSummary: LivenessVerificationSummary | null;
  requireBiometricForSensitiveActions: boolean;
  requireBiometricBeforePayment: boolean;
}
