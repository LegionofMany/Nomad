import { addRecentRecipient, isOwnAddress, normalizeAddress, parseRecentRecipients, shortenAddress } from "../sendSafety";

const A = "tb1qaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B = "tb1qbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const NOW = "2026-12-12T10:00:00.000Z";

describe("own address check", () => {
  it("catches your own address however it is typed", () => {
    expect(isOwnAddress(A, [A])).toBe(true);
    expect(isOwnAddress(`  ${A.toUpperCase()}  `, [A])).toBe(true);
  });

  it("lets other addresses through and ignores empty input", () => {
    expect(isOwnAddress(B, [A])).toBe(false);
    expect(isOwnAddress("", [A])).toBe(false);
    expect(isOwnAddress(A, [])).toBe(false);
    expect(isOwnAddress(A, [""])).toBe(false);
  });

  it("keeps case for non-bech32 addresses, which are case sensitive", () => {
    expect(normalizeAddress("  mAbC123 ")).toBe("mAbC123");
    expect(isOwnAddress("mabc123", ["mAbC123"])).toBe(false);
  });
});

describe("recent recipients", () => {
  it("puts the newest first and removes repeats", () => {
    let list = addRecentRecipient([], A, "2026-01-01T00:00:00.000Z");
    list = addRecentRecipient(list, B, "2026-01-02T00:00:00.000Z");
    list = addRecentRecipient(list, A.toUpperCase(), NOW);
    expect(list.map((r) => r.address)).toEqual([A, B]);
    expect(list[0].lastUsed).toBe(NOW);
  });

  it("keeps only the newest eight", () => {
    let list: ReturnType<typeof addRecentRecipient> = [];
    for (let i = 0; i < 12; i++) list = addRecentRecipient(list, `tb1q${String(i).padStart(30, "0")}`, NOW);
    expect(list).toHaveLength(8);
    expect(list[0].address.endsWith("11")).toBe(true);
  });

  it("refuses empty or absurdly long addresses", () => {
    expect(addRecentRecipient([], "  ", NOW)).toEqual([]);
    expect(addRecentRecipient([], "x".repeat(500), NOW)).toEqual([]);
  });

  it("reads stored data defensively", () => {
    expect(parseRecentRecipients(null)).toEqual([]);
    expect(parseRecentRecipients("not json")).toEqual([]);
    expect(parseRecentRecipients('{"a":1}')).toEqual([]);
    const stored = JSON.stringify([
      { address: A, lastUsed: NOW },
      { address: A.toUpperCase(), lastUsed: NOW },
      { address: "has space", lastUsed: NOW },
      { address: B, lastUsed: "yesterday" },
      { address: 5, lastUsed: NOW },
      null,
    ]);
    expect(parseRecentRecipients(stored)).toEqual([{ address: A, lastUsed: NOW }]);
  });

  it("shortens long addresses for lists", () => {
    expect(shortenAddress(A)).toBe("tb1qaaaaaaaa…aaaaaaaa");
    expect(shortenAddress("short")).toBe("short");
  });
});
