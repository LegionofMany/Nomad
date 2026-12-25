/**
 * Turns TronGrid "transactions" records into wallet history rows. Pure: no network.
 * Only plain TRX transfers are listed (token transfers and other contract calls are skipped).
 */
import type { NomadTransactionHistoryItem } from "../../mobile/nomad/adapters/walletAdapter";
import { TRON_TESTNET_ID } from "./types";
import { formatSun, tronHexToAddress } from "./tron";
import { sortHistory } from "./esploraHistory";

interface TronRecord {
  txID?: string;
  block_timestamp?: number;
  blockNumber?: number;
  ret?: Array<{ contractRet?: string; fee?: number }>;
  raw_data?: {
    timestamp?: number;
    contract?: Array<{ type?: string; parameter?: { value?: { owner_address?: string; to_address?: string; amount?: number | string } } }>;
  };
}

export function buildTronHistory(records: unknown[], me: string, nowIso: string): NomadTransactionHistoryItem[] {
  const out = new Map<string, NomadTransactionHistoryItem>();
  for (const entry of records) {
    const r = entry as TronRecord;
    const id = (r?.txID ?? "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(id)) continue;
    const contracts = r.raw_data?.contract ?? [];
    if (contracts.length !== 1 || contracts[0].type !== "TransferContract") continue;
    const value = contracts[0].parameter?.value;
    const from = tronHexToAddress(value?.owner_address ?? "");
    const to = tronHexToAddress(value?.to_address ?? "");
    const rawAmount = value?.amount;
    if (!from || !to || (from !== me && to !== me)) continue;
    if (!(typeof rawAmount === "number" && Number.isSafeInteger(rawAmount) && rawAmount >= 0) && !(typeof rawAmount === "string" && /^\d+$/.test(rawAmount))) continue;

    const result = r.ret?.[0]?.contractRet;
    const failed = typeof result === "string" && result !== "SUCCESS";
    const toSelf = from === me && to === me;
    const sent = from === me && !toSelf;
    const stamp = r.block_timestamp ?? r.raw_data?.timestamp;
    const fee = r.ret?.[0]?.fee;
    const item: NomadTransactionHistoryItem = {
      id,
      txHash: id,
      assetSymbol: "tTRX",
      amount: formatSun(BigInt(rawAmount)),
      direction: toSelf ? "fee" : sent ? "sent" : "received",
      status: failed ? "failed" : typeof r.block_timestamp === "number" ? "confirmed" : "pending",
      counterparty: toSelf ? undefined : sent ? to : from,
      chainId: TRON_TESTNET_ID,
      timestamp: typeof stamp === "number" && Number.isFinite(stamp) ? new Date(stamp).toISOString() : nowIso,
    };
    if (sent && typeof fee === "number" && fee > 0) item.feeAmount = formatSun(BigInt(fee));
    out.set(id, item);
  }
  return sortHistory([...out.values()]);
}
