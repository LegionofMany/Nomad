import type { DeviceIntegrityReport } from '../security/deviceIntegrity';
import { scrubSecrets } from './scrub';
import type { LoggedError } from './errorLog';

/**
 * Builds the text testers can send to the developer. It is assembled ONLY from the fixed fields
 * below, so a new secret cannot leak in by accident. Free text (errors) is scrubbed first.
 * It never contains keys, passwords, Time Sets, recovery words or wallet addresses.
 */
export type DiagnosticsInput = {
  appVersion?: string;
  platform: string;
  osVersion?: string | number | null;
  device: DeviceIntegrityReport | null;
  nativeKdfActive: boolean;
  /** Which Bitcoin test network the build reads (testnet4, testnet3, signet or unknown). */
  bitcoinNetwork: string;
  testnetOpenWindow: boolean;
  connectedApps: Array<{ name: string; url?: string }>;
  timings: Record<string, number>;
  errors: LoggedError[];
  now: Date;
};

function yesNo(value: boolean | null | undefined): string {
  return value === true ? 'yes' : value === false ? 'no' : 'unknown';
}

export function buildDiagnosticsReport(input: DiagnosticsInput): string {
  const lines: string[] = [];
  lines.push('Nomad diagnostics report');
  lines.push('Contains no keys, passwords, Time Sets, recovery words or wallet addresses.');
  lines.push(`Created: ${input.now.toISOString()}`);
  lines.push('');
  lines.push('App');
  lines.push(`- Version: ${scrubSecrets(input.appVersion ?? 'unknown')}`);
  lines.push(`- Platform: ${scrubSecrets(input.platform)} ${scrubSecrets(String(input.osVersion ?? ''))}`.trimEnd());
  lines.push('- Network: testnet only (real funds disabled)');
  lines.push(`- Bitcoin test network read: ${scrubSecrets(input.bitcoinNetwork)}`);
  lines.push(`- Test window open: ${yesNo(input.testnetOpenWindow)}`);
  lines.push('');
  lines.push('Security');
  lines.push(`- Native key derivation active: ${yesNo(input.nativeKdfActive)}`);
  lines.push(`- Real phone: ${yesNo(input.device?.physicalDevice)}`);
  lines.push(`- Root/jailbreak signs found: ${yesNo(input.device?.rooted)}`);
  lines.push('');
  lines.push('Connected apps');
  if (input.connectedApps.length === 0) lines.push('- none configured');
  for (const app of input.connectedApps) {
    const url = app.url && /^https:\/\/[^\s?#]+$/.test(app.url) ? app.url : 'not set';
    lines.push(`- ${scrubSecrets(app.name)}: ${url}`);
  }
  lines.push('');
  lines.push('Timings (seconds)');
  const timingKeys = Object.keys(input.timings);
  if (timingKeys.length === 0) lines.push('- none recorded this session');
  for (const key of timingKeys) lines.push(`- ${scrubSecrets(key)}: ${Number(input.timings[key])}`);
  lines.push('');
  lines.push('Recent errors (newest last)');
  if (input.errors.length === 0) lines.push('- none recorded this session');
  for (const e of input.errors) {
    lines.push(`- ${new Date(e.at).toISOString()} [${scrubSecrets(e.source)}] ${scrubSecrets(e.message)}`);
  }
  return lines.join('\n');
}
