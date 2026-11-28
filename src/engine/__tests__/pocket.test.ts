import { Mnemonic, getBytes } from 'ethers';
import { NomadWalletEngine } from '../NomadWalletEngine';
import type { ApprovalGate, BitcoinProvider, EvmChainProvider, SessionAuthority, TransactionReview } from '../types';
import { buildPocket, checkSpend, describePocket, recordSpend } from '../pocket';
import type { PocketState, PocketStore } from '../pocket';

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const OTHER_EVM = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const OTHER_BTC = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
const NOW = new Date('2026-11-28T12:00:00.000Z');
const END = '2026-12-10T12:00:00.000Z';
const EVM = 'evm-sepolia';

describe('pocket rules', () => {
  const make = () => buildPocket({ name: 'Lagos trip', endsAt: END, limits: { 'evm-sepolia': '0.05' } }, NOW);

  test('builds a pocket in smallest units', () => {
    const p = make();
    expect(p.limits['evm-sepolia']).toBe('50000000000000000');
    expect(p.spent).toEqual({});
    expect(p.endsAt).toBe(END);
  });

  test('refuses bad definitions', () => {
    expect(() => buildPocket({ name: '', endsAt: END, limits: { 'evm-sepolia': '1' } }, NOW)).toThrow();
    expect(() => buildPocket({ name: 'x', endsAt: 'soon', limits: { 'evm-sepolia': '1' } }, NOW)).toThrow();
    expect(() => buildPocket({ name: 'x', endsAt: '2026-11-01T00:00:00Z', limits: { 'evm-sepolia': '1' } }, NOW)).toThrow(/future/);
    expect(() => buildPocket({ name: 'x', endsAt: '2028-01-01T00:00:00Z', limits: { 'evm-sepolia': '1' } }, NOW)).toThrow(/at most/);
    expect(() => buildPocket({ name: 'x', endsAt: END, limits: {} }, NOW)).toThrow(/at least one/);
    expect(() => buildPocket({ name: 'x', endsAt: END, limits: { 'evm-sepolia': '0' } }, NOW)).toThrow();
  });

  test('allows within the limit and says what is left', () => {
    const r = checkSpend(make(), EVM, '0.02', NOW);
    expect(r.ok).toBe(true);
    expect(r.ok && r.note).toContain('0.03 SepoliaETH left');
  });

  test('allows exactly the limit, refuses one wei more', () => {
    expect(checkSpend(make(), EVM, '0.05', NOW).ok).toBe(true);
    expect(checkSpend(make(), EVM, '0.050000000000000001', NOW).ok).toBe(false);
  });

  test('counts what was already spent', () => {
    const p = recordSpend(make(), EVM, '0.04');
    expect(checkSpend(p, EVM, '0.02', NOW).ok).toBe(false);
    expect(checkSpend(p, EVM, '0.01', NOW).ok).toBe(true);
  });

  test('does not limit a network with no limit, and stops limiting after the end date', () => {
    expect(checkSpend(make(), 'bitcoin-testnet', '5', NOW).ok).toBe(true);
    expect(checkSpend(make(), EVM, '9', new Date('2026-12-11T00:00:00Z')).ok).toBe(true);
    expect(checkSpend(null, EVM, '9', NOW).ok).toBe(true);
  });

  test('describes an expired pocket as expired', () => {
    const s = describePocket(make(), new Date('2026-12-11T00:00:00Z'));
    expect(s?.expired).toBe(true);
    expect(s?.active).toBe(false);
    expect(describePocket(null, NOW)).toBeNull();
  });
});

describe('engine with a Travel Pocket', () => {
  function env(opts: { unlocked?: boolean } = {}) {
    const st = { unlocked: opts.unlocked ?? true, reviews: [] as TransactionReview[], stored: null as PocketState | null, now: NOW };
    const session: SessionAuthority = {
      hasWallet: async () => true,
      isUnlocked: async () => st.unlocked,
      getSeed: async () => getBytes(Mnemonic.fromPhrase(PHRASE).computeSeed()),
      lock: async () => {
        st.unlocked = false;
      },
    };
    const approval: ApprovalGate = {
      requestApproval: async (r) => {
        st.reviews.push(r);
        return true;
      },
    };
    const evm: EvmChainProvider = {
      getBalance: async () => 10n ** 18n,
      getNonce: async () => 0,
      getFeeData: async () => ({ maxFeePerGas: 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n }),
      estimateGas: async () => 21_000n,
      broadcast: async () => '0x' + 'cd'.repeat(32),
    };
    const bitcoin: BitcoinProvider = {
      getUtxos: async () => [],
      getFeeRateSatPerVb: async () => 5,
      broadcast: async () => 'a'.repeat(64),
    };
    const pocket: PocketStore = {
      load: async () => st.stored,
      save: async (s) => {
        st.stored = s;
      },
    };
    const engine = new NomadWalletEngine({ session, approval, evm, bitcoin, pocket, now: () => st.now });
    return { st, engine };
  }

  const draft = (amount: string) => ({ fromAsset: 'SepoliaETH', chainId: EVM, toAddress: OTHER_EVM, amount } as any);

  test('with no pocket, sends are unchanged', async () => {
    const { engine, st } = env();
    const signed = await engine.signTransaction(draft('0.5'));
    expect(signed.status).toBe('signed');
    expect(st.reviews[0].pocketNote).toBeUndefined();
  });

  test('a send within the pocket shows the owner what is left, and is counted', async () => {
    const { engine, st } = env();
    await engine.startTravelPocket({ name: 'Lagos trip', endsAt: END, limits: { [EVM]: '0.05' } });
    await engine.signTransaction(draft('0.02'));
    expect(st.reviews[0].pocketNote).toContain('0.03 SepoliaETH left');
    const status = await engine.getTravelPocket();
    expect(status?.networks[0]).toMatchObject({ limit: '0.05', spent: '0.02', remaining: '0.03' });
  });

  test('a send over the allowance is refused before the owner is asked', async () => {
    const { engine, st } = env();
    await engine.startTravelPocket({ name: 'Lagos trip', endsAt: END, limits: { [EVM]: '0.05' } });
    await expect(engine.signTransaction(draft('0.06'))).rejects.toThrow(/over your "Lagos trip"/);
    expect(st.reviews).toHaveLength(0);
    await engine.signTransaction(draft('0.04'));
    await expect(engine.signTransaction(draft('0.02'))).rejects.toThrow(/left/);
  });

  test('after the end date the pocket stops limiting', async () => {
    const { engine, st } = env();
    await engine.startTravelPocket({ name: 'Lagos trip', endsAt: END, limits: { [EVM]: '0.05' } });
    st.now = new Date('2026-12-11T00:00:00Z');
    expect((await engine.signTransaction(draft('0.5'))).status).toBe('signed');
    expect((await engine.getTravelPocket())?.expired).toBe(true);
  });

  test('ending the pocket lifts the limit', async () => {
    const { engine } = env();
    await engine.startTravelPocket({ name: 'Lagos trip', endsAt: END, limits: { [EVM]: '0.05' } });
    await engine.endTravelPocket();
    expect(await engine.getTravelPocket()).toBeNull();
    expect((await engine.signTransaction(draft('0.5'))).status).toBe('signed');
  });

  test('a locked wallet cannot open or end a pocket', async () => {
    const { engine } = env({ unlocked: false });
    await expect(engine.startTravelPocket({ name: 'x', endsAt: END, limits: { [EVM]: '1' } })).rejects.toThrow();
    await expect(engine.endTravelPocket()).rejects.toThrow();
  });

  test('a declined send is not counted', async () => {
    const { engine, st } = env();
    (engine as any).cfg.approval.requestApproval = async () => false;
    await engine.startTravelPocket({ name: 'Lagos trip', endsAt: END, limits: { [EVM]: '0.05' } });
    await expect(engine.signTransaction(draft('0.02'))).rejects.toThrow();
    expect(st.stored?.spent).toEqual({});
  });
});
