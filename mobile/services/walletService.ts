import { Platform } from "react-native";

import type { ClockTime, Portfolio, WalletStatus } from "../types";
import type { EncryptedBlob } from "../../src/wallet-core/types";

import { entropyToMnemonic, validateMnemonic, mnemonicToSeed } from "../../src/wallet-core/seed";
import { deriveRecoveryEntropyAsync, generateTimeSets, validateTimeSets } from "../../src/security/timeSets";
import type { TimeSet } from "../../src/security/timeSets";
import { isLegacyWeakCredential } from "../../src/security/kdfPolicy";
import { deriveEvmAccount } from "../../src/wallet-core/deriveEvm";
import { encryptSeedPortable, decryptSeedPortable } from "../../src/wallet-core/encrypt";

import { LockoutManager } from "../../src/security/lockout";
import type { DailyUnlockConfig } from "../../src/security/clock";
import { deriveDailyUnlockSecretAsync } from "../../src/security/clock";
import {
  enrollPassword,
  verifyPassword,
  type PasswordCredential,
} from "../../src/security/passwordCredential";

import { activateTravelMode } from "../../travel/travelMode";

import { getRandomBytes, secureGetItem, secureRemoveItem, secureSetItem } from "./nativeStubs";
import { clearSessionSeed, holdSessionSeed, isSessionUnlocked } from "./sessionVault";

const STORAGE_KEYS = {
  walletMeta: "nomad.wallet.meta",
  encryptedSeed: "nomad.wallet.encryptedSeed",
  plainSeed: "nomad.wallet.plainSeed", // legacy cleanup only; plaintext is never read
  masterSecret: "nomad.wallet.masterSecret",
  passwordCredential: "nomad.wallet.passwordCredential",
  unlockTime: "nomad.wallet.unlockTime",
  isUnlocked: "nomad.wallet.isUnlocked",
  lockout: "nomad.wallet.lockout",
  travel: "nomad.wallet.travel",
} as const;

type WalletMeta = {
  evmAddress: string;
  createdAt: string;
};

type TravelState = {
  enabled: boolean;
  regionInput?: string;
  preferredStablecoin?: string;
};

export type UnlockWithClockResult =
  | { ok: true }
  | { ok: false; reason: "no_wallet" | "locked_out" | "bad_time" | "bad_password" | "password_not_configured" | "decrypt_failed" | "legacy_test_wallet"; remainingLockSeconds?: number; permanentlyLocked?: boolean };

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function safeJsonParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function normalizeClockTime(time: ClockTime): ClockTime {
  const hour = Number(time.hour);
  const minute = Number(time.minute);
  const second = Number(time.second);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new Error("Clock hour must be between 00 and 23.");
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) throw new Error("Clock minute must be between 00 and 59.");
  if (!Number.isInteger(second) || second < 0 || second > 59) throw new Error("Clock second must be between 00 and 59.");
  return { hour, minute, second };
}

function clockTimeToDailyUnlockConfig(time: ClockTime): DailyUnlockConfig {
  const normalized = normalizeClockTime(time);
  return { hour: normalized.hour, minute: normalized.minute, second: normalized.second, toleranceMinutes: 15 };
}

function legacyClockTimeToDailyUnlockConfig(time: ClockTime): DailyUnlockConfig {
  const hour12 = Math.max(1, Math.min(12, time.hour));
  const hour24 = hour12 % 12;
  return { hour: hour24, minute: Math.max(0, Math.min(59, time.minute)), second: 0, toleranceMinutes: 60 };
}

const CLOCK_EPOCH_DATE = new Date(0);

async function deriveClockUnlockSecret(masterSecret: string, passwordAccessKey: string, time: ClockTime, legacy = false): Promise<string> {
  const config = legacy ? legacyClockTimeToDailyUnlockConfig(time) : clockTimeToDailyUnlockConfig(time);
  return deriveDailyUnlockSecretAsync(`${masterSecret}:${passwordAccessKey}`, config, CLOCK_EPOCH_DATE);
}

function sameClockTime(a: ClockTime, b: ClockTime): boolean {
  return a.hour === b.hour && a.minute === b.minute && a.second === b.second;
}

async function getPasswordCredential(): Promise<PasswordCredential | null> {
  return safeJsonParse<PasswordCredential>(await secureGetItem(STORAGE_KEYS.passwordCredential));
}

async function getPasswordAccessKey(password: string): Promise<string | null> {
  const credential = await getPasswordCredential();
  if (!credential) return null;
  try {
    const result = await verifyPassword(password, credential);
    return result.ok ? result.accessKey : null;
  } catch {
    return null;
  }
}

/** True when this wallet was made by an older test build with weaker key stretching. This build cannot open it. */
export async function isLegacyTestWallet(): Promise<boolean> {
  const credential = await getPasswordCredential();
  return !!credential && isLegacyWeakCredential(credential.iterations);
}

export async function hasWalletPassword(): Promise<boolean> {
  return (await getPasswordCredential()) !== null;
}

export async function verifyWalletPassword(password: string): Promise<boolean> {
  return (await getPasswordAccessKey(password)) !== null;
}

async function getOrCreateMasterSecret(): Promise<string> {
  const existing = await secureGetItem(STORAGE_KEYS.masterSecret);
  if (existing) return existing;

  const bytes = getRandomBytes(32);
  const secret = bytesToHex(bytes);
  await secureSetItem(STORAGE_KEYS.masterSecret, secret);
  return secret;
}

async function loadLockout(): Promise<LockoutManager> {
  const raw = await secureGetItem(STORAGE_KEYS.lockout);
  const state = safeJsonParse<any>(raw) ?? undefined;

  return new LockoutManager(
    {
      delaysSeconds: [0, 5, 10, 30, 60, 120, 300],
      failureWindowSeconds: 3600,
      permanentLockAfterFailures: 8,
    },
    state
  );
}

async function persistLockout(lockout: LockoutManager): Promise<void> {
  await secureSetItem(STORAGE_KEYS.lockout, JSON.stringify(lockout.toState()));
}

export async function getWalletStatus(): Promise<WalletStatus> {
  const metaRaw = await secureGetItem(STORAGE_KEYS.walletMeta);
  if (!metaRaw) return "no_wallet";

  const lockout = await loadLockout();
  const diag = lockout.diagnostics();
  if (diag.permanentlyLocked) return "recovery";

  const flagged = (await secureGetItem(STORAGE_KEYS.isUnlocked)) === "true";
  // On a phone, "unlocked" is only true while the decrypted seed is actually held in memory.
  // A stored flag alone (for example after the app was closed) must not look unlocked.
  const unlocked = Platform.OS === "web" ? flagged : flagged && isSessionUnlocked();
  return unlocked ? "unlocked" : "locked";
}

export async function getWalletMeta(): Promise<WalletMeta | null> {
  return safeJsonParse<WalletMeta>(await secureGetItem(STORAGE_KEYS.walletMeta));
}

/** Lets a screen show which stage is running, then gives the UI a moment to repaint. */
async function reportStage(onProgress: ((label: string) => void) | undefined, label: string): Promise<void> {
  if (!onProgress) return;
  onProgress(label);
  await new Promise((resolve) => setTimeout(resolve, 60));
}

/**
 * A wallet made in a web browser keeps its (encrypted) seed in browser storage, which is not a secure
 * device store. So a web build refuses to create or restore a wallet unless it is a demo build that
 * sets EXPO_PUBLIC_NOMAD_ALLOW_WEB_WALLET=1.
 */
export function webWalletAllowed(): boolean {
  if (Platform.OS !== "web") return true;
  return process.env.EXPO_PUBLIC_NOMAD_ALLOW_WEB_WALLET === "1";
}

function assertWalletCreationAllowed(): void {
  if (!webWalletAllowed()) {
    throw new Error("Wallets can only be created in the Nomad phone app. This web page cannot keep a wallet safely.");
  }
}

export async function createWallet(
  password: string,
  initialUnlockTime: ClockTime,
  onProgress?: (label: string) => void,
): Promise<{ mnemonic: string; evmAddress: string; timeSets: TimeSet[] }>{
  assertWalletCreationAllowed();
  // The wallet's secret comes from 24 random Time Sets plus the password (see security/timeSets.ts).
  // The owner writes the Time Sets down; with the password they rebuild the same wallet anywhere.
  await reportStage(onProgress, "1 of 7 · Creating your 24 Time Sets");
  const timeSets = generateTimeSets();
  await reportStage(onProgress, "2 of 7 · Combining them with your password");
  const mnemonic = entropyToMnemonic(await deriveRecoveryEntropyAsync(timeSets, password));
  await reportStage(onProgress, "3 of 7 · Preparing device keys");
  const masterSecret = await getOrCreateMasterSecret();
  await reportStage(onProgress, "4 of 7 · Protecting your password");
  const passwordEnrollment = await enrollPassword(password);

  const unlockTime = normalizeClockTime(initialUnlockTime);

  await reportStage(onProgress, "5 of 7 · Creating your wallet address");
  const { address: evmAddress } = deriveEvmAccount(mnemonic, 0);

  await reportStage(onProgress, "6 of 7 · Encrypting your wallet");
  const seed = mnemonicToSeed(mnemonic);
  const unlockSecret = await deriveClockUnlockSecret(masterSecret, passwordEnrollment.accessKey, unlockTime);
  const blob = await encryptSeedPortable(seed, unlockSecret);
  await reportStage(onProgress, "7 of 7 · Saving securely on this phone");

  const meta: WalletMeta = { evmAddress, createdAt: new Date().toISOString() };

  await secureSetItem(STORAGE_KEYS.unlockTime, JSON.stringify(unlockTime));
  await secureSetItem(STORAGE_KEYS.passwordCredential, JSON.stringify(passwordEnrollment.credential));
  await secureSetItem(STORAGE_KEYS.encryptedSeed, JSON.stringify(blob));
  await secureRemoveItem(STORAGE_KEYS.plainSeed);
  await secureSetItem(STORAGE_KEYS.walletMeta, JSON.stringify(meta));
  await secureSetItem(STORAGE_KEYS.isUnlocked, "false");

  return { mnemonic, evmAddress, timeSets };
}

/**
 * Rebuilds a wallet's secret from the 24 Time Sets and the password WITHOUT saving anything,
 * so the owner can check the address before it is stored. A wrong Time Set or password does not
 * fail: it gives a different, empty wallet, which is why the address must be compared.
 */
export async function deriveWalletFromTimeSets(
  timeSets: TimeSet[],
  password: string,
  onProgress?: (label: string) => void,
): Promise<{ mnemonic: string; evmAddress: string }> {
  validateTimeSets(timeSets);
  await reportStage(onProgress, "Combining your Time Sets with your password");
  const mnemonic = entropyToMnemonic(await deriveRecoveryEntropyAsync(timeSets, password));
  await reportStage(onProgress, "Creating your wallet address");
  const { address } = deriveEvmAccount(mnemonic, 0);
  return { mnemonic, evmAddress: address };
}

export async function restoreWallet(mnemonic: string, password: string, initialUnlockTime: ClockTime): Promise<{ evmAddress: string }>{
  assertWalletCreationAllowed();
  if (!validateMnemonic(mnemonic)) throw new Error("Invalid mnemonic");

  const masterSecret = await getOrCreateMasterSecret();
  const passwordEnrollment = await enrollPassword(password);
  const unlockTime = normalizeClockTime(initialUnlockTime);

  const { address: evmAddress } = deriveEvmAccount(mnemonic, 0);

  const seed = mnemonicToSeed(mnemonic);
  const unlockSecret = await deriveClockUnlockSecret(masterSecret, passwordEnrollment.accessKey, unlockTime);
  const blob = await encryptSeedPortable(seed, unlockSecret);

  const meta: WalletMeta = { evmAddress, createdAt: new Date().toISOString() };

  await secureSetItem(STORAGE_KEYS.unlockTime, JSON.stringify(unlockTime));
  await secureSetItem(STORAGE_KEYS.passwordCredential, JSON.stringify(passwordEnrollment.credential));
  await secureSetItem(STORAGE_KEYS.encryptedSeed, JSON.stringify(blob));
  await secureRemoveItem(STORAGE_KEYS.plainSeed);
  await secureSetItem(STORAGE_KEYS.walletMeta, JSON.stringify(meta));
  await secureSetItem(STORAGE_KEYS.isUnlocked, "false");
  await secureRemoveItem(STORAGE_KEYS.lockout);

  return { evmAddress };
}

export async function setDailyUnlockTime(time: ClockTime, password: string): Promise<void> {
  const normalizedTime = normalizeClockTime(time);
  const previousTime = await getDailyUnlockTime();

  const meta = await getWalletMeta();
  const blobRaw = await secureGetItem(STORAGE_KEYS.encryptedSeed);
  const blob = safeJsonParse<EncryptedBlob>(blobRaw);

  if (meta && blob) {
    const passwordAccessKey = await getPasswordAccessKey(password);
    if (!passwordAccessKey) throw new Error("The wallet password is incorrect.");
    const masterSecret = await getOrCreateMasterSecret();
    const previous = previousTime ?? { hour: 12, minute: 0, second: 0 };
    let seed: Uint8Array | null = null;

    try {
      const previousSecret = await deriveClockUnlockSecret(masterSecret, passwordAccessKey, previous);
      seed = await decryptSeedPortable(blob, previousSecret);
    } catch {
      seed = null;
    }

    if (!seed) throw new Error("Unable to re-encrypt the wallet for the new Clock Unlock time.");

    const nextSecret = await deriveClockUnlockSecret(masterSecret, passwordAccessKey, normalizedTime);
    const nextBlob = await encryptSeedPortable(seed, nextSecret);
    await secureSetItem(STORAGE_KEYS.encryptedSeed, JSON.stringify(nextBlob));
  }

  await secureSetItem(STORAGE_KEYS.unlockTime, JSON.stringify(normalizedTime));
}

export async function getDailyUnlockTime(): Promise<ClockTime | null> {
  const stored = safeJsonParse<ClockTime>(await secureGetItem(STORAGE_KEYS.unlockTime));
  if (!stored) return null;
  try {
    return normalizeClockTime(stored);
  } catch {
    return null;
  }
}

export async function lockWallet(): Promise<void> {
  clearSessionSeed();
  await secureSetItem(STORAGE_KEYS.isUnlocked, "false");
}

export async function unlockWithClock(inputTime: ClockTime, password: string): Promise<UnlockWithClockResult> {
  const meta = await getWalletMeta();
  if (!meta) return { ok: false, reason: "no_wallet" };

  // An older test wallet can never be opened here. Say so clearly and do not count it as a failed attempt.
  if (await isLegacyTestWallet()) return { ok: false, reason: "legacy_test_wallet" };

  const normalizedInput = normalizeClockTime(inputTime);
  const lockout = await loadLockout();
  if (lockout.isLocked()) {
    const d = lockout.diagnostics();
    return {
      ok: false,
      reason: "locked_out",
      remainingLockSeconds: d.remainingLockSeconds,
      permanentlyLocked: d.permanentlyLocked,
    };
  }

  const configured = await getDailyUnlockTime();
  if (!configured || !sameClockTime(normalizedInput, configured)) {
    lockout.recordFailedAttempt();
    await persistLockout(lockout);
    const d = lockout.diagnostics();
    return {
      ok: false,
      reason: "bad_time",
      remainingLockSeconds: d.remainingLockSeconds,
      permanentlyLocked: d.permanentlyLocked,
    };
  }

  const credential = await getPasswordCredential();
  if (!credential) return { ok: false, reason: "password_not_configured" };
  const passwordAccessKey = await getPasswordAccessKey(password);
  if (!passwordAccessKey) {
    lockout.recordFailedAttempt();
    await persistLockout(lockout);
    const d = lockout.diagnostics();
    return {
      ok: false,
      reason: "bad_password",
      remainingLockSeconds: d.remainingLockSeconds,
      permanentlyLocked: d.permanentlyLocked,
    };
  }

  const masterSecret = await getOrCreateMasterSecret();

  const blobRaw = await secureGetItem(STORAGE_KEYS.encryptedSeed);
  const blob = safeJsonParse<EncryptedBlob>(blobRaw);
  if (!blob) return { ok: false, reason: "no_wallet" };

  try {
    const unlockSecret = await deriveClockUnlockSecret(masterSecret, passwordAccessKey, configured);
    const seed = await decryptSeedPortable(blob, unlockSecret);

    lockout.recordSuccessfulAttempt();
    await persistLockout(lockout);
    holdSessionSeed(seed); // memory only; cleared on lock
    await secureSetItem(STORAGE_KEYS.isUnlocked, "true");
    return { ok: true };
  } catch {
    lockout.recordFailedAttempt();
    await persistLockout(lockout);
    const d = lockout.diagnostics();
    return {
      ok: false,
      reason: "decrypt_failed",
      remainingLockSeconds: d.remainingLockSeconds,
      permanentlyLocked: d.permanentlyLocked,
    };
  }
}

type BalanceSource = () => Promise<Portfolio["balances"]>;
let nativeBalanceSource: BalanceSource | null = null;

/** The wallet engine registers itself here so the app shows real balances on a phone. */
export function setNativeBalanceSource(source: BalanceSource | null): void {
  nativeBalanceSource = source;
}

export async function getPortfolio(): Promise<Portfolio> {
  const meta = await getWalletMeta();
  if (!meta) throw new Error("No wallet");

  if (Platform.OS !== "web") {
    // Real wallets never show the demo numbers below. If the engine cannot load
    // balances (locked, offline) this throws and callers show their own empty state.
    if (!nativeBalanceSource) return { evmAddress: meta.evmAddress, balances: [] };
    return { evmAddress: meta.evmAddress, balances: await nativeBalanceSource() };
  }

  // Web preview only: demo balances for the visual preview.
  const balances = [
    { symbol: "USDC", amount: 120.5, fiatApproxUSD: 120.5 },
    { symbol: "USDT", amount: 40.0, fiatApproxUSD: 40.0 },
    { symbol: "DAI", amount: 12.34, fiatApproxUSD: 12.34 },
    { symbol: "ETH", amount: 0.015, fiatApproxUSD: 45.0 },
  ];

  return { evmAddress: meta.evmAddress, balances };
}

export async function enableTravelMode(regionInput: string): Promise<{ preferredStablecoin: string }>{
  const settings = activateTravelMode(regionInput);

  const state: TravelState = {
    enabled: true,
    regionInput,
    preferredStablecoin: settings.preferredStablecoin,
  };
  await secureSetItem(STORAGE_KEYS.travel, JSON.stringify(state));

  return { preferredStablecoin: settings.preferredStablecoin };
}

export async function disableTravelMode(): Promise<void> {
  const state: TravelState = { enabled: false };
  await secureSetItem(STORAGE_KEYS.travel, JSON.stringify(state));
}

export async function getTravelState(): Promise<TravelState> {
  return safeJsonParse<TravelState>(await secureGetItem(STORAGE_KEYS.travel)) ?? { enabled: false };
}

export async function resetWallet(): Promise<void> {
  clearSessionSeed();
  await secureRemoveItem(STORAGE_KEYS.walletMeta);
  await secureRemoveItem(STORAGE_KEYS.encryptedSeed);
  await secureRemoveItem(STORAGE_KEYS.plainSeed);
  await secureRemoveItem(STORAGE_KEYS.passwordCredential);
  await secureRemoveItem(STORAGE_KEYS.isUnlocked);
  await secureRemoveItem(STORAGE_KEYS.unlockTime);
  await secureRemoveItem(STORAGE_KEYS.lockout);
  await secureRemoveItem(STORAGE_KEYS.travel);

  if (Platform.OS === "web") {
    // The device-scoped master secret intentionally survives a local preview reset.
  }
}
