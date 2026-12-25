/**
 * engine/types.ts
 *
 * Contracts the wallet engine depends on. Everything that touches the outside
 * world (the seed store, the approval screen, the blockchain) is injected so the
 * engine can be tested without a network and so Nomad screens never see keys.
 */

import type { NomadTransactionHistoryItem } from "../../mobile/nomad/adapters/walletAdapter";
import type { PocketStore } from "./pocket";

/** The engine is TESTNET-ONLY. These are the only chains it will touch. */
export const BITCOIN_TESTNET_ID = "bitcoin-testnet";
export const EVM_SEPOLIA_ID = "evm-sepolia";
export const SEPOLIA_CHAIN_ID = 11155111;
export type EngineChainId = typeof BITCOIN_TESTNET_ID | typeof EVM_SEPOLIA_ID;
/** Extra Ethereum-style test networks (see chains.ts). They share the wallet's one Ethereum address. */
export type ExtraEvmChainId = "evm-base-sepolia" | "evm-arbitrum-sepolia" | "evm-optimism-sepolia" | "evm-polygon-amoy";
/** Every network the wallet can send on. Travel Pocket limits only cover EngineChainId networks. */
export const XRP_TESTNET_ID = "xrp-testnet";
export const TRON_TESTNET_ID = "tron-nile";
export type WalletChainId = EngineChainId | ExtraEvmChainId | typeof XRP_TESTNET_ID | typeof TRON_TESTNET_ID;

/**
 * Where the seed lives. The engine NEVER stores the seed: it asks for a fresh
 * copy for each signing or derivation step and wipes it afterwards.
 */
export interface SessionAuthority {
  hasWallet(): Promise<boolean>;
  isUnlocked(): Promise<boolean>;
  /** Returns a fresh copy of the seed. Must throw if the wallet is locked. */
  getSeed(): Promise<Uint8Array>;
  lock(): Promise<void>;
}

export interface TransactionReview {
  chainId: WalletChainId;
  fromAddress: string;
  toAddress: string;
  amount: string;
  assetSymbol: string;
  feeEstimate: string;
  feeAssetSymbol: string;
  memo?: string;
  /** Set when a Travel Pocket is open: how much of the trip allowance is left after this send. */
  pocketNote?: string;
}

/**
 * Emergency Freeze, enforced inside the engine so a screen or app cannot skip it. Returns a message
 * for the owner while the wallet is frozen, or null when signing is allowed.
 */
export interface FreezeGuard {
  blockedReason(): Promise<string | null>;
}

/** Every signature requires the owner to approve a human-readable review. */
export interface ApprovalGate {
  requestApproval(review: TransactionReview): Promise<boolean>;
}

export interface BitcoinUtxo {
  txid: string;
  vout: number;
  value: bigint; // satoshis
}

/** What the network knows about one transaction, used to speed up a payment that is still waiting. */
export interface BitcoinTxDetail {
  confirmed: boolean;
  feeSats: bigint;
  vbytes: number;
  inputs: { txid: string; vout: number; value: bigint; address: string; sequence: number }[];
  outputs: { address: string; value: bigint }[];
}

export interface BitcoinProvider {
  getUtxos(address: string): Promise<BitcoinUtxo[]>;
  /** Suggested fee rate in satoshis per virtual byte. */
  getFeeRateSatPerVb(priority?: "economy" | "standard" | "priority"): Promise<number>;
  /** Broadcasts a raw hex transaction and returns its txid. */
  broadcast(rawHex: string): Promise<string>;
  getHistory?(addresses: string[]): Promise<NomadTransactionHistoryItem[]>;
  getTransaction?(txid: string): Promise<BitcoinTxDetail>;
}

export interface EvmChainProvider {
  getBalance(address: string): Promise<bigint>;
  getNonce(address: string): Promise<number>;
  getFeeData(): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }>;
  estimateGas(tx: { from: string; to: string; value: bigint; data?: string }): Promise<bigint>;
  /** Token balance in the token's smallest unit. */
  getTokenBalance?(tokenAddress: string, owner: string): Promise<bigint>;
  /** Broadcasts a raw signed transaction and returns its hash. */
  broadcast(rawHex: string): Promise<string>;
  getHistory?(address: string): Promise<NomadTransactionHistoryItem[]>;
}

/** What the engine needs from the XRP Ledger test network. */
export interface XrpAccountInfo {
  balanceDrops: bigint;
  sequence: number;
}
export interface XrpProvider {
  /** The account's balance and next sequence number, or null if the account has never been funded. */
  getAccountInfo(address: string): Promise<XrpAccountInfo | null>;
  getNetworkParams(): Promise<{ feeDrops: bigint; currentLedger: number; reserveBaseDrops: bigint }>;
  /** Submits a signed payment (hex) and returns its hash. Throws if the network refuses it. */
  broadcast(blobHex: string): Promise<string>;
  getHistory?(address: string): Promise<NomadTransactionHistoryItem[]>;
}

/** What the engine needs from the Tron Nile test network. */
export interface TronProvider {
  /** The account's balance, or null if the account has never been used. */
  getAccount(address: string): Promise<{ balanceSun: bigint } | null>;
  /** A recent block, which every payment is tied to. */
  getBlockRef(): Promise<{ number: number; blockId: string; timestamp: number }>;
  /** Submits a signed payment (hex) and returns its id. Throws if the network refuses it. */
  broadcast(signedHex: string): Promise<string>;
  getHistory?(address: string): Promise<NomadTransactionHistoryItem[]>;
}

export interface EngineConfig {
  session: SessionAuthority;
  approval: ApprovalGate;
  bitcoin?: BitcoinProvider;
  evm?: EvmChainProvider;
  /** The extra test networks that are switched on, each with its own connection. */
  evmChains?: Partial<Record<ExtraEvmChainId, EvmChainProvider>>;
  /** The XRP Ledger test network. Without it, XRP is simply not offered. */
  xrp?: XrpProvider;
  /** The Tron Nile test network. Without it, Tron is simply not offered. */
  tron?: TronProvider;
  now?: () => Date;
  /** Where the Travel Pocket is kept. Without it, the engine has no pocket feature. */
  pocket?: PocketStore;
  /** Emergency Freeze. When it says the wallet is frozen, nothing that moves money is signed. */
  freeze?: FreezeGuard;
}
