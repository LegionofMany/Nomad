/**
 * Key-stretching policy.
 *
 * Normal builds always use the full iteration counts. A TESTNET-ONLY fast mode exists so the
 * app can be tried in Expo Go, where key stretching runs in slow plain JavaScript. It is
 * switched on only by mobile/polyfills.ts when EXPO_PUBLIC_NOMAD_TESTNET_FAST_KDF=1.
 * Wallets made in fast mode store their low iteration count, and a normal build refuses
 * to open them (fail closed). Never ship a release build with this switched on.
 */
export const TESTNET_FAST_KDF_ITERATIONS = 3_000;
export const TESTNET_FAST_KDF_MINIMUM = 1_000;

let fastMode = false;

export function enableTestnetFastKdf(): void {
  fastMode = true;
}

/** Turned off again when a verified native key-stretching implementation is available. */
export function disableTestnetFastKdf(): void {
  fastMode = false;
}

export function isTestnetFastKdf(): boolean {
  return fastMode;
}

/** Iterations to use when creating something new. */
export function kdfIterations(normal: number): number {
  return fastMode ? TESTNET_FAST_KDF_ITERATIONS : normal;
}

/** Lowest iteration count accepted when opening something stored. */
export function kdfMinAccepted(normal: number): number {
  return fastMode ? TESTNET_FAST_KDF_MINIMUM : normal;
}

/**
 * True when a stored credential was made with a weaker setting than this build accepts, which
 * means it is an older test wallet. Such a wallet is not "wrongly unlocked": it cannot be opened
 * here at all, so it must not count as a failed password attempt.
 */
export function isLegacyWeakCredential(iterations: unknown, normal = 100_000): boolean {
  return typeof iterations === "number" && Number.isInteger(iterations) && iterations < kdfMinAccepted(normal);
}
