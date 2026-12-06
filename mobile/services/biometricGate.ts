import { Platform } from 'react-native';

export type GateResult = { ok: true; method: 'biometric' | 'not_available' } | { ok: false; reason: 'cancelled' | 'failed' };

/**
 * Asks the person to prove they are holding their own phone (fingerprint, face, or the phone's own
 * screen lock) before secret words are shown. This is a shoulder-surfing / borrowed-phone guard.
 * If the phone has no screen lock or biometrics set up, or this is the web preview, we let the
 * person through, because the wallet password was already required to get here.
 */
export async function requireDeviceOwner(promptMessage = 'Confirm it is you to show your Time Sets'): Promise<GateResult> {
  if (Platform.OS === 'web') return { ok: true, method: 'not_available' };
  let LocalAuthentication: typeof import('expo-local-authentication');
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    LocalAuthentication = require('expo-local-authentication');
  } catch {
    return { ok: true, method: 'not_available' };
  }
  try {
    const [hasHardware, enrolled] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
    ]);
    if (!hasHardware || !enrolled) return { ok: true, method: 'not_available' };
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    });
    if (result.success) return { ok: true, method: 'biometric' };
    const err = 'error' in result ? String(result.error) : '';
    return { ok: false, reason: err.includes('cancel') ? 'cancelled' : 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}
