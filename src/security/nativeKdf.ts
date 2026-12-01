/**
 * Optional native (fast) PBKDF2 for phones.
 *
 * Plain JavaScript on a phone is far too slow for the full key-stretching counts, which is why test
 * builds have a weak "fast" mode (see kdfPolicy.ts). A real build can use the phone's native crypto
 * instead. This file never trusts a native implementation blindly: it is switched on only after it
 * reproduces the answers of the audited JavaScript implementation on known inputs. Anything else
 * (missing, throws, wrong answer) means it is not used and nothing changes.
 */
export type Pbkdf2Hash = "sha256" | "sha512";

export type Pbkdf2Fn = (
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  dkLen: number,
  hash: Pbkdf2Hash
) => Promise<Uint8Array>;

let active: Pbkdf2Fn | null = null;

export function setNativePbkdf2(fn: Pbkdf2Fn | null): void {
  active = fn;
}

export function getNativePbkdf2(): Pbkdf2Fn | null {
  return active;
}

const CHECKS: Array<{ pw: string; salt: string; iterations: number; dkLen: number; hash: Pbkdf2Hash }> = [
  { pw: "password", salt: "salt", iterations: 1, dkLen: 32, hash: "sha256" },
  { pw: "password", salt: "salt", iterations: 2, dkLen: 64, hash: "sha256" },
  { pw: "nomad-check", salt: "nomad-salt-0123456789", iterations: 1500, dkLen: 32, hash: "sha256" },
  { pw: "password", salt: "salt", iterations: 2, dkLen: 32, hash: "sha512" },
  { pw: "nomad-check", salt: "nomad-salt-0123456789", iterations: 1500, dkLen: 32, hash: "sha512" },
];

function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Returns the candidate only if it matches the reference on every check; otherwise null. */
export async function verifyNativePbkdf2(candidate: Pbkdf2Fn | null, reference: Pbkdf2Fn): Promise<Pbkdf2Fn | null> {
  if (!candidate) return null;
  try {
    const enc = new TextEncoder();
    for (const c of CHECKS) {
      const args = [enc.encode(c.pw), enc.encode(c.salt), c.iterations, c.dkLen, c.hash] as const;
      const [got, want] = await Promise.all([candidate(...args), reference(...args)]);
      if (!(got instanceof Uint8Array) || !same(got, want)) return null;
    }
    return candidate;
  } catch {
    return null;
  }
}
