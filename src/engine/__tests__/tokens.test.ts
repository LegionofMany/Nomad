import { Interface, getAddress } from "ethers";
import { decodeTokenTransfer, findSepoliaToken, findSepoliaTokenByAddress, formatTokenAmount, parseTokenAmount } from "../tokens";
import { planErc20Transfer, signEvmTransfer } from "../evm";
import type { EvmChainProvider } from "../types";

const ME = "0x569e610D4b6a98E73ccF5382F42619A765Ea52F8";
const FRIEND = "0x000000000000000000000000000000000000dEaD";
const USDC = findSepoliaToken("usdc")!;

describe("token list", () => {
  it("knows USDC and LINK and nothing else", () => {
    expect(USDC.decimals).toBe(6);
    expect(findSepoliaToken("LINK")?.decimals).toBe(18);
    expect(findSepoliaToken("SepoliaETH")).toBeUndefined();
    expect(findSepoliaTokenByAddress(USDC.address.toLowerCase())?.symbol).toBe("USDC");
    expect(findSepoliaTokenByAddress("0x0000000000000000000000000000000000000001")).toBeUndefined();
  });
});

describe("token amounts", () => {
  it("converts exactly", () => {
    expect(parseTokenAmount("12.5", 6)).toBe(12_500_000n);
    expect(parseTokenAmount("0.000001", 6)).toBe(1n);
    expect(parseTokenAmount("1", 18)).toBe(10n ** 18n);
  });

  it("rejects too many decimals, zero and junk", () => {
    expect(() => parseTokenAmount("0.0000001", 6)).toThrow(/at most 6/);
    expect(() => parseTokenAmount("0", 6)).toThrow(/more than zero/);
    expect(() => parseTokenAmount("-1", 6)).toThrow();
    expect(() => parseTokenAmount("1e3", 6)).toThrow();
    expect(() => parseTokenAmount("", 6)).toThrow();
  });

  it("formats without noise", () => {
    expect(formatTokenAmount(12_500_000n, 6)).toBe("12.5");
    expect(formatTokenAmount(1n, 6)).toBe("0.000001");
    expect(formatTokenAmount(10_000_000n, 6)).toBe("10.0");
    expect(formatTokenAmount(0n, 6)).toBe("0.0");
  });
});

describe("token transfer data", () => {
  const iface = new Interface(["function transfer(address to, uint256 value) returns (bool)"]);

  it("reads a standard transfer call", () => {
    const data = iface.encodeFunctionData("transfer", [FRIEND, 2_500_000n]);
    expect(decodeTokenTransfer(data)).toEqual({ to: FRIEND.toLowerCase(), value: 2_500_000n });
  });

  it("ignores anything else", () => {
    expect(decodeTokenTransfer("0x")).toBeNull();
    expect(decodeTokenTransfer(null)).toBeNull();
    expect(decodeTokenTransfer("0x095ea7b3" + "0".repeat(128))).toBeNull(); // approve, not transfer
    expect(decodeTokenTransfer("0xa9059cbb" + "1".repeat(128))).toBeNull(); // address word not padded
  });
});

describe("token send plan", () => {
  const provider = (over: Partial<EvmChainProvider> = {}): EvmChainProvider => ({
    getBalance: async () => 10n ** 17n,
    getNonce: async () => 3,
    getFeeData: async () => ({ maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }),
    estimateGas: async () => 60_000n,
    broadcast: async () => "0x",
    getTokenBalance: async () => 50_000_000n,
    ...over,
  });

  it("sends the token to the contract with the recipient inside the data, and no ether", async () => {
    const plan = await planErc20Transfer(provider(), ME, USDC, FRIEND, 2_500_000n);
    expect(plan.to).toBe(getAddress(USDC.address.toLowerCase()));
    expect(plan.valueWei).toBe(0n);
    expect(plan.recipient).toBe(FRIEND);
    expect(plan.tokenAmount).toBe(2_500_000n);
    expect(decodeTokenTransfer(plan.data)).toEqual({ to: FRIEND.toLowerCase(), value: 2_500_000n });
    expect(plan.maxFeeWei).toBe(plan.gasLimit * 20_000_000_000n);
  });

  it("refuses when the token balance is too low", async () => {
    await expect(planErc20Transfer(provider({ getTokenBalance: async () => 1_000_000n }), ME, USDC, FRIEND, 2_500_000n)).rejects.toThrow(/not enough USDC/i);
  });

  it("refuses when there is no ether for the fee", async () => {
    await expect(planErc20Transfer(provider({ getBalance: async () => 0n }), ME, USDC, FRIEND, 2_500_000n)).rejects.toThrow(/Sepolia ETH/i);
  });

  it("signs a transaction whose data matches the plan", async () => {
    const key = "0x" + "11".repeat(32);
    const { Wallet, Transaction } = await import("ethers");
    const from = new Wallet(key).address;
    const plan = await planErc20Transfer(provider(), from, USDC, FRIEND, 1_000_000n);
    const { rawHex } = await signEvmTransfer(plan, key);
    const parsed = Transaction.from(rawHex);
    expect(parsed.to).toBe(getAddress(USDC.address.toLowerCase()));
    expect(parsed.value).toBe(0n);
    expect(decodeTokenTransfer(parsed.data)).toEqual({ to: FRIEND.toLowerCase(), value: 1_000_000n });
  });
});
