/**
 * Asks Reqrium whether it has reports on an address. Read-only, no keys, no account.
 *
 * Privacy: the address you check is sent to Reqrium. It is public chain data, but Reqrium can see that
 * this phone's network asked about it. Only EVM addresses are checked.
 * Safety: "unknown" and "no_reports" never mean safe. Any failure returns null so a send is never blocked
 * or approved by this check alone; it only adds a warning.
 */
export type ReqriumAddressRisk = {
  status: "flagged" | "caution" | "no_reports" | "unknown";
  blacklisted: boolean;
  flagsCount: number;
  note: string;
};

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

const EVM = /^0x[0-9a-fA-F]{40}$/;
const STATUSES = new Set(["flagged", "caution", "no_reports", "unknown"]);

export async function fetchReqriumAddressRisk(
  baseUrl: string | undefined,
  address: string,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
  timeoutMs = 6000,
): Promise<ReqriumAddressRisk | null> {
  if (!baseUrl || !EVM.test(address)) return null;
  let origin: URL;
  try {
    origin = new URL(baseUrl);
  } catch {
    return null;
  }
  if (origin.protocol !== "https:" && origin.hostname !== "localhost") return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${origin.origin}/api/risk/address?address=${encodeURIComponent(address)}`;
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) return null;
    const body = (await res.json()) as Record<string, unknown>;
    if (!body || typeof body.status !== "string" || !STATUSES.has(body.status)) return null;
    if (typeof body.address !== "string" || body.address.toLowerCase() !== address.toLowerCase()) return null;
    return {
      status: body.status as ReqriumAddressRisk["status"],
      blacklisted: body.blacklisted === true,
      flagsCount: Number.isFinite(body.flagsCount) ? Math.max(0, Math.floor(body.flagsCount as number)) : 0,
      note: typeof body.note === "string" ? body.note.slice(0, 300) : "",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
