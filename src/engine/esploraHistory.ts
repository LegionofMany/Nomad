/**
 * Turns Esplora transaction records into wallet history rows.
 * Pure functions: no network, so they are fully unit tested.
 */
import type { NomadTransactionHistoryItem } from "../../mobile/nomad/adapters/walletAdapter";
import { BITCOIN_TESTNET_ID } from "./types";

export interface EsploraTx {
  txid: string;
  vin: { prevout?: { scriptpubkey_address?: string; value: number } | null }[];
  vout: { scriptpubkey_address?: string; value: number }[];
  fee?: number;
  status: { confirmed: boolean; block_time?: number; block_height?: number };
}

export function formatSatsAmount(sats: bigint): string {
  const abs = sats < 0n ? -sats : sats;
  return `${abs / 100_000_000n}.${(abs % 100_000_000n).toString().padStart(8, "0")}`;
}

function isEsploraTx(value: unknown): value is EsploraTx {
  const t = value as EsploraTx;
  return !!t && typeof t.txid === "string" && /^[0-9a-f]{64}$/i.test(t.txid) && Array.isArray(t.vin) && Array.isArray(t.vout) && !!t.status;
}

/** Parses one Esplora transaction for the given wallet addresses. */
export function esploraTxToHistoryItem(t: EsploraTx, mine: Set<string>, nowSeconds: number): NomadTransactionHistoryItem {
  let spentFromMine = 0n;
  for (const input of t.vin) {
    const p = input.prevout;
    if (p?.scriptpubkey_address && mine.has(p.scriptpubkey_address)) spentFromMine += BigInt(p.value);
  }
  let toMine = 0n;
  let toOthers = 0n;
  let firstOther: string | undefined;
  for (const o of t.vout) {
    if (o.scriptpubkey_address && mine.has(o.scriptpubkey_address)) toMine += BigInt(o.value);
    else {
      toOthers += BigInt(o.value);
      if (!firstOther && o.scriptpubkey_address) firstOther = o.scriptpubkey_address;
    }
  }

  let fee: bigint | undefined = typeof t.fee === "number" && t.fee >= 0 ? BigInt(t.fee) : undefined;
  if (fee === undefined && t.vin.length > 0 && t.vin.every((i) => i.prevout)) {
    // Some servers omit the fee. When every input is known, it is inputs minus outputs.
    const totalIn = t.vin.reduce((sum, i) => sum + BigInt(i.prevout!.value), 0n);
    const totalOut = t.vout.reduce((sum, o) => sum + BigInt(o.value), 0n);
    if (totalIn >= totalOut) fee = totalIn - totalOut;
  }
  let direction: NomadTransactionHistoryItem["direction"];
  let amount: bigint;
  let counterparty: string | undefined;

  if (spentFromMine > 0n) {
    if (toOthers === 0n) {
      // Moved coins between the wallet's own addresses: only the fee leaves the wallet.
      direction = "fee";
      amount = fee ?? spentFromMine - toMine;
      counterparty = undefined;
    } else {
      direction = "sent";
      amount = toOthers; // what the other side got, not counting the network fee
      counterparty = firstOther;
    }
  } else {
    direction = "received";
    amount = toMine;
    counterparty = t.vin.find((i) => i.prevout?.scriptpubkey_address)?.prevout?.scriptpubkey_address;
  }

  const confirmed = !!t.status.confirmed;
  const item: NomadTransactionHistoryItem = {
    id: t.txid,
    txHash: t.txid,
    assetSymbol: "tBTC",
    amount: formatSatsAmount(amount),
    direction,
    status: confirmed ? "confirmed" : "pending",
    counterparty,
    chainId: BITCOIN_TESTNET_ID,
    timestamp: new Date((confirmed && t.status.block_time ? t.status.block_time : nowSeconds) * 1000).toISOString(),
  };
  if (direction === "sent" && fee !== undefined) item.feeAmount = formatSatsAmount(fee);
  return item;
}

/** Newest first, with unconfirmed transactions on top. */
export function sortHistory(items: NomadTransactionHistoryItem[]): NomadTransactionHistoryItem[] {
  return [...items].sort((a, b) => {
    if (a.status !== b.status) return a.status === "pending" ? -1 : b.status === "pending" ? 1 : 0;
    return a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0;
  });
}

/** Combines the pages for every wallet address into one de-duplicated, sorted list. */
export function buildHistory(pages: unknown[][], addresses: string[], nowSeconds: number): NomadTransactionHistoryItem[] {
  const mine = new Set(addresses);
  const seen = new Map<string, EsploraTx>();
  for (const page of pages) {
    for (const entry of page) if (isEsploraTx(entry)) seen.set(entry.txid, entry);
  }
  return sortHistory([...seen.values()].map((t) => esploraTxToHistoryItem(t, mine, nowSeconds)));
}

/** Where to look at a transaction in a block explorer, from the Esplora API address. Null if unsafe. */
export function explorerTxUrl(apiUrl: string | undefined | null, txid: string): string | null {
  if (!apiUrl || !/^[0-9a-f]{64}$/i.test(txid)) return null;
  try {
    const url = new URL(apiUrl);
    if (url.protocol !== "https:") return null;
    const path = url.pathname.replace(/\/+$/, "").replace(/\/api$/, "");
    return `${url.origin}${path}/tx/${txid.toLowerCase()}`;
  } catch {
    return null;
  }
}
