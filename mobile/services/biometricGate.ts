import { Platform } from 'react-native';
import { runDeviceOwnerGate, type GateResult, type LocalAuthLike } from '../../src/security/deviceOwnerGate';

export type { GateResult };

/**
 * Asks the person to prove they are holding their own phone (fingerprint, face, or the phone's own
 * screen lock) before secret words are shown. The decision logic and its tests live in
 * src/security/deviceOwnerGate.ts; this file only loads the phone's module.
 */
export async function requireDeviceOwner(promptMessage = 'Confirm it is you to show your Time Sets'): Promise<GateResult> {
  if (Platform.OS === 'web') return { ok: true, method: 'not_available' };
  let auth: LocalAuthLike | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    auth = require('expo-local-authentication') as LocalAuthLike;
  } catch {
    auth = null;
  }
  return runDeviceOwnerGate(auth, promptMessage);
}
