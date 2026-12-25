/**
 * engine/providers.ts
 *
 * Real network connections for the TESTNET engine.
 *   Bitcoin testnet : Esplora REST API (default: Blockstream testnet)
 *   Ethereum Sepolia: any Sepolia JSON-RPC endpoint (via ethers)
 *
 * Only public addresses and signed transactions ever leave the device.
 * NOTE: unit-tested with a fake network only; run against the live testnet
 * with a funded test wallet before relying on it.
 */

import { Interface, JsonRpcProvider } from "ethers";
import { findSepoliaTokenByAddress } from "./tokens";
import type { NomadTransactionHistoryItem } from "../../mobile/nomad/adapters/walletAdapter";
import { buildHistory, type EsploraTx } from "./esploraHistory";
import { pickFeeRate, type FeePriority } from "./feeRates";
import { DEFAULT_SEPOLIA_HISTORY_URL, SEPOLIA_HISTORY_OPTIONS, buildEvmHistory } from "./blockscoutHistory";
import type { HistoryOptions } from "./blockscoutHistory";
import type { ExtraEvmChain } from "./chains";
import type { BitcoinProvider, BitcoinUtxo, EvmChainProvider, TronProvider, XrpProvider } from "./types";
import { buildXrpHistory } from "./xrpHistory";
import { buildTronHistory } from "./tronHistory";
import { SEPOLIA_CHAIN_ID } from "./types";
import { NomadEngineError } from "./errors";

export type FetchLike = (
  url: string,
  init?: { method?: string; body?: string; headers?: Record<string, string> }
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export const DEFAULT_ESPLORA_TESTNET_URL = "https://blockstream.info/testnet/api";
const REQUEST_TIMEOUT_MS = 15_000;

const netError = (msg: string) => new NomadEngineError("missing_provider", msg, true);

async function request(fetchFn: FetchLike, url: string, init?: { method?: string; body?: string }): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const res = await Promise.race([
      fetchFn(url, init),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), REQUEST_TIMEOUT_MS);
      }),
    ]);
    const text = await res.text();
    if (!res.ok) throw netError(`The network returned an error (${res.status}). ${text.slice(0, 120)}`);
    return text;
  } catch (e) {
    if (e instanceof NomadEngineError) throw e;
    throw netError("Could not reach the Bitcoin testnet network. Check your connection and try again.");
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const HISTORY_EXTRA_PAGES = 3;
const EVM_HISTORY_PAGES = 3;

/** Same as request(), with a message that names what failed (used for the Ethereum history indexer). */
async function requestJson(fetchFn: FetchLike, url: string, what: string): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const res = await Promise.race([
      fetchFn(url, { headers: { Accept: "application/json" } }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), REQUEST_TIMEOUT_MS);
      }),
    ]);
    const text = await res.text();
    if (!res.ok) throw netError(`${what} is unavailable right now (${res.status}).`);
    return text;
  } catch (e) {
    if (e instanceof NomadEngineError) throw e;
    throw netError(`Could not load ${what}. Check your connection and try again.`);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createEsploraProvider(
  baseUrl: string = DEFAULT_ESPLORA_TESTNET_URL,
  fetchFn: FetchLike = (globalThis as any).fetch
): BitcoinProvider {
  if (!/^https:\/\//.test(baseUrl)) throw new Error("Esplora URL must use https");
  if (typeof fetchFn !== "function") throw new Error("No fetch implementation available");
  const base = baseUrl.replace(/\/+$/, "");

  return {
    async getUtxos(address): Promise<BitcoinUtxo[]> {
      const list = JSON.parse(await request(fetchFn, `${base}/address/${address}/utxo`)) as {
        txid: string;
        vout: number;
        value: number;
      }[];
      return list.map((u) => ({ txid: u.txid, vout: u.vout, value: BigInt(u.value) }));
    },

    async getTransaction(txid: string) {
      if (!/^[0-9a-f]{64}$/i.test(txid)) throw new Error("That is not a valid transaction id");
      const tx = JSON.parse(await request(fetchFn, `${base}/tx/${txid}`)) as {
        fee?: number;
        weight?: number;
        status?: { confirmed?: boolean };
        vin?: { txid: string; vout: number; sequence: number; prevout?: { scriptpubkey_address?: string; value: number } }[];
        vout?: { scriptpubkey_address?: string; value: number }[];
      };
      if (typeof tx.fee !== "number" || typeof tx.weight !== "number" || !tx.vin || !tx.vout) {
        throw new Error("The Bitcoin service returned an incomplete transaction");
      }
      return {
        confirmed: tx.status?.confirmed === true,
        feeSats: BigInt(tx.fee),
        vbytes: Math.ceil(tx.weight / 4),
        inputs: tx.vin.map((v) => ({
          txid: v.txid,
          vout: v.vout,
          value: BigInt(v.prevout?.value ?? 0),
          address: v.prevout?.scriptpubkey_address ?? "",
          sequence: v.sequence,
        })),
        outputs: tx.vout.map((o) => ({ address: o.scriptpubkey_address ?? "", value: BigInt(o.value) })),
      };
    },

    async getFeeRateSatPerVb(priority: FeePriority = "standard") {
      const est = JSON.parse(await request(fetchFn, `${base}/fee-estimates`)) as Record<string, number>;
      return pickFeeRate(est, priority);
    },

    async broadcast(rawHex) {
      if (!/^[0-9a-f]+$/i.test(rawHex)) throw new Error("Refusing to broadcast malformed data");
      return (await request(fetchFn, `${base}/tx`, { method: "POST", body: rawHex })).trim();
    },

    async getHistory(addresses): Promise<NomadTransactionHistoryItem[]> {
      const pages: EsploraTx[][] = [];
      for (const a of addresses) {
        // The first call returns the unconfirmed transactions plus the newest confirmed ones.
        // Older ones come in pages of 25, after the last transaction id seen. Capped to stay quick.
        let page = JSON.parse(await request(fetchFn, `${base}/address/${a}/txs`)) as EsploraTx[];
        pages.push(page);
        for (let more = 0; more < HISTORY_EXTRA_PAGES; more++) {
          const confirmed = page.filter((t) => t.status?.confirmed);
          if (confirmed.length < 25) break;
          const last = confirmed[confirmed.length - 1].txid;
          page = JSON.parse(await request(fetchFn, `${base}/address/${a}/txs/chain/${last}`)) as EsploraTx[];
          if (!Array.isArray(page) || page.length === 0) break;
          pages.push(page);
        }
      }
      return buildHistory(pages, addresses, Math.floor(Date.now() / 1000));
    },
  };
}

export const DEFAULT_XRP_TESTNET_RPC_URL = "https://s.altnet.rippletest.net:51234";

/** The XRP Ledger test network over its public JSON-RPC. Only the public address and signed payments leave the phone. */
export function createXrpProvider(rpcUrl: string = DEFAULT_XRP_TESTNET_RPC_URL, fetchFn: FetchLike = (globalThis as any).fetch): XrpProvider {
  if (!/^https:\/\//.test(rpcUrl)) throw new Error("XRP RPC URL must use https");
  const fail = (msg: string) => new NomadEngineError("missing_provider", msg, true);

  async function call(method: string, params: Record<string, unknown> = {}): Promise<any> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let text: string;
    try {
      const res = await Promise.race([
        fetchFn(rpcUrl, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ method, params: [params] }) }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), REQUEST_TIMEOUT_MS);
        }),
      ]);
      text = await res.text();
      if (!res.ok) throw fail(`The XRP test network returned an error (${res.status}).`);
    } catch (e) {
      if (e instanceof NomadEngineError) throw e;
      throw fail("Could not reach the XRP test network. Check your connection and try again.");
    } finally {
      if (timer) clearTimeout(timer);
    }
    let result: any;
    try {
      result = JSON.parse(text).result;
    } catch {
      result = undefined;
    }
    if (!result || typeof result !== "object") throw fail("The XRP test network sent an answer that could not be read.");
    return result;
  }

  return {
    async getAccountInfo(address) {
      const r = await call("account_info", { account: address, ledger_index: "current" });
      if (r.status === "error") {
        if (r.error === "actNotFound") return null;
        throw fail(`The XRP test network could not look up the account (${String(r.error)}).`);
      }
      const balance = r.account_data?.Balance;
      const sequence = r.account_data?.Sequence;
      if (typeof balance !== "string" || !/^\d+$/.test(balance) || !Number.isInteger(sequence)) throw fail("The XRP test network sent account data that could not be read.");
      return { balanceDrops: BigInt(balance), sequence };
    },
    async getNetworkParams() {
      const [fee, state] = await Promise.all([call("fee"), call("server_state")]);
      const open = fee.drops?.open_ledger_fee;
      const base = fee.drops?.base_fee;
      const feeStr = typeof open === "string" && /^\d+$/.test(open) ? open : base;
      const ledger = Number(fee.current_ledger_index);
      const reserve = state.state?.validated_ledger?.reserve_base;
      if (typeof feeStr !== "string" || !/^\d+$/.test(feeStr) || !Number.isInteger(ledger) || !Number.isInteger(reserve)) {
        throw fail("The XRP test network did not return fee data.");
      }
      return { feeDrops: BigInt(feeStr), currentLedger: ledger, reserveBaseDrops: BigInt(reserve) };
    },
    async broadcast(blobHex) {
      const r = await call("submit", { tx_blob: blobHex });
      const code = String(r.engine_result ?? r.error ?? "unknown");
      if (code !== "tesSUCCESS" && code !== "terQUEUED") {
        throw fail(`The XRP test network did not accept the payment (${code}${r.engine_result_message ? ": " + r.engine_result_message : ""}).`);
      }
      const hash = r.tx_json?.hash;
      if (typeof hash !== "string") throw fail("The XRP test network accepted the payment but did not return its ID.");
      return hash.toUpperCase();
    },
    async getHistory(address) {
      const r = await call("account_tx", { account: address, ledger_index_min: -1, ledger_index_max: -1, limit: 30 });
      if (r.status === "error") {
        if (r.error === "actNotFound") return [];
        throw fail("XRP history is unavailable right now.");
      }
      return buildXrpHistory(Array.isArray(r.transactions) ? r.transactions : [], address, new Date().toISOString());
    },
  };
}

export const DEFAULT_TRON_NILE_API_URL = "https://nile.trongrid.io";

/** The Tron Nile test network over its public HTTP API. Only the public address and signed payments leave the phone. */
export function createTronProvider(apiUrl: string = DEFAULT_TRON_NILE_API_URL, fetchFn: FetchLike = (globalThis as any).fetch): TronProvider {
  if (!/^https:\/\//.test(apiUrl)) throw new Error("Tron API URL must use https");
  const base = apiUrl.replace(/\/+$/, "");
  const fail = (msg: string) => new NomadEngineError("missing_provider", msg, true);

  async function send(path: string, init?: { method?: string; body?: string; headers?: Record<string, string> }): Promise<any> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let text: string;
    try {
      const res = await Promise.race([
        fetchFn(base + path, { ...init, headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}) } }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), REQUEST_TIMEOUT_MS);
        }),
      ]);
      text = await res.text();
      if (!res.ok) throw fail(`The Tron test network returned an error (${res.status}).`);
    } catch (e) {
      if (e instanceof NomadEngineError) throw e;
      throw fail("Could not reach the Tron test network. Check your connection and try again.");
    } finally {
      if (timer) clearTimeout(timer);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw fail("The Tron test network sent an answer that could not be read.");
    }
  }
  const post = (path: string, body: unknown) => send(path, { method: "POST", body: JSON.stringify(body) });
  // The network writes its reason either as plain text or as hex text.
  const readable = (message: unknown) => {
    if (typeof message !== "string") return "";
    const plain = /^([0-9a-f]{2})+$/i.test(message)
      ? (message.match(/../g) as string[]).map((h) => parseInt(h, 16)).map((c) => String.fromCharCode(c)).join("")
      : message;
    return plain.replace(/[^\x20-\x7e]/g, "").slice(0, 120);
  };

  return {
    async getAccount(address) {
      const j = await post("/wallet/getaccount", { address, visible: true });
      if (!j || typeof j.address !== "string") return null; // an account that has never been used comes back empty
      const balance = j.balance === undefined ? 0 : j.balance;
      if (!Number.isSafeInteger(balance) || balance < 0) throw fail("The Tron test network sent account data that could not be read.");
      return { balanceSun: BigInt(balance) };
    },
    async getBlockRef() {
      const j = await post("/wallet/getnowblock", {});
      const header = j?.block_header?.raw_data;
      if (typeof j?.blockID !== "string" || !Number.isSafeInteger(header?.number) || !Number.isSafeInteger(header?.timestamp)) {
        throw fail("The Tron test network did not return a block.");
      }
      return { number: header.number, blockId: j.blockID, timestamp: header.timestamp };
    },
    async broadcast(signedHex) {
      const j = await post("/wallet/broadcasthex", { transaction: signedHex });
      if (j?.result !== true) {
        const why = readable(j?.message);
        throw fail(`The Tron test network did not accept the payment (${String(j?.code ?? "error")}${why ? ": " + why : ""}).`);
      }
      if (typeof j.txid !== "string") throw fail("The Tron test network accepted the payment but did not return its ID.");
      return j.txid.toLowerCase();
    },
    async getHistory(address) {
      const j = await send(`/v1/accounts/${address}/transactions?limit=30&only_confirmed=false`);
      if (!Array.isArray(j?.data)) throw fail("Tron history is unavailable right now.");
      return buildTronHistory(j.data, address, new Date().toISOString());
    },
  };
}

/** Sepolia over JSON-RPC. The RPC URL is configuration (use your own provider key in production). */
export function createSepoliaProvider(
  rpcUrl: string,
  historyUrl: string = DEFAULT_SEPOLIA_HISTORY_URL,
  fetchFn: FetchLike = (globalThis as any).fetch
): EvmChainProvider {
  return createEvmProvider({ rpcUrl, chainId: SEPOLIA_CHAIN_ID, historyUrl, label: "Ethereum Sepolia", history: SEPOLIA_HISTORY_OPTIONS, fetchFn });
}

/** One of the extra test networks (Base, Arbitrum, Optimism, Polygon Amoy). No test tokens yet. */
export function createExtraEvmProvider(chain: ExtraEvmChain, rpcUrl: string = chain.defaultRpcUrl, fetchFn: FetchLike = (globalThis as any).fetch): EvmChainProvider {
  return createEvmProvider({
    rpcUrl,
    chainId: chain.chainId,
    historyUrl: chain.historyUrl,
    label: chain.name,
    history: { chainId: chain.id, nativeSymbol: chain.nativeSymbol, tokens: false },
    fetchFn,
  });
}

interface EvmProviderOptions {
  rpcUrl: string;
  chainId: number;
  historyUrl?: string;
  label: string;
  history: HistoryOptions;
  fetchFn: FetchLike;
}

function createEvmProvider({ rpcUrl, chainId, historyUrl, label, history, fetchFn }: EvmProviderOptions): EvmChainProvider {
  if (!/^https:\/\//.test(rpcUrl)) throw new Error(label + " RPC URL must use https");
  if (historyUrl && !/^https:\/\//.test(historyUrl)) throw new Error(label + " history URL must use https");
  const historyBase = historyUrl ? historyUrl.replace(/\/+$/, "") : null;
  const rpc = new JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true });

  const provider: EvmChainProvider = {
    getBalance: (address) => rpc.getBalance(address),
    getNonce: (address) => rpc.getTransactionCount(address, "pending"),
    async getFeeData() {
      const f = await rpc.getFeeData();
      if (f.maxFeePerGas == null || f.maxPriorityFeePerGas == null) throw netError("The network did not return fee data.");
      return { maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas };
    },
    estimateGas: (tx) => rpc.estimateGas(tx),
    async getTokenBalance(tokenAddress, owner) {
      if (!history.tokens) throw new Error("Tokens are not supported on this network yet");
      const token = findSepoliaTokenByAddress(tokenAddress);
      if (!token) throw new Error("That token is not supported");
      const data = new Interface(["function balanceOf(address owner) view returns (uint256)"]).encodeFunctionData("balanceOf", [owner]);
      const out = await rpc.call({ to: token.address, data });
      return /^0x[0-9a-fA-F]{1,64}$/.test(out) ? BigInt(out) : 0n;
    },
    async broadcast(rawHex) {
      const res = await rpc.broadcastTransaction(rawHex);
      return res.hash;
    },
    // Plain RPC cannot list transactions by address, so history comes from a public indexer
    // (Blockscout). It only sees the wallet's public address.
    async getHistory(address): Promise<NomadTransactionHistoryItem[]> {
      if (!historyBase) return [];
      const pages: unknown[][] = [];
      let query = "";
      for (let i = 0; i < EVM_HISTORY_PAGES; i++) {
        const body = JSON.parse(
          await requestJson(fetchFn, `${historyBase}/addresses/${address}/transactions${query}`, label + " history")
        ) as { items?: unknown[]; next_page_params?: Record<string, unknown> | null };
        pages.push(Array.isArray(body.items) ? body.items : []);
        const next = body.next_page_params;
        if (!next || typeof next !== "object") break;
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(next)) if (v !== null && v !== undefined) params.set(k, String(v));
        query = `?${params.toString()}`;
      }
      // Token transfers come from a second list. It is best effort: if it fails, coin history still shows.
      let transfers: unknown[] = [];
      if (history.tokens) try {
        const body = JSON.parse(
          await requestJson(fetchFn, `${historyBase}/addresses/${address}/token-transfers?type=ERC-20`, label + " token history")
        ) as { items?: unknown[] };
        transfers = Array.isArray(body.items) ? body.items : [];
      } catch {
        transfers = [];
      }
      return buildEvmHistory(pages, address, new Date().toISOString(), transfers, history);
    },
  };
  if (!historyBase) delete provider.getHistory;
  return provider;
}
