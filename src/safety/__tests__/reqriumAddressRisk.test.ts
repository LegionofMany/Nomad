import { fetchReqriumAddressRisk, type FetchLike } from "../reqriumAddressRisk";

const A = "0xAbCdEf0123456789aBcDeF0123456789ABCDEF01";
const ok = (body: unknown): FetchLike => async () => ({ ok: true, json: async () => body });

describe("fetchReqriumAddressRisk", () => {
  it("returns the parsed answer", async () => {
    const r = await fetchReqriumAddressRisk(
      "https://www.reqrium.com",
      A,
      ok({ address: A.toLowerCase(), status: "flagged", blacklisted: true, flagsCount: 4, note: "x" }),
    );
    expect(r).toEqual({ status: "flagged", blacklisted: true, flagsCount: 4, note: "x" });
  });

  it("builds the URL from the origin only", async () => {
    let seen = "";
    await fetchReqriumAddressRisk("https://www.reqrium.com/some/path?x=1", A, async (u) => {
      seen = u;
      return { ok: false, json: async () => ({}) };
    });
    expect(seen).toBe(`https://www.reqrium.com/api/risk/address?address=${A}`);
  });

  it("returns null when not configured, not EVM, or not https", async () => {
    expect(await fetchReqriumAddressRisk(undefined, A, ok({}))).toBeNull();
    expect(await fetchReqriumAddressRisk("https://www.reqrium.com", "bc1qxyz", ok({}))).toBeNull();
    expect(await fetchReqriumAddressRisk("http://www.reqrium.com", A, ok({}))).toBeNull();
  });

  it("returns null on errors, bad shapes and a different address", async () => {
    expect(await fetchReqriumAddressRisk("https://r.com", A, async () => { throw new Error("net"); })).toBeNull();
    expect(await fetchReqriumAddressRisk("https://r.com", A, async () => ({ ok: false, json: async () => ({}) }))).toBeNull();
    expect(await fetchReqriumAddressRisk("https://r.com", A, ok({ address: A, status: "safe" }))).toBeNull();
    expect(await fetchReqriumAddressRisk("https://r.com", A, ok({ address: "0x" + "1".repeat(40), status: "unknown" }))).toBeNull();
  });
});
