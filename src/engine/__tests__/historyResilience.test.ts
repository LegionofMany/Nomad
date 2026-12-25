import { Mnemonic, getBytes } from "ethers";
import { Transaction as BtcTx } from "bitcoinjs-lib";
import { NomadWalletEngine } from "../NomadWalletEngine";
import { deriveBitcoinTestnetKey } from "../derive";
import { planBitcoinSend, signBitcoinPlan } from "../btc";
import type { ApprovalGate, BitcoinProvider, EvmChainProvider, SessionAuthority } from "../types";

const PHRASE = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const seed = () => getBytes(Mnemonic.fromPhrase(PHRASE).computeSeed());

const session: SessionAuthority = {
  hasWallet: async () => true,
  isUnlocked: async () => true,
  getSeed: async () => seed(),
  lock: async () => undefined,
};
const approval: ApprovalGate = { requestApproval: async () => true };

const btcRow = { id: "b1", assetSymbol: "tBTC", amount: "0.001", direction: "received", status: "confirmed", timestamp: "2026-12-01T00:00:00.000Z", chainId: "bitcoin-testnet" } as never;

const bitcoin = (history: BitcoinProvider["getHistory"]): BitcoinProvider => ({
  getUtxos: async () => [],
  getFeeRateSatPerVb: async () => 5,
  broadcast: async () => "x",
  getHistory: history,
});
const evm = (history: EvmChainProvider["getHistory"]): EvmChainProvider => ({
  getBalance: async () => 0n,
  getNonce: async () => 0,
  getFeeData: async () => ({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }),
  estimateGas: async () => 21_000n,
  broadcast: async () => "0x",
  getHistory: history,
});

describe("history when one network is down", () => {
  it("still shows Bitcoin activity when the Ethereum history service fails, and says so", async () => {
    const engine = new NomadWalletEngine({
      session,
      approval,
      bitcoin: bitcoin(async () => [btcRow]),
      evm: evm(async () => {
        throw new Error("Ethereum Sepolia history is unavailable right now (403).");
      }),
    });
    const rows = await engine.getTransactionHistory();
    expect(rows.map((r) => r.id)).toEqual(["b1"]);
    expect(engine.getHistoryIssues()).toEqual(["Ethereum Sepolia history is unavailable right now (403)."]);
  });

  it("reports no issues when everything loads", async () => {
    const engine = new NomadWalletEngine({ session, approval, bitcoin: bitcoin(async () => [btcRow]), evm: evm(async () => []) });
    await engine.getTransactionHistory();
    expect(engine.getHistoryIssues()).toEqual([]);
  });

  it("fails only when nothing at all could be loaded", async () => {
    const engine = new NomadWalletEngine({
      session,
      approval,
      bitcoin: bitcoin(async () => {
        throw new Error("Bitcoin down");
      }),
      evm: evm(async () => {
        throw new Error("Ethereum down");
      }),
    });
    await expect(engine.getTransactionHistory()).rejects.toThrow(/Bitcoin down/);
  });

  it("clears an old problem once history loads again", async () => {
    let fail = true;
    const engine = new NomadWalletEngine({
      session,
      approval,
      bitcoin: bitcoin(async () => [btcRow]),
      evm: evm(async () => {
        if (fail) throw new Error("temporary");
        return [];
      }),
    });
    await engine.getTransactionHistory();
    expect(engine.getHistoryIssues()).toHaveLength(1);
    fail = false;
    await engine.getTransactionHistory();
    expect(engine.getHistoryIssues()).toEqual([]);
  });
});

describe("new Bitcoin payments can be sped up later", () => {
  it("signs every input as replaceable", () => {
    const s = seed();
    const keys = { receive: deriveBitcoinTestnetKey(s, 0, false), change: deriveBitcoinTestnetKey(s, 0, true) };
    const plan = planBitcoinSend({
      utxos: [{ txid: "a".repeat(64), vout: 0, value: 100_000n, kind: "receive" }],
      toAddress: "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx",
      amountSats: 30_000n,
      feeRateSatPerVb: 5,
      changeAddress: keys.change.address,
    });
    const tx = BtcTx.fromHex(signBitcoinPlan(plan, keys).rawHex);
    expect(tx.ins.every((i) => i.sequence === 0xfffffffd)).toBe(true);
  });
});
