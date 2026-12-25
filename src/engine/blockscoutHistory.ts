/**
 * Turns Blockscout (Ethereum Sepolia) transaction records into wallet history rows.
 * Pure functions: no network. Only plain coin transfers and contract calls that touch the
 * wallet's own address are listed; transfers made inside other contracts are not.
 */
import { formatEther } from "ethers";
import { decodeTokenTransfer, findSepoliaTokenByAddress, formatTokenAmount } from "./tokens";
import type { NomadTransactionHistoryItem } from "../../mobile/nomad/adapters/walletAdapter";
import { EVM_SEPOLIA_ID } from "./types";
import type { WalletChainId } from "./types";
import { sortHistory } from "./esploraHistory";

export const DEFAULT_SEPOLIA_HISTORY_URL = "https://eth-sepolia.blockscout.com/api/v2";

/** Which network a history list belongs to. Defaults to Sepolia. Test tokens are only known on Sepolia. */
export interface HistoryOptions {
  chainId: WalletChainId;
  nativeSymbol: string;
  tokens: boolean;
}
export const SEPOLIA_HISTORY_OPTIONS: HistoryOptions = { chainId: EVM_SEPOLIA_ID, nativeSymbol: "SepoliaETH", tokens: true };

export interface BlockscoutTx {
  hash: string;
  from?: { hash?: string } | null;
  to?: { hash?: string } | null;
  value?: string;
  fee?: { type?: string; value?: string } | null;
  status?: string | null;
  result?: string | null;
  timestamp?: string | null;
  raw_input?: string | null;
}

/** One token transfer from the indexer's "token-transfers" list. */
export interface BlockscoutTokenTransfer {
  transaction_hash: string;
  log_index?: number | string | null;
  from?: { hash?: string } | null;
  to?: { hash?: string } | null;
  total?: { value?: string | null } | null;
  token?: { address_hash?: string | null; address?: string | null } | null;
  timestamp?: string | null;
}

const isTx = (v: unknown): v is BlockscoutTx => {
  const t = v as BlockscoutTx;
  return !!t && typeof t.hash === "string" && /^0x[0-9a-f]{64}$/i.test(t.hash);
};

const toBig = (v: unknown): bigint => {
  if (typeof v !== "string" || !/^\d+$/.test(v)) return 0n;
  return BigInt(v);
};

const trim = (amount: string) => amount.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ".0");

export function blockscoutTxToHistoryItem(t: BlockscoutTx, me: string, nowIso: string, opts: HistoryOptions = SEPOLIA_HISTORY_OPTIONS): NomadTransactionHistoryItem {
  const mine = me.toLowerCase();
  const from = t.from?.hash?.toLowerCase();
  const to = t.to?.hash?.toLowerCase();
  const value = toBig(t.value);
  const fee = t.fee?.type === "actual" ? toBig(t.fee.value) : undefined;

  const failed = t.status === "error" || (typeof t.result === "string" && t.result !== "success" && t.result !== "pending");
  const pending = !failed && (t.status == null || t.result === "pending" || !t.timestamp);

  let direction: NomadTransactionHistoryItem["direction"];
  let amount = value;
  let counterparty: string | undefined;
  if (from === mine && to === mine) {
    direction = "fee";
    amount = fee ?? 0n;
  } else if (from === mine) {
    direction = "sent";
    counterparty = t.to?.hash ?? undefined;
  } else {
    direction = "received";
    counterparty = t.from?.hash ?? undefined;
  }

  // A call to one of our known token contracts that moves tokens out of this wallet: show it as a token payment.
  const knownToken = opts.tokens ? findSepoliaTokenByAddress(t.to?.hash) : undefined;
  const tokenCall = knownToken && from === mine ? decodeTokenTransfer(t.raw_input) : null;
  if (knownToken && tokenCall) {
    return {
      id: t.hash,
      txHash: t.hash,
      assetSymbol: knownToken.symbol,
      amount: formatTokenAmount(tokenCall.value, knownToken.decimals),
      direction: "sent",
      status: failed ? "failed" : pending ? "pending" : "confirmed",
      counterparty: tokenCall.to,
      chainId: opts.chainId,
      timestamp: t.timestamp && !Number.isNaN(Date.parse(t.timestamp)) ? new Date(t.timestamp).toISOString() : nowIso,
    };
  }

  const item: NomadTransactionHistoryItem = {
    id: t.hash,
    txHash: t.hash,
    assetSymbol: opts.nativeSymbol,
    amount: trim(formatEther(amount)),
    direction,
    status: failed ? "failed" : pending ? "pending" : "confirmed",
    counterparty,
    chainId: opts.chainId,
    timestamp: t.timestamp && !Number.isNaN(Date.parse(t.timestamp)) ? new Date(t.timestamp).toISOString() : nowIso,
  };
  if (direction === "sent" && fee !== undefined) item.feeAmount = trim(formatEther(fee));
  return item;
}

const isTokenTransfer = (v: unknown): v is BlockscoutTokenTransfer => {
  const t = v as BlockscoutTokenTransfer;
  return !!t && typeof t.transaction_hash === "string" && /^0x[0-9a-f]{64}$/i.test(t.transaction_hash);
};

/** Turns one token-transfers record into a history row. Unknown tokens (airdrops) are ignored. */
export function tokenTransferToHistoryItem(t: BlockscoutTokenTransfer, me: string, nowIso: string): NomadTransactionHistoryItem | null {
  const token = findSepoliaTokenByAddress(t.token?.address_hash ?? t.token?.address);
  if (!token) return null;
  const mine = me.toLowerCase();
  const from = t.from?.hash?.toLowerCase();
  const to = t.to?.hash?.toLowerCase();
  if (from !== mine && to !== mine) return null;
  const raw = t.total?.value;
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  const direction = to === mine && from !== mine ? "received" : from === mine && to !== mine ? "sent" : "fee";
  return {
    id: `${t.transaction_hash}#${t.log_index ?? 0}`,
    txHash: t.transaction_hash,
    assetSymbol: token.symbol,
    amount: formatTokenAmount(BigInt(raw), token.decimals),
    direction,
    status: "confirmed", // a token transfer only appears once its transaction is in a block
    counterparty: (direction === "received" ? t.from?.hash : t.to?.hash) ?? undefined,
    chainId: EVM_SEPOLIA_ID,
    timestamp: t.timestamp && !Number.isNaN(Date.parse(t.timestamp)) ? new Date(t.timestamp).toISOString() : nowIso,
  };
}

export function buildEvmHistory(
  pages: unknown[][],
  me: string,
  nowIso: string,
  tokenTransfers: unknown[] = [],
  opts: HistoryOptions = SEPOLIA_HISTORY_OPTIONS
): NomadTransactionHistoryItem[] {
  const seen = new Map<string, NomadTransactionHistoryItem>();
  for (const page of pages) {
    for (const entry of page) if (isTx(entry)) seen.set(entry.hash.toLowerCase(), blockscoutTxToHistoryItem(entry, me, nowIso, opts));
  }
  // Token transfers that are not already shown as the wallet's own token payment.
  for (const entry of opts.tokens ? tokenTransfers : []) {
    if (!isTokenTransfer(entry)) continue;
    const covered = seen.get(entry.transaction_hash.toLowerCase());
    if (covered && covered.assetSymbol !== opts.nativeSymbol) continue; // already a token row from the transaction list
    const item = tokenTransferToHistoryItem(entry, me, nowIso);
    if (!item) continue;
    // The plain "0 ETH" contract-call row for the same transaction would only confuse; the token row replaces it.
    if (covered && covered.direction === "sent" && covered.amount === "0.0") seen.delete(entry.transaction_hash.toLowerCase());
    seen.set(item.id.toLowerCase(), item);
  }
  return sortHistory([...seen.values()]);
}

/** Link to a Sepolia transaction in a block explorer. Null if the hash is not valid. */
export function sepoliaExplorerTxUrl(hash: string): string | null {
  return /^0x[0-9a-f]{64}$/i.test(hash) ? `https://sepolia.etherscan.io/tx/${hash.toLowerCase()}` : null;
}
