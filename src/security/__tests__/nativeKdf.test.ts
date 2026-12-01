import { pbkdf2 } from "@noble/hashes/pbkdf2";
import { sha256, sha512 } from "@noble/hashes/sha2";
import { verifyNativePbkdf2, getNativePbkdf2, setNativePbkdf2, type Pbkdf2Fn } from "../nativeKdf";
import { deriveRecoveryEntropy, deriveRecoveryEntropyAsync, generateTimeSets } from "../timeSets";

const reference: Pbkdf2Fn = async (pw, salt, c, dkLen, hash) =>
  pbkdf2(hash === "sha512" ? sha512 : sha256, pw, salt, { c, dkLen });

describe("verifyNativePbkdf2", () => {
  afterEach(() => setNativePbkdf2(null));

  it("accepts an implementation that matches the reference", async () => {
    const good: Pbkdf2Fn = async (...a) => new Uint8Array(await reference(...a));
    expect(await verifyNativePbkdf2(good, reference)).toBe(good);
  });

  it("rejects missing, throwing, wrong and wrong-type implementations", async () => {
    expect(await verifyNativePbkdf2(null, reference)).toBeNull();
    expect(await verifyNativePbkdf2(async () => { throw new Error("no native"); }, reference)).toBeNull();
    const wrong: Pbkdf2Fn = async (...a) => {
      const out = new Uint8Array(await reference(...a));
      out[0] ^= 1;
      return out;
    };
    expect(await verifyNativePbkdf2(wrong, reference)).toBeNull();
    const sha256Only: Pbkdf2Fn = async (pw, salt, c, dk) => pbkdf2(sha256, pw, salt, { c, dkLen: dk });
    expect(await verifyNativePbkdf2(sha256Only, reference)).toBeNull();
    expect(await verifyNativePbkdf2((async () => [1, 2, 3]) as unknown as Pbkdf2Fn, reference)).toBeNull();
  });
});

describe("deriveRecoveryEntropyAsync", () => {
  afterEach(() => setNativePbkdf2(null));

  it("matches the synchronous derivation without a native provider", async () => {
    const sets = generateTimeSets();
    const sync = deriveRecoveryEntropy(sets, "pw-12345678", 50);
    expect(Buffer.from(await deriveRecoveryEntropyAsync(sets, "pw-12345678", 50)).toString("hex")).toBe(Buffer.from(sync).toString("hex"));
  });

  it("uses the native provider when one is installed, with the same answer", async () => {
    const sets = generateTimeSets();
    let calls = 0;
    setNativePbkdf2(async (...a) => { calls++; return reference(...a); });
    const viaNative = await deriveRecoveryEntropyAsync(sets, "pw-12345678", 50);
    expect(calls).toBe(1);
    expect(getNativePbkdf2()).not.toBeNull();
    expect(Buffer.from(viaNative).toString("hex")).toBe(Buffer.from(deriveRecoveryEntropy(sets, "pw-12345678", 50)).toString("hex"));
  });
});
