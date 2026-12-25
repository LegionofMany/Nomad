/**
 * Test tokens the wallet knows about on Ethereum Sepolia. Only this fixed list is shown or sent.
 * That keeps unknown "airdrop" tokens out of the wallet and means the contract address a payment goes to
 * is always one we checked, never something typed in. Addresses were checked on Sepolia (symbol and decimals).
 */
import { invalid } from "./errors";

export interface EvmToken {
  symbol: string;
  name: string;
  address: string;
  decimals: number;
}

export const SEPOLIA_TOKENS: readonly EvmToken[] = [
  { symbol: "USDC", name: "USDC (Sepolia test)", address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", decimals: 6 },
  { symbol: "LINK", name: "Chainlink (Sepolia test)", address: "0x779877A7B0D9E8603169DdbD7836e478b4624789", decimals: 18 },
];

/** Finds a known token by its symbol (any letter case). The network coin is not a token. */
export function findSepoliaToken(symbol?: string): EvmToken | undefined {
  const s = (symbol ?? "").trim().toUpperCase();
  return SEPOLIA_TOKENS.find((t) => t.symbol.toUpperCase() === s);
}

export function findSepoliaTokenByAddress(address?: string | null): EvmToken | undefined {
  const a = (address ?? "").trim().toLowerCase();
  return a ? SEPOLIA_TOKENS.find((t) => t.address.toLowerCase() === a) : undefined;
}

/** Exact conversion of a typed amount ("12.5") into the token's smallest unit. Never rounds. */
export function parseTokenAmount(amount: string, decimals: number): bigint {
  const text = (amount ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(text)) throw invalid("Enter a valid amount.");
  const [whole, frac = ""] = text.split(".");
  if (frac.length > decimals) throw invalid(`This token allows at most ${decimals} decimal places.`);
  const units = BigInt(whole + frac.padEnd(decimals, "0"));
  if (units <= 0n) throw invalid("The amount must be more than zero.");
  return units;
}

/** Smallest-unit amount to a plain decimal string, without trailing zeros ("1.5", "0.000001", "10.0"). */
export function formatTokenAmount(units: bigint, decimals: number): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const frac = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}.${frac || "0"}`;
}

/** Reads a plain ERC-20 `transfer(address,uint256)` call out of a transaction's input data. */
export function decodeTokenTransfer(input?: string | null): { to: string; value: bigint } | null {
  if (typeof input !== "string") return null;
  const hex = input.toLowerCase();
  if (!/^0xa9059cbb[0-9a-f]{128}$/.test(hex)) return null;
  const word1 = hex.slice(10, 74);
  const word2 = hex.slice(74, 138);
  if (!/^0{24}/.test(word1)) return null;
  return { to: `0x${word1.slice(24)}`, value: BigInt(`0x${word2}`) };
}
