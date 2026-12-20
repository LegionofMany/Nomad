import { RBF_SEQUENCE, planBitcoinReplacement, type OwnedUtxo } from "../btc";

const input: OwnedUtxo = { txid: "a".repeat(64), vout: 0, value: 100_000n, kind: "receive" };
const base = {
  inputs: [input],
  toAddress: "tb1q37dp56lkadvyddfpdgs550z8026g78smyajjju",
  amountSats: 30_000n,
  changeAddress: "tb1qchange",
  oldChangeSats: 69_800n,
  oldFeeSats: 200n,
  oldVbytes: 141,
};

describe("speed-up planning", () => {
  it("marks payments as replaceable", () => {
    expect(RBF_SEQUENCE).toBe(0xfffffffd);
    expect(RBF_SEQUENCE).toBeLessThan(0xfffffffe);
  });

  it("keeps the recipient amount and takes the extra fee from the change", () => {
    const plan = planBitcoinReplacement({ ...base, feeRateSatPerVb: 10 });
    expect(plan.amountSats).toBe(30_000n);
    expect(plan.feeSats).toBe(1410n); // 10 sat/vB x 141 vB
    expect(plan.changeSats).toBe(69_800n - (1410n - 200n));
    expect(plan.inputs).toEqual([input]);
    // Nothing is created or lost: inputs = outputs + fee.
    expect(plan.amountSats + plan.changeSats + plan.feeSats).toBe(100_000n);
  });

  it("always raises the fee by at least 1 sat/vB, even if the network rate is lower", () => {
    const plan = planBitcoinReplacement({ ...base, feeRateSatPerVb: 1 });
    expect(plan.feeSats).toBe(200n + 141n);
  });

  it("gives leftover dust to the fee instead of making a tiny change output", () => {
    const plan = planBitcoinReplacement({ ...base, oldChangeSats: 600n, oldFeeSats: 200n, feeRateSatPerVb: 4 });
    // new fee 564, change would be 600 - 364 = 236 (< dust), so it all goes to the fee
    expect(plan.changeSats).toBe(0n);
    expect(plan.feeSats).toBe(800n);
  });

  it("refuses when there is not enough change to pay the higher fee", () => {
    expect(() => planBitcoinReplacement({ ...base, oldChangeSats: 100n, feeRateSatPerVb: 10 })).toThrow(/not enough change/i);
    expect(() => planBitcoinReplacement({ ...base, oldChangeSats: 0n, feeRateSatPerVb: 10 })).toThrow(/not enough change/i);
  });

  it("blocks absurd fee rates", () => {
    expect(() => planBitcoinReplacement({ ...base, feeRateSatPerVb: 5000 })).toThrow(/unusually high/i);
    expect(() => planBitcoinReplacement({ ...base, feeRateSatPerVb: 0 })).toThrow(/unusable/i);
  });
});
