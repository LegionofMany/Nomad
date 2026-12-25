/**
 * engine/tron.ts
 *
 * Tron TEST network (Nile) support: address derivation, payment planning and signing.
 * Only plain TRX transfers are supported. Everything here is pure (no network).
 *
 *   Key path : BIP44  m/44'/195'/0'/0/0  (secp256k1)
 *   Address  : "T..." = Base58Check( 0x41 + last 20 bytes of Keccak256(public key) )
 *   Amounts  : sun. 1 TRX = 1,000,000 sun.
 *
 * The payment is built and signed here, on the phone, and never taken from a server's ready-made
 * transaction, so a server cannot quietly change who gets the money.
 */

import { HDNodeWallet, SigningKey, getBytes, hexlify, keccak256, sha256 } from "ethers";
import { BITCOIN_ALPHABET, base58Decode, base58Encode } from "./base58";
import { invalid } from "./errors";
import type { TronProvider } from "./types";

export const TRON_PATH = (index: number) => `m/44'/195'/0'/0/${index}`;
export const SUN_PER_TRX = 1_000_000n;
const MAX_SUN = 100_000_000_000_000_000n;
/** A plain TRX transfer uses about 270 bandwidth. Without free bandwidth the network burns up to about 0.27 TRX. */
export const TRON_FEE_ALLOWANCE_SUN = 400_000n;
/** Sending to an address that has never been used also creates the account, which costs 1 TRX. */
export const TRON_NEW_ACCOUNT_SUN = 1_000_000n;
const EXPIRY_MS = 5 * 60_000;
const TRANSFER_TYPE_URL = "type.googleapis.com/protocol.TransferContract";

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

// ---- addresses ------------------------------------------------------------

export function encodeTronAddress(address20: Uint8Array): string {
  const payload = concat(Uint8Array.of(0x41), address20);
  return base58Encode(concat(payload, doubleSha(payload).slice(0, 4)), BITCOIN_ALPHABET);
}

/** The 21-byte address (0x41 + 20 bytes) behind a "T..." address, or null if it is not valid. */
export function decodeTronAddress(address: string): Uint8Array | null {
  if (typeof address !== "string" || !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) return null;
  const raw = base58Decode(address, BITCOIN_ALPHABET);
  if (!raw || raw.length !== 25 || raw[0] !== 0x41) return null;
  const payload = raw.slice(0, 21);
  const want = doubleSha(payload).slice(0, 4);
  for (let i = 0; i < 4; i++) if (raw[21 + i] !== want[i]) return null;
  return payload;
}

export const isTronAddress = (address: string): boolean => decodeTronAddress(address) !== null;

/** A 41-prefixed hex address (as the Tron servers write it) in "T..." form. Null if it is not 21 bytes. */
export function tronHexToAddress(hex: string): string | null {
  if (typeof hex !== "string" || !/^41[0-9a-fA-F]{40}$/.test(hex)) return null;
  return encodeTronAddress(getBytes("0x" + hex.slice(2)));
}

export interface TronKey {
  address: string;
  path: string;
  privateKey: string;
}

function addressOfPublicKey(uncompressedHex: string): string {
  const pub = getBytes(uncompressedHex).slice(1); // drop the 0x04 marker
  return encodeTronAddress(getBytes(keccak256(pub)).slice(12));
}

export function deriveTronKey(seed: Uint8Array, index = 0): TronKey {
  const path = TRON_PATH(index);
  const node = HDNodeWallet.fromSeed(seed).derivePath(path);
  return { address: addressOfPublicKey(SigningKey.computePublicKey(node.publicKey, false)), path, privateKey: node.privateKey };
}

// ---- amounts ----------------------------------------------------------------

export function parseTrxToSun(amount: string): bigint {
  const m = /^(\d{1,11})(?:\.(\d{1,6}))?$/.exec(String(amount ?? "").trim());
  if (!m) throw invalid("Enter a TRX amount with at most 6 decimal places.");
  const sun = BigInt(m[1]) * SUN_PER_TRX + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
  if (sun <= 0n) throw invalid("The amount must be more than zero.");
  if (sun > MAX_SUN) throw invalid("That amount is too large.");
  return sun;
}

export function formatSun(sun: bigint): string {
  const frac = (sun % SUN_PER_TRX).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${sun / SUN_PER_TRX}.${frac}` : `${sun / SUN_PER_TRX}.0`;
}

// ---- planning ---------------------------------------------------------------

export interface TronPaymentPlan {
  from: string;
  to: string;
  amountSun: bigint;
  /** Largest network fee this payment can cost (it is often free). */
  maxFeeSun: bigint;
  /** The recent block this payment is tied to, so it cannot be replayed on another chain. */
  refBlockNumber: number;
  refBlockId: string; // 64 hex characters
  timestamp: number; // ms
  expiration: number; // ms
}

export async function planTronPayment(provider: TronProvider, from: string, to: string, amountSun: bigint): Promise<TronPaymentPlan> {
  if (!isTronAddress(to)) throw invalid("That is not a valid Tron address. It starts with T.");
  if (to === from) throw invalid("That is your own wallet address.");
  const [sender, receiver, block] = await Promise.all([provider.getAccount(from), provider.getAccount(to), provider.getBlockRef()]);
  if (!sender) throw invalid("This Tron account is not active yet. Send it some test TRX from the Nile faucet first.");
  const maxFeeSun = TRON_FEE_ALLOWANCE_SUN + (receiver ? 0n : TRON_NEW_ACCOUNT_SUN);
  if (sender.balanceSun < amountSun + maxFeeSun) {
    throw invalid(
      receiver
        ? `Not enough TRX for the amount and the network fee (up to ${formatSun(maxFeeSun)} TRX).`
        : `Not enough TRX. This address has never been used, so the payment also pays about ${formatSun(TRON_NEW_ACCOUNT_SUN)} TRX to create it, plus the network fee.`
    );
  }
  if (!/^[0-9a-f]{64}$/i.test(block.blockId) || !Number.isSafeInteger(block.number) || block.number < 0 || !Number.isSafeInteger(block.timestamp)) {
    throw invalid("The Tron network did not return a valid block. Try again.");
  }
  return { from, to, amountSun, maxFeeSun, refBlockNumber: block.number, refBlockId: block.blockId.toLowerCase(), timestamp: block.timestamp, expiration: block.timestamp + EXPIRY_MS };
}

// ---- serialization (protocol buffers) ----------------------------------------

function varint(value: bigint): Uint8Array {
  const out: number[] = [];
  let v = value;
  while (v >= 0x80n) {
    out.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }
  out.push(Number(v));
  return Uint8Array.from(out);
}
const key = (field: number, wire: number) => varint(BigInt((field << 3) | wire));
const lengthDelimited = (field: number, data: Uint8Array) => concat(key(field, 2), varint(BigInt(data.length)), data);
const varintField = (field: number, value: bigint) => concat(key(field, 0), varint(value));
const text = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** The "raw data" of the payment, which is what gets hashed and signed. */
export function serializeTronRaw(plan: TronPaymentPlan): Uint8Array {
  const owner = decodeTronAddress(plan.from);
  const to = decodeTronAddress(plan.to);
  if (!owner || !to) throw invalid("That is not a valid Tron address.");
  const blockNumber = BigInt(plan.refBlockNumber);
  const refBlockBytes = Uint8Array.of(Number((blockNumber >> 8n) & 0xffn), Number(blockNumber & 0xffn));
  const refBlockHash = getBytes("0x" + plan.refBlockId).slice(8, 16);

  const transfer = concat(lengthDelimited(1, owner), lengthDelimited(2, to), varintField(3, plan.amountSun));
  const any = concat(lengthDelimited(1, text(TRANSFER_TYPE_URL)), lengthDelimited(2, transfer));
  const contract = concat(varintField(1, 1n), lengthDelimited(2, any)); // type 1 = TransferContract
  return concat(
    lengthDelimited(1, refBlockBytes),
    lengthDelimited(4, refBlockHash),
    varintField(8, BigInt(plan.expiration)),
    lengthDelimited(11, contract),
    varintField(14, BigInt(plan.timestamp))
  );
}

const lowerHex = (b: Uint8Array) => hexlify(b).slice(2);

export function signTronPayment(plan: TronPaymentPlan, privateKey: string): { signedHex: string; txId: string } {
  const signer = new SigningKey(privateKey);
  if (addressOfPublicKey(signer.publicKey) !== plan.from) throw invalid("Signing key does not match the sending account.");

  const raw = serializeTronRaw(plan);
  const digest = getBytes(sha256(raw));
  const sig = signer.sign(digest);
  const signature = concat(getBytes(sig.r), getBytes(sig.s), Uint8Array.of(27 + sig.yParity)); // 27 or 28, as the official Tron library writes it

  // Self-check: the signature must recover to this wallet's own key before it can leave this function.
  const recovered = SigningKey.recoverPublicKey(digest, sig);
  if (addressOfPublicKey(SigningKey.computePublicKey(recovered, false)) !== plan.from) {
    throw invalid("The signed transaction failed its self-check and was discarded.");
  }
  const signed = concat(lengthDelimited(1, raw), lengthDelimited(2, signature));
  return { signedHex: lowerHex(signed), txId: lowerHex(digest) };
}

/** Link to a transaction on the Nile explorer. Null if the id is not valid. */
export function tronExplorerTxUrl(txId: string): string | null {
  return /^[0-9a-f]{64}$/i.test(txId) ? `https://nile.tronscan.org/#/transaction/${txId.toLowerCase()}` : null;
}
