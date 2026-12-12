/**
 * Turns Blockscout (Ethereum Sepolia) transaction records into wallet history rows.
 * Pure functions: no network. Only plain coin transfers and contract calls that touch the
 * wallet's own address are listed; transfers made inside other contracts are not.
 */
import { formatEther } from "ethers";
import type { NomadTransactionHistoryItem } from "../../mobile/nomad/adapters/walletAdapter";
import { EVM_SEPOLIA_ID } from "./types";
import { sortHistory } from "./esploraHistory";

export const DEFAULT_SEPOLIA_HISTORY_URL = "https://eth-sepolia.blockscout.com/api/v2";

export interface BlockscoutTx {
  hash: string;
  from?: { hash?: string } | null;
  to?: { hash?: string } | null;
  value?: string;
  fee?: { type?: string; value?: string } | null;
  status?: string | null;
  result?: string | null;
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

export function blockscoutTxToHistoryItem(t: BlockscoutTx, me: string, nowIso: string): NomadTransactionHistoryItem {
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

  const item: NomadTransactionHistoryItem = {
    id: t.hash,
    txHash: t.hash,
    assetSymbol: "SepoliaETH",
    amount: trim(formatEther(amount)),
    direction,
    status: failed ? "failed" : pending ? "pending" : "confirmed",
    counterparty,
    chainId: EVM_SEPOLIA_ID,
    timestamp: t.timestamp && !Number.isNaN(Date.parse(t.timestamp)) ? new Date(t.timestamp).toISOString() : nowIso,
  };
  if (direction === "sent" && fee !== undefined) item.feeAmount = trim(formatEther(fee));
  return item;
}

export function buildEvmHistory(pages: unknown[][], me: string, nowIso: string): NomadTransactionHistoryItem[] {
  const seen = new Map<string, NomadTransactionHistoryItem>();
  for (const page of pages) {
    for (const entry of page) if (isTx(entry)) seen.set(entry.hash.toLowerCase(), blockscoutTxToHistoryItem(entry, me, nowIso));
  }
  return sortHistory([...seen.values()]);
}

/** Link to a Sepolia transaction in a block explorer. Null if the hash is not valid. */
export function sepoliaExplorerTxUrl(hash: string): string | null {
  return /^0x[0-9a-f]{64}$/i.test(hash) ? `https://sepolia.etherscan.io/tx/${hash.toLowerCase()}` : null;
}
