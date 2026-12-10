import {
  RECOVERY_ITERATIONS,
  deriveRecoveryEntropy,
  deriveRecoveryEntropyAsync,
  parseTimeSets,
  validateTimeSets,
} from '../timeSets';
import { isLegacyWeakCredential } from '../kdfPolicy';
import { entropyToMnemonic, mnemonicToSeed } from '../../wallet-core/seed';
import { deriveEvmAccount } from '../../wallet-core/derive';
import { deriveBitcoinTestnetKey } from '../../engine/derive';

/**
 * REGRESSION PIN. These values were produced by this code and are frozen on purpose.
 *
 * If one of these tests fails, the same Time Sets and password now build a DIFFERENT wallet.
 * Every wallet already in someone's hands would become unrecoverable. Do not "fix" the test by
 * pasting new values. Fix the code, or plan a deliberate, announced migration.
 *
 * The data below is made-up test data. It is not a real wallet and holds nothing.
 */
const TIME_SETS = `15:36:26 02:21:02 08:09:06 00:41:26 00:41:46 12:53:50
17:14:26 22:58:14 09:42:50 15:30:54 08:03:14 08:03:34
20:15:38 00:36:14 06:20:02 22:52:22 22:52:42 11:04:46
15:25:22 21:09:10 07:53:46 13:41:50 06:14:10 06:14:30`;
const PASSWORD = 'correct horse battery staple 2026';

const PINNED = {
  entropyHex: '183ebd7ff50977c841322251f6d2fd58f7da6f16a0223507126234a5efbaaa15',
  mnemonic: 'blouse vote garment tube number tomorrow age dust faint repair satisfy rapid laundry daring fold affair crush decade obtain harsh galaxy tail portion rate',
  evmAddress: '0x569e610D4b6a98E73ccF5382F42619A765Ea52F8',
  btcTestnetAddress: 'tb1q37dp56lkadvyddfpdgs550z8026g78smyajjju',
  // What the old, weaker test setting (3,000 rounds) produced from the very same inputs.
  oldTestSettingEntropyHex: '6ed79b96beb96979356f4c74a1dec2958a54a9ec70692a5c567afc9ad4ea8fbb',
};

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

describe('wallet stability (frozen reference wallet)', () => {
  const parsed = parseTimeSets(TIME_SETS);

  it('reads the 24 reference Time Sets', () => {
    expect(parsed.problems).toEqual([]);
    expect(parsed.sets).toHaveLength(24);
    expect(() => validateTimeSets(parsed.sets)).not.toThrow();
  });

  it('always rebuilds the same wallet from the same Time Sets and password', () => {
    const entropy = deriveRecoveryEntropy(parsed.sets, PASSWORD, RECOVERY_ITERATIONS);
    expect(hex(entropy)).toBe(PINNED.entropyHex);
    const mnemonic = entropyToMnemonic(entropy);
    expect(mnemonic).toBe(PINNED.mnemonic);
    expect(deriveEvmAccount(mnemonic, 0).address).toBe(PINNED.evmAddress);
    const btc = deriveBitcoinTestnetKey(mnemonicToSeed(mnemonic), 0) as unknown as { address: string };
    expect(btc.address).toBe(PINNED.btcTestnetAddress);
  }, 120_000);

  it('gives the same answer through the phone-style (async) path with the default setting', async () => {
    const entropy = await deriveRecoveryEntropyAsync(parsed.sets, PASSWORD);
    expect(hex(entropy)).toBe(PINNED.entropyHex);
  }, 120_000);

  it('documents why old test wallets cannot be rebuilt: the weak test setting gives a different wallet', () => {
    const weak = deriveRecoveryEntropy(parsed.sets, PASSWORD, 3_000);
    expect(hex(weak)).toBe(PINNED.oldTestSettingEntropyHex);
    expect(hex(weak)).not.toBe(PINNED.entropyHex);
  }, 120_000);
});

describe('isLegacyWeakCredential', () => {
  it('flags credentials made with the weak test setting', () => {
    expect(isLegacyWeakCredential(3_000)).toBe(true);
  });

  it('accepts full-strength credentials', () => {
    expect(isLegacyWeakCredential(210_000)).toBe(false);
    expect(isLegacyWeakCredential(100_000)).toBe(false);
  });

  it('does not treat missing or odd values as an older test wallet', () => {
    expect(isLegacyWeakCredential(undefined)).toBe(false);
    expect(isLegacyWeakCredential('3000')).toBe(false);
    expect(isLegacyWeakCredential(1.5)).toBe(false);
  });
});
