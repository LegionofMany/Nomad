/**
 * engine/base58.ts
 *
 * Base58 text encoding with a chosen alphabet. Bitcoin-style addresses and the XRP Ledger use
 * the same method with different alphabets. Pure and shared, so it is tested once.
 */

import { getBytes } from "ethers";

export const BITCOIN_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export const XRP_ALPHABET = "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz";

export function base58Encode(bytes: Uint8Array, alphabet: string): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = alphabet[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = alphabet[0] + out;
  }
  return out;
}

/** Returns null if the text contains a character that is not in the alphabet. */
export function base58Decode(text: string, alphabet: string): Uint8Array | null {
  let n = 0n;
  for (const ch of text) {
    const i = alphabet.indexOf(ch);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  const hex = n === 0n ? "" : n.toString(16);
  const body = getBytes("0x" + (hex.length % 2 ? "0" + hex : hex));
  let zeros = 0;
  for (const ch of text) {
    if (ch !== alphabet[0]) break;
    zeros++;
  }
  const out = new Uint8Array(zeros + body.length);
  out.set(body, zeros);
  return out;
}
