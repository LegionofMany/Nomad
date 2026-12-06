import { Platform } from 'react-native';
import {
  deviceLooksCompromised,
  interpretDeviceIntegrity,
  type DeviceIntegrityReport,
  type DeviceModuleLike,
} from '../../src/security/deviceIntegrity';

export { deviceLooksCompromised };
export type { DeviceIntegrityReport };

/** Loads the phone's device module and reads the basic checks. Web returns "could not tell". */
export async function readDeviceIntegrity(): Promise<DeviceIntegrityReport> {
  if (Platform.OS === 'web') return { physicalDevice: null, rooted: null };
  let mod: DeviceModuleLike | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('expo-device') as DeviceModuleLike;
  } catch {
    mod = null;
  }
  return interpretDeviceIntegrity(mod);
}
