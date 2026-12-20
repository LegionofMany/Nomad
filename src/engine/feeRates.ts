/**
 * Bitcoin fee rates. The network (Esplora "fee-estimates") says how many sat/vB are needed to be
 * confirmed within N blocks. Economy waits longer, Priority aims for the next block.
 */
export type FeePriority = "economy" | "standard" | "priority";

/** Which "confirm within N blocks" targets to try, in order, for each choice. */
const TARGETS: Record<FeePriority, string[]> = {
  economy: ["6", "12", "24", "3", "2", "1"],
  standard: ["3", "6", "12", "1"],
  priority: ["1", "2", "3", "6"],
};

/** Used when the network gives no usable answer. */
export const FALLBACK_FEE_RATE = 2;

/** Size of a typical one-input, two-output native segwit payment, used only for the on-screen estimate. */
export const TYPICAL_TX_VBYTES = 141;

export function pickFeeRate(estimates: Record<string, number>, priority: FeePriority = "standard"): number {
  for (const key of TARGETS[priority]) {
    const rate = estimates[key];
    if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) return Math.max(1, Math.ceil(rate));
  }
  return FALLBACK_FEE_RATE;
}

export function pickFeeRates(estimates: Record<string, number>): Record<FeePriority, number> {
  return {
    economy: pickFeeRate(estimates, "economy"),
    standard: pickFeeRate(estimates, "standard"),
    priority: pickFeeRate(estimates, "priority"),
  };
}

/** Estimated fee in BTC for the on-screen preview. The wallet shows the exact fee before you approve. */
export function estimateFeeBtc(rateSatPerVb: number, vbytes: number = TYPICAL_TX_VBYTES): number {
  return (rateSatPerVb * vbytes) / 100_000_000;
}
