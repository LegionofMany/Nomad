import { estimateFeeBtc, pickFeeRate, pickFeeRates, FALLBACK_FEE_RATE } from "../feeRates";
import { parsePaymentUri } from "../paymentUri";

const EST = { "1": 12.2, "2": 9, "3": 5, "6": 3, "12": 1.4, "24": 1 };

describe("fee rates", () => {
  it("gives a different rate for each choice", () => {
    expect(pickFeeRates(EST)).toEqual({ economy: 3, standard: 5, priority: 13 });
  });

  it("keeps the old default (3 blocks) when no choice is given", () => {
    expect(pickFeeRate(EST)).toBe(5);
  });

  it("falls back to the next target when one is missing", () => {
    expect(pickFeeRate({ "12": 2 }, "economy")).toBe(2);
    expect(pickFeeRate({ "1": 7 }, "economy")).toBe(7);
  });

  it("uses a safe default when the network gives nothing usable", () => {
    expect(pickFeeRate({}, "priority")).toBe(FALLBACK_FEE_RATE);
    expect(pickFeeRate({ "1": 0, "3": -4 }, "standard")).toBe(FALLBACK_FEE_RATE);
  });

  it("estimates a typical fee in BTC", () => {
    expect(estimateFeeBtc(10)).toBeCloseTo(0.0000141, 10);
  });
});

describe("payment QR codes", () => {
  const BTC = "tb1q37dp56lkadvyddfpdgs550z8026g78smyajjju";
  const ETH = "0x569e610D4b6a98E73ccF5382F42619A765Ea52F8";

  it("reads a bare address", () => {
    expect(parsePaymentUri(` ${BTC} `)).toEqual({ address: BTC });
  });

  it("reads a bitcoin link with an amount", () => {
    expect(parsePaymentUri(`bitcoin:${BTC}?amount=0.001&label=x`)).toEqual({ address: BTC, amount: "0.001" });
  });

  it("reads an ethereum link and ignores the chain id", () => {
    expect(parsePaymentUri(`ethereum:${ETH}@11155111`)).toEqual({ address: ETH });
  });

  it("ignores odd amounts", () => {
    expect(parsePaymentUri(`bitcoin:${BTC}?amount=1e8`)).toEqual({ address: BTC });
  });

  it("rejects empty, huge or spaced text", () => {
    expect(parsePaymentUri("")).toBeNull();
    expect(parsePaymentUri("hello world")).toBeNull();
    expect(parsePaymentUri("a".repeat(400))).toBeNull();
  });
});
