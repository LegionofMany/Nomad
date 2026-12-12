import { buildHistory, explorerTxUrl, formatSatsAmount, sortHistory } from "../esploraHistory";
import { createEsploraProvider, type FetchLike } from "../providers";

const ME = "tb1qmine00000000000000000000000000000000a";
const CHANGE = "tb1qchange000000000000000000000000000000b";
const OTHER = "tb1qother000000000000000000000000000000c";
const id = (n: number) => n.toString(16).padStart(64, "0");

const received = (n: number, sats: number, time?: number) => ({
  txid: id(n),
  vin: [{ prevout: { scriptpubkey_address: OTHER, value: sats + 500 } }],
  vout: [{ scriptpubkey_address: ME, value: sats }],
  fee: 500,
  status: time ? { confirmed: true, block_time: time, block_height: 100 + n } : { confirmed: false },
});

const sent = (n: number, toOther: number, change: number, fee: number, time?: number) => ({
  txid: id(n),
  vin: [{ prevout: { scriptpubkey_address: ME, value: toOther + change + fee } }],
  vout: [
    { scriptpubkey_address: OTHER, value: toOther },
    { scriptpubkey_address: CHANGE, value: change },
  ],
  fee,
  status: time ? { confirmed: true, block_time: time, block_height: 100 + n } : { confirmed: false },
});

const NOW = 1_800_000_000;

describe("esplora history", () => {
  it("shows a received payment with its amount and sender", () => {
    const [item] = buildHistory([[received(1, 50_000, NOW - 100)]], [ME, CHANGE], NOW);
    expect(item).toMatchObject({ direction: "received", amount: "0.00050000", status: "confirmed", counterparty: OTHER, assetSymbol: "tBTC" });
    expect(item.txHash).toBe(id(1));
  });

  it("shows a payment sent as what the other side got, not counting change or fee", () => {
    const [item] = buildHistory([[sent(2, 20_000, 79_000, 1_000, NOW - 50)]], [ME, CHANGE], NOW);
    expect(item).toMatchObject({ direction: "sent", amount: "0.00020000", feeAmount: "0.00001000", counterparty: OTHER });
  });

  it("shows a move between the wallet's own addresses as a fee", () => {
    const own = {
      txid: id(3),
      vin: [{ prevout: { scriptpubkey_address: ME, value: 10_000 } }],
      vout: [{ scriptpubkey_address: CHANGE, value: 9_000 }],
      fee: 1_000,
      status: { confirmed: true, block_time: NOW - 10 },
    };
    const [item] = buildHistory([[own]], [ME, CHANGE], NOW);
    expect(item).toMatchObject({ direction: "fee", amount: "0.00001000" });
  });

  it("marks unconfirmed transactions pending and puts them first", () => {
    const list = buildHistory([[received(4, 1_000, NOW - 5000), received(5, 2_000), sent(6, 100, 100, 10, NOW - 100)]], [ME, CHANGE], NOW);
    expect(list[0].status).toBe("pending");
    expect(list[0].txHash).toBe(id(5));
    expect(list.slice(1).map((i) => i.txHash)).toEqual([id(6), id(4)]);
  });

  it("removes duplicates seen through both the receive and change address", () => {
    const tx = sent(7, 1_000, 5_000, 100, NOW - 1);
    expect(buildHistory([[tx], [tx]], [ME, CHANGE], NOW)).toHaveLength(1);
  });

  it("ignores malformed records instead of crashing", () => {
    const list = buildHistory([[{ nope: true }, null, { txid: "short", vin: [], vout: [], status: {} }, received(8, 1_000, NOW)]], [ME], NOW);
    expect(list).toHaveLength(1);
  });

  it("handles coinbase inputs that have no previous output", () => {
    const cb = { txid: id(9), vin: [{ prevout: null }], vout: [{ scriptpubkey_address: ME, value: 5_000 }], status: { confirmed: true, block_time: NOW } };
    const [item] = buildHistory([[cb]], [ME], NOW);
    expect(item).toMatchObject({ direction: "received", amount: "0.00005000" });
    expect(item.counterparty).toBeUndefined();
  });

  it("formats satoshis to eight decimals", () => {
    expect(formatSatsAmount(0n)).toBe("0.00000000");
    expect(formatSatsAmount(123_456_789n)).toBe("1.23456789");
    expect(formatSatsAmount(-1n)).toBe("0.00000001");
  });

  it("sorts newest first within the same status", () => {
    const base = { assetSymbol: "tBTC", amount: "0", direction: "received" as const, status: "confirmed" as const };
    const sorted = sortHistory([
      { ...base, id: "a", timestamp: "2026-01-01T00:00:00.000Z" },
      { ...base, id: "b", timestamp: "2026-03-01T00:00:00.000Z" },
    ]);
    expect(sorted.map((i) => i.id)).toEqual(["b", "a"]);
  });
});

describe("explorerTxUrl", () => {
  it("builds the explorer link from the API address", () => {
    expect(explorerTxUrl("https://mempool.space/testnet4/api", id(1))).toBe(`https://mempool.space/testnet4/tx/${id(1)}`);
    expect(explorerTxUrl("https://blockstream.info/testnet/api/", id(1))).toBe(`https://blockstream.info/testnet/tx/${id(1)}`);
  });

  it("refuses unsafe input", () => {
    expect(explorerTxUrl("http://example.com/api", id(1))).toBeNull();
    expect(explorerTxUrl("https://mempool.space/testnet4/api", "not-a-txid")).toBeNull();
    expect(explorerTxUrl(undefined, id(1))).toBeNull();
  });
});

describe("esplora provider history paging", () => {
  it("follows older pages and merges them", async () => {
    const firstPage = Array.from({ length: 25 }, (_, i) => received(100 + i, 1_000, NOW - 1000 + i));
    const secondPage = [received(200, 1_000, NOW - 5000)];
    const calls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      calls.push(url);
      const body = url.includes("/txs/chain/") ? secondPage : url.includes(ME) ? firstPage : [];
      return { ok: true, status: 200, text: async () => JSON.stringify(body) };
    };
    const provider = createEsploraProvider("https://example.com/api", fetchFn);
    const history = await provider.getHistory!([ME, CHANGE]);
    expect(history).toHaveLength(26);
    expect(calls.some((u) => u.includes(`/txs/chain/${firstPage[24].txid}`))).toBe(true);
  });

  it("reports a network failure instead of returning a silent empty list", async () => {
    const fetchFn: FetchLike = async () => ({ ok: false, status: 503, text: async () => "down" });
    const provider = createEsploraProvider("https://example.com/api", fetchFn);
    await expect(provider.getHistory!([ME])).rejects.toThrow();
  });
});
