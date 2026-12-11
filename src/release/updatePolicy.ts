/**
 * "Is this build too old?" notice.
 *
 * The app can read a tiny public file (for example app-version.json on our website) that says the
 * oldest supported version and the newest version. Design rules:
 *  - It only ever shows a NOTICE. It never blocks the wallet. A non-custodial wallet must keep
 *    working for its owner even if our website is down, wrong or gone.
 *  - Any problem (no network, bad file, not https) means "say nothing".
 *  - The file is untrusted: versions are strictly checked, the message is cut to plain short text,
 *    and only https links are accepted.
 */
export type UpdatePolicy = {
  minimumVersion?: string;
  latestVersion?: string;
  message?: string;
  updateUrl?: string;
};

export type UpdateDecision = {
  level: 'none' | 'recommended' | 'required';
  message: string;
  updateUrl?: string;
};

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string> }
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

const VERSION = /^\d+(\.\d+){0,3}$/;
const MAX_MESSAGE = 300;

export function isValidVersion(value: unknown): value is string {
  return typeof value === 'string' && VERSION.test(value.trim());
}

/** Negative if a < b, 0 if equal, positive if a > b. Missing parts count as 0 (1.2 equals 1.2.0). */
export function compareVersions(a: string, b: string): number {
  const pa = a.trim().split('.').map(Number);
  const pb = b.trim().split('.').map(Number);
  const length = Math.max(pa.length, pb.length);
  for (let i = 0; i < length; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** Returns a clean policy, or null if the file is not usable. */
export function parseUpdatePolicy(input: unknown): UpdatePolicy | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const policy: UpdatePolicy = {};

  for (const key of ['minimumVersion', 'latestVersion'] as const) {
    const value = raw[key];
    if (value === undefined || value === '') continue;
    if (!isValidVersion(value)) return null;
    policy[key] = value.trim();
  }
  if (typeof raw.message === 'string') {
    const message = raw.message.replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE);
    if (message) policy.message = message;
  }
  if (typeof raw.updateUrl === 'string' && /^https:\/\/[^\s]+$/.test(raw.updateUrl.trim())) {
    policy.updateUrl = raw.updateUrl.trim();
  }
  return policy;
}

export function decideUpdate(installedVersion: string, policy: UpdatePolicy | null): UpdateDecision {
  const none: UpdateDecision = { level: 'none', message: '' };
  if (!policy || !isValidVersion(installedVersion)) return none;

  if (policy.minimumVersion && compareVersions(installedVersion, policy.minimumVersion) < 0) {
    return {
      level: 'required',
      message: policy.message || `This version of Nomad (${installedVersion}) is no longer supported. Please update soon.`,
      updateUrl: policy.updateUrl,
    };
  }
  if (policy.latestVersion && compareVersions(installedVersion, policy.latestVersion) < 0) {
    return {
      level: 'recommended',
      message: policy.message || `A newer version of Nomad (${policy.latestVersion}) is available.`,
      updateUrl: policy.updateUrl,
    };
  }
  return none;
}

/** Fetches and parses the policy. Any failure returns null. */
export async function fetchUpdatePolicy(
  url: string,
  fetchFn: FetchLike,
  timeoutMs = 8000
): Promise<UpdatePolicy | null> {
  if (!/^https:\/\//.test(url) || typeof fetchFn !== 'function') return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = await Promise.race([
      fetchFn(url, { headers: { Accept: 'application/json' } }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
    if (!response.ok) return null;
    return parseUpdatePolicy(JSON.parse(await response.text()));
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
