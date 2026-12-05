import type {
  NativeAndroidBiometricResult,
  NativeBiometricBridge,
  NativeBiometricBridgeStatus,
} from '../../types/security';

/**
 * VoicePay Platform Detection & Native Android Biometric Bridge
 * --------------------------------------------------------------
 * SECURITY HONESTY:
 * - Browser JavaScript CANNOT directly invoke AndroidX `BiometricPrompt` or `AndroidKeyStore`.
 * - In web browsers, VoicePay uses real W3C WebAuthn / Passkeys (`navigator.credentials`).
 * - If VoicePay is packaged inside an Android native shell exposing `window.VoicePayAndroidBiometric`,
 *   this module calls that bridge cleanly; otherwise it honestly reports WebAuthn / fallback status.
 */

declare global {
  interface Window {
    VoicePayAndroidBiometric?: NativeBiometricBridge;
  }
}

export const DOCUMENTED_ANDROID_BIOMETRIC_REQUIREMENTS: string[] = [
  'Add androidx.biometric:biometric:1.2.0-alpha05+ in Android app/build.gradle.',
  'Generate EC P-256 or RSA keypairs inside AndroidKeyStore with setUserAuthenticationRequired(true).',
  'Invoke BiometricPrompt.PromptInfo with BIOMETRIC_STRONG | DEVICE_CREDENTIAL authenticators.',
  'Use CryptoObject(Signature) to cryptographically bind payment transaction payload hashes to hardware attestation.',
  'Expose a scoped @JavascriptInterface or Capacitor/React-Native bridge ONLY to trusted VoicePay origins.',
];

export async function detectBiometricPlatform(): Promise<NativeBiometricBridgeStatus> {
  const hasWindow = typeof window !== 'undefined';
  const nativeBridge = hasWindow ? window.VoicePayAndroidBiometric : undefined;
  let canInvokeNativeAndroidPrompt = false;

  if (nativeBridge && typeof nativeBridge.isAvailable === 'function') {
    try {
      canInvokeNativeAndroidPrompt = Boolean(await nativeBridge.isAvailable());
    } catch {
      canInvokeNativeAndroidPrompt = false;
    }
  }

  const supportsWebAuthn =
    hasWindow &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials && typeof navigator.credentials.create === 'function');

  let platformAuthenticatorAvailable = false;
  if (
    supportsWebAuthn &&
    typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
  ) {
    try {
      platformAuthenticatorAvailable =
        await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch {
      platformAuthenticatorAvailable = false;
    }
  }

  if (canInvokeNativeAndroidPrompt) {
    return {
      platform: 'android-native-bridge-detected',
      runtimeLabel: 'Android Native BiometricPrompt Bridge',
      supportsWebAuthn,
      platformAuthenticatorAvailable,
      nativeAndroidBridgeAvailable: true,
      canInvokeNativeAndroidPrompt: true,
      documentedAndroidRequirements: DOCUMENTED_ANDROID_BIOMETRIC_REQUIREMENTS,
      honestDisclosure:
        'Native Android BiometricPrompt bridge detected. Biometric verification and keystore operations are delegated to the host Android OS.',
    };
  }

  if (supportsWebAuthn) {
    return {
      platform: 'web-passkey-supported',
      runtimeLabel: platformAuthenticatorAvailable
        ? 'Web Browser · WebAuthn Platform Passkey Ready'
        : 'Web Browser · WebAuthn Cross-Platform / Roaming Ready',
      supportsWebAuthn: true,
      platformAuthenticatorAvailable,
      nativeAndroidBridgeAvailable: false,
      canInvokeNativeAndroidPrompt: false,
      documentedAndroidRequirements: DOCUMENTED_ANDROID_BIOMETRIC_REQUIREMENTS,
      honestDisclosure: platformAuthenticatorAvailable
        ? 'Running as a Web application: uses your browser & OS WebAuthn platform authenticator (fingerprint, Face ID, Windows Hello, or device screen lock). Native Android BiometricPrompt requires an Android APK build.'
        : 'WebAuthn API is present, though no built-in platform authenticator reported availability in this browser context. You can test roaming/browser passkeys or use secure Symbol Sequence / Password verification.',
    };
  }

  return {
    platform: 'web-passkey-unavailable',
    runtimeLabel: 'Web Browser · WebAuthn Unavailable (Fallback Active)',
    supportsWebAuthn: false,
    platformAuthenticatorAvailable: false,
    nativeAndroidBridgeAvailable: false,
    canInvokeNativeAndroidPrompt: false,
    documentedAndroidRequirements: DOCUMENTED_ANDROID_BIOMETRIC_REQUIREMENTS,
    honestDisclosure:
      'This browser context does not expose WebAuthn PublicKeyCredential or a native Android BiometricPrompt bridge. Use Private Symbol Sequence or Account Password verification.',
  };
}

export async function invokeNativeAndroidBiometricIfPresent(params: {
  title: string;
  subtitle: string;
  challengeBase64Url: string;
}): Promise<NativeAndroidBiometricResult> {
  const bridge =
    typeof window !== 'undefined' ? window.VoicePayAndroidBiometric : undefined;
  if (!bridge) {
    return {
      authenticated: false,
      authenticatorType: 'UNAVAILABLE',
      errorCode: 'ANDROID_BRIDGE_NOT_PRESENT',
      errorMessage:
        'Browser JavaScript cannot directly invoke AndroidX BiometricPrompt without a native Android shell.',
    };
  }

  const available = await bridge.isAvailable();
  if (!available) {
    return {
      authenticated: false,
      authenticatorType: 'UNAVAILABLE',
      errorCode: 'ANDROID_BIOMETRIC_UNAVAILABLE',
      errorMessage: 'Host Android device reported biometrics/device credential unavailable.',
    };
  }

  return bridge.authenticateWithAndroidBiometricPrompt({
    title: params.title,
    subtitle: params.subtitle,
    challengeBase64Url: params.challengeBase64Url,
    allowDeviceCredentialFallback: true,
  });
}
