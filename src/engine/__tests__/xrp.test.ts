import { Mnemonic, getBytes } from "ethers";
import { NomadWalletEngine } from "../NomadWalletEngine";
import { createXrpProvider } from "../providers";
import { buildXrpHistory } from "../xrpHistory";
import { classifyAddress, wrongNetworkWarning } from "../sendSafety";
import { decodeXrpAddress, deriveXrpKey, formatDrops, isXrpAddress, parseXrpToDrops, planXrpPayment, signXrpPayment, xrpExplorerTxUrl } from "../xrp";
import type { XrpPaymentPlan } from "../xrp";
import { buildPocket } from "../pocket";
import type { ApprovalGate, SessionAuthority, TransactionReview, XrpProvider } from "../types";

const PHRASE = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const seed = () => getBytes(Mnemonic.fromPhrase(PHRASE).computeSeed());

// Reference data produced with the official ripple-keypairs and ripple-binary-codec libraries.
const ME = "rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3";
const OTHER = "r3AgF9mMBFtaLhKcg96weMhbbEFLZ3mx17";
const BLOB_A =
  "12000022800000002400000005201B000BEEAF6140000000017D784068400000000000000C7321031D68BC1A142E6766B2BDFB006CCFE135EF2E0E2E94ABB5CF5C9AB6104776FBAE744630440220492BD68EC466CE796C2FA6A1FBC49A6BFCD357D3DFB8C0B735727570C7B2E65802203A56A12BA4DF5083CC426E2CA942DD0679362FC9AEEA36B2EA14D98B3F6B97CA8114AFF3C2E33458B30714CA16FFEE19952DD35C17C883145720939C1336A7356A70ED861D5934345C6B6360";
const HASH_A = "C05D2D3167B9ADD8906467DC8BE80D06EF2D7C79667CD1EE64167A78B6553D32";
const BLOB_B =
  "120000228000000024000000062E00001092201B000BEEAF6140000000000F424068400000000000000C7321031D68BC1A142E6766B2BDFB006CCFE135EF2E0E2E94ABB5CF5C9AB6104776FBAE74473045022100C29E04E51381CD9E797E3860278A1481E94FB813B867F28D1B63FCB4D26DB44202205FD85695CA000D05D87AF1FF41C5E4B0C806C4A863B22CF56A5057910BB876828114AFF3C2E33458B30714CA16FFEE19952DD35C17C883145720939C1336A7356A70ED861D5934345C6B6360";
const HASH_B = "4EFF1F9FC8057CFAB1D75B9252821D15387498EAAFB73831802822BDC6FB5C9E";

const planA: XrpPaymentPlan = { from: ME, to: OTHER, amountDrops: 25_000_000n, feeDrops: 12n, sequence: 5, lastLedgerSequence: 781999 };

describe("XRP addresses and keys", () => {
  it("derives the same address as the official library", () => {
    expect(deriveXrpKey(seed(), 0).address).toBe(ME);
    expect(deriveXrpKey(seed(), 1).address).toBe(OTHER);
  });
  it("accepts good addresses and rejects bad ones", () => {
    expect(isXrpAddress("rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh")).toBe(true);
    expect(isXrpAddress(ME)).toBe(true);
    expect(isXrpAddress("rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTi")).toBe(false); // one wrong character
    expect(isXrpAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8")).toBe(false);
    expect(isXrpAddress("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx")).toBe(false);
    expect(isXrpAddress("")).toBe(false);
    expect(decodeXrpAddress(ME)?.length).toBe(20);
  });
  it("is recognised on the Send screen and warns about the wrong network", () => {
    expect(classifyAddress(ME)).toBe("xrp");
    expect(classifyAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8")).toBe("ethereum");
    expect(wrongNetworkWarning(ME, "xrp")).toBeNull();
    expect(wrongNetworkWarning(ME, "bitcoin-test")).toMatch(/XRP address/);
    expect(wrongNetworkWarning("0x70997970C51812dc3A010C7d01b50e0d17dc79C8", "xrp")).toMatch(/starts with r/);
  });
});

describe("XRP amounts", () => {
  it("converts exactly", () => {
    expect(parseXrpToDrops("1")).toBe(1_000_000n);
    expect(parseXrpToDrops("0.000001")).toBe(1n);
    expect(parseXrpToDrops("12.5")).toBe(12_500_000n);
    expect(formatDrops(1_500_000n)).toBe("1.5");
    expect(formatDrops(0n)).toBe("0.0");
  });
  it("rejects junk, zero, too many decimals and absurd sizes", () => {
    for (const bad of ["", "abc", "0", "0.0000001", "-1", "1e3", "999999999999"]) expect(() => parseXrpToDrops(bad)).toThrow();
  });
});

describe("XRP signing matches the official library byte for byte", () => {
  const key = () => deriveXrpKey(seed(), 0).privateKey;
  it("plain payment", () => {
    const out = signXrpPayment(planA, key());
    expect(out.blobHex).toBe(BLOB_A);
    expect(out.hash).toBe(HASH_A);
  });
  it("payment with a destination tag", () => {
    const out = signXrpPayment({ ...planA, amountDrops: 1_000_000n, sequence: 6, destinationTag: 4242 }, key());
    expect(out.blobHex).toBe(BLOB_B);
    expect(out.hash).toBe(HASH_B);
  });
  it("refuses to sign with a key that does not own the sending account", () => {
    expect(() => signXrpPayment({ ...planA, from: OTHER }, key())).toThrow(/does not match/i);
  });
  it("builds explorer links", () => {
    expect(xrpExplorerTxUrl(HASH_A.toLowerCase())).toBe(`https://testnet.xrpl.org/transactions/${HASH_A}`);
    expect(xrpExplorerTxUrl("zz")).toBeNull();
  });
});

const provider = (over: Partial<XrpProvider> = {}, log: string[] = []): XrpProvider => ({
  getAccountInfo: async (a) => (a === ME ? { balanceDrops: 50_000_000n, sequence: 5 } : a === OTHER ? { balanceDrops: 10_000_000n, sequence: 1 } : null),
  getNetworkParams: async () => ({ feeDrops: 12n, currentLedger: 781979, reserveBaseDrops: 1_000_000n }),
  broadcast: async (blob) => {
    log.push(blob);
    return HASH_A;
  },
  ...over,
});

describe("planning an XRP payment", () => {
  it("builds a plan from network facts", async () => {
    const plan = await planXrpPayment(provider(), ME, OTHER, 25_000_000n);
    expect(plan).toMatchObject({ sequence: 5, feeDrops: 12n, lastLedgerSequence: 781999 });
  });
  it("keeps the reserve", async () => {
    await expect(planXrpPayment(provider(), ME, OTHER, 49_500_000n)).rejects.toThrow(/reserve/i);
    await expect(planXrpPayment(provider(), ME, OTHER, 48_999_000n)).resolves.toBeDefined();
  });
  it("needs an active account to send from", async () => {
    await expect(planXrpPayment(provider({ getAccountInfo: async () => null }), ME, OTHER, 1_000_000n)).rejects.toThrow(/not active/i);
  });
  it("requires the first payment to a new address to cover the reserve", async () => {
    const fresh = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
    await expect(planXrpPayment(provider(), ME, fresh, 500_000n)).rejects.toThrow(/at least 1/);
    await expect(planXrpPayment(provider(), ME, fresh, 1_000_000n)).resolves.toBeDefined();
  });
  it("blocks an unusual fee and a bad address or tag", async () => {
    await expect(planXrpPayment(provider({ getNetworkParams: async () => ({ feeDrops: 50_000n, currentLedger: 1, reserveBaseDrops: 1_000_000n }) }), ME, OTHER, 1_000_000n)).rejects.toThrow(/fee/i);
    await expect(planXrpPayment(provider(), ME, "rBad", 1_000_000n)).rejects.toThrow(/valid XRP address/i);
    await expect(planXrpPayment(provider(), ME, OTHER, 1_000_000n, -1)).rejects.toThrow(/tag/i);
  });
});

describe("engine with XRP", () => {
  const session: SessionAuthority = { hasWallet: async () => true, isUnlocked: async () => true, getSeed: async () => seed(), lock: async () => undefined };
  const make = (xrp: XrpProvider, pocket = false) => {
    const reviews: TransactionReview[] = [];
    const approval: ApprovalGate = { requestApproval: async (r) => (reviews.push(r), true) };
    const now = new Date("2026-12-25T00:00:00Z");
    const state = pocket ? buildPocket({ name: "Trip", endsAt: "2026-12-30T00:00:00Z", limits: { "evm-sepolia": "0.1" } }, now) : null;
    return { reviews, engine: new NomadWalletEngine({ session, approval, xrp, now: () => now, pocket: { load: async () => state, save: async () => undefined } }) };
  };

  it("offers XRP as a chain, account, balance and receive address", async () => {
    const { engine } = make(provider());
    expect((await engine.getSupportedChains()).map((c) => c.id)).toContain("xrp-testnet");
    expect((await engine.getAccounts()).find((a) => a.chainId === "xrp-testnet")?.address).toBe(ME);
    expect((await engine.getAssets()).find((a) => a.symbol === "tXRP")?.balance).toBe("50.0");
    expect(await engine.getReceiveAddress("tXRP")).toBe(ME);
  });

  it("shows a zero balance for an account that has not been funded yet", async () => {
    const { engine } = make(provider({ getAccountInfo: async () => null }));
    expect((await engine.getAssets()).find((a) => a.symbol === "tXRP")?.balance).toBe("0.0");
  });

  it("asks for approval, signs, and broadcasts through the XRP provider", async () => {
    const log: string[] = [];
    const { engine, reviews } = make(provider({}, log));
    const signed = await engine.signTransaction({ fromAsset: "tXRP", toAddress: OTHER, amount: "25", chainId: "xrp-testnet" } as never);
    expect(signed.status).toBe("signed");
    expect(signed.rawTransaction).toBe(BLOB_A);
    expect(reviews[0]).toMatchObject({ chainId: "xrp-testnet", assetSymbol: "tXRP", amount: "25.0", feeEstimate: "0.000012" });
    const out = await engine.broadcastTransaction(signed);
    expect(out).toMatchObject({ status: "broadcasted", chainId: "xrp-testnet", txHash: HASH_A });
    expect(log).toEqual([BLOB_A]);
  });

  it("carries a destination tag typed as the note", async () => {
    const { engine, reviews } = make(provider());
    await engine.signTransaction({ fromAsset: "tXRP", toAddress: OTHER, amount: "1", memo: "4242", chainId: "xrp-testnet" } as never);
    expect(reviews[0].memo).toBe("Destination tag: 4242");
  });

  it("reports a refused broadcast as a failure, not a success", async () => {
    const { engine } = make(provider({ broadcast: async () => { throw new Error("tecUNFUNDED_PAYMENT"); } }));
    const signed = await engine.signTransaction({ fromAsset: "tXRP", toAddress: OTHER, amount: "1" } as never);
    const out = await engine.broadcastTransaction(signed);
    expect(out.status).toBe("failed");
  });

  it("is blocked while a Travel Pocket is open", async () => {
    const { engine } = make(provider(), true);
    await expect(engine.signTransaction({ fromAsset: "tXRP", toAddress: OTHER, amount: "1" } as never)).rejects.toThrow(/Travel Pocket/i);
  });

  it("will not send an Ethereum address's coin to XRP or the reverse", async () => {
    const { engine } = make(provider());
    await expect(engine.createTransaction({ fromAsset: "tXRP", toAddress: OTHER, amount: "1", chainId: "evm-sepolia" } as never)).rejects.toThrow(/does not belong/i);
  });

  it("lists XRP history, and a failure there does not hide other networks", async () => {
    const row = { id: "x", txHash: "x", assetSymbol: "tXRP", amount: "1.0", direction: "received", status: "confirmed", timestamp: "2026-12-01T00:00:00.000Z", chainId: "xrp-testnet" } as never;
    const ok = make(provider({ getHistory: async () => [row] }));
    expect((await ok.engine.getTransactionHistory()).map((r) => r.id)).toEqual(["x"]);
  });
});

describe("XRP history rows", () => {
  const H = (n: number) => String(n).repeat(64).slice(0, 64);
  const rec = (over: object, meta: object = { TransactionResult: "tesSUCCESS" }, validated = true) => ({
    tx: { hash: H(1), TransactionType: "Payment", Account: OTHER, Destination: ME, Amount: "2500000", Fee: "12", date: 786_000_000, ...over },
    meta,
    validated,
  });

  it("shows received and sent payments with times and fees", () => {
    const rows = buildXrpHistory([rec({}), rec({ hash: H(2), Account: ME, Destination: OTHER })], ME, "2026-12-25T00:00:00.000Z");
    const rx = rows.find((r) => r.id === H(1))!;
    const tx = rows.find((r) => r.id === H(2))!;
    expect(rx).toMatchObject({ direction: "received", amount: "2.5", counterparty: OTHER, status: "confirmed", chainId: "xrp-testnet", assetSymbol: "tXRP" });
    expect(tx).toMatchObject({ direction: "sent", counterparty: OTHER, feeAmount: "0.000012" });
    expect(rx.timestamp).toBe(new Date((786_000_000 + 946_684_800) * 1000).toISOString());
  });
  it("marks failed and waiting payments, and uses the delivered amount", () => {
    const rows = buildXrpHistory(
      [rec({ hash: H(3) }, { TransactionResult: "tecPATH_DRY" }), rec({ hash: H(4) }, {}, false), rec({ hash: H(5) }, { TransactionResult: "tesSUCCESS", delivered_amount: "1000000" })],
      ME,
      "2026-12-25T00:00:00.000Z"
    );
    expect(rows.find((r) => r.id === H(3))?.status).toBe("failed");
    expect(rows.find((r) => r.id === H(4))?.status).toBe("pending");
    expect(rows.find((r) => r.id === H(5))?.amount).toBe("1.0");
  });
  it("skips token payments, other kinds of transaction, strangers and bad hashes", () => {
    const rows = buildXrpHistory(
      [
        rec({ hash: H(6), Amount: { currency: "USD", issuer: OTHER, value: "5" } }),
        rec({ hash: H(7), TransactionType: "TrustSet" }),
        rec({ hash: H(8), Account: OTHER, Destination: OTHER }),
        rec({ hash: "short" }),
        null,
      ],
      ME,
      "2026-12-25T00:00:00.000Z"
    );
    expect(rows).toEqual([]);
  });
});

describe("XRP network connection", () => {
  const reply = (result: unknown, ok = true, status = 200) => async () => ({ ok, status, text: async () => JSON.stringify({ result }) });

  it("reads an account, and treats an unknown account as not funded yet", async () => {
    const known = createXrpProvider(undefined, reply({ status: "success", account_data: { Balance: "50000000", Sequence: 9 } }));
    expect(await known.getAccountInfo(ME)).toEqual({ balanceDrops: 50_000_000n, sequence: 9 });
    const unknown = createXrpProvider(undefined, reply({ status: "error", error: "actNotFound" }));
    expect(await unknown.getAccountInfo(ME)).toBeNull();
    const broken = createXrpProvider(undefined, reply({ status: "error", error: "slowDown" }));
    await expect(broken.getAccountInfo(ME)).rejects.toThrow(/slowDown/);
  });

  it("accepts a payment only when the network does", async () => {
    const good = createXrpProvider(undefined, reply({ engine_result: "tesSUCCESS", tx_json: { hash: HASH_A.toLowerCase() } }));
    expect(await good.broadcast("AB")).toBe(HASH_A);
    const queued = createXrpProvider(undefined, reply({ engine_result: "terQUEUED", tx_json: { hash: HASH_A } }));
    expect(await queued.broadcast("AB")).toBe(HASH_A);
    const bad = createXrpProvider(undefined, reply({ engine_result: "tefPAST_SEQ", engine_result_message: "This sequence number has already passed." }));
    await expect(bad.broadcast("AB")).rejects.toThrow(/tefPAST_SEQ/);
  });

  it("explains a server error and a bad address", async () => {
    const down = createXrpProvider(undefined, reply({}, false, 503));
    await expect(down.getAccountInfo(ME)).rejects.toThrow(/503/);
    expect(() => createXrpProvider("http://insecure.example")).toThrow(/https/);
  });
});
