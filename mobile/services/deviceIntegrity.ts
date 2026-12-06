import { Platform } from 'react-native';

/**
 * Basic, honest device checks. These are HEURISTICS: a determined attacker can hide root or
 * an emulator, so a clean result is never proof of a safe phone. A bad result is a real warning.
 * Hardware attestation (Play Integrity / App Attest) is a separate, server-backed feature.
 */
export type DeviceIntegrityReport = {
  /** true = a real phone, false = emulator/simulator, null = could not tell (web, or module missing). */
  physicalDevice: boolean | null;
  /** true = signs of root/jailbreak found, false = none found, null = could not check. */
  rooted: boolean | null;
};

export async function readDeviceIntegrity(): Promise<DeviceIntegrityReport> {
  if (Platform.OS === 'web') return { physicalDevice: null, rooted: null };
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Device = require('expo-device');
    const physicalDevice = typeof Device.isDevice === 'boolean' ? Device.isDevice : null;
    let rooted: boolean | null = null;
    if (typeof Device.isRootedExperimentalAsync === 'function') {
      try {
        rooted = Boolean(await Device.isRootedExperimentalAsync());
      } catch {
        rooted = null;
      }
    }
    return { physicalDevice, rooted };
  } catch {
    return { physicalDevice: null, rooted: null };
  }
}

/** True when there is a concrete sign the phone is rooted/jailbroken or is an emulator. */
export function deviceLooksCompromised(report: DeviceIntegrityReport): boolean {
  return report.rooted === true || report.physicalDevice === false;
}
