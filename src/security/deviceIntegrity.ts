/**
 * Basic, honest device checks. These are HEURISTICS: a determined attacker can hide root or an
 * emulator, so a clean result is never proof of a safe phone. A bad result is a real warning.
 * Hardware attestation (Play Integrity / App Attest) is a separate, server-backed feature.
 */
export type DeviceIntegrityReport = {
  /** true = a real phone, false = emulator/simulator, null = could not tell. */
  physicalDevice: boolean | null;
  /** true = signs of root/jailbreak found, false = none found, null = could not check. */
  rooted: boolean | null;
};

export type DeviceModuleLike = {
  isDevice?: unknown;
  isRootedExperimentalAsync?: unknown;
};

export async function interpretDeviceIntegrity(mod: DeviceModuleLike | null): Promise<DeviceIntegrityReport> {
  if (!mod) return { physicalDevice: null, rooted: null };
  const physicalDevice = typeof mod.isDevice === 'boolean' ? mod.isDevice : null;
  let rooted: boolean | null = null;
  if (typeof mod.isRootedExperimentalAsync === 'function') {
    try {
      rooted = Boolean(await (mod.isRootedExperimentalAsync as () => Promise<unknown>)());
    } catch {
      rooted = null;
    }
  }
  return { physicalDevice, rooted };
}

/** True when there is a concrete sign the phone is rooted/jailbroken or is an emulator. */
export function deviceLooksCompromised(report: DeviceIntegrityReport): boolean {
  return report.rooted === true || report.physicalDevice === false;
}
