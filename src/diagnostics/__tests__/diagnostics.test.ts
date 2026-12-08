import { scrubSecrets, MAX_MESSAGE_LENGTH } from '../scrub';
import { buildDiagnosticsReport, type DiagnosticsInput } from '../report';
import {
  clearDiagnostics,
  getRecentErrors,
  getTimings,
  recordDiagnosticError,
  recordDiagnosticTiming,
} from '../errorLog';

const KEY = '0x' + 'ab'.repeat(32);
const EVM = '0xfe3EA08242a8a58e73D4C0aB60474f9E4745a61C';
const BECH = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
const BASE58 = 'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn';
const PHRASE = 'abandon '.repeat(11) + 'about';

describe('scrubSecrets', () => {
  it('removes keys, addresses, phrases and time sets', () => {
    const text = `key ${KEY} evm ${EVM} btc ${BECH} legacy ${BASE58} words ${PHRASE} sets 13:05:22 and 4:07:09`;
    const out = scrubSecrets(text);
    for (const secret of [KEY, EVM, BECH, BASE58, 'abandon', '13:05:22', '4:07:09']) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('[removed key]');
    expect(out).toContain('[removed address]');
    expect(out).toContain('[removed phrase]');
    expect(out).toContain('[removed time]');
  });

  it('keeps ordinary error text', () => {
    expect(scrubSecrets('Network request failed')).toBe('Network request failed');
  });

  it('shortens very long messages', () => {
    const out = scrubSecrets('x '.repeat(500));
    expect(out.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH + 1);
  });
});

describe('error log', () => {
  beforeEach(() => clearDiagnostics());

  it('scrubs errors as they are recorded', () => {
    recordDiagnosticError('wallet', new Error(`failed for ${EVM}`), 1000);
    const [entry] = getRecentErrors();
    expect(entry.message).not.toContain(EVM);
    expect(entry.at).toBe(1000);
  });

  it('keeps only the 10 most recent errors', () => {
    for (let i = 0; i < 15; i++) recordDiagnosticError('t', `error ${i}`, i);
    const errors = getRecentErrors();
    expect(errors).toHaveLength(10);
    expect(errors[0].message).toBe('error 5');
    expect(errors[9].message).toBe('error 14');
  });

  it('records timings and ignores bad numbers', () => {
    recordDiagnosticTiming('walletCreate', 12.345);
    recordDiagnosticTiming('bad', NaN);
    recordDiagnosticTiming('neg', -1);
    expect(getTimings()).toEqual({ walletCreate: 12.3 });
  });
});

describe('buildDiagnosticsReport', () => {
  const base: DiagnosticsInput = {
    appVersion: '1.0.0',
    platform: 'android',
    osVersion: 14,
    device: { physicalDevice: true, rooted: false },
    nativeKdfActive: true,
    bitcoinNetwork: 'testnet4',
    testnetOpenWindow: true,
    connectedApps: [
      { name: 'Zonycs', url: 'https://www.zonycs.com' },
      { name: 'Reqrium', url: 'http://insecure.example' },
    ],
    timings: { walletCreate: 4.2 },
    errors: [],
    now: new Date('2026-12-06T12:00:00Z'),
  };

  it('summarises the setup', () => {
    const report = buildDiagnosticsReport(base);
    expect(report).toContain('Version: 1.0.0');
    expect(report).toContain('Platform: android 14');
    expect(report).toContain('Native key derivation active: yes');
    expect(report).toContain('Bitcoin test network read: testnet4');
    expect(report).toContain('Real phone: yes');
    expect(report).toContain('Root/jailbreak signs found: no');
    expect(report).toContain('Zonycs: https://www.zonycs.com');
    expect(report).toContain('walletCreate: 4.2');
    expect(report).toContain('Created: 2026-12-06T12:00:00.000Z');
  });

  it('shows unknown when device checks could not run and hides non-https links', () => {
    const report = buildDiagnosticsReport({ ...base, device: null });
    expect(report).toContain('Real phone: unknown');
    expect(report).toContain('Reqrium: not set');
    expect(report).not.toContain('insecure.example');
  });

  it('never leaks secrets even if they are in an error message', () => {
    const report = buildDiagnosticsReport({
      ...base,
      errors: [{ at: 0, source: 'wallet', message: `bad ${KEY} ${EVM} ${PHRASE} 13:05:22` }],
    });
    for (const secret of [KEY, EVM, 'abandon', '13:05:22']) expect(report).not.toContain(secret);
  });

  it('ignores extra fields that are not part of the allow-list', () => {
    const report = buildDiagnosticsReport({ ...base, privateKey: KEY, address: EVM } as unknown as DiagnosticsInput);
    expect(report).not.toContain(KEY);
    expect(report).not.toContain(EVM);
  });
});
