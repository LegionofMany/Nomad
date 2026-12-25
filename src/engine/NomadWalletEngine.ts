/**
 * engine/NomadWalletEngine.ts
 *
 * TESTNET-ONLY wallet engine behind the Nomad bridge (`ClonedWalletEngineBridge`).
 *
 * Rules enforced here, in code, not just in documentation:
 *  - The seed is never stored. It is fetched per operation and wiped afterwards.
 *  - Every signature needs explicit owner approval of a readable review.
 *  - Only chains in this file are reachable. Mainnet is refused.
 *  - Broadcast only accepts transactions this engine signed in this session.
 *  - Locking clears every cache and pending transaction.
 */

import { Wallet, formatEther } from "ethers";
import type { TypedDataDomain, TypedDataField } from "ethers";
import type { ClonedWalletEngineBridge } from "../../mobile/nomad/adapters/clonedWalletAdapterTemplate";
import type {
  NomadAsset,
  NomadBroadcastResult,
  NomadChain,
  NomadRecoveryAuthorization,
  NomadSignedTransaction,
  NomadTransactionDraft,
  NomadTransactionHistoryItem,
  NomadWalletAccount,
  NomadWalletProviderRestorationReceipt,
  NomadWalletSessionState,
} from "../../mobile/nomad/adapters/walletAdapter";
import { deriveBitcoinTestnetKey, deriveEvmKey, wipe } from "./derive";
import type { BitcoinKey } from "./derive";
import { RBF_SEQUENCE, formatSats, planBitcoinReplacement, planBitcoinSend, signBitcoinPlan } from "./btc";
import type { BitcoinSendPlan, OwnedUtxo } from "./btc";
import { planErc20Transfer, planEvmTransfer, signEvmTransfer } from "./evm";
import { SEPOLIA_TOKENS, findSepoliaToken, formatTokenAmount, parseTokenAmount } from "./tokens";
import type { EvmTransferPlan } from "./evm";
import { NomadEngineError, invalid, locked, noProvider, toFailure } from "./errors";
import { assertBitcoinTestnetAddress, assertEvmAddress, parseBtcAmountToSats, parseEthAmountToWei } from "./validate";
import { BITCOIN_TESTNET_ID, EVM_SEPOLIA_ID, TRON_TESTNET_ID, XRP_TESTNET_ID } from "./types";
import { deriveTronKey, formatSun, parseTrxToSun, planTronPayment, signTronPayment } from "./tron";
import type { TronPaymentPlan } from "./tron";
import { deriveXrpKey, formatDrops, parseXrpToDrops, planXrpPayment, signXrpPayment } from "./xrp";
import type { XrpPaymentPlan } from "./xrp";
import { EXTRA_EVM_CHAINS, findExtraChain, findExtraChainBySymbol } from "./chains";
import type { ExtraEvmChain } from "./chains";
import { sortHistory } from "./esploraHistory";
import { buildPocket, checkSpend, describePocket, recordSpend } from "./pocket";
import type { PocketDefinition, PocketStatus } from "./pocket";
import type { EngineChainId, EngineConfig, TransactionReview, WalletChainId } from "./types";

const BTC_SYMBOLS = ["BTC", "TBTC"];
const XRP_SYMBOLS = ["TXRP", "XRP"];
const TRON_SYMBOLS = ["TTRX", "TRX"];
const EVM_SYMBOLS = ["ETH", "SEPOLIAETH", ...SEPOLIA_TOKENS.map((t) => t.symbol.toUpperCase())];

/** The only structured messages Nomad Connect may sign (a marketplace purchase). */
const CONNECT_TYPED_ALLOWED = ["BuyerAcceptance", "Permit"];
const MAX_PENDING = 20;

type Prepared =
  | { chainId: typeof BITCOIN_TESTNET_ID; review: TransactionReview; btc: BitcoinSendPlan; replacement?: boolean }
  | { chainId: typeof XRP_TESTNET_ID; review: TransactionReview; xrp: XrpPaymentPlan; replacement?: boolean }
  | { chainId: typeof TRON_TESTNET_ID; review: TransactionReview; tron: TronPaymentPlan; replacement?: boolean }
  | { chainId: Exclude<WalletChainId, typeof BITCOIN_TESTNET_ID | typeof XRP_TESTNET_ID | typeof TRON_TESTNET_ID>; review: TransactionReview; evm: EvmTransferPlan; replacement?: boolean };

interface Addresses {
  btcReceive: string;
  btcChange: string;
  evm: string;
  xrp: string;
  tron: string;
}

const accountIdFor = (chainId: WalletChainId) => `${chainId}-0`;

export class NomadWalletEngine implements ClonedWalletEngineBridge {
  private readonly cfg: EngineConfig;
  private addresses: Addresses | null = null;
  private pending = new Map<string, { chainId: WalletChainId; raw: string }>();

  constructor(config: EngineConfig) {
    this.cfg = config;
  }

  // ---- session ---------------------------------------------------------

  async getSessionState(): Promise<NomadWalletSessionState> {
    if (!(await this.cfg.session.hasWallet())) return { status: "no_wallet" };
    const unlocked = await this.cfg.session.isUnlocked();
    if (!unlocked) this.clearSessionData();
    return {
      status: unlocked ? "unlocked" : "locked",
      activeAccountId: accountIdFor(BITCOIN_TESTNET_ID),
      activeChainId: BITCOIN_TESTNET_ID,
    };
  }

  async lockWallet(): Promise<void> {
    await this.cfg.session.lock();
    this.clearSessionData();
  }

  /** Unlocking happens in the unlock flow (password + Time Key). The engine only confirms it. */
  async unlockWallet(): Promise<void> {
    if (!(await this.cfg.session.isUnlocked())) {
      throw new NomadEngineError("wallet_locked", "Unlock the wallet with your password and Time Key first.", true);
    }
    await this.loadAddresses();
  }

  // ---- chains, accounts, balances -------------------------------------

  async getSupportedChains(): Promise<NomadChain[]> {
    return [
      { id: BITCOIN_TESTNET_ID, name: "Bitcoin Testnet", family: "bitcoin", nativeAsset: "tBTC", testnet: true },
      { id: EVM_SEPOLIA_ID, name: "Ethereum Sepolia", family: "evm", nativeAsset: "SepoliaETH", testnet: true },
      ...this.configuredExtras().map((c) => ({ id: c.id, name: c.name, family: "evm" as const, nativeAsset: c.nativeSymbol, testnet: true })),
      ...(this.cfg.xrp ? [{ id: XRP_TESTNET_ID, name: "XRP Testnet", family: "xrpl" as const, nativeAsset: "tXRP", testnet: true }] : []),
      ...(this.cfg.tron ? [{ id: TRON_TESTNET_ID, name: "Tron Nile Testnet", family: "other" as const, nativeAsset: "tTRX", testnet: true }] : []),
    ];
  }

  /** The extra test networks that this build has switched on. */
  private configuredExtras(): ExtraEvmChain[] {
    return EXTRA_EVM_CHAINS.filter((c) => !!this.cfg.evmChains?.[c.id]);
  }

  async getAccounts(): Promise<NomadWalletAccount[]> {
    const a = await this.loadAddresses();
    const accounts: NomadWalletAccount[] = [
      {
        id: accountIdFor(BITCOIN_TESTNET_ID),
        label: "Bitcoin Testnet",
        address: a.btcReceive,
        assetSymbol: "tBTC",
        chainId: BITCOIN_TESTNET_ID,
        derivationPath: "m/84'/1'/0'/0/0",
        isPrimary: true,
      },
      {
        id: accountIdFor(EVM_SEPOLIA_ID),
        label: "Ethereum Sepolia",
        address: a.evm,
        assetSymbol: "SepoliaETH",
        chainId: EVM_SEPOLIA_ID,
        derivationPath: "m/44'/60'/0'/0/0",
      },
    ];
    for (const c of this.configuredExtras()) {
      accounts.push({ id: accountIdFor(c.id), label: c.name, address: a.evm, assetSymbol: c.nativeSymbol, chainId: c.id, derivationPath: "m/44'/60'/0'/0/0" });
    }
    if (this.cfg.xrp) {
      accounts.push({ id: accountIdFor(XRP_TESTNET_ID), label: "XRP Testnet", address: a.xrp, assetSymbol: "tXRP", chainId: XRP_TESTNET_ID, derivationPath: "m/44'/144'/0'/0/0" });
    }
    if (this.cfg.tron) {
      accounts.push({ id: accountIdFor(TRON_TESTNET_ID), label: "Tron Nile Testnet", address: a.tron, assetSymbol: "tTRX", chainId: TRON_TESTNET_ID, derivationPath: "m/44'/195'/0'/0/0" });
    }
    return accounts;
  }

  async getAssets(): Promise<NomadAsset[]> {
    const { bitcoin, evm } = this.cfg;
    const extras = this.configuredExtras();
    if (!bitcoin && !evm && extras.length === 0 && !this.cfg.xrp && !this.cfg.tron) throw noProvider("blockchain");
    const a = await this.loadAddresses();
    const assets: NomadAsset[] = [];

    if (bitcoin) {
      const utxos = [...(await bitcoin.getUtxos(a.btcReceive)), ...(await bitcoin.getUtxos(a.btcChange))];
      const total = utxos.reduce((sum, u) => sum + u.value, 0n);
      assets.push({
        symbol: "tBTC",
        name: "Bitcoin Testnet",
        balance: formatSats(total),
        fiatValueUsd: "0.00", // testnet coins have no market value
        network: "Bitcoin Testnet",
        chainId: BITCOIN_TESTNET_ID,
        accountId: accountIdFor(BITCOIN_TESTNET_ID),
      });
    }
    if (evm) {
      assets.push({
        symbol: "SepoliaETH",
        name: "Sepolia Ether",
        balance: formatEther(await evm.getBalance(a.evm)),
        fiatValueUsd: "0.00",
        network: "Ethereum Sepolia",
        chainId: EVM_SEPOLIA_ID,
        accountId: accountIdFor(EVM_SEPOLIA_ID),
      });
      // Known test tokens. One failing token lookup must not hide the rest of the wallet.
      if (evm.getTokenBalance) {
        for (const token of SEPOLIA_TOKENS) {
          try {
            const units = await evm.getTokenBalance(token.address, a.evm);
            assets.push({
              symbol: token.symbol,
              name: token.name,
              balance: formatTokenAmount(units, token.decimals),
              fiatValueUsd: "0.00",
              network: "Ethereum Sepolia",
              chainId: EVM_SEPOLIA_ID,
              accountId: accountIdFor(EVM_SEPOLIA_ID),
            });
          } catch {
            // skip this token for now
          }
        }
      }
    }
    // The extra test networks. One network being slow or down must not hide the others.
    const extraAssets = await Promise.all(
      extras.map(async (c): Promise<NomadAsset | null> => {
        try {
          const balance = await this.cfg.evmChains![c.id]!.getBalance(a.evm);
          return {
            symbol: c.nativeSymbol,
            name: c.nativeName,
            balance: formatEther(balance),
            fiatValueUsd: "0.00",
            network: c.name,
            chainId: c.id,
            accountId: accountIdFor(c.id),
          };
        } catch {
          return null;
        }
      })
    );
    for (const item of extraAssets) if (item) assets.push(item);
    if (this.cfg.xrp) {
      try {
        const info = await this.cfg.xrp.getAccountInfo(a.xrp);
        assets.push({
          symbol: "tXRP",
          name: "XRP Testnet",
          balance: formatDrops(info?.balanceDrops ?? 0n),
          fiatValueUsd: "0.00",
          network: "XRP Testnet",
          chainId: XRP_TESTNET_ID,
          accountId: accountIdFor(XRP_TESTNET_ID),
        });
      } catch {
        // XRP being unreachable must not hide the other networks
      }
    }
    if (this.cfg.tron) {
      try {
        const info = await this.cfg.tron.getAccount(a.tron);
        assets.push({
          symbol: "tTRX",
          name: "Tron Nile Testnet",
          balance: formatSun(info?.balanceSun ?? 0n),
          fiatValueUsd: "0.00",
          network: "Tron Nile Testnet",
          chainId: TRON_TESTNET_ID,
          accountId: accountIdFor(TRON_TESTNET_ID),
        });
      } catch {
        // Tron being unreachable must not hide the other networks
      }
    }
    return assets;
  }

  /** Total fiat value. Testnet coins are worthless, so this is always 0.00. */
  async getWalletBalance(): Promise<string> {
    await this.getAssets();
    return "0.00";
  }

  async getReceiveAddress(assetSymbol: string, chainId?: string, accountId?: string): Promise<string> {
    const chain = this.resolveChain(assetSymbol, chainId);
    if (accountId && accountId !== accountIdFor(chain)) throw invalid("That account does not exist on this network.");
    const a = await this.loadAddresses();
    return chain === BITCOIN_TESTNET_ID ? a.btcReceive : chain === XRP_TESTNET_ID ? a.xrp : chain === TRON_TESTNET_ID ? a.tron : a.evm;
  }

  // ---- transactions ----------------------------------------------------

  /** Validates the draft and estimates the fee. Nothing is signed. */
  async createTransaction(draft: NomadTransactionDraft): Promise<NomadSignedTransaction> {
    await this.prepare(draft);
    return { status: "created" };
  }

  /** Shows the owner a review and signs ONLY if they approve. */
  async signTransaction(draft: NomadTransactionDraft): Promise<NomadSignedTransaction> {
    await this.assertNotFrozen();
    const prepared = await this.prepare(draft);

    // Travel Pocket: refuse a send over the trip allowance before the owner is even asked.
    const pocketState = this.cfg.pocket ? await this.cfg.pocket.load() : null;
    // A speed-up replaces a payment that was already counted, so it must not be counted twice.
    // The Travel Pocket only measures Bitcoin and Sepolia. Other networks are blocked while a pocket is open (see prepare).
    const pocketChain: EngineChainId | null = prepared.chainId === BITCOIN_TESTNET_ID || prepared.chainId === EVM_SEPOLIA_ID ? prepared.chainId : null;
    const isReplacement = prepared.replacement === true || pocketChain === null;
    const spend = isReplacement ? ({ ok: true } as ReturnType<typeof checkSpend>) : checkSpend(pocketState, pocketChain as EngineChainId, prepared.review.amount, this.now());
    if (!spend.ok) throw invalid(spend.message);
    if (spend.note) prepared.review.pocketNote = spend.note;

    const approved = await this.cfg.approval.requestApproval(prepared.review);
    if (approved !== true) throw new NomadEngineError("rejected_signing", "You declined to sign this transaction.", true);
    await this.requireUnlocked(); // the wallet may have been locked while the review was open

    // Count it as spent now (signing is the commitment), re-reading in case the pocket changed meanwhile.
    if (this.cfg.pocket && !isReplacement) {
      const latest = await this.cfg.pocket.load();
      const again = checkSpend(latest, pocketChain as EngineChainId, prepared.review.amount, this.now());
      if (!again.ok) throw invalid(again.message);
      if (latest && spend.note) await this.cfg.pocket.save(recordSpend(latest, pocketChain as EngineChainId, prepared.review.amount));
    }

    if (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value as string);

    if (prepared.chainId === BITCOIN_TESTNET_ID) {
      const { rawHex, txid } = await this.withSeed((seed) => {
        const keys = { receive: deriveBitcoinTestnetKey(seed, 0, false), change: deriveBitcoinTestnetKey(seed, 0, true) };
        try {
          return signBitcoinPlan(prepared.btc, keys);
        } finally {
          this.wipeKey(keys.receive);
          this.wipeKey(keys.change);
        }
      });
      this.pending.set(txid, { chainId: BITCOIN_TESTNET_ID, raw: rawHex });
      return { status: "signed", txHash: txid, rawTransaction: rawHex };
    }

    if (prepared.chainId === TRON_TESTNET_ID) {
      const tronPlan = prepared.tron;
      const { signedHex, txId } = await this.withSeed((seed) => signTronPayment(tronPlan, deriveTronKey(seed, 0).privateKey));
      this.pending.set(txId, { chainId: TRON_TESTNET_ID, raw: signedHex });
      return { status: "signed", txHash: txId, rawTransaction: signedHex };
    }

    if (prepared.chainId === XRP_TESTNET_ID) {
      const xrpPlan = prepared.xrp;
      const { blobHex, hash: xrpHash } = await this.withSeed((seed) => signXrpPayment(xrpPlan, deriveXrpKey(seed, 0).privateKey));
      this.pending.set(xrpHash, { chainId: XRP_TESTNET_ID, raw: blobHex });
      return { status: "signed", txHash: xrpHash, rawTransaction: blobHex };
    }

    const { rawHex, hash } = await this.withSeed((seed) => signEvmTransfer(prepared.evm, deriveEvmKey(seed, 0).privateKey));
    this.pending.set(hash, { chainId: prepared.chainId, raw: rawHex });
    return { status: "signed", txHash: hash, rawTransaction: rawHex };
  }

  /**
   * Signs a plain-text message (EIP-191) with the first Ethereum key. This moves no money.
   * It does NOT ask for approval itself: the caller (Nomad Connect) must have shown the
   * owner the request and received a yes before calling this. Needs an unlocked wallet.
   */
  async signConnectMessage(message: string): Promise<{ address: string; signature: string }> {
    if (typeof message !== "string" || message.length === 0 || message.length > 2000) throw invalid("That message cannot be signed.");
    return this.withSeed(async (seed) => {
      const key = deriveEvmKey(seed, 0);
      const signature = await new Wallet(key.privateKey).signMessage(message);
      return { address: key.address, signature };
    });
  }

  /**
   * Signs ONE structured (EIP-712) message for Nomad Connect, only for the two shapes a marketplace
   * purchase needs: a BuyerAcceptance or a token Permit. Anything else is refused, so a bug in a
   * caller cannot turn this into a way to sign arbitrary typed data. It does NOT ask for approval:
   * the caller must have shown the owner the details and received a yes. Needs an unlocked wallet.
   */
  async signConnectTypedData(
    domain: TypedDataDomain,
    types: Record<string, TypedDataField[]>,
    value: Record<string, unknown>
  ): Promise<{ address: string; signature: string }> {
    await this.assertNotFrozen();
    const names = Object.keys(types ?? {});
    if (names.length !== 1 || !CONNECT_TYPED_ALLOWED.includes(names[0])) throw invalid("That kind of message cannot be signed.");
    if (!domain || typeof domain.chainId === "undefined" || !domain.verifyingContract) throw invalid("That message cannot be signed.");
    return this.withSeed(async (seed) => {
      const key = deriveEvmKey(seed, 0);
      const signature = await new Wallet(key.privateKey).signTypedData(domain, types, value);
      return { address: key.address, signature };
    });
  }

  // ---- Travel Pocket ---------------------------------------------------

  /** The current pocket, or null. An ended pocket is still returned (expired: true) so the app can offer to close it. */
  async getTravelPocket(): Promise<PocketStatus | null> {
    if (!this.cfg.pocket) return null;
    return describePocket(await this.cfg.pocket.load(), this.now());
  }

  /** Opens a pocket, replacing any earlier one. Needs an unlocked wallet. */
  async startTravelPocket(def: PocketDefinition): Promise<PocketStatus> {
    if (!this.cfg.pocket) throw noProvider("Travel Pocket storage");
    await this.requireUnlocked();
    const state = buildPocket(def, this.now());
    await this.cfg.pocket.save(state);
    return describePocket(state, this.now()) as PocketStatus;
  }

  /** Closes the pocket. Needs an unlocked wallet. */
  async endTravelPocket(): Promise<void> {
    if (!this.cfg.pocket) return;
    await this.requireUnlocked();
    await this.cfg.pocket.save(null);
  }

  /** Emergency Freeze: refuse anything that moves money while the owner has frozen the wallet. */
  private async assertNotFrozen(): Promise<void> {
    if (!this.cfg.freeze) return;
    let reason: string | null;
    try {
      reason = await this.cfg.freeze.blockedReason();
    } catch {
      // If the freeze state cannot be read, fail closed: do not sign.
      reason = "Nomad could not check the Emergency Freeze state, so it did not sign. Try again.";
    }
    if (reason) throw new NomadEngineError("rejected_signing", reason, true);
  }

  private now(): Date {
    return this.cfg.now ? this.cfg.now() : new Date();
  }

  /** Only broadcasts transactions this engine signed in this session. */
  async broadcastTransaction(signed: NomadSignedTransaction): Promise<NomadBroadcastResult> {
    const entry = signed.txHash ? this.pending.get(signed.txHash) : undefined;
    if (!entry || entry.raw !== signed.rawTransaction) {
      throw invalid("This wallet only sends transactions it has just signed. Create and approve the transaction again.");
    }
    const extra = findExtraChain(entry.chainId);
    const provider = entry.chainId === BITCOIN_TESTNET_ID ? this.cfg.bitcoin : entry.chainId === XRP_TESTNET_ID ? this.cfg.xrp : entry.chainId === TRON_TESTNET_ID ? this.cfg.tron : extra ? this.cfg.evmChains?.[extra.id] : this.cfg.evm;
    if (!provider) throw noProvider("blockchain");

    try {
      const txHash = await provider.broadcast(entry.raw);
      this.pending.delete(signed.txHash as string);
      return { txHash, status: "broadcasted", chainId: entry.chainId };
    } catch (error) {
      const failure = toFailure(error);
      return {
        txHash: signed.txHash as string,
        status: "failed",
        chainId: entry.chainId,
        failure: { code: "broadcast_failed", message: failure.message, recoverable: true },
      };
    }
  }

  private historyIssues: string[] = [];

  /** Problems from the last history load that did not stop it (for example one network's service being down). */
  getHistoryIssues(): string[] {
    return [...this.historyIssues];
  }

  async getTransactionHistory(accountId?: string): Promise<NomadTransactionHistoryItem[]> {
    const wantBtc = !accountId || accountId === accountIdFor(BITCOIN_TESTNET_ID);
    const wantEvm = !accountId || accountId === accountIdFor(EVM_SEPOLIA_ID);
    const wantExtras = this.configuredExtras().filter((c) => !accountId || accountId === accountIdFor(c.id));
    const wantXrp = !!this.cfg.xrp && (!accountId || accountId === accountIdFor(XRP_TESTNET_ID));
    const wantTron = !!this.cfg.tron && (!accountId || accountId === accountIdFor(TRON_TESTNET_ID));
    if (!wantBtc && !wantEvm && wantExtras.length === 0 && !wantXrp && !wantTron) throw invalid("That account does not exist.");
    const a = await this.loadAddresses();
    const items: NomadTransactionHistoryItem[] = [];

    // Asking for every account must not fail just because one network has no history source
    // (Sepolia history needs an indexer). Asking for one account explicitly still reports the problem.
    const explicit = !!accountId;
    // One network's history service being down must not hide the other network's activity.
    // Problems are kept in historyIssues so the screen can say what is missing.
    this.historyIssues = [];
    let tried = 0;
    let worked = 0;
    let firstError: unknown;
    const attempt = async (load: () => Promise<NomadTransactionHistoryItem[]>) => {
      tried += 1;
      try {
        items.push(...(await load()));
        worked += 1;
      } catch (error) {
        if (explicit) throw error;
        firstError = firstError ?? error;
        this.historyIssues.push(toFailure(error).message);
      }
    };
    if (wantBtc) {
      const btc = this.cfg.bitcoin;
      if (btc?.getHistory) await attempt(() => btc.getHistory!([a.btcReceive, a.btcChange]));
      else if (explicit) throw noProvider("Bitcoin transaction history");
    }
    if (wantEvm) {
      const evm = this.cfg.evm;
      if (evm?.getHistory) await attempt(() => evm.getHistory!(a.evm));
      else if (explicit) throw noProvider("Ethereum transaction history");
    }
    for (const chain of wantExtras) {
      const p = this.cfg.evmChains?.[chain.id];
      if (p?.getHistory) await attempt(() => p.getHistory!(a.evm));
      else if (explicit) throw noProvider(chain.name + " transaction history");
    }
    if (wantXrp) {
      const x = this.cfg.xrp;
      if (x?.getHistory) await attempt(() => x.getHistory!(a.xrp));
      else if (explicit) throw noProvider("XRP transaction history");
    }
    if (wantTron) {
      const t = this.cfg.tron;
      if (t?.getHistory) await attempt(() => t.getHistory!(a.tron));
      else if (explicit) throw noProvider("Tron transaction history");
    }
    // Only fail outright when nothing could be loaded at all.
    if (tried > 0 && worked === 0) throw firstError;
    return sortHistory(items);
  }

  /** Honest stub: recovery needs the recovery backend, which does not exist yet. */
  async restoreFromNomadAuthorization(
    _authorization: NomadRecoveryAuthorization
  ): Promise<NomadWalletProviderRestorationReceipt> {
    throw new NomadEngineError(
      "not_implemented",
      "Recovery restoration needs the recovery service, which is not built yet. No keys were changed.",
      false
    );
  }

  // ---- internals -------------------------------------------------------

  private clearSessionData(): void {
    this.addresses = null;
    this.pending.clear();
  }

  private async requireUnlocked(): Promise<void> {
    if (!(await this.cfg.session.isUnlocked())) {
      this.clearSessionData();
      throw locked();
    }
  }

  /** Runs `fn` with a fresh seed copy and always wipes it afterwards. */
  private async withSeed<T>(fn: (seed: Uint8Array) => T | Promise<T>): Promise<T> {
    await this.requireUnlocked();
    const seed = await this.cfg.session.getSeed();
    try {
      return await fn(seed);
    } finally {
      wipe(seed);
    }
  }

  private wipeKey(key: BitcoinKey): void {
    try {
      key.node.privateKey?.fill(0);
    } catch {
      /* best effort */
    }
  }

  /** Public addresses only. Cached until the wallet locks. */
  private async loadAddresses(): Promise<Addresses> {
    await this.requireUnlocked();
    if (this.addresses) return this.addresses;
    this.addresses = await this.withSeed((seed) => {
      const receive = deriveBitcoinTestnetKey(seed, 0, false);
      const change = deriveBitcoinTestnetKey(seed, 0, true);
      const result: Addresses = { btcReceive: receive.address, btcChange: change.address, evm: deriveEvmKey(seed, 0).address, xrp: deriveXrpKey(seed, 0).address, tron: deriveTronKey(seed, 0).address };
      this.wipeKey(receive);
      this.wipeKey(change);
      return result;
    });
    return this.addresses;
  }

  private resolveChain(assetSymbol?: string, chainId?: string): WalletChainId {
    let chain: WalletChainId | null = null;
    if (chainId) {
      if (chainId !== BITCOIN_TESTNET_ID && chainId !== EVM_SEPOLIA_ID && chainId !== XRP_TESTNET_ID && chainId !== TRON_TESTNET_ID && !findExtraChain(chainId)) {
        throw new NomadEngineError(
          "unsupported_chain",
          "This wallet is testnet-only. Only Bitcoin Testnet, Ethereum Sepolia and the other listed test networks are available.",
          true
        );
      }
      chain = chainId as WalletChainId;
    }
    const symbol = (assetSymbol ?? "").trim().toUpperCase();
    const bySymbol: WalletChainId | null = BTC_SYMBOLS.includes(symbol)
      ? BITCOIN_TESTNET_ID
      : EVM_SYMBOLS.includes(symbol)
        ? EVM_SEPOLIA_ID
        : XRP_SYMBOLS.includes(symbol)
          ? XRP_TESTNET_ID
          : TRON_SYMBOLS.includes(symbol)
            ? TRON_TESTNET_ID
            : findExtraChainBySymbol(symbol)?.id ?? null;
    if (!chain && !bySymbol) throw new NomadEngineError("unsupported_chain", "That asset is not supported on the testnet wallet.", true);
    if (chain && bySymbol && chain !== bySymbol) throw invalid("The asset does not belong to the selected network.");
    return (chain ?? bySymbol) as WalletChainId;
  }

  /** Builds a higher-fee replacement for one of our own payments that is still waiting. Nothing is signed here. */
  private async prepareSpeedUp(
    txid: string,
    to: string,
    priority: "economy" | "standard" | "priority" | undefined,
    a: { btcReceive: string; btcChange: string },
  ): Promise<Prepared> {
    const provider = this.cfg.bitcoin;
    if (!provider?.getTransaction) throw noProvider("Bitcoin speed-up");
    const tx = await provider.getTransaction(txid);
    if (tx.confirmed) throw invalid("This payment is already confirmed, so it cannot be sped up.");
    if (tx.inputs.length === 0 || tx.inputs.some((i) => i.sequence > RBF_SEQUENCE)) {
      throw invalid("This payment was sent without the option to replace it, so it cannot be sped up. Wait for it to confirm.");
    }
    const inputs: OwnedUtxo[] = tx.inputs.map((i) => {
      const kind = i.address === a.btcReceive ? "receive" : i.address === a.btcChange ? "change" : null;
      if (!kind) throw invalid("This payment uses coins that are not in this wallet, so it cannot be sped up.");
      return { txid: i.txid, vout: i.vout, value: i.value, kind };
    });
    const change = tx.outputs.filter((o) => o.address === a.btcChange);
    const others = tx.outputs.filter((o) => o.address !== a.btcChange);
    if (others.length !== 1 || change.length > 1) throw invalid("Only a payment to one recipient can be sped up.");
    if (others[0].address.toLowerCase() !== to.toLowerCase()) throw invalid("The recipient does not match the original payment.");

    const plan = planBitcoinReplacement({
      inputs,
      toAddress: others[0].address,
      amountSats: others[0].value,
      changeAddress: a.btcChange,
      oldChangeSats: change[0]?.value ?? 0n,
      oldFeeSats: tx.feeSats,
      oldVbytes: tx.vbytes,
      feeRateSatPerVb: await provider.getFeeRateSatPerVb(priority ?? "priority"),
    });
    return {
      chainId: BITCOIN_TESTNET_ID,
      btc: plan,
      replacement: true,
      review: {
        chainId: BITCOIN_TESTNET_ID,
        fromAddress: a.btcReceive,
        toAddress: plan.toAddress,
        amount: formatSats(plan.amountSats),
        assetSymbol: "tBTC",
        feeEstimate: formatSats(plan.feeSats),
        feeAssetSymbol: "tBTC",
        memo: `Speed-up: replaces the waiting payment ${txid.slice(0, 10)}… The recipient still gets the same amount; only the fee goes up.`,
      },
    };
  }

  private async prepare(draft: NomadTransactionDraft): Promise<Prepared> {
    await this.requireUnlocked();
    const chain = this.resolveChain(draft.fromAsset, draft.chainId);
    if (draft.fromAccountId && draft.fromAccountId !== accountIdFor(chain)) throw invalid("That account does not exist on this network.");
    const a = await this.loadAddresses();

    if (chain === BITCOIN_TESTNET_ID) {
      const provider = this.cfg.bitcoin;
      if (!provider) throw noProvider("Bitcoin");
      const to = assertBitcoinTestnetAddress(draft.toAddress);
      if (draft.replacesTxid) return this.prepareSpeedUp(draft.replacesTxid, to, draft.feePriority, a);
      const amountSats = parseBtcAmountToSats(draft.amount);

      const utxos: OwnedUtxo[] = [
        ...(await provider.getUtxos(a.btcReceive)).map((u) => ({ ...u, kind: "receive" as const })),
        ...(await provider.getUtxos(a.btcChange)).map((u) => ({ ...u, kind: "change" as const })),
      ];
      const plan = planBitcoinSend({
        utxos,
        toAddress: to,
        amountSats,
        feeRateSatPerVb: await provider.getFeeRateSatPerVb(draft.feePriority),
        changeAddress: a.btcChange,
      });
      return {
        chainId: BITCOIN_TESTNET_ID,
        btc: plan,
        review: {
          chainId: BITCOIN_TESTNET_ID,
          fromAddress: a.btcReceive,
          toAddress: to,
          amount: formatSats(amountSats),
          assetSymbol: "tBTC",
          feeEstimate: formatSats(plan.feeSats),
          feeAssetSymbol: "tBTC",
          memo: draft.memo,
        },
      };
    }

    if (chain === TRON_TESTNET_ID) {
      const tron = this.cfg.tron;
      if (!tron) throw noProvider("Tron");
      if (this.cfg.pocket && (await this.cfg.pocket.load())) {
        throw invalid("Tron payments are not covered by the Travel Pocket allowance yet, so they are blocked while a pocket is active.");
      }
      const amountSun = parseTrxToSun(draft.amount);
      const tronPlan = await planTronPayment(tron, a.tron, draft.toAddress.trim(), amountSun);
      return {
        chainId: TRON_TESTNET_ID,
        tron: tronPlan,
        review: {
          chainId: TRON_TESTNET_ID,
          fromAddress: a.tron,
          toAddress: tronPlan.to,
          amount: formatSun(amountSun),
          assetSymbol: "tTRX",
          feeEstimate: formatSun(tronPlan.maxFeeSun),
          feeAssetSymbol: "tTRX",
          memo: "The network fee is often free. This is the most it can cost" + (tronPlan.maxFeeSun > 1_000_000n ? ", including about 1 TRX to create a new Tron account." : "."),
        },
      };
    }

    if (chain === XRP_TESTNET_ID) {
      const xrp = this.cfg.xrp;
      if (!xrp) throw noProvider("XRP");
      if (this.cfg.pocket && (await this.cfg.pocket.load())) {
        throw invalid("XRP payments are not covered by the Travel Pocket allowance yet, so they are blocked while a pocket is active.");
      }
      const amountDrops = parseXrpToDrops(draft.amount);
      const tag = draft.memo && /^\d{1,10}$/.test(draft.memo.trim()) ? Number(draft.memo.trim()) : undefined;
      const xrpPlan = await planXrpPayment(xrp, a.xrp, draft.toAddress.trim(), amountDrops, tag);
      return {
        chainId: XRP_TESTNET_ID,
        xrp: xrpPlan,
        review: {
          chainId: XRP_TESTNET_ID,
          fromAddress: a.xrp,
          toAddress: xrpPlan.to,
          amount: formatDrops(amountDrops),
          assetSymbol: "tXRP",
          feeEstimate: formatDrops(xrpPlan.feeDrops),
          feeAssetSymbol: "tXRP",
          memo: tag !== undefined ? `Destination tag: ${tag}` : undefined,
        },
      };
    }

    const extra = findExtraChain(chain);
    const provider = extra ? this.cfg.evmChains?.[extra.id] : this.cfg.evm;
    if (!provider) throw noProvider(extra ? extra.name : "Ethereum");
    const to = assertEvmAddress(draft.toAddress);
    if (extra) {
      if (this.cfg.pocket && (await this.cfg.pocket.load())) {
        throw invalid(`Payments on ${extra.name} are not covered by the Travel Pocket allowance yet, so they are blocked while a pocket is active.`);
      }
      const amountWei = parseEthAmountToWei(draft.amount);
      const extraPlan = await planEvmTransfer(provider, a.evm, to, amountWei, extra.chainId);
      return {
        chainId: extra.id,
        evm: extraPlan,
        review: {
          chainId: extra.id,
          fromAddress: a.evm,
          toAddress: to,
          amount: formatEther(amountWei),
          assetSymbol: extra.nativeSymbol,
          feeEstimate: formatEther(extraPlan.maxFeeWei),
          feeAssetSymbol: extra.nativeSymbol,
          memo: draft.memo,
        },
      };
    }
    const token = findSepoliaToken(draft.fromAsset);
    if (token) {
      // The Travel Pocket allowance is measured in coin, not tokens, so tokens cannot be counted against it yet.
      if (this.cfg.pocket && (await this.cfg.pocket.load())) {
        throw invalid("Token payments are not covered by the Travel Pocket allowance yet, so they are blocked while a pocket is active.");
      }
      const units = parseTokenAmount(draft.amount, token.decimals);
      const tokenPlan = await planErc20Transfer(provider, a.evm, token, to, units);
      return {
        chainId: EVM_SEPOLIA_ID,
        evm: tokenPlan,
        review: {
          chainId: EVM_SEPOLIA_ID,
          fromAddress: a.evm,
          toAddress: to,
          amount: formatTokenAmount(units, token.decimals),
          assetSymbol: token.symbol,
          feeEstimate: formatEther(tokenPlan.maxFeeWei),
          feeAssetSymbol: "SepoliaETH",
          memo: draft.memo,
        },
      };
    }
    const valueWei = parseEthAmountToWei(draft.amount);
    const plan = await planEvmTransfer(provider, a.evm, to, valueWei);
    return {
      chainId: EVM_SEPOLIA_ID,
      evm: plan,
      review: {
        chainId: EVM_SEPOLIA_ID,
        fromAddress: a.evm,
        toAddress: to,
        amount: formatEther(valueWei),
        assetSymbol: "SepoliaETH",
        feeEstimate: formatEther(plan.maxFeeWei),
        feeAssetSymbol: "SepoliaETH",
        memo: draft.memo,
      },
    };
  }
}
