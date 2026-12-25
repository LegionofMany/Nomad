/**
 * engine/evm.ts
 *
 * Plans and signs native-coin transfers on Ethereum SEPOLIA (testnet) using
 * EIP-1559 transactions. Fee caps and a balance check run before signing.
 */

import { Interface, Transaction, Wallet, getAddress } from "ethers";
import type { EvmToken } from "./tokens";
import type { EvmChainProvider } from "./types";
import { SEPOLIA_CHAIN_ID } from "./types";
import { invalid } from "./errors";

const MAX_FEE_PER_GAS_WEI = 1_000n * 1_000_000_000n; // 1000 gwei cap
const MIN_GAS_LIMIT = 21_000n;

export interface EvmTransferPlan {
  from: string;
  to: string;
  valueWei: bigint;
  nonce: number;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  chainId: number;
  maxFeeWei: bigint;
  /** Contract call data. Only set for token transfers. */
  data?: string;
  /** Set for token transfers: the token, who gets it and how much (in the token's smallest unit). */
  token?: { symbol: string; address: string; decimals: number };
  recipient?: string;
  tokenAmount?: bigint;
}

const ERC20 = new Interface(["function transfer(address to, uint256 value) returns (bool)"]);

export async function planEvmTransfer(
  provider: EvmChainProvider,
  from: string,
  to: string,
  valueWei: bigint,
  chainId: number = SEPOLIA_CHAIN_ID
): Promise<EvmTransferPlan> {
  const [nonce, fees, estimate, balance] = await Promise.all([
    provider.getNonce(from),
    provider.getFeeData(),
    provider.estimateGas({ from, to, value: valueWei }),
    provider.getBalance(from),
  ]);

  if (fees.maxFeePerGas <= 0n || fees.maxFeePerGas > MAX_FEE_PER_GAS_WEI) {
    throw invalid("The network fee is unusually high or unavailable, so the send was blocked. Try again later.");
  }
  if (fees.maxPriorityFeePerGas > fees.maxFeePerGas) {
    throw invalid("The network returned inconsistent fee data. Try again.");
  }

  let gasLimit = estimate + estimate / 10n; // 10% safety margin
  if (gasLimit < MIN_GAS_LIMIT) gasLimit = MIN_GAS_LIMIT;

  const maxFeeWei = gasLimit * fees.maxFeePerGas;
  if (balance < valueWei + maxFeeWei) throw invalid("Insufficient funds to cover the amount and the network fee.");

  return {
    from,
    to,
    valueWei,
    nonce,
    gasLimit,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    chainId,
    maxFeeWei,
  };
}

/** Plans a token transfer: a call to the token contract, with no ether sent. Nothing is signed. */
export async function planErc20Transfer(
  provider: EvmChainProvider,
  from: string,
  token: EvmToken,
  recipient: string,
  amount: bigint
): Promise<EvmTransferPlan> {
  if (!provider.getTokenBalance) throw invalid("Token balances are not available from the connected network service.");
  if (amount <= 0n) throw invalid("The amount must be more than zero.");
  const contract = getAddress(token.address.toLowerCase());
  const to = getAddress(recipient.toLowerCase());
  const data = ERC20.encodeFunctionData("transfer", [to, amount]);

  const [nonce, fees, estimate, ethBalance, tokenBalance] = await Promise.all([
    provider.getNonce(from),
    provider.getFeeData(),
    provider.estimateGas({ from, to: contract, value: 0n, data }),
    provider.getBalance(from),
    provider.getTokenBalance(token.address, from),
  ]);

  if (fees.maxFeePerGas <= 0n || fees.maxFeePerGas > MAX_FEE_PER_GAS_WEI) {
    throw invalid("The network fee is unusually high or unavailable, so the send was blocked. Try again later.");
  }
  if (fees.maxPriorityFeePerGas > fees.maxFeePerGas) throw invalid("The network returned inconsistent fee data. Try again.");
  if (tokenBalance < amount) throw invalid(`There is not enough ${token.symbol} in this wallet for this payment.`);

  let gasLimit = estimate + estimate / 5n; // 20% margin: token contracts vary more than plain transfers
  if (gasLimit < MIN_GAS_LIMIT) gasLimit = MIN_GAS_LIMIT;
  const maxFeeWei = gasLimit * fees.maxFeePerGas;
  if (ethBalance < maxFeeWei) throw invalid("You need a little Sepolia ETH in this wallet to pay the network fee.");

  return {
    from,
    to: contract,
    valueWei: 0n,
    nonce,
    gasLimit,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    chainId: SEPOLIA_CHAIN_ID,
    maxFeeWei,
    data,
    token: { symbol: token.symbol, address: contract, decimals: token.decimals },
    recipient: to,
    tokenAmount: amount,
  };
}

export async function signEvmTransfer(plan: EvmTransferPlan, privateKey: string): Promise<{ rawHex: string; hash: string }> {
  const wallet = new Wallet(privateKey);
  if (wallet.address !== plan.from) throw invalid("Signing key does not match the sending account.");

  const rawHex = await wallet.signTransaction({
    type: 2,
    chainId: plan.chainId,
    nonce: plan.nonce,
    to: plan.to,
    value: plan.valueWei,
    ...(plan.data ? { data: plan.data } : {}),
    gasLimit: plan.gasLimit,
    maxFeePerGas: plan.maxFeePerGas,
    maxPriorityFeePerGas: plan.maxPriorityFeePerGas,
  });

  const parsed = Transaction.from(rawHex);
  if (!parsed.hash || parsed.from !== plan.from || parsed.chainId !== BigInt(plan.chainId) || parsed.data !== (plan.data ?? "0x")) {
    throw invalid("The signed transaction failed its self-check and was discarded.");
  }
  return { rawHex, hash: parsed.hash };
}
