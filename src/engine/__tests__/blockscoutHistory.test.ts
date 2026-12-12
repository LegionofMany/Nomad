import { buildEvmHistory, sepoliaExplorerTxUrl } from "../blockscoutHistory";
import { createSepoliaProvider, type FetchLike } from "../providers";

const ME = "0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97";
const OTHER = "0xAdD6e78E88DbE55F09E39D6dda312B4e329dde0A";
const h = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const NOW = "2026-12-12T08:00:00.000Z";

// Shapes below match what the live Sepolia Blockscout API returned for a real address.
const confirmedIn = {
  hash: h(1), from: { hash: OTHER }, to: { hash: ME }, value: "100000000000000",
  fee: { type: "actual", value: "357000" }, status: "ok", result: "success", timestamp: "2026-12-11T09:56:00.000000Z",
};
const pendingIn = {
  hash: h(2), from: { hash: OTHER }, to: { hash: ME }, value: "1565103469369790",
  fee: { type: "maximum", value: "105000000000000" }, status: null, result: "pending", timestamp: null,
};
const confirmedOut = {
  hash: h(3), from: { hash: ME }, to: { hash: OTHER }, value: "10000000000000000",
  fee: { type: "actual", value: "31536670872000" }, status: "ok", result: "success", timestamp: "2026-12-04T05:29:36.000000Z",
};

describe("sepolia history", () => {
  it("shows a received transfer", () => {
    const [item] = buildEvmHistory([[confirmedIn]], ME, NOW);
    expect(item).toMatchObject({ direction: "received", amount: "0.0001", status: "confirmed", counterparty: OTHER, assetSymbol: "SepoliaETH", chainId: "evm-sepolia" });
  });

  it("treats a transaction with no block yet as pending, and puts it first", () => {
    const list = buildEvmHistory([[confirmedIn, pendingIn, confirmedOut]], ME, NOW);
    expect(list[0]).toMatchObject({ status: "pending", timestamp: NOW });
    expect(list.map((i) => i.txHash)).toEqual([h(2), h(1), h(3)]);
  });

  it("shows a sent transfer with its actual fee but not an estimated one", () => {
    const [sent] = buildEvmHistory([[confirmedOut]], ME, NOW);
    expect(sent).toMatchObject({ direction: "sent", amount: "0.01", feeAmount: "0.000031536670872", counterparty: OTHER });
    const [pending] = buildEvmHistory([[{ ...confirmedOut, fee: { type: "maximum", value: "1" }, status: null, result: "pending", timestamp: null }]], ME, NOW);
    expect(pending.feeAmount).toBeUndefined();
  });

  it("marks failed transactions as failed", () => {
    const [item] = buildEvmHistory([[{ ...confirmedOut, status: "error", result: "out of gas" }]], ME, NOW);
    expect(item.status).toBe("failed");
  });

  it("shows a transfer to yourself as a fee only", () => {
    const self = { ...confirmedOut, to: { hash: ME.toLowerCase() } };
    const [item] = buildEvmHistory([[self]], ME, NOW);
    expect(item).toMatchObject({ direction: "fee", amount: "0.000031536670872" });
  });

  it("ignores malformed records and removes duplicates", () => {
    const list = buildEvmHistory([[{ hash: "nope" }, null, confirmedIn], [confirmedIn]], ME, NOW);
    expect(list).toHaveLength(1);
  });

  it("builds explorer links only for real hashes", () => {
    expect(sepoliaExplorerTxUrl(h(1))).toBe(`https://sepolia.etherscan.io/tx/${h(1)}`);
    expect(sepoliaExplorerTxUrl("0x12")).toBeNull();
  });
});

describe("sepolia provider history paging", () => {
  it("follows next_page_params and merges pages", async () => {
    const urls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      urls.push(url);
      const body = url.includes("block_number=5")
        ? { items: [confirmedOut], next_page_params: null }
        : { items: [confirmedIn], next_page_params: { block_number: 5, index: 2 } };
      return { ok: true, status: 200, text: async () => JSON.stringify(body) };
    };
    const provider = createSepoliaProvider("https://rpc.example.com", "https://indexer.example.com/api/v2", fetchFn);
    const history = await provider.getHistory!(ME);
    expect(history).toHaveLength(2);
    expect(urls[1]).toContain("block_number=5");
    expect(urls[1]).toContain("index=2");
  });

  it("reports an unavailable indexer instead of an empty list", async () => {
    const fetchFn: FetchLike = async () => ({ ok: false, status: 502, text: async () => "bad gateway" });
    const provider = createSepoliaProvider("https://rpc.example.com", "https://indexer.example.com/api/v2", fetchFn);
    await expect(provider.getHistory!(ME)).rejects.toMatchObject({ recoverable: true });
  });

  it("refuses a non-https indexer address", () => {
    expect(() => createSepoliaProvider("https://rpc.example.com", "http://indexer.example.com")).toThrow();
  });
});
