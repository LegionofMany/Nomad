/**
 * BIP32 key derivation and secp256k1 signing for Bitcoin.
 *
 * Replaces the old `bip32` + `tiny-secp256k1` packages (which pulled in the flagged `elliptic` library)
 * with the audited @scure/bip32 and @noble/curves packages the rest of the wallet already uses.
 * It exposes the same small node shape bitcoinjs-lib's Psbt expects: publicKey, privateKey, derivePath, sign.
 */
import { HDKey } from "@scure/bip32";
import { secp256k1 } from "@noble/curves/secp256k1";

export interface Bip32Node {
  publicKey: Buffer;
  privateKey?: Buffer;
  derivePath(path: string): Bip32Node;
  sign(hash: Buffer, lowR?: boolean): Buffer;
}

function wrap(key: HDKey): Bip32Node {
  if (!key.publicKey) throw new Error("Failed to derive a public key");
  const priv = key.privateKey;
  return {
    publicKey: Buffer.from(key.publicKey),
    privateKey: priv ? Buffer.from(priv) : undefined,
    derivePath: (path: string) => wrap(key.derive(path)),
    sign(hash: Buffer, lowR = false): Buffer {
      if (!priv) throw new Error("This key cannot sign (no private key).");
      if (hash.length !== 32) throw new Error("Bitcoin signatures need a 32-byte hash.");
      // Deterministic (RFC 6979) with low-S, exactly like the previous implementation.
      if (!lowR) return Buffer.from(secp256k1.sign(hash, priv, { lowS: true }).toCompactRawBytes());
      // Optional "low R" (shorter signature): retry with extra entropy until the first R byte is below 0x80.
      for (let counter = 0; counter < 256; counter++) {
        const extra = Buffer.alloc(32);
        if (counter > 0) extra.writeUInt32LE(counter, 0);
        const sig = secp256k1.sign(hash, priv, { lowS: true, extraEntropy: counter === 0 ? undefined : extra }).toCompactRawBytes();
        if (sig[0] < 0x80) return Buffer.from(sig);
      }
      throw new Error("Could not produce a low-R signature.");
    },
  };
}

export function bip32FromSeed(seed: Uint8Array): Bip32Node {
  return wrap(HDKey.fromMasterSeed(seed));
}
