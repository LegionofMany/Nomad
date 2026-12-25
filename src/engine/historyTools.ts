/**
 * Helpers for the Activity list: wording, CSV export and "stuck pending" tracking.
 * Pure functions, so they are tested without a phone.
 */
import type { NomadTransactionHistoryItem } from "../../mobile/nomad/adapters/walletAdapter";
import { findExtraChain } from "./chains";

// ---- wording -----------------------------------------------------------

export function activityTitle(item: Pick<NomadTransactionHistoryItem, "direction" | "status">): string {
  if (item.status === "failed") return "Failed";
  switch (item.direction) {
    case "received": return item.status === "pending" ? "Receiving" : "Received";
    case "sent": return item.status === "pending" ? "Sending" : "Sent";
    case "fee": return "Moved within wallet";
    default: return "Transaction";
  }
}

/** Plus for money in, minus for money out (a fee-only move is also money out). */
export function amountSign(direction: NomadTransactionHistoryItem["direction"]): string {
  if (direction === "received") return "+";
  if (direction === "sent" || direction === "fee") return "−";
  return "";
}

// ---- CSV export --------------------------------------------------------

/** A cell that starts with = + - @ can run as a formula in a spreadsheet, so it is made harmless. */
function cell(value: string | undefined): string {
  let v = value ?? "";
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export const CSV_HEADER = "date,network,direction,status,amount,asset,fee,counterparty,transaction_id";

export function historyToCsv(items: NomadTransactionHistoryItem[]): string {
  const rows = items.map((i) =>
    [
      cell(i.timestamp),
      cell(i.chainId === "evm-sepolia" ? "Ethereum Sepolia" : i.chainId === "xrp-testnet" ? "XRP testnet" : i.chainId === "tron-nile" ? "Tron Nile testnet" : findExtraChain(i.chainId)?.name ?? "Bitcoin test network"),
      cell(i.direction),
      cell(i.status),
      cell(i.amount),
      cell(i.assetSymbol),
      cell(i.feeAmount),
      cell(i.counterparty),
      cell(i.txHash),
    ].join(",")
  );
  return [CSV_HEADER, ...rows].join("\n");
}

// ---- pending too long --------------------------------------------------

export const SLOW_PENDING_MS = 60 * 60 * 1000;

/**
 * Remembers when this phone first saw each pending transaction (in memory only), and forgets the
 * ones that are no longer pending. Returns a new map.
 */
export function trackPending(seen: ReadonlyMap<string, number>, items: NomadTransactionHistoryItem[], nowMs: number): Map<string, number> {
  const next = new Map<string, number>();
  for (const item of items) {
    if (item.status !== "pending") continue;
    const key = item.txHash ?? item.id;
    next.set(key, seen.get(key) ?? nowMs);
  }
  return next;
}

export function countSlowPending(seen: ReadonlyMap<string, number>, nowMs: number, thresholdMs: number = SLOW_PENDING_MS): number {
  let n = 0;
  for (const firstSeen of seen.values()) if (nowMs - firstSeen >= thresholdMs) n++;
  return n;
}

// ---- incoming payments --------------------------------------------------

/**
 * Finds payments that arrived since the last look. The first call only records what is already there
 * (so opening the app never announces old payments). Pass the returned `next` set back in next time.
 */
export function detectIncoming(
  seen: ReadonlySet<string> | null,
  items: NomadTransactionHistoryItem[],
): { next: Set<string>; fresh: NomadTransactionHistoryItem[] } {
  const next = new Set(items.map((i) => i.id));
  if (seen === null) return { next, fresh: [] };
  return { next, fresh: items.filter((i) => i.direction === "received" && i.status !== "failed" && !seen.has(i.id)) };
}

/** One line for the "money arrived" banner. */
export function incomingMessage(fresh: NomadTransactionHistoryItem[]): string {
  if (fresh.length === 0) return "";
  if (fresh.length === 1) {
    const i = fresh[0];
    return `Received ${i.amount} ${i.assetSymbol}${i.status === "pending" ? " (waiting for confirmation)" : ""}`;
  }
  return `${fresh.length} new payments received`;
}
