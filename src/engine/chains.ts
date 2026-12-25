/**
 * engine/chains.ts
 *
 * The extra Ethereum-style TEST networks the wallet can use besides Sepolia. They all share the
 * wallet's one Ethereum address, so adding a network is a configuration entry, not new signing code.
 * Only test networks belong here. Mainnet is never added.
 *
 * The default RPC addresses are public and need no key. A build can override one with its own
 * address through the environment variable named in `rpcEnv`.
 */

import type { ExtraEvmChainId } from "./types";

export interface ExtraEvmChain {
  id: ExtraEvmChainId;
  /** The network's EIP-155 chain id: signed into every transaction so it cannot be replayed elsewhere. */
  chainId: number;
  name: string;
  /** Short name for buttons. */
  shortName: string;
  nativeSymbol: string;
  nativeName: string;
  defaultRpcUrl: string;
  /** Blockscout API for activity history. Missing means this network shows no history yet. */
  historyUrl?: string;
  explorerTxUrl: string;
}

export const EXTRA_EVM_CHAINS: ExtraEvmChain[] = [
  {
    id: "evm-base-sepolia",
    chainId: 84532,
    name: "Base Sepolia",
    shortName: "Base",
    nativeSymbol: "BaseSepoliaETH",
    nativeName: "Base Sepolia Ether",
    defaultRpcUrl: "https://sepolia.base.org",
    historyUrl: "https://base-sepolia.blockscout.com/api/v2",
    explorerTxUrl: "https://sepolia.basescan.org/tx/",
  },
  {
    id: "evm-arbitrum-sepolia",
    chainId: 421614,
    name: "Arbitrum Sepolia",
    shortName: "Arbitrum",
    nativeSymbol: "ArbSepoliaETH",
    nativeName: "Arbitrum Sepolia Ether",
    defaultRpcUrl: "https://sepolia-rollup.arbitrum.io/rpc",
    historyUrl: "https://arbitrum-sepolia.blockscout.com/api/v2",
    explorerTxUrl: "https://sepolia.arbiscan.io/tx/",
  },
  {
    id: "evm-optimism-sepolia",
    chainId: 11155420,
    name: "Optimism Sepolia",
    shortName: "Optimism",
    nativeSymbol: "OpSepoliaETH",
    nativeName: "Optimism Sepolia Ether",
    defaultRpcUrl: "https://sepolia.optimism.io",
    historyUrl: "https://optimism-sepolia.blockscout.com/api/v2",
    explorerTxUrl: "https://sepolia-optimism.etherscan.io/tx/",
  },
  {
    id: "evm-polygon-amoy",
    chainId: 80002,
    name: "Polygon Amoy",
    shortName: "Polygon",
    nativeSymbol: "AmoyPOL",
    nativeName: "Polygon Amoy POL",
    defaultRpcUrl: "https://polygon-amoy-bor-rpc.publicnode.com",
    explorerTxUrl: "https://amoy.polygonscan.com/tx/",
  },
];

export function findExtraChain(id: string | undefined | null): ExtraEvmChain | undefined {
  return EXTRA_EVM_CHAINS.find((c) => c.id === id);
}

export function findExtraChainBySymbol(symbol: string | undefined | null): ExtraEvmChain | undefined {
  const s = (symbol ?? "").trim().toUpperCase();
  return EXTRA_EVM_CHAINS.find((c) => c.nativeSymbol.toUpperCase() === s);
}

export function extraExplorerTxUrl(chainId: string, hash: string): string | null {
  const chain = findExtraChain(chainId);
  return chain && /^0x[0-9a-f]{64}$/i.test(hash) ? `${chain.explorerTxUrl}${hash.toLowerCase()}` : null;
}
