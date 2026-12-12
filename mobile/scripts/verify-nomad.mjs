import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const mobileRoot = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(resolve(mobileRoot, path), 'utf8');

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

const routes = read('nomad/routes/nomadRoutes.ts');
const coverage = read('nomad/audit/screenCoverage.ts');
const storage = read('services/nativeStubs.ts');
const recovery = read('nomad/adapters/nomadRecoveryAdapter.ts');
const lostWallet = read('nomad/adapters/nomadLostWalletAdapter.ts');
const restoration = read('nomad/adapters/nomadWalletRestorationAdapter.ts');
const bridge = read('nomad/adapters/clonedWalletAdapterTemplate.ts');
const adapterContract = read('nomad/adapters/walletAdapter.ts');

const registeredRoutes = [...routes.matchAll(/\{ name: '([^']+)', component:/g)].map((match) => match[1]);
const uniqueRoutes = new Set(registeredRoutes);
const numberedPages = [...coverage.matchAll(/pageNumber:\s*(\d+)/g)].map((match) => Number(match[1]));

// 29 original routes + the phone-only Onboarding, EcosystemApp and More routes. The 26 approved pages below are unchanged.
invariant(registeredRoutes.length === 33, `Expected 33 registered routes; found ${registeredRoutes.length}.`);
invariant(uniqueRoutes.size === registeredRoutes.length, 'Nomad route names must be unique.');
invariant(numberedPages.length === 26, `Expected 26 numbered Nomad pages; found ${numberedPages.length}.`);
invariant(numberedPages.every((value, index) => value === index + 1), 'Nomad page numbers must be continuous from 1 through 26.');
invariant(/NOMAD_PAGE_COUNT\s*=\s*26/.test(coverage), 'The screen-coverage gate must require all 26 approved pages.');
invariant(/ownsKeysOrSigning:\s*false/g.test(coverage), 'Screen coverage must retain the no-key-ownership boundary.');

for (const marker of [
  'SecureStore.setItemAsync',
  'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
  'SECURE_STORE_CHUNK_CHARS',
  'browser_local_storage',
  'memory_fallback',
  'getRandomBytes',
  'sha256Hex',
]) {
  invariant(storage.includes(marker), `Secure runtime gateway is missing ${marker}.`);
}

for (const marker of [
  'TIME_SET_TOTAL = 24',
  'MAX_FAILED_ATTEMPTS = 8',
  'VERIFICATION_LOCK_MS = 15 * 60 * 1000',
  'Each Time Set must be unique',
  'Raw Time Set values were not retained',
  'ready_for_wallet_provider',
  'requiresExplicitOwnerConfirmation: true',
  'getRecoveryAuthorization',
]) {
  invariant(recovery.includes(marker), `Recovery implementation is missing ${marker}.`);
}

invariant(lostWallet.includes('verifyWalletPassword(password)'), 'Lost-wallet recovery must verify the wallet password.');
invariant(lostWallet.includes('completeRecoverySequence(stored.session.id)'), 'A completed ordered sequence must issue a session-bound Nomad authorization.');
invariant(lostWallet.includes('Boolean(sequence.authorization)'), 'Lost-wallet completion must require an unexpired Nomad authorization.');
invariant(lostWallet.includes('rawTimeSetsStored: false'), 'Lost-wallet state must explicitly report that raw Time Sets are not stored.');
invariant(restoration.includes("id: 'recovery_authorization'"), 'Restoration evidence must check for a current Nomad authorization.');
invariant(restoration.includes('privateKeysRestored: false'), 'Nomad must not claim that wallet keys were restored without a provider receipt.');

for (const method of [
  'getSessionState',
  'getSupportedChains',
  'getAccounts',
  'getWalletBalance',
  'getAssets',
  'getReceiveAddress',
  'createTransaction',
  'signTransaction',
  'broadcastTransaction',
  'getTransactionHistory',
  'lockWallet',
  'unlockWallet',
  'restoreFromNomadAuthorization',
]) {
  invariant(bridge.includes(`'${method}'`), `Strict wallet bridge is missing ${method}.`);
}

invariant(adapterContract.includes("createdBy?: 'nomad_overlay' | 'cloned_wallet_engine'"), 'Transaction drafts must retain their ownership boundary.');
invariant(adapterContract.includes('requiresUserApproval?: boolean'), 'Transaction drafts must support explicit owner approval.');
invariant(adapterContract.includes('walletKeysChanged: false'), 'Recovery authorization must state that Nomad did not change wallet keys.');

// Release safety: the fast key derivation is for testnet previews only, and a web wallet must stay opt-in.
const eas = JSON.parse(read('eas.json'));
for (const [name, profile] of Object.entries(eas.build ?? {})) {
  const env = profile.env ?? {};
  if (env.EXPO_PUBLIC_NOMAD_BTC_ESPLORA_URL) invariant(/^https:\/\//.test(env.EXPO_PUBLIC_NOMAD_BTC_ESPLORA_URL), `EAS profile "${name}" must use an https Bitcoin API address.`);
  invariant(env.EXPO_PUBLIC_NOMAD_TESTNET_FAST_KDF !== '1', `EAS profile "${name}" must not set EXPO_PUBLIC_NOMAD_TESTNET_FAST_KDF=1. Native key derivation makes it unnecessary.`);
  // This repository is public and EXPO_PUBLIC_ values are readable inside the app, so a node
  // provider key must come from an EAS environment variable, never from eas.json.
  for (const [key, value] of Object.entries(env)) {
    invariant(!(typeof value === 'string' && /^https?:\/\//.test(value) && /[0-9a-f]{32,}|\/v[0-9]\/[A-Za-z0-9_-]{16,}/i.test(value)), `EAS profile "${name}" has what looks like an API key in ${key}. Store it with "eas env:create" instead of committing it.`);
  }
  // 'closedtest' is the Play Store closed-testing build: testnet only, so it may carry the test window flag.
  if (name !== 'preview' && name !== 'development' && name !== 'closedtest') {
    invariant(env.EXPO_PUBLIC_NOMAD_TESTNET_FAST_KDF !== '1', `EAS profile "${name}" must not set EXPO_PUBLIC_NOMAD_TESTNET_FAST_KDF=1.`);
    invariant(env.EXPO_PUBLIC_NOMAD_TESTNET_OPEN_WINDOW !== '1', `EAS profile "${name}" must not set EXPO_PUBLIC_NOMAD_TESTNET_OPEN_WINDOW=1.`);
    invariant(env.EXPO_PUBLIC_NOMAD_ALLOW_WEB_WALLET !== '1', `EAS profile "${name}" must not set EXPO_PUBLIC_NOMAD_ALLOW_WEB_WALLET=1.`);
  }
}
invariant(eas.build?.closedtest?.env === undefined || eas.build.closedtest.env.EXPO_PUBLIC_NOMAD_TESTNET_FAST_KDF !== '1', 'closedtest must not use the fast key setting.');
invariant(read('screens/OnboardingScreen.tsx').includes('requireDeviceOwner()'), 'Time Sets must be revealed only after the device-owner check.');
// A clean cloud build has no parent node_modules, so Metro must be able to find packages that npm
// nested inside other packages. Turning hierarchical lookup off broke the Android build once.
invariant(!/disableHierarchicalLookup\s*=\s*true/.test(read('metro.config.js')), 'metro.config.js must not disable hierarchical lookup (clean cloud builds cannot find nested packages).');
const walletSvc = read('services/walletService.ts');
invariant(walletSvc.includes('assertWalletCreationAllowed();'), 'Wallet creation must be gated on web.');

console.log(`Nomad completion gate passed: ${numberedPages.length} approved pages, ${registeredRoutes.length} routes, secure persistence, ordered recovery, and strict wallet boundary.`);
