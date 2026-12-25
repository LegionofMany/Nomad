/**
 * engineService.ts
 *
 * Builds the testnet wallet engine for the phone app and exposes it to Nomad as
 * a wallet adapter. Native only: the web preview keeps its demo data.
 *
 * Sepolia needs an RPC address. Set EXPO_PUBLIC_SEPOLIA_RPC_URL (https). If it is
 * missing, Ethereum Sepolia is simply not offered; Bitcoin testnet still works.
 */

import { Platform } from "react-native";

import { EXTRA_EVM_CHAINS, NomadWalletEngine, createEsploraProvider, createExtraEvmProvider, createSepoliaProvider, createTronProvider, createXrpProvider } from "../../src/engine";
import type { SessionAuthority } from "../../src/engine";
import { createClonedWalletAdapter } from "../nomad/adapters/clonedWalletAdapterTemplate";
import type { NomadOverlayAdapters } from "../nomad/adapters/walletAdapter";

import { approvalGate } from "./approvalBroker";
import { securePocketStore } from "./pocketStore";
import { nomadSecurityAdapter } from "../nomad/adapters/nomadSecurityAdapter";
import { getSessionSeedCopy, isSessionUnlocked } from "./sessionVault";
import { getWalletMeta, lockWallet, setNativeBalanceSource } from "./walletService";

const session: SessionAuthority = {
  hasWallet: async () => (await getWalletMeta()) !== null,
  isUnlocked: async () => isSessionUnlocked(),
  getSeed: async () => getSessionSeedCopy(),
  lock: async () => lockWallet(),
};

/**
 * The extra test networks use free public RPC addresses by default (no key). A build can use its
 * own address for one of them with these variables. They are written out in full on purpose:
 * Expo only replaces EXPO_PUBLIC_ variables that appear literally in the code.
 */
const EXTRA_RPC_OVERRIDES: Record<string, string | undefined> = {
  "evm-base-sepolia": process.env.EXPO_PUBLIC_BASE_SEPOLIA_RPC_URL,
  "evm-arbitrum-sepolia": process.env.EXPO_PUBLIC_ARBITRUM_SEPOLIA_RPC_URL,
  "evm-optimism-sepolia": process.env.EXPO_PUBLIC_OPTIMISM_SEPOLIA_RPC_URL,
  "evm-polygon-amoy": process.env.EXPO_PUBLIC_POLYGON_AMOY_RPC_URL,
};

function buildExtraChains() {
  const out: Record<string, ReturnType<typeof createExtraEvmProvider>> = {};
  for (const chain of EXTRA_EVM_CHAINS) {
    try {
      out[chain.id] = createExtraEvmProvider(chain, EXTRA_RPC_OVERRIDES[chain.id] || undefined);
    } catch {
      // a bad override address switches only that network off
    }
  }
  return out;
}

function buildEngine(): NomadWalletEngine {
  const sepoliaRpc = process.env.EXPO_PUBLIC_SEPOLIA_RPC_URL;
  return new NomadWalletEngine({
    session,
    approval: approvalGate,
    pocket: securePocketStore,
    freeze: {
      // Read the stored Emergency Freeze state on every signing attempt. Only a full-wallet freeze
      // blocks the engine; a partial one (for example Travel Pocket only) does not touch this wallet.
      blockedReason: async () => {
        const state = await nomadSecurityAdapter.getSecurityState();
        return state.freezeStatus === "full" ? "Emergency Freeze is on. Nothing can be sent or paid until you release the freeze." : null;
      },
    },
    bitcoin: createEsploraProvider(process.env.EXPO_PUBLIC_NOMAD_BTC_ESPLORA_URL || undefined),
    evmChains: buildExtraChains(),
    // XRP Ledger test network: public address, no key. A build can use its own with EXPO_PUBLIC_NOMAD_XRP_RPC_URL.
    xrp: createXrpProvider(process.env.EXPO_PUBLIC_NOMAD_XRP_RPC_URL || undefined),
    // Tron Nile test network: public address, no key. A build can use its own with EXPO_PUBLIC_NOMAD_TRON_API_URL.
    tron: createTronProvider(process.env.EXPO_PUBLIC_NOMAD_TRON_API_URL || undefined),
    evm: sepoliaRpc ? createSepoliaProvider(sepoliaRpc, process.env.EXPO_PUBLIC_NOMAD_SEPOLIA_HISTORY_URL || undefined) : undefined,
  });
}

const engine = Platform.OS === "web" ? null : buildEngine();

if (engine) {
  // Travel, swap and insights read balances through getPortfolio(); give them real testnet balances.
  setNativeBalanceSource(async () =>
    (await engine.getAssets()).map((asset) => ({
      symbol: asset.symbol,
      amount: Number(asset.balance) || 0,
      fiatApproxUSD: 0, // testnet coins have no market value
    }))
  );
}

/** The same engine instance, for Nomad Connect. Null on web. */
export const connectEngine: NomadWalletEngine | null = engine;

/** Wallet adapter backed by the testnet engine, or undefined on web (demo data stays). */
export const engineAdapters: NomadOverlayAdapters | undefined = engine ? createClonedWalletAdapter(engine) : undefined;
