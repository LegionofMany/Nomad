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

/** Short form for lists: the start and end of an address. */
export function shortenAddress(address: string): string {
  return address.length > 22 ? `${address.slice(0, 12)}…${address.slice(-8)}` : address;
}
