/**
 * Which Bitcoin TEST network the wallet is reading.
 *
 * Testnet3, testnet4 and signet all use the same "tb1..." addresses, so a faucet can say "sent"
 * while the coins land on a network this wallet is not looking at. The wallet therefore says
 * plainly which one it reads, and the build can choose it with an Esplora-style API address.
 */
export type BitcoinTestNetwork = 'testnet4' | 'testnet3' | 'signet' | 'unknown';

export function describeBitcoinTestNetwork(apiUrl: string | undefined | null, fallback: BitcoinTestNetwork = 'testnet3'): BitcoinTestNetwork {
  if (!apiUrl) return fallback;
  let path = '';
  try {
    path = new URL(apiUrl).pathname.toLowerCase();
  } catch {
    return 'unknown';
  }
  if (/(^|\/)testnet4(\/|$)/.test(path)) return 'testnet4';
  if (/(^|\/)signet(\/|$)/.test(path)) return 'signet';
  if (/(^|\/)testnet(\/|$)/.test(path)) return 'testnet3';
  return 'unknown';
}

/** Short wording for screens. */
export function bitcoinTestNetworkLabel(network: BitcoinTestNetwork): string {
  switch (network) {
    case 'testnet4': return 'testnet4';
    case 'testnet3': return 'testnet3';
    case 'signet': return 'signet';
    default: return 'testnet';
  }
}
