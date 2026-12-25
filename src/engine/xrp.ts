/**
 * engine/xrp.ts
 *
 * XRP Ledger TEST network (testnet) support: address derivation, payment planning and signing.
 * Only plain XRP payments are supported. Everything here is pure (no network), so it is tested
 * against published reference data.
 *
 *   Key path : BIP44  m/44'/144'/0'/0/0  (secp256k1, the path most XRP wallets use)
 *   Address  : classic "r..." address (account id = RIPEMD160(SHA256(public key)), Base58Check with the XRP alphabet)
 *   Amounts  : drops. 1 XRP = 1,000,000 drops.
 */

import { HDNodeWallet, SigningKey, getBytes, hexlify, ripemd160, sha256, sha512 } from "ethers";
import { invalid } from "./errors";
import type { XrpProvider } from "./types";

export const XRP_PATH = (index: number) => `m/44'/144'/0'/0/${index}`;
export const DROPS_PER_XRP = 1_000_000n;
const MAX_DROPS = 100_000_000_000_000_000n; // 100 billion XRP: the most that can ever exist
/// A fee above this (0.01 XRP) is almost certainly a mistake or an attack, so the send is blocked.
const MAX_FEE_DROPS = 10_000n;
const LEDGER_WINDOW = 20; // the payment expires if it is not in a ledger within about a minute
const ALPHABET = "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz";

// ---- Base58 (XRP alphabet) --------------------------------------------

function base58Encode(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = ALPHABET[0] + out;
  }
  return out;
}

function base58Decode(text: string): Uint8Array | null {
  let n = 0n;
  for (const ch of text) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  const hex = n === 0n ? "" : n.toString(16);
  const body = getBytes("0x" + (hex.length % 2 ? "0" + hex : hex));
  let zeros = 0;
  for (const ch of text) {
    if (ch !== ALPHABET[0]) break;
    zeros++;
  }
  const out = new Uint8Array(zeros + body.length);
  out.set(body, zeros);
  return out;
}

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const doubleSha = (b: Uint8Array) => getBytes(sha256(sha256(b)));

/** The 20-byte account id for a compressed public key. */
function accountIdOf(publicKey: Uint8Array): Uint8Array {
  return getBytes(ripemd160(sha256(publicKey)));
}

export function encodeXrpAddress(accountId: Uint8Array): string {
  const payload = concat(Uint8Array.of(0x00), accountId);
  return base58Encode(concat(payload, doubleSha(payload).slice(0, 4)));
}

/** The 20-byte account id inside a classic address, or null if the address is not valid. */
export function decodeXrpAddress(address: string): Uint8Array | null {
  if (typeof address !== "string" || !/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(address)) return null;
  const raw = base58Decode(address);
  if (!raw || raw.length !== 25 || raw[0] !== 0x00) return null;
  const payload = raw.slice(0, 21);
  const check = raw.slice(21);
  const want = doubleSha(payload).slice(0, 4);
  for (let i = 0; i < 4; i++) if (check[i] !== want[i]) return null;
  return payload.slice(1);
}

export function isXrpAddress(address: string): boolean {
  return decodeXrpAddress(address) !== null;
}

// ---- keys ---------------------------------------------------------------

export interface XrpKey {
  address: string;
  path: string;
  publicKey: string; // compressed, 0x-prefixed hex
  privateKey: string; // 0x-prefixed hex
}

export function deriveXrpKey(seed: Uint8Array, index = 0): XrpKey {
  const path = XRP_PATH(index);
  const node = HDNodeWallet.fromSeed(seed).derivePath(path);
  return { address: encodeXrpAddress(accountIdOf(getBytes(node.publicKey))), path, publicKey: node.publicKey, privateKey: node.privateKey };
}

// ---- amounts ------------------------------------------------------------

/** "1.5" -> 1500000n drops. Rejects junk, zero, more than 6 decimals and amounts that cannot exist. */
export function parseXrpToDrops(amount: string): bigint {
  const text = String(amount ?? "").trim();
  const m = /^(\d{1,11})(?:\.(\d{1,6}))?$/.exec(text);
  if (!m) throw invalid("Enter an XRP amount with at most 6 decimal places.");
  const drops = BigInt(m[1]) * DROPS_PER_XRP + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
  if (drops <= 0n) throw invalid("The amount must be more than zero.");
  if (drops > MAX_DROPS) throw invalid("That amount is larger than the total supply of XRP.");
  return drops;
}

export function formatDrops(drops: bigint): string {
  const whole = drops / DROPS_PER_XRP;
  const frac = (drops % DROPS_PER_XRP).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}.0`;
}

// ---- planning -----------------------------------------------------------

export interface XrpPaymentPlan {
  from: string;
  to: string;
  amountDrops: bigint;
  feeDrops: bigint;
  sequence: number;
  lastLedgerSequence: number;
  destinationTag?: number;
}

/** Checks everything that can be checked before signing. Nothing is signed or sent here. */
export async function planXrpPayment(
  provider: XrpProvider,
  from: string,
  to: string,
  amountDrops: bigint,
  destinationTag?: number
): Promise<XrpPaymentPlan> {
  if (!isXrpAddress(to)) throw invalid("That is not a valid XRP address. It starts with r.");
  if (destinationTag !== undefined && (!Number.isInteger(destinationTag) || destinationTag < 0 || destinationTag > 0xffffffff)) {
    throw invalid("The destination tag must be a whole number.");
  }
  const [sender, params, receiver] = await Promise.all([provider.getAccountInfo(from), provider.getNetworkParams(), provider.getAccountInfo(to)]);
  if (!sender) throw invalid("This XRP account is not active yet. Send it some test XRP from the XRP testnet faucet first.");
  if (params.feeDrops <= 0n || params.feeDrops > MAX_FEE_DROPS) {
    throw invalid("The network fee is unusually high or unavailable, so the send was blocked. Try again later.");
  }
  if (!receiver && amountDrops < params.reserveBaseDrops) {
    throw invalid(`That address is not active yet. The first payment to a new XRP address must be at least ${formatDrops(params.reserveBaseDrops)} XRP.`);
  }
  if (sender.balanceDrops < amountDrops + params.feeDrops + params.reserveBaseDrops) {
    throw invalid(`Not enough XRP. An XRP account must always keep ${formatDrops(params.reserveBaseDrops)} XRP as a reserve, on top of the amount and the fee.`);
  }
  return {
    from,
    to,
    amountDrops,
    feeDrops: params.feeDrops,
    sequence: sender.sequence,
    lastLedgerSequence: params.currentLedger + LEDGER_WINDOW,
    destinationTag,
  };
}

// ---- serialization and signing -------------------------------------------

const u16 = (n: number) => Uint8Array.of((n >> 8) & 0xff, n & 0xff);
const u32 = (n: number) => Uint8Array.of((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
const nativeAmount = (drops: bigint) => {
  const v = 0x4000000000000000n | drops; // positive, native XRP
  const out = new Uint8Array(8);
  for (let i = 7; i >= 0; i--) out[7 - i] = Number((v >> BigInt(i * 8)) & 0xffn);
  return out;
};
const blob = (b: Uint8Array) => {
  if (b.length > 192) throw invalid("Internal error: value too long.");
  return concat(Uint8Array.of(b.length), b);
};
const TF_FULLY_CANONICAL = 0x80000000;

/** The payment in XRP Ledger binary form. Fields must be in the ledger's fixed order. */
function serializePayment(plan: XrpPaymentPlan, publicKey: Uint8Array, signature?: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [
    Uint8Array.of(0x12), u16(0), // TransactionType = Payment
    Uint8Array.of(0x22), u32(TF_FULLY_CANONICAL), // Flags
    Uint8Array.of(0x24), u32(plan.sequence), // Sequence
  ];
  if (plan.destinationTag !== undefined) parts.push(Uint8Array.of(0x2e), u32(plan.destinationTag));
  parts.push(
    Uint8Array.of(0x20, 0x1b), u32(plan.lastLedgerSequence), // LastLedgerSequence
    Uint8Array.of(0x61), nativeAmount(plan.amountDrops), // Amount
    Uint8Array.of(0x68), nativeAmount(plan.feeDrops), // Fee
    Uint8Array.of(0x73), blob(publicKey) // SigningPubKey
  );
  if (signature) parts.push(Uint8Array.of(0x74), blob(signature)); // TxnSignature
  const from = decodeXrpAddress(plan.from);
  const to = decodeXrpAddress(plan.to);
  if (!from || !to) throw invalid("That is not a valid XRP address.");
  parts.push(Uint8Array.of(0x81), blob(from), Uint8Array.of(0x83), blob(to)); // Account, Destination
  return concat(...parts);
}

const sha512Half = (b: Uint8Array) => getBytes(sha512(b)).slice(0, 32);
const PREFIX_SIGN = Uint8Array.of(0x53, 0x54, 0x58, 0x00); // "STX\0"
const PREFIX_TX_ID = Uint8Array.of(0x54, 0x58, 0x4e, 0x00); // "TXN\0"

/** DER-encodes an ECDSA signature the way the XRP Ledger expects. */
function derSignature(r: Uint8Array, s: Uint8Array): Uint8Array {
  const int = (v: Uint8Array) => {
    let i = 0;
    while (i < v.length - 1 && v[i] === 0) i++;
    let body: Uint8Array = v.slice(i);
    if (body[0] & 0x80) body = concat(Uint8Array.of(0), body);
    return concat(Uint8Array.of(0x02, body.length), body);
  };
  const body = concat(int(r), int(s));
  return concat(Uint8Array.of(0x30, body.length), body);
}

const upperHex = (b: Uint8Array) => hexlify(b).slice(2).toUpperCase();

export function signXrpPayment(plan: XrpPaymentPlan, privateKey: string): { blobHex: string; hash: string } {
  const key = new SigningKey(privateKey);
  const publicKey = getBytes(key.compressedPublicKey);
  if (encodeXrpAddress(accountIdOf(publicKey)) !== plan.from) throw invalid("Signing key does not match the sending account.");

  const unsigned = serializePayment(plan, publicKey);
  const sig = key.sign(sha512Half(concat(PREFIX_SIGN, unsigned)));
  const der = derSignature(getBytes(sig.r), getBytes(sig.s));
  const signed = serializePayment(plan, publicKey, der);

  // Self-check: the signature must verify against the public key before it can leave this function.
  const digest = sha512Half(concat(PREFIX_SIGN, unsigned));
  const recovered = SigningKey.recoverPublicKey(digest, sig);
  if (getBytes(SigningKey.computePublicKey(recovered, true)).join() !== publicKey.join()) {
    throw invalid("The signed transaction failed its self-check and was discarded.");
  }
  return { blobHex: upperHex(signed), hash: upperHex(sha512Half(concat(PREFIX_TX_ID, signed))) };
}

/** Link to a transaction on the XRP testnet explorer. Null if the hash is not valid. */
export function xrpExplorerTxUrl(hash: string): string | null {
  return /^[0-9a-f]{64}$/i.test(hash) ? `https://testnet.xrpl.org/transactions/${hash.toUpperCase()}` : null;
}
