/**
 * Turns XRP Ledger "account_tx" records into wallet history rows. Pure: no network.
 * Only plain XRP payments are listed (token payments and other transaction kinds are skipped).
 */
import type { NomadTransactionHistoryItem } from "../../mobile/nomad/adapters/walletAdapter";
import { XRP_TESTNET_ID } from "./types";
import { formatDrops } from "./xrp";
import { sortHistory } from "./esploraHistory";

const RIPPLE_EPOCH_OFFSET_S = 946_684_800; // seconds between 1970 and 2000

interface XrpTxJson {
  hash?: string;
  TransactionType?: string;
  Account?: string;
  Destination?: string;
  Amount?: unknown;
  Fee?: string;
  date?: number;
}
interface XrpTxRecord {
  tx?: XrpTxJson;
  tx_json?: XrpTxJson;
  hash?: string;
  meta?: { TransactionResult?: string; delivered_amount?: unknown } | null;
  validated?: boolean;
}

const drops = (v: unknown): bigint | null => (typeof v === "string" && /^\d{1,20}$/.test(v) ? BigInt(v) : null);

export function buildXrpHistory(records: unknown[], me: string, nowIso: string): NomadTransactionHistoryItem[] {
  const out = new Map<string, NomadTransactionHistoryItem>();
  for (const entry of records) {
    const r = entry as XrpTxRecord;
    const tx = r?.tx ?? r?.tx_json;
    if (!tx || tx.TransactionType !== "Payment") continue;
    const hash = (tx.hash ?? r.hash ?? "").toString().toUpperCase();
    if (!/^[0-9A-F]{64}$/.test(hash)) continue;
    if (tx.Account !== me && tx.Destination !== me) continue;

    const result = r.meta?.TransactionResult;
    const failed = typeof result === "string" && result !== "tesSUCCESS";
    // Use what was really delivered when the network says so (a payment can deliver less than it asked).
    const delivered = drops(r.meta?.delivered_amount) ?? drops(tx.Amount);
    if (delivered === null) continue; // a token payment, not plain XRP

    const toSelf = tx.Account === me && tx.Destination === me;
    const sent = tx.Account === me && !toSelf;
    const fee = drops(tx.Fee);
    const direction: NomadTransactionHistoryItem["direction"] = toSelf ? "fee" : sent ? "sent" : "received";
    const item: NomadTransactionHistoryItem = {
      id: hash,
      txHash: hash,
      assetSymbol: "tXRP",
      amount: formatDrops(toSelf ? fee ?? 0n : delivered),
      direction,
      status: failed ? "failed" : r.validated ? "confirmed" : "pending",
      counterparty: toSelf ? undefined : (sent ? tx.Destination : tx.Account),
      chainId: XRP_TESTNET_ID,
      timestamp: typeof tx.date === "number" ? new Date((tx.date + RIPPLE_EPOCH_OFFSET_S) * 1000).toISOString() : nowIso,
    };
    if (sent && fee !== null) item.feeAmount = formatDrops(fee);
    out.set(hash, item);
  }
  return sortHistory([...out.values()]);
}
