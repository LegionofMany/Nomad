import { Mnemonic, Transaction, getBytes } from "ethers";
import { NomadWalletEngine } from "../NomadWalletEngine";
import { EXTRA_EVM_CHAINS, extraExplorerTxUrl, findExtraChain, findExtraChainBySymbol } from "../chains";
import { planEvmTransfer, signEvmTransfer } from "../evm";
import { buildEvmHistory } from "../blockscoutHistory";
import { buildPocket } from "../pocket";
import { deriveEvmKey } from "../derive";
import type { ApprovalGate, EvmChainProvider, SessionAuthority, TransactionReview } from "../types";

const PHRASE = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const seed = () => getBytes(Mnemonic.fromPhrase(PHRASE).computeSeed());
const OTHER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const ME = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94";

const session: SessionAuthority = {
  hasWallet: async () => true,
  isUnlocked: async () => true,
  getSeed: async () => seed(),
  lock: async () => undefined,
};

const provider = (over: Partial<EvmChainProvider> = {}, log: string[] = []): EvmChainProvider => ({
  getBalance: async () => 10n ** 18n,
  getNonce: async () => 1,
  getFeeData: async () => ({ maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1_000_000n }),
  estimateGas: async () => 21_000n,
  broadcast: async (raw) => {
    log.push(raw);
    return Transaction.from(raw).hash as string;
  },
  ...over,
});

const env = (extra: ConstructorParameters<typeof NomadWalletEngine>[0]["evmChains"], opts: { pocket?: boolean } = {}) => {
  const reviews: TransactionReview[] = [];
  const approval: ApprovalGate = {
    requestApproval: async (r) => {
      reviews.push(r);
      return true;
    },
  };
  const now = new Date("2026-12-25T00:00:00Z");
  const pocketState = opts.pocket ? buildPocket({ name: "Trip", endsAt: "2026-12-30T00:00:00Z", limits: { "evm-sepolia": "0.1" } }, now) : null;
  const engine = new NomadWalletEngine({
    session,
    approval,
    evm: provider(),
    evmChains: extra,
    now: () => now,
    pocket: { load: async () => pocketState, save: async () => undefined },
  });
  return { engine, reviews };
};

describe("chain list", () => {
  it("lists only test networks with unique ids, chain ids and coin names", () => {
    expect(new Set(EXTRA_EVM_CHAINS.map((c) => c.id)).size).toBe(EXTRA_EVM_CHAINS.length);
    expect(new Set(EXTRA_EVM_CHAINS.map((c) => c.chainId)).size).toBe(EXTRA_EVM_CHAINS.length);
    expect(new Set(EXTRA_EVM_CHAINS.map((c) => c.nativeSymbol)).size).toBe(EXTRA_EVM_CHAINS.length);
    expect(EXTRA_EVM_CHAINS.map((c) => c.chainId).sort()).toEqual([80002, 84532, 421614, 11155420].sort());
    for (const c of EXTRA_EVM_CHAINS) {
      expect(c.defaultRpcUrl.startsWith("https://")).toBe(true);
      expect(c.defaultRpcUrl).not.toMatch(/key|token|apikey/i);
      expect(c.id).not.toMatch(/mainnet/);
    }
  });
  it("finds chains by id and symbol, and builds explorer links", () => {
    expect(findExtraChain("evm-base-sepolia")?.chainId).toBe(84532);
    expect(findExtraChainBySymbol("basesepoliaeth")?.id).toBe("evm-base-sepolia");
    expect(findExtraChain("evm-sepolia")).toBeUndefined();
    expect(extraExplorerTxUrl("evm-base-sepolia", "0x" + "ab".repeat(32))).toContain("basescan");
    expect(extraExplorerTxUrl("evm-base-sepolia", "nope")).toBeNull();
  });
});

describe("signing is bound to the chosen network", () => {
  it("signs with that network's chain id so it cannot be replayed elsewhere", async () => {
    const plan = await planEvmTransfer(provider(), ME, OTHER, 10n ** 15n, 84532);
    expect(plan.chainId).toBe(84532);
    const { rawHex } = await signEvmTransfer(plan, deriveEvmKey(seed(), 0).privateKey);
    expect(Transaction.from(rawHex).chainId).toBe(84532n);
  });
});

describe("engine with extra networks", () => {
  const base = EXTRA_EVM_CHAINS[0];

  it("offers the switched-on networks as chains and accounts", async () => {
    const { engine } = env({ "evm-base-sepolia": provider(), "evm-polygon-amoy": provider() });
    expect((await engine.getSupportedChains()).map((c) => c.id)).toEqual(["bitcoin-testnet", "evm-sepolia", "evm-base-sepolia", "evm-polygon-amoy"]);
    const accounts = await engine.getAccounts();
    expect(accounts.find((a) => a.chainId === "evm-base-sepolia")?.address).toBe(ME);
  });

  it("shows balances, and one failing network does not hide the others", async () => {
    const { engine } = env({
      "evm-base-sepolia": provider({ getBalance: async () => 5n * 10n ** 17n }),
      "evm-arbitrum-sepolia": provider({
        getBalance: async () => {
          throw new Error("down");
        },
      }),
    });
    const assets = await engine.getAssets();
    expect(assets.find((a) => a.symbol === "BaseSepoliaETH")?.balance).toBe("0.5");
    expect(assets.find((a) => a.symbol === "ArbSepoliaETH")).toBeUndefined();
    expect(assets.find((a) => a.symbol === "SepoliaETH")).toBeDefined();
  });

  it("sends on the chosen network and broadcasts through that network only", async () => {
    const log: string[] = [];
    const { engine, reviews } = env({ "evm-base-sepolia": provider({}, log) });
    const draft = { fromAsset: "BaseSepoliaETH", toAddress: OTHER, amount: "0.01", chainId: "evm-base-sepolia" } as never;
    const signed = await engine.signTransaction(draft);
    expect(signed.status).toBe("signed");
    expect(reviews[0].chainId).toBe("evm-base-sepolia");
    expect(reviews[0].assetSymbol).toBe("BaseSepoliaETH");
    expect(Transaction.from(signed.rawTransaction as string).chainId).toBe(BigInt(base.chainId));
    const out = await engine.broadcastTransaction(signed);
    expect(out.status).toBe("broadcasted");
    expect(out.chainId).toBe("evm-base-sepolia");
    expect(log).toHaveLength(1);
  });

  it("works from the coin name alone", async () => {
    const { engine } = env({ "evm-polygon-amoy": provider() });
    expect(await engine.getReceiveAddress("AmoyPOL")).toBe(ME);
    const signed = await engine.signTransaction({ fromAsset: "AmoyPOL", toAddress: OTHER, amount: "0.01" } as never);
    expect(Transaction.from(signed.rawTransaction as string).chainId).toBe(80002n);
  });

  it("refuses a coin that belongs to a different network", async () => {
    const { engine } = env({ "evm-base-sepolia": provider() });
    await expect(engine.createTransaction({ fromAsset: "BaseSepoliaETH", toAddress: OTHER, amount: "0.01", chainId: "evm-sepolia" } as never)).rejects.toThrow(/does not belong/i);
  });

  it("refuses a network that is not switched on, and unknown or mainnet ids", async () => {
    const { engine } = env({});
    await expect(engine.createTransaction({ fromAsset: "BaseSepoliaETH", toAddress: OTHER, amount: "0.01", chainId: "evm-base-sepolia" } as never)).rejects.toThrow();
    await expect(engine.createTransaction({ fromAsset: "ETH", toAddress: OTHER, amount: "0.01", chainId: "evm-mainnet" } as never)).rejects.toThrow(/testnet-only/i);
  });

  it("blocks these networks while a Travel Pocket is open", async () => {
    const { engine } = env({ "evm-base-sepolia": provider() }, { pocket: true });
    await expect(engine.signTransaction({ fromAsset: "BaseSepoliaETH", toAddress: OTHER, amount: "0.01", chainId: "evm-base-sepolia" } as never)).rejects.toThrow(/Travel Pocket/i);
  });

  it("keeps Sepolia sends counted against the pocket as before", async () => {
    const { engine } = env({ "evm-base-sepolia": provider() }, { pocket: true });
    await expect(engine.createTransaction({ fromAsset: "SepoliaETH", toAddress: OTHER, amount: "0.5", chainId: "evm-sepolia" } as never)).resolves.toBeDefined();
    await expect(engine.signTransaction({ fromAsset: "SepoliaETH", toAddress: OTHER, amount: "0.5", chainId: "evm-sepolia" } as never)).rejects.toThrow(/over your/i);
  });

  it("gathers history from each network, and a network without a history service is skipped quietly", async () => {
    const row = (id: string, chainId: string) => ({ id, txHash: id, assetSymbol: "x", amount: "1", direction: "received", status: "confirmed", timestamp: "2026-12-01T00:00:00.000Z", chainId }) as never;
    const { engine } = env({
      "evm-base-sepolia": provider({ getHistory: async () => [row("b", "evm-base-sepolia")] }),
      "evm-polygon-amoy": provider(),
      "evm-arbitrum-sepolia": provider({
        getHistory: async () => {
          throw new Error("Arbitrum Sepolia history is unavailable right now (403).");
        },
      }),
    });
    const rows = await engine.getTransactionHistory();
    expect(rows.map((r) => r.id)).toContain("b");
    expect(engine.getHistoryIssues()).toEqual(["Arbitrum Sepolia history is unavailable right now (403)."]);
  });
});

describe("history rows for another network", () => {
  const tx = (over: object) => ({
    hash: "0x" + "1".repeat(64),
    from: { hash: OTHER },
    to: { hash: ME },
    value: "1000000000000000",
    status: "ok",
    result: "success",
    timestamp: "2026-12-01T00:00:00.000Z",
    ...over,
  });
  const opts = { chainId: "evm-base-sepolia" as const, nativeSymbol: "BaseSepoliaETH", tokens: false };

  it("labels rows with that network's coin and chain", () => {
    const rows = buildEvmHistory([[tx({})]], ME, "2026-12-02T00:00:00.000Z", [], opts);
    expect(rows[0].assetSymbol).toBe("BaseSepoliaETH");
    expect(rows[0].chainId).toBe("evm-base-sepolia");
    expect(rows[0].amount).toBe("0.001");
  });

  it("does not treat Sepolia token addresses as tokens on another network", () => {
    const usdc = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
    const call = tx({ from: { hash: ME }, to: { hash: usdc }, value: "0", raw_input: "0xa9059cbb" + OTHER.slice(2).toLowerCase().padStart(64, "0") + (5n * 10n ** 6n).toString(16).padStart(64, "0") });
    const rows = buildEvmHistory([[call]], ME, "2026-12-02T00:00:00.000Z", [], opts);
    expect(rows[0].assetSymbol).toBe("BaseSepoliaETH");
  });
});
