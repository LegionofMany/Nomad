import type { NomadTransactionHistoryItem as Item } from "../../../mobile/nomad/adapters/walletAdapter";
import { CSV_HEADER, activityTitle, amountSign, countSlowPending, historyToCsv, trackPending } from "../historyTools";

const base: Item = { id: "a", assetSymbol: "tBTC", amount: "0.001", direction: "received", status: "confirmed", timestamp: "2026-12-01T10:00:00.000Z" };

describe("activity wording", () => {
  it("names each kind of row", () => {
    expect(activityTitle({ direction: "received", status: "confirmed" })).toBe("Received");
    expect(activityTitle({ direction: "received", status: "pending" })).toBe("Receiving");
    expect(activityTitle({ direction: "sent", status: "confirmed" })).toBe("Sent");
    expect(activityTitle({ direction: "sent", status: "pending" })).toBe("Sending");
    expect(activityTitle({ direction: "fee", status: "confirmed" })).toBe("Moved within wallet");
    expect(activityTitle({ direction: "sent", status: "failed" })).toBe("Failed");
    expect(activityTitle({ direction: "swap", status: "confirmed" })).toBe("Transaction");
  });

  it("uses plus for money in and minus for money out", () => {
    expect(amountSign("received")).toBe("+");
    expect(amountSign("sent")).toBe("−");
    expect(amountSign("fee")).toBe("−");
    expect(amountSign("swap")).toBe("");
  });
});

describe("CSV export", () => {
  it("writes a header and one row per transaction", () => {
    const csv = historyToCsv([{ ...base, counterparty: "tb1qabc", txHash: "f".repeat(64), feeAmount: "0.00001" }]);
    const [header, row] = csv.split("\n");
    expect(header).toBe(CSV_HEADER);
    expect(row).toBe(`2026-12-01T10:00:00.000Z,Bitcoin test network,received,confirmed,0.001,tBTC,0.00001,tb1qabc,${"f".repeat(64)}`);
  });

  it("labels Sepolia rows and leaves missing fields empty", () => {
    const csv = historyToCsv([{ ...base, chainId: "evm-sepolia", assetSymbol: "SepoliaETH" }]);
    expect(csv.split("\n")[1]).toBe("2026-12-01T10:00:00.000Z,Ethereum Sepolia,received,confirmed,0.001,SepoliaETH,,,");
  });

  it("defuses spreadsheet formulas and quotes awkward text", () => {
    const csv = historyToCsv([{ ...base, counterparty: '=HYPERLINK("http://x")' }, { ...base, counterparty: "a,b" }]);
    const rows = csv.split("\n");
    expect(rows[1]).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(rows[2]).toContain('"a,b"');
  });

  it("gives only the header for an empty list", () => {
    expect(historyToCsv([])).toBe(CSV_HEADER);
  });
});

describe("pending too long", () => {
  const HOUR = 60 * 60 * 1000;
  const pending = (id: string): Item => ({ ...base, id, txHash: id, status: "pending" });

  it("remembers the first time a pending transaction was seen", () => {
    const first = trackPending(new Map(), [pending("x")], 1000);
    const later = trackPending(first, [pending("x")], 9999);
    expect(later.get("x")).toBe(1000);
  });

  it("forgets transactions that are no longer pending", () => {
    const first = trackPending(new Map(), [pending("x"), pending("y")], 1000);
    const later = trackPending(first, [{ ...pending("x"), status: "confirmed" }, pending("y")], 2000);
    expect([...later.keys()]).toEqual(["y"]);
  });

  it("counts only transactions pending for an hour or more", () => {
    const seen = new Map([["old", 0], ["new", 59 * 60 * 1000]]);
    expect(countSlowPending(seen, HOUR)).toBe(1);
    expect(countSlowPending(seen, HOUR + 10 * 60 * 1000)).toBe(1);
    expect(countSlowPending(seen, 2 * HOUR)).toBe(2);
    expect(countSlowPending(new Map(), HOUR)).toBe(0);
  });
});

import { detectIncoming, incomingMessage } from "../historyTools";

describe("incoming payments", () => {
  const mk = (id: string, direction: "sent" | "received", status: "pending" | "confirmed" | "failed" = "confirmed") =>
    ({ id, assetSymbol: "tBTC", amount: "0.00100000", direction, status, timestamp: "2026-01-01T00:00:00Z" }) as never;

  it("records the first look without announcing anything", () => {
    const r = detectIncoming(null, [mk("a", "received")]);
    expect(r.fresh).toEqual([]);
    expect([...r.next]).toEqual(["a"]);
  });

  it("announces only new received payments", () => {
    const first = detectIncoming(null, [mk("a", "received")]);
    const second = detectIncoming(first.next, [mk("a", "received"), mk("b", "received", "pending"), mk("c", "sent"), mk("d", "received", "failed")]);
    expect(second.fresh.map((i: { id: string }) => i.id)).toEqual(["b"]);
    expect(incomingMessage(second.fresh)).toBe("Received 0.00100000 tBTC (waiting for confirmation)");
  });

  it("does not announce the same payment twice", () => {
    const first = detectIncoming(null, []);
    const second = detectIncoming(first.next, [mk("b", "received")]);
    const third = detectIncoming(second.next, [mk("b", "received", "confirmed")]);
    expect(third.fresh).toEqual([]);
  });

  it("summarises several payments", () => {
    expect(incomingMessage([mk("x", "received"), mk("y", "received")])).toBe("2 new payments received");
    expect(incomingMessage([])).toBe("");
  });
});
