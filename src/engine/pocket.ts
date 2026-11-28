/**
 * engine/pocket.ts
 *
 * Travel Pocket: a trip spending limit. While a pocket is open, the wallet refuses to send more than
 * the limit set for each network, and the pocket closes itself on its end date.
 *
 * Be clear about what this is. It is a budgeting guard that protects against overspending and mistakes
 * (a lost-in-translation payment, a fat-fingered amount). It is NOT protection against someone who
 * already has the unlocked wallet, because the owner can end or change the pocket. Funds are not moved
 * or locked anywhere; the limit lives in this app.
 *
 * Amounts are kept in the smallest unit (satoshis / wei) so nothing is lost to rounding.
 */

import { formatEther } from "ethers";
import { formatSats } from "./btc";
import { invalid } from "./errors";
import { parseBtcAmountToSats, parseEthAmountToWei } from "./validate";
import { BITCOIN_TESTNET_ID, EVM_SEPOLIA_ID } from "./types";
import type { EngineChainId } from "./types";

export const MAX_POCKET_DAYS = 365;
const MAX_NAME = 40;

export interface PocketDefinition {
  name: string;
  /** ISO time the trip ends. The pocket stops limiting sends after this. */
  endsAt: string;
  /** Decimal amounts in each network's coin, e.g. { "evm-sepolia": "0.05" }. At least one. */
  limits: Partial<Record<EngineChainId, string>>;
}

export interface PocketState {
  name: string;
  startedAt: string;
  endsAt: string;
  /** Limit per network in smallest units, as decimal strings. */
  limits: Partial<Record<EngineChainId, string>>;
  /** Already spent per network in smallest units, as decimal strings. */
  spent: Partial<Record<EngineChainId, string>>;
}

/** Where the pocket is remembered between app launches. The engine never touches storage itself. */
export interface PocketStore {
  load(): Promise<PocketState | null>;
  save(state: PocketState | null): Promise<void>;
}

export interface PocketStatus {
  active: boolean;
  /** True when a pocket exists but its end date has passed. */
  expired: boolean;
  name: string;
  startedAt: string;
  endsAt: string;
  networks: Array<{ chainId: EngineChainId; symbol: string; limit: string; spent: string; remaining: string }>;
}

const SYMBOL: Record<EngineChainId, string> = { [BITCOIN_TESTNET_ID]: "tBTC", [EVM_SEPOLIA_ID]: "SepoliaETH" };

const toBase = (chain: EngineChainId, amount: string): bigint =>
  chain === BITCOIN_TESTNET_ID ? parseBtcAmountToSats(amount) : parseEthAmountToWei(amount);

const fromBase = (chain: EngineChainId, base: bigint): string => (chain === BITCOIN_TESTNET_ID ? formatSats(base) : formatEther(base));

const big = (v: string | undefined): bigint => {
  try {
    return v ? BigInt(v) : 0n;
  } catch {
    return 0n;
  }
};

export function buildPocket(def: PocketDefinition, now: Date): PocketState {
  const name = (def.name ?? "").trim();
  if (!name || name.length > MAX_NAME) throw invalid(`Give the pocket a name of up to ${MAX_NAME} characters.`);
  const end = Date.parse(def.endsAt);
  if (!Number.isFinite(end)) throw invalid("Pick an end date for the trip.");
  if (end <= now.getTime()) throw invalid("The end date has to be in the future.");
  if (end - now.getTime() > MAX_POCKET_DAYS * 86_400_000) throw invalid(`A pocket can last at most ${MAX_POCKET_DAYS} days.`);

  const limits: PocketState["limits"] = {};
  for (const chain of [BITCOIN_TESTNET_ID, EVM_SEPOLIA_ID] as const) {
    const raw = def.limits?.[chain];
    if (raw === undefined || raw === "") continue;
    const base = toBase(chain, raw);
    if (base <= 0n) throw invalid("A limit has to be more than zero.");
    limits[chain] = base.toString();
  }
  if (Object.keys(limits).length === 0) throw invalid("Set a limit for at least one network.");
  return { name, startedAt: now.toISOString(), endsAt: new Date(end).toISOString(), limits, spent: {} };
}

export function isOpen(state: PocketState | null, now: Date): state is PocketState {
  return !!state && Date.parse(state.endsAt) > now.getTime();
}

export function describePocket(state: PocketState | null, now: Date): PocketStatus | null {
  if (!state) return null;
  const active = isOpen(state, now);
  const networks = (Object.keys(state.limits) as EngineChainId[]).map((chainId) => {
    const limit = big(state.limits[chainId]);
    const spent = big(state.spent[chainId]);
    const remaining = limit > spent ? limit - spent : 0n;
    return { chainId, symbol: SYMBOL[chainId], limit: fromBase(chainId, limit), spent: fromBase(chainId, spent), remaining: fromBase(chainId, remaining) };
  });
  return { active, expired: !active, name: state.name, startedAt: state.startedAt, endsAt: state.endsAt, networks };
}

export type SpendCheck = { ok: true; note?: string } | { ok: false; message: string };

/** Decides whether a send of `amount` (decimal, in the network's coin) fits the pocket. */
export function checkSpend(state: PocketState | null, chain: EngineChainId, amount: string, now: Date): SpendCheck {
  if (!isOpen(state, now)) return { ok: true };
  const limitRaw = state.limits[chain];
  if (limitRaw === undefined) return { ok: true }; // this network is not limited by the pocket
  const limit = big(limitRaw);
  const spent = big(state.spent[chain]);
  const want = toBase(chain, amount);
  const remaining = limit > spent ? limit - spent : 0n;
  if (want > remaining) {
    return {
      ok: false,
      message: `This is over your "${state.name}" Travel Pocket. You have ${fromBase(chain, remaining)} ${SYMBOL[chain]} left and this send is ${fromBase(chain, want)}. End or change the pocket to send more.`,
    };
  }
  return { ok: true, note: `Travel Pocket "${state.name}": ${fromBase(chain, remaining - want)} ${SYMBOL[chain]} left after this.` };
}

/** Returns a copy with `amount` counted as spent. */
export function recordSpend(state: PocketState, chain: EngineChainId, amount: string): PocketState {
  if (state.limits[chain] === undefined) return state;
  return { ...state, spent: { ...state.spent, [chain]: (big(state.spent[chain]) + toBase(chain, amount)).toString() } };
}
