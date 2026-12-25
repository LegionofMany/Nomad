/**
 * Small, pure helpers that make sending safer. No network, no storage: easy to test.
 */

export type RecentRecipient = { address: string; lastUsed: string };

const MAX_RECENT = 8;
const MAX_ADDRESS_LENGTH = 100;

/** Bech32 addresses are not case sensitive, so compare them in lower case. Other kinds are kept as typed. */
export function normalizeAddress(value: string): string {
  const v = value.trim();
  return /^(bc1|tb1|bcrt1)/i.test(v) ? v.toLowerCase() : v;
}

/** True when the recipient is one of the wallet's own addresses. */
export function isOwnAddress(recipient: string, ownAddresses: string[]): boolean {
  const target = normalizeAddress(recipient);
  if (!target) return false;
  return ownAddresses.some((own) => !!own && normalizeAddress(own) === target);
}

/** Puts the address at the top, removes a repeated entry, and keeps only the newest few. */
export function addRecentRecipient(list: RecentRecipient[], address: string, nowIso: string, max: number = MAX_RECENT): RecentRecipient[] {
  const clean = normalizeAddress(address);
  if (!clean || clean.length > MAX_ADDRESS_LENGTH) return list.slice(0, max);
  const rest = list.filter((r) => normalizeAddress(r.address) !== clean);
  return [{ address: clean, lastUsed: nowIso }, ...rest].slice(0, max);
}

/** Reads the stored list defensively. Anything unexpected gives an empty or shorter list, never a crash. */
export function parseRecentRecipients(stored: string | null | undefined): RecentRecipient[] {
  if (!stored) return [];
  let data: unknown;
  try {
    data = JSON.parse(stored);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: RecentRecipient[] = [];
  const seen = new Set<string>();
  for (const item of data) {
    const r = item as RecentRecipient;
    if (!r || typeof r.address !== "string" || typeof r.lastUsed !== "string") continue;
    const address = normalizeAddress(r.address);
    if (!address || address.length > MAX_ADDRESS_LENGTH || /\s/.test(address) || seen.has(address)) continue;
    if (Number.isNaN(Date.parse(r.lastUsed))) continue;
    seen.add(address);
    out.push({ address, lastUsed: r.lastUsed });
    if (out.length >= MAX_RECENT) break;
  }
  return out;
}

export type AddressKind = "bitcoin-mainnet" | "bitcoin-test" | "ethereum" | "xrp" | "tron" | "unknown";

/**
 * Tells what kind of address was typed. Note: testnet3, testnet4 and signet all share the same "tb1..."
 * form, so a test address cannot be matched to one particular test network from the address alone.
 */
export function classifyAddress(value: string): AddressKind {
  const v = value.trim();
  if (/^0x[0-9a-f]{40}$/i.test(v)) return "ethereum";
  // XRP addresses start with r and use their own alphabet (no 0, O, I or l). The wallet checks the checksum when you review.
  if (/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(v)) return "xrp";
  // Tron addresses start with T and are 34 characters. The wallet checks the checksum when you review.
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(v)) return "tron";
  if (/^bc1[ac-hj-np-z02-9]{11,71}$/i.test(v) || /^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(v)) return "bitcoin-mainnet";
  if (/^(tb1|bcrt1)[ac-hj-np-z02-9]{11,71}$/i.test(v) || /^[mn2][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(v)) return "bitcoin-test";
  return "unknown";
}

/** A plain-words warning for the Send screen when the address belongs to the wrong kind of network. */
export function wrongNetworkWarning(value: string, expected: "bitcoin-mainnet" | "bitcoin-test" | "ethereum" | "xrp" | "tron"): string | null {
  const kind = classifyAddress(value);
  if (kind === "unknown" || kind === expected) return null;
  if (expected === "tron") return "This is not a Tron address. Tron test coins can only be sent to an address that starts with T.";
  if (kind === "tron") return "This is a Tron address, so it cannot receive this coin. Switch the network to Tron to pay it.";
  if (expected === "xrp") return "This is not an XRP address. XRP test coins can only be sent to an address that starts with r.";
  if (kind === "xrp") return "This is an XRP address, so it cannot receive this coin. Switch the network to XRP to pay it.";
  if (expected === "ethereum") return "This is a Bitcoin address. Sepolia test ether can only be sent to an Ethereum address that starts with 0x.";
  if (kind === "bitcoin-mainnet") return "This is a real Bitcoin (mainnet) address. This build only sends test coins, which cannot go to a real address.";
  if (kind === "ethereum") return "This is an Ethereum address, not a Bitcoin address. Bitcoin test coins cannot be sent to it.";
  return "This is a test-network address, but the selected network is real Bitcoin.";
}

/** Short form for lists: the start and end of an address. */
export function shortenAddress(address: string): string {
  return address.length > 22 ? `${address.slice(0, 12)}…${address.slice(-8)}` : address;
}
