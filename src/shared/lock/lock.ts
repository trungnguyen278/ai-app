// SPDX-License-Identifier: MIT
import { authenticateAsync, getEnrolledLevelAsync, SecurityLevel } from 'expo-local-authentication';
import { Platform } from 'react-native';

/** What the system's prompt says: why it asks, and the button that gives up. */
export interface LockPrompt {
  reason: string;
  cancel: string;
}

/**
 * Android 9 and 10's API levels (28 and 29). AndroidX's prompt refuses strong biometrics beside
 * the phone's credential there, where a Class 2 biometric stands in for the credential, and takes
 * weak ones with it (androidx.biometric 1.2.0-alpha04, `AuthenticatorUtils.isSupportedCombination`,
 * read 2026-12-24). The refusal is thrown by `PromptInfo.Builder.build()`, which
 * expo-local-authentication 58.0.3 calls outside its `try`, on the main thread: the app would stop.
 */
const ANDROID_9 = 28;
const ANDROID_10 = 29;

/**
 * Asks the phone's own lock, its biometrics or its passcode, with the system's own prompt, right
 * before a sensitive action (ai-platform ADR-0025; turning Drop In on, ADR-0027, decision 1.2):
 * true once the person passes it, and at once on a phone with no lock, which asks nothing more.
 * Android allows the biometrics that it counts as strong and the phone's credential, as ADR-0025
 * names (`BIOMETRIC_STRONG` and `DEVICE_CREDENTIAL`), but for Android 9 and 10 (above); iOS asks
 * Face ID or Touch ID, then the passcode (`LAPolicy.deviceOwnerAuthentication`). A prompt given
 * up, failed or that could not open passes nothing: the action does not go ahead.
 */
export async function askLock({ reason, cancel }: LockPrompt): Promise<boolean> {
  try {
    if ((await getEnrolledLevelAsync()) === SecurityLevel.NONE) return true;
    const result = await authenticateAsync({
      promptMessage: reason,
      cancelLabel: cancel,
      biometricsSecurityLevel: biometrics(),
    });
    return result.success;
  } catch {
    return false;
  }
}

/** The biometrics that Android takes beside the phone's credential; iOS reads no such option. */
function biometrics(): 'strong' | 'weak' {
  const api = Platform.OS === 'android' ? Platform.Version : null;
  return api !== null && api >= ANDROID_9 && api <= ANDROID_10 ? 'weak' : 'strong';
}
