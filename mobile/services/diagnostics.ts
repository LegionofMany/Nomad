import { Platform, Share } from 'react-native';
import { buildDiagnosticsReport } from '../../src/diagnostics/report';
import { getRecentErrors, getTimings, recordDiagnosticError } from '../../src/diagnostics/errorLog';
import { getNativePbkdf2 } from '../../src/security/nativeKdf';
import { describeBitcoinTestNetwork } from '../../src/engine/bitcoinNetwork';
import { readDeviceIntegrity } from './deviceIntegrity';

function appVersion(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return String(require('../app.json').expo?.version ?? 'unknown');
  } catch {
    return 'unknown';
  }
}

/** Builds the diagnostics text. It contains no keys, passwords, Time Sets or addresses. */
export async function collectDiagnosticsText(): Promise<string> {
  const device = await readDeviceIntegrity().catch(() => null);
  return buildDiagnosticsReport({
    appVersion: appVersion(),
    platform: Platform.OS,
    osVersion: Platform.Version,
    device,
    nativeKdfActive: getNativePbkdf2() !== null,
    bitcoinNetwork: describeBitcoinTestNetwork(process.env.EXPO_PUBLIC_NOMAD_BTC_ESPLORA_URL),
    testnetOpenWindow: process.env.EXPO_PUBLIC_NOMAD_TESTNET_OPEN_WINDOW === '1',
    connectedApps: [
      { name: 'Zonycs', url: process.env.EXPO_PUBLIC_ZONYCS_URL },
      { name: 'Reqrium', url: process.env.EXPO_PUBLIC_REQRIUM_URL },
    ],
    timings: getTimings(),
    errors: getRecentErrors(),
    now: new Date(),
  });
}

/** Opens the phone's share sheet with the report. Returns false if sharing was not possible. */
export async function shareDiagnostics(): Promise<boolean> {
  try {
    const message = await collectDiagnosticsText();
    await Share.share({ title: 'Nomad diagnostics', message });
    return true;
  } catch {
    return false;
  }
}

let hookInstalled = false;

/** Remembers uncaught JavaScript errors (in memory only) so they can appear in the report. */
export function installDiagnosticsErrorHook(): void {
  if (hookInstalled) return;
  const utils = (globalThis as { ErrorUtils?: {
    getGlobalHandler?: () => ((error: unknown, isFatal?: boolean) => void) | undefined;
    setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
  } }).ErrorUtils;
  if (!utils?.getGlobalHandler || !utils.setGlobalHandler) return;
  hookInstalled = true;
  const previous = utils.getGlobalHandler();
  utils.setGlobalHandler((error, isFatal) => {
    recordDiagnosticError(isFatal ? 'fatal' : 'uncaught', error);
    previous?.(error, isFatal);
  });
}
