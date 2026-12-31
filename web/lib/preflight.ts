import {
  BaseError,
  ContractFunctionRevertedError,
  decodeErrorResult,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

const ERROR_ABI = [
  { type: "error", name: "ZeroAddress", inputs: [] },
  { type: "error", name: "EmptyName", inputs: [] },
  { type: "error", name: "UnknownToken", inputs: [] },
  { type: "error", name: "InvalidPreset", inputs: [] },
  { type: "error", name: "LaunchFeeTooLow", inputs: [] },
  { type: "error", name: "TransferFailed", inputs: [] },
  { type: "error", name: "Slippage", inputs: [] },
  { type: "error", name: "PoolMismatch", inputs: [] },
  { type: "error", name: "PoolPriceMismatch", inputs: [] },
  { type: "error", name: "NameTooLong", inputs: [] },
  { type: "error", name: "SymbolTooLong", inputs: [] },
  { type: "error", name: "MetadataTooLong", inputs: [] },
  { type: "error", name: "SaltUsed", inputs: [] },
  { type: "error", name: "NothingToCollect", inputs: [] },
  { type: "error", name: "OnlyLocker", inputs: [] },
  { type: "error", name: "MainTokenNotLocked", inputs: [] },
  { type: "error", name: "NothingToClaim", inputs: [] },
  { type: "error", name: "ClaimFailed", inputs: [] },
  { type: "error", name: "NothingToBuyback", inputs: [] },
  { type: "error", name: "ZeroFee", inputs: [] },
  { type: "error", name: "RecipientMismatch", inputs: [] },
  { type: "error", name: "ZeroAmount", inputs: [] },
  { type: "error", name: "SameBlockUnstake", inputs: [] },
  { type: "error", name: "InsufficientStake", inputs: [] },
  { type: "error", name: "PoolAlreadyDeployed", inputs: [] },
  { type: "error", name: "InvalidAsset", inputs: [] },
  { type: "error", name: "UnsupportedRewardAsset", inputs: [] },
  { type: "error", name: "OnlyBuybackExecutor", inputs: [] },
  { type: "error", name: "InvalidAmount", inputs: [] },
  { type: "error", name: "InvalidRoute", inputs: [] },
  { type: "error", name: "ZeroMinOut", inputs: [] },
  { type: "error", name: "TwapUnavailable", inputs: [] },
  { type: "error", name: "OnlyAuthorizedCollector", inputs: [] },
  { type: "error", name: "DividendFactoryAlreadyLocked", inputs: [] },
  { type: "error", name: "UnexpectedNft", inputs: [] },
  { type: "error", name: "ExclusionManagementDisabled", inputs: [] },
  { type: "error", name: "PayoutNotExpired", inputs: [] },
  { type: "error", name: "NativeNotAccepted", inputs: [] },
  { type: "error", name: "InsufficientGasForCollection", inputs: [] },
  { type: "error", name: "CollectionFailed", inputs: [] },
  { type: "error", name: "OnlyDividendPool", inputs: [] },
  { type: "error", name: "RoundTooEarly", inputs: [] },
] as const;

const PLAIN: Record<string, string> = {
  ZeroAddress: "A required address is missing.",
  EmptyName: "Name and ticker are required.",
  UnknownToken: "This token is not a launch from the current factory.",
  InvalidPreset: "Starting market cap preset is not valid.",
  LaunchFeeTooLow: "The launch fee is too low.",
  TransferFailed: "The OKB transfer failed.",
  Slippage: "The trade would miss the slippage limit.",
  PoolMismatch: "The Uniswap V3 pool does not match this launch.",
  PoolPriceMismatch: "The pool price does not match the selected starting market cap.",
  NameTooLong: "Name is too long.",
  SymbolTooLong: "Ticker is too long.",
  MetadataTooLong: "Metadata is too long.",
  SaltUsed: "That custom address was already used. Try again.",
  NothingToCollect: "No pool fees to collect yet.",
  OnlyLocker: "Only the LP locker can route pool fees.",
  MainTokenNotLocked: "Buyback & burn unlocks once the official platform token launches.",
  NothingToClaim: "No creator fees to claim.",
  ClaimFailed: "The creator fee claim failed.",
  NothingToBuyback: "No buyback balance is ready yet.",
  ZeroFee: "Collected fee amount is zero.",
  RecipientMismatch: "The fee recipient does not match this token.",
  ZeroAmount: "Enter an amount greater than zero.",
  SameBlockUnstake: "Unstake after the next block so flash-loan dividend sniping stays blocked.",
  InsufficientStake: "Unstake amount exceeds your staked balance.",
  PoolAlreadyDeployed: "The holder dividend pool is already active for this token.",
  InvalidAsset: "That reward asset is not valid for this pool.",
  UnsupportedRewardAsset: "That reward asset is not supported by this pool.",
  OnlyBuybackExecutor: "Only the designated buyback executor can run buybacks.",
  InvalidAmount: "Enter a valid non-zero amount within the available balance.",
  InvalidRoute: "The swap route is invalid.",
  ZeroMinOut: "A non-zero slippage floor (minimum output) is required.",
  TwapUnavailable: "Pool TWAP history is still warming up (minimum 60s window). Try again shortly.",
  OnlyAuthorizedCollector: "Only the contract owner, token creator, or fee recipient can run this collector action.",
  DividendFactoryAlreadyLocked: "The holder dividend factory is already locked.",
  UnexpectedNft: "Only OKPad launch positions can be locked here.",
  ExclusionManagementDisabled: "Dividend exclusions are fixed at launch and cannot be changed.",
  PayoutNotExpired: "That failed payout is still within the 90-day claim window.",
  NativeNotAccepted: "This dividend pool only accepts its configured ERC-20 reward asset.",
  InsufficientGasForCollection: "Gas limit was too low to collect LP fees inside syncRewards. Retry with a higher gas limit.",
  CollectionFailed: "LP fee collection inside syncRewards ran out of gas or failed. Try again shortly.",
  OnlyDividendPool: "For dividend tokens, only the HolderDividendPool may collect LP fees. Use Sync fees instead.",
  RoundTooEarly: "The current dividend round has not reached its 5-minute minimum window yet. Try again shortly.",
};

export function explainRevert(err: unknown, fallback = "The transaction would revert."): string {
  const named = namedRevert(err);
  if (named) return named;
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (/insufficient funds|insufficient balance/i.test(message)) return "Insufficient OKB balance.";
  if (/transfer amount exceeds balance|ERC20: insufficient/i.test(message)) return "Insufficient token balance.";
  // Uniswap's "STF": it could not pull the tokens, so the approval is missing or the balance changed.
  if (/\bSTF\b/.test(message)) return "Insufficient allowance or balance. The token approval didn't go through.";
  if (/Transaction too old/i.test(message)) return "This trade's time limit ran out. Nothing was traded. Try again for a new price.";
  if (/Too little received|slippage/i.test(message)) return "The trade would miss the slippage limit.";
  if (message) {
    const short = message.split("\n")[0]?.trim();
    if (short && short.length < 180) return short;
  }
  return fallback;
}

function namedRevert(err: unknown): string | null {
  if (err instanceof BaseError) {
    const reverted = err.walk((item) => item instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) {
      const name = reverted.data?.errorName || reverted.reason;
      if (name && PLAIN[name]) return PLAIN[name];
      if (reverted.reason) return reverted.reason;
    }
  }
  const data = revertData(err);
  if (data) {
    try {
      const decoded = decodeErrorResult({ abi: ERROR_ABI, data });
      if (decoded.errorName && PLAIN[decoded.errorName]) return PLAIN[decoded.errorName];
      if (decoded.errorName) return decoded.errorName;
    } catch {
      /* fall through */
    }
  }
  const message = err instanceof Error ? err.message : "";
  for (const [name, plain] of Object.entries(PLAIN)) {
    if (message.includes(name)) return plain;
  }
  return null;
}

function revertData(err: unknown): Hex | null {
  if (!err || typeof err !== "object") return null;
  const row = err as { data?: unknown; cause?: unknown };
  if (typeof row.data === "string" && row.data.startsWith("0x")) return row.data as Hex;
  if (row.cause) return revertData(row.cause);
  return null;
}

/** A check that never reached the contract. The send is stopped, and the user can try again. */
export const PREFLIGHT_UNREAD =
  "Couldn't check this with X Layer, so nothing was sent. Try again in a moment.";

export class PreflightUnreadError extends Error {
  override name = "PreflightUnreadError";
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : PREFLIGHT_UNREAD);
    this.cause = cause;
  }
}

export function isPreflightUnread(err: unknown): boolean {
  return err instanceof Error && err.name === "PreflightUnreadError";
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return "";
}

/** True when the node answered and the contract refused the call. Timeouts and HTTP failures are not reverts. */
export function isContractRevert(err: unknown): boolean {
  let cursor: unknown = err;
  for (let depth = 0; depth < 6 && cursor && typeof cursor === "object"; depth++) {
    const row = cursor as { name?: unknown; cause?: unknown; data?: unknown };
    if (row.name === "ContractFunctionRevertedError") return true;
    if (typeof row.data === "string" && row.data.startsWith("0x") && row.data.length >= 10) return true;
    cursor = row.cause;
  }
  const text = errorText(err);
  if (/timed? ?out|timeout|HTTP request failed|fetch failed|Failed to fetch|network error|ECONNREFUSED|429/i.test(text)) {
    return false;
  }
  return /execution reverted|reverted with/i.test(text);
}

export async function preflightContract(
  client: PublicClient,
  request: {
    account: Address;
    address: Address;
    abi: Abi;
    functionName: string;
    args?: readonly unknown[];
    value?: bigint;
  },
) {
  try {
    await client.simulateContract({
      account: request.account,
      address: request.address,
      abi: request.abi,
      functionName: request.functionName,
      args: request.args as never,
      value: request.value,
    });
  } catch (err) {
    if (!isContractRevert(err)) throw new PreflightUnreadError(err);
    throw new Error(explainRevert(err));
  }
}

/** One unread check is retried. A contract revert is not. */
export async function preflightContractRetry(
  client: PublicClient,
  request: Parameters<typeof preflightContract>[1],
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
) {
  try {
    await preflightContract(client, request);
  } catch (err) {
    if (!isPreflightUnread(err)) throw err;
    await wait(400);
    await preflightContract(client, request);
  }
}

