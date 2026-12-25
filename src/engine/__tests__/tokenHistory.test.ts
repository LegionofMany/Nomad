import { Interface } from "ethers";
import { buildEvmHistory } from "../blockscoutHistory";
import { findSepoliaToken } from "../tokens";

const ME = "0x569e610D4b6a98E73ccF5382F42619A765Ea52F8";
const FRIEND = "0x000000000000000000000000000000000000dEaD";
const USDC = findSepoliaToken("USDC")!;
const NOW = "2026-12-25T10:00:00.000Z";
const hash = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const iface = new Interface(["function transfer(address to, uint256 value) returns (bool)"]);

describe("token history", () => {
  it("shows a token payment sent by this wallet as a token row, not as 0 ETH", () => {
    const tx = {
      hash: hash(1),
      from: { hash: ME },
      to: { hash: USDC.address },
      value: "0",
      status: null,
      result: "pending",
      timestamp: null,
      raw_input: iface.encodeFunctionData("transfer", [FRIEND, 2_500_000n]),
    };
    const [row] = buildEvmHistory([[tx]], ME, NOW);
    expect(row.assetSymbol).toBe("USDC");
    expect(row.amount).toBe("2.5");
    expect(row.direction).toBe("sent");
    expect(row.status).toBe("pending");
    expect(row.counterparty?.toLowerCase()).toBe(FRIEND.toLowerCase());
    expect(row.feeAmount).toBeUndefined(); // the fee is in ETH, not in the token
  });

  it("shows received tokens from the token-transfers list", () => {
    const transfer = {
      transaction_hash: hash(2),
      log_index: 4,
      from: { hash: FRIEND },
      to: { hash: ME },
      total: { value: "1000000" },
      token: { address_hash: USDC.address },
      timestamp: "2026-12-25T09:00:00Z",
    };
    const rows = buildEvmHistory([[]], ME, NOW, [transfer]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ assetSymbol: "USDC", amount: "1.0", direction: "received", status: "confirmed" });
  });

  it("does not list the same sent token payment twice", () => {
    const tx = {
      hash: hash(3),
      from: { hash: ME },
      to: { hash: USDC.address },
      value: "0",
      status: "ok",
      result: "success",
      timestamp: "2026-12-25T08:00:00Z",
      raw_input: iface.encodeFunctionData("transfer", [FRIEND, 1_000_000n]),
    };
    const transfer = {
      transaction_hash: hash(3),
      log_index: 0,
      from: { hash: ME },
      to: { hash: FRIEND },
      total: { value: "1000000" },
      token: { address_hash: USDC.address },
      timestamp: "2026-12-25T08:00:00Z",
    };
    expect(buildEvmHistory([[tx]], ME, NOW, [transfer])).toHaveLength(1);
  });

  it("ignores tokens that are not on the list", () => {
    const transfer = {
      transaction_hash: hash(4),
      from: { hash: FRIEND },
      to: { hash: ME },
      total: { value: "999999999" },
      token: { address_hash: "0x0000000000000000000000000000000000000001" },
    };
    expect(buildEvmHistory([[]], ME, NOW, [transfer])).toEqual([]);
  });
});
