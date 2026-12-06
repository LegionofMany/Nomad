/**
 * "Is the person holding the phone its owner?" gate, used before secret words are shown.
 *
 * The phone's authentication module is passed in so this logic can be tested without a phone.
 * Policy:
 *  - No module, no hardware, or nothing enrolled: let the person through (the wallet password was
 *    already required, and blocking would risk locking someone out of their own backup).
 *  - If we cannot even tell what the phone supports: let the person through, for the same reason.
 *  - If the phone asks and the person cancels or fails: do NOT show the words.
 */
export type GateResult =
  | { ok: true; method: 'biometric' | 'not_available' }
  | { ok: false; reason: 'cancelled' | 'failed' };

export type LocalAuthLike = {
  hasHardwareAsync(): Promise<boolean>;
  isEnrolledAsync(): Promise<boolean>;
  authenticateAsync(options: {
    promptMessage: string;
    cancelLabel: string;
    disableDeviceFallback: boolean;
  }): Promise<{ success: boolean; error?: string }>;
};

export async function runDeviceOwnerGate(auth: LocalAuthLike | null, promptMessage: string): Promise<GateResult> {
  if (!auth) return { ok: true, method: 'not_available' };
  try {
    const [hasHardware, enrolled] = await Promise.all([auth.hasHardwareAsync(), auth.isEnrolledAsync()]);
    if (!hasHardware || !enrolled) return { ok: true, method: 'not_available' };
  } catch {
    return { ok: true, method: 'not_available' };
  }
  try {
    const result = await auth.authenticateAsync({ promptMessage, cancelLabel: 'Cancel', disableDeviceFallback: false });
    if (result.success) return { ok: true, method: 'biometric' };
    const error = typeof result.error === 'string' ? result.error : '';
    return { ok: false, reason: error.includes('cancel') ? 'cancelled' : 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}
