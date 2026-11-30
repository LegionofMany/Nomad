import { Mnemonic, getBytes } from 'ethers';
import { NomadWalletEngine } from '../NomadWalletEngine';
import type { ApprovalGate, EvmChainProvider, FreezeGuard, SessionAuthority } from '../types';

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const OTHER_EVM = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const P = '0x05F7d670836c1f989f87ED365EB5E23F6B6Fb02c';

function env(freeze: FreezeGuard | undefined) {
  const st = { reviews: 0 };
  const session: SessionAuthority = {
    hasWallet: async () => true,
    isUnlocked: async () => true,
    getSeed: async () => getBytes(Mnemonic.fromPhrase(PHRASE).computeSeed()),
    lock: async () => {},
  };
  const approval: ApprovalGate = {
    requestApproval: async () => {
      st.reviews++;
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
  return { st, engine: new NomadWalletEngine({ session, approval, evm, freeze }) };
}

const draft = { fromAsset: 'SepoliaETH', chainId: 'evm-sepolia', toAddress: OTHER_EVM, amount: '0.01' } as any;
const acceptance = { BuyerAcceptance: [{ name: 'orderHash', type: 'bytes32' }, { name: 'buyer', type: 'address' }, { name: 'deadline', type: 'uint64' }] };
const domain = { name: 'X', version: '1', chainId: 296, verifyingContract: P };
const value = { orderHash: '0x' + 'ab'.repeat(32), buyer: OTHER_EVM, deadline: 1 };

describe('Emergency Freeze in the engine', () => {
  test('with no freeze, signing works', async () => {
    const { engine } = env({ blockedReason: async () => null });
    expect((await engine.signTransaction(draft)).status).toBe('signed');
    await expect(engine.signConnectTypedData(domain, acceptance, value)).resolves.toBeTruthy();
  });

  test('a frozen wallet signs no transaction and never even asks for approval', async () => {
    const { engine, st } = env({ blockedReason: async () => 'Emergency Freeze is on.' });
    await expect(engine.signTransaction(draft)).rejects.toThrow(/Emergency Freeze is on/);
    expect(st.reviews).toBe(0);
  });

  test('a frozen wallet signs no marketplace purchase either', async () => {
    const { engine } = env({ blockedReason: async () => 'Emergency Freeze is on.' });
    await expect(engine.signConnectTypedData(domain, acceptance, value)).rejects.toThrow(/Emergency Freeze/);
  });

  test('if the freeze state cannot be read, it fails closed', async () => {
    const { engine } = env({
      blockedReason: async () => {
        throw new Error('storage broke');
      },
    });
    await expect(engine.signTransaction(draft)).rejects.toThrow(/could not check/);
  });

  test('releasing the freeze lets signing work again', async () => {
    let frozen = true;
    const { engine } = env({ blockedReason: async () => (frozen ? 'Emergency Freeze is on.' : null) });
    await expect(engine.signTransaction(draft)).rejects.toThrow();
    frozen = false;
    expect((await engine.signTransaction(draft)).status).toBe('signed');
  });

  test('signing in (a message that moves no money) is not blocked by the engine', async () => {
    const { engine } = env({ blockedReason: async () => 'Emergency Freeze is on.' });
    await expect(engine.signConnectMessage('hello')).resolves.toMatchObject({ signature: expect.any(String) });
  });
});
