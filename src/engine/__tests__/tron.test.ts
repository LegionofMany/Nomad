import { Mnemonic, getBytes } from "ethers";
import { NomadWalletEngine } from "../NomadWalletEngine";
import { createTronProvider } from "../providers";
import { buildTronHistory } from "../tronHistory";
import { classifyAddress, wrongNetworkWarning } from "../sendSafety";
import { BITCOIN_ALPHABET, XRP_ALPHABET, base58Decode, base58Encode } from "../base58";
import { decodeTronAddress, deriveTronKey, formatSun, isTronAddress, parseTrxToSun, planTronPayment, signTronPayment, tronExplorerTxUrl, tronHexToAddress } from "../tron";
import type { TronPaymentPlan } from "../tron";
import { buildPocket } from "../pocket";
import type { ApprovalGate, SessionAuthority, TransactionReview, TronProvider } from "../types";

const PHRASE = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const seed = () => getBytes(Mnemonic.fromPhrase(PHRASE).computeSeed());

// Reference data produced with the official TronWeb library. The signed payment was also accepted and
// parsed by the live Nile test network (it was only turned down because its block had expired).
const ME = "TUEZSdKsoDHQMeZwihtdoBiN46zxhGWYdH";
const OTHER = "TSeJkUh4Qv67VNFwY8LaAxERygNdy6NQZK";
const KEY_ONE_ADDRESS = "TMVQGm1qAQYVdetCeGRRkTWYYrLXuHK2HC"; // the address of private key number 1
const BLOCK_ID = "0000000004679d71ab12cd34ef56ab7800112233445566778899aabbccddeeff";
const TX_ID = "1042f0c7d1a6ab4fb35d30a1526d24863dea2661bc386479760f473326b6640f";
const SIGNED =
  "0a86010a025ff12208ab12cd34ef56ab7840c0cfc4a788345a68080112640a2d747970652e676f6f676c65617069732e636f6d2f70726f746f636f6c2e5472616e73666572436f6e747261637412330a1541c8599111f29c1e1e061265b4af93ea1f274ad78a121541b6e708a39781c96bd399c7657780ff9fe9f052a818cec2f10570e0a7b2a788341241d55b59ec2a4f16f15a8cd7fc4abb664f448b258a73f2ce9b02cd10baa165450227139029935cfd0d8025cce1fcb13a778c96b84235e1c67a5c2b1d67fd326b241c";

const plan: TronPaymentPlan = {
  from: ME,
  to: OTHER,
  amountSun: 12_345_678n,
  maxFeeSun: 400_000n,
  refBlockNumber: 73_883_633,
  refBlockId: BLOCK_ID,
  timestamp: 1_788_936_492_000,
  expiration: 1_788_936_792_000,
};

describe("base58", () => {
  it("round-trips in both alphabets and keeps leading zeros", () => {
    const bytes = Uint8Array.of(0, 0, 7, 200, 255, 1);
    for (const alphabet of [BITCOIN_ALPHABET, XRP_ALPHABET]) {
      expect(Array.from(base58Decode(base58Encode(bytes, alphabet), alphabet) as Uint8Array)).toEqual(Array.from(bytes));
    }
    expect(base58Decode("0OIl", BITCOIN_ALPHABET)).toBeNull();
  });
});

describe("Tron addresses and keys", () => {
  it("derives the same addresses as the official library", () => {
    expect(deriveTronKey(seed(), 0).address).toBe(ME);
    expect(deriveTronKey(seed(), 1).address).toBe(OTHER);
  });
  it("gives the well-known address for private key number 1", () => {
    // Same method, fixed key: the published address for the smallest valid private key.
    const key = "0x" + "0".repeat(63) + "1";
    const { SigningKey } = require("ethers");
    const pub = SigningKey.computePublicKey(key, false);
    const { keccak256 } = require("ethers");
    const { encodeTronAddress } = require("../tron");
    expect(encodeTronAddress(getBytes(keccak256("0x" + pub.slice(4))).slice(12))).toBe(KEY_ONE_ADDRESS);
  });
  it("accepts good addresses and rejects bad ones", () => {
    expect(isTronAddress(ME)).toBe(true);
    expect(isTronAddress(KEY_ONE_ADDRESS)).toBe(true);
    expect(isTronAddress("TUEZSdKsoDHQMeZwihtdoBiN46zxhGWYdI")).toBe(false); // one wrong character
    expect(isTronAddress("rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3")).toBe(false);
    expect(isTronAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8")).toBe(false);
    expect(isTronAddress("")).toBe(false);
    expect(decodeTronAddress(ME)?.length).toBe(21);
  });
  it("converts the servers' hex form", () => {
    expect(tronHexToAddress("41c8599111f29c1e1e061265b4af93ea1f274ad78a")).toBe(ME);
    expect(tronHexToAddress("c8599111f29c1e1e061265b4af93ea1f274ad78a")).toBeNull();
  });
  it("is recognised on the Send screen and warns about the wrong network", () => {
    expect(classifyAddress(ME)).toBe("tron");
    expect(classifyAddress("rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3")).toBe("xrp");
    expect(wrongNetworkWarning(ME, "tron")).toBeNull();
    expect(wrongNetworkWarning(ME, "xrp")).toMatch(/Tron address/);
    expect(wrongNetworkWarning("rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3", "tron")).toMatch(/starts with T/);
  });
});

describe("TRX amounts", () => {
  it("converts exactly and rejects junk", () => {
    expect(parseTrxToSun("1")).toBe(1_000_000n);
    expect(parseTrxToSun("12.345678")).toBe(12_345_678n);
    expect(formatSun(12_345_678n)).toBe("12.345678");
    expect(formatSun(1_000_000n)).toBe("1.0");
    for (const bad of ["", "abc", "0", "0.0000001", "-1", "1e3"]) expect(() => parseTrxToSun(bad)).toThrow();
  });
});

describe("Tron signing matches the official library byte for byte", () => {
  it("signs a payment identically", () => {
    const out = signTronPayment(plan, deriveTronKey(seed(), 0).privateKey);
    expect(out.signedHex).toBe(SIGNED);
    expect(out.txId).toBe(TX_ID);
  });
  it("refuses to sign with a key that does not own the sending account", () => {
    expect(() => signTronPayment({ ...plan, from: OTHER }, deriveTronKey(seed(), 0).privateKey)).toThrow(/does not match/i);
  });
  it("builds explorer links", () => {
    expect(tronExplorerTxUrl(TX_ID)).toContain("nile.tronscan.org");
    expect(tronExplorerTxUrl("zz")).toBeNull();
  });
});

const provider = (over: Partial<TronProvider> = {}, log: string[] = []): TronProvider => ({
  getAccount: async (a) => (a === ME ? { balanceSun: 50_000_000n } : a === OTHER ? { balanceSun: 5_000_000n } : null),
  getBlockRef: async () => ({ number: plan.refBlockNumber, blockId: BLOCK_ID, timestamp: plan.timestamp }),
  broadcast: async (hex) => {
    log.push(hex);
    return TX_ID;
  },
  ...over,
});

describe("planning a Tron payment", () => {
  it("builds a plan from network facts", async () => {
    const p = await planTronPayment(provider(), ME, OTHER, 12_345_678n);
    expect(p).toMatchObject({ refBlockNumber: plan.refBlockNumber, maxFeeSun: 400_000n, expiration: plan.expiration });
  });
  it("needs an active sender and enough for amount plus fee", async () => {
    await expect(planTronPayment(provider({ getAccount: async () => null }), ME, OTHER, 1_000_000n)).rejects.toThrow(/not active/i);
    await expect(planTronPayment(provider(), ME, OTHER, 49_700_000n)).rejects.toThrow(/Not enough/i);
    await expect(planTronPayment(provider(), ME, OTHER, 49_000_000n)).resolves.toBeDefined();
  });
  it("adds the account-creation cost for a never-used address", async () => {
    const fresh = KEY_ONE_ADDRESS;
    const p = await planTronPayment(provider({ getAccount: async (a) => (a === ME ? { balanceSun: 50_000_000n } : null) }), ME, fresh, 10_000_000n);
    expect(p.maxFeeSun).toBe(1_400_000n);
    await expect(planTronPayment(provider({ getAccount: async (a) => (a === ME ? { balanceSun: 10_500_000n } : null) }), ME, fresh, 10_000_000n)).rejects.toThrow(/never been used/i);
  });
  it("blocks a bad address, your own address and a bad block", async () => {
    await expect(planTronPayment(provider(), ME, "TBad", 1_000_000n)).rejects.toThrow(/valid Tron address/i);
    await expect(planTronPayment(provider(), ME, ME, 1_000_000n)).rejects.toThrow(/own wallet/i);
    await expect(planTronPayment(provider({ getBlockRef: async () => ({ number: 1, blockId: "xyz", timestamp: 1 }) }), ME, OTHER, 1_000_000n)).rejects.toThrow(/block/i);
  });
});

describe("engine with Tron", () => {
  const session: SessionAuthority = { hasWallet: async () => true, isUnlocked: async () => true, getSeed: async () => seed(), lock: async () => undefined };
  const make = (tron: TronProvider, pocket = false) => {
    const reviews: TransactionReview[] = [];
    const approval: ApprovalGate = { requestApproval: async (r) => (reviews.push(r), true) };
    const now = new Date("2026-12-25T00:00:00Z");
    const state = pocket ? buildPocket({ name: "Trip", endsAt: "2026-12-30T00:00:00Z", limits: { "evm-sepolia": "0.1" } }, now) : null;
    return { reviews, engine: new NomadWalletEngine({ session, approval, tron, now: () => now, pocket: { load: async () => state, save: async () => undefined } }) };
  };

  it("offers Tron as a chain, account, balance and receive address", async () => {
    const { engine } = make(provider());
    expect((await engine.getSupportedChains()).map((c) => c.id)).toContain("tron-nile");
    expect((await engine.getAccounts()).find((a) => a.chainId === "tron-nile")?.address).toBe(ME);
    expect((await engine.getAssets()).find((a) => a.symbol === "tTRX")?.balance).toBe("50.0");
    expect(await engine.getReceiveAddress("tTRX")).toBe(ME);
  });
  it("shows zero for an account that has never been used", async () => {
    const { engine } = make(provider({ getAccount: async () => null }));
    expect((await engine.getAssets()).find((a) => a.symbol === "tTRX")?.balance).toBe("0.0");
  });
  it("asks for approval, signs, and broadcasts through the Tron provider", async () => {
    const log: string[] = [];
    const { engine, reviews } = make(provider({}, log));
    const signed = await engine.signTransaction({ fromAsset: "tTRX", toAddress: OTHER, amount: "12.345678", chainId: "tron-nile" } as never);
    expect(signed.status).toBe("signed");
    expect(signed.rawTransaction).toBe(SIGNED);
    expect(reviews[0]).toMatchObject({ chainId: "tron-nile", assetSymbol: "tTRX", amount: "12.345678", feeEstimate: "0.4" });
    const out = await engine.broadcastTransaction(signed);
    expect(out).toMatchObject({ status: "broadcasted", chainId: "tron-nile", txHash: TX_ID });
    expect(log).toEqual([SIGNED]);
  });
  it("reports a refused broadcast as a failure", async () => {
    const { engine } = make(provider({ broadcast: async () => { throw new Error("TRANSACTION_EXPIRATION_ERROR"); } }));
    const signed = await engine.signTransaction({ fromAsset: "tTRX", toAddress: OTHER, amount: "1" } as never);
    expect((await engine.broadcastTransaction(signed)).status).toBe("failed");
  });
  it("is blocked while a Travel Pocket is open", async () => {
    const { engine } = make(provider(), true);
    await expect(engine.signTransaction({ fromAsset: "tTRX", toAddress: OTHER, amount: "1" } as never)).rejects.toThrow(/Travel Pocket/i);
  });
  it("will not mix networks", async () => {
    const { engine } = make(provider());
    await expect(engine.createTransaction({ fromAsset: "tTRX", toAddress: OTHER, amount: "1", chainId: "evm-sepolia" } as never)).rejects.toThrow(/does not belong/i);
  });
  it("lists Tron history", async () => {
    const row = { id: "t", txHash: "t", assetSymbol: "tTRX", amount: "1.0", direction: "received", status: "confirmed", timestamp: "2026-12-01T00:00:00.000Z", chainId: "tron-nile" } as never;
    const { engine } = make(provider({ getHistory: async () => [row] }));
    expect((await engine.getTransactionHistory()).map((r) => r.id)).toEqual(["t"]);
  });
});

describe("Tron history rows", () => {
  const H = (c: string) => c.repeat(64);
  const hex = (addr: string) => "41" + Buffer.from(decodeTronAddress(addr) as Uint8Array).toString("hex").slice(2);
  const rec = (over: object = {}, ret: object = { contractRet: "SUCCESS", fee: 269000 }) => ({
    txID: H("a"),
    block_timestamp: 1_788_936_492_000,
    ret: [ret],
    raw_data: { timestamp: 1_788_936_491_000, contract: [{ type: "TransferContract", parameter: { value: { owner_address: hex(OTHER), to_address: hex(ME), amount: 2_500_000 } } }] },
    ...over,
  });

  it("shows received and sent payments with times and fees", () => {
    const sentRaw = { contract: [{ type: "TransferContract", parameter: { value: { owner_address: hex(ME), to_address: hex(OTHER), amount: 1_000_000 } } }] };
    const rows = buildTronHistory([rec(), rec({ txID: H("b"), raw_data: sentRaw })], ME, "2026-12-25T00:00:00.000Z");
    expect(rows.find((r) => r.id === H("a"))).toMatchObject({ direction: "received", amount: "2.5", counterparty: OTHER, status: "confirmed", chainId: "tron-nile", assetSymbol: "tTRX" });
    expect(rows.find((r) => r.id === H("b"))).toMatchObject({ direction: "sent", counterparty: OTHER, feeAmount: "0.269" });
  });
  it("marks failed and waiting payments", () => {
    const rows = buildTronHistory([rec({ txID: H("c") }, { contractRet: "OUT_OF_ENERGY" }), rec({ txID: H("d"), block_timestamp: undefined })], ME, "2026-12-25T00:00:00.000Z");
    expect(rows.find((r) => r.id === H("c"))?.status).toBe("failed");
    expect(rows.find((r) => r.id === H("d"))?.status).toBe("pending");
  });
  it("skips other kinds of transaction, strangers and bad ids", () => {
    const other = { contract: [{ type: "TriggerSmartContract", parameter: { value: {} } }] };
    const stranger = { contract: [{ type: "TransferContract", parameter: { value: { owner_address: hex(OTHER), to_address: hex(OTHER), amount: 5 } } }] };
    expect(buildTronHistory([rec({ txID: H("e"), raw_data: other }), rec({ txID: H("f"), raw_data: stranger }), rec({ txID: "short" }), null], ME, "2026-12-25T00:00:00.000Z")).toEqual([]);
  });
});

describe("Tron network connection", () => {
  const reply = (body: unknown, ok = true, status = 200) => async () => ({ ok, status, text: async () => JSON.stringify(body) });

  it("reads an account, and treats an empty answer as never used", async () => {
    expect(await createTronProvider(undefined, reply({ address: "x", balance: 5 })).getAccount(ME)).toEqual({ balanceSun: 5n });
    expect(await createTronProvider(undefined, reply({ address: "x" })).getAccount(ME)).toEqual({ balanceSun: 0n });
    expect(await createTronProvider(undefined, reply({})).getAccount(ME)).toBeNull();
  });
  it("reads a block", async () => {
    const block = { blockID: BLOCK_ID, block_header: { raw_data: { number: 7, timestamp: 9 } } };
    expect(await createTronProvider(undefined, reply(block)).getBlockRef()).toEqual({ number: 7, blockId: BLOCK_ID, timestamp: 9 });
    await expect(createTronProvider(undefined, reply({})).getBlockRef()).rejects.toThrow(/block/i);
  });
  it("accepts a payment only when the network does, and explains a refusal", async () => {
    expect(await createTronProvider(undefined, reply({ result: true, txid: TX_ID.toUpperCase() })).broadcast("0a")).toBe(TX_ID);
    await expect(createTronProvider(undefined, reply({ result: false, code: "TRANSACTION_EXPIRATION_ERROR", message: "Transaction expired" })).broadcast("0a")).rejects.toThrow(/EXPIRATION_ERROR: Transaction expired/);
    const hexMessage = Array.from("Account resource insufficient").map((c) => c.charCodeAt(0).toString(16)).join("");
    await expect(createTronProvider(undefined, reply({ result: false, code: "BANDWITH_ERROR", message: hexMessage })).broadcast("0a")).rejects.toThrow(/Account resource insufficient/);
  });
  it("explains a server error and refuses an insecure address", async () => {
    await expect(createTronProvider(undefined, reply({}, false, 429)).getAccount(ME)).rejects.toThrow(/429/);
    expect(() => createTronProvider("http://insecure.example")).toThrow(/https/);
  });
});
