import { bitcoinTestNetworkLabel, describeBitcoinTestNetwork } from '../bitcoinNetwork';

describe('describeBitcoinTestNetwork', () => {
  it('recognises testnet4', () => {
    expect(describeBitcoinTestNetwork('https://mempool.space/testnet4/api')).toBe('testnet4');
  });

  it('recognises testnet3 on both common providers', () => {
    expect(describeBitcoinTestNetwork('https://blockstream.info/testnet/api')).toBe('testnet3');
    expect(describeBitcoinTestNetwork('https://mempool.space/testnet/api')).toBe('testnet3');
  });

  it('recognises signet', () => {
    expect(describeBitcoinTestNetwork('https://mempool.space/signet/api')).toBe('signet');
  });

  it('uses the fallback when nothing is configured', () => {
    expect(describeBitcoinTestNetwork(undefined)).toBe('testnet3');
    expect(describeBitcoinTestNetwork('')).toBe('testnet3');
  });

  it('says unknown for unrecognised or broken addresses', () => {
    expect(describeBitcoinTestNetwork('https://example.com/api')).toBe('unknown');
    expect(describeBitcoinTestNetwork('not a url')).toBe('unknown');
  });

  it('has readable labels', () => {
    expect(bitcoinTestNetworkLabel('testnet4')).toBe('testnet4');
    expect(bitcoinTestNetworkLabel('unknown')).toBe('testnet');
  });
});
