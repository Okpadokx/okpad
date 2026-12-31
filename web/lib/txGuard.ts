/**
 * The last check before a wallet opens. Every transaction and every signature on the site goes through
 * this file, and lib/__tests__/walletCalls.test.ts fails if one does not.
 *
 * It assumes the page data is hostile. What it compares against comes from two places only: addresses
 * written into this build, and X Layer itself, read past OKPad's own server (see independentClient).
 * The call is encoded and decoded again first, so what is checked is what the wallet receives.
 *
 * This cannot help when the site's own JavaScript is replaced: whoever does that can remove the guard.
 * The content security policy (lib/csp.ts) and the hosting account protect against that.
 */
import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeFunctionData,
  formatUnits,
  http,
  keccak256,
  type Abi,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { erc20Abi, feeRouterAbi, holderDividendFactoryAbi, holderDividendPoolAbi, launchpadAbi, lpLockerAbi, quoteConfigAbi, swapRouterAbi, taxRouterAbi } from "./abi.ts";
import { CHAINS, rpcUrlsFor } from "./chains.ts";
import { PINNED_CODE_HASHES } from "./codeHashes.ts";
import { APP_DOMAIN, LAUNCH_FEE_OKB, POOL_FEE, ZERO_ADDRESS } from "./config.ts";
import { formatQuote, formatTokens, parseOkb, pillAddr } from "./format.ts";
import { guardSession } from "./guardSession.ts";
import { hopPath } from "./hopPath.ts";
import { launchMinTokens } from "./launchMath.ts";
import { quoteByAddress, type QuoteAsset } from "./quotes.ts";
import { siteVersionState } from "./siteVersion.ts";
import { ALL_SUITES, CURRENT_SUITE, takesPairCoins, type ProtocolSuite } from "./suites.ts";
import { cleanDisplayText } from "./tokenText.ts";

export const GUARD_CHAIN_ID = 196;
/** A price older than this is not good enough to sign against. */
export const MAX_QUOTE_AGE_MS = 60_000;
/** More than any real amount on the site, and far below the "unlimited" approvals drainers ask for. */
export const MAX_APPROVAL = 1n << 128n;
const MAX_EXTRA_TAX_BPS = 500;
/** SwapRouter02's own name for itself, used while it unwraps OKB for the seller. */
const ROUTER_ITSELF = "0x0000000000000000000000000000000000000002";
const READ_TIMEOUT_MS = 12_000;
/** Shorter for a sale, because it has a second place to ask. */
const SALE_READ_TIMEOUT_MS = 7_000;
const NODE_TIMEOUT_MS = 4_500;
const LOCK_LIMIT_MS = 180_000;

export type GuardRule =
  | "chain" | "account" | "target" | "function" | "approval" | "recipient" | "value" | "min-out" | "provenance"
  | "code" | "mismatch" | "stale-price" | "stale-page" | "other-tab" | "unread" | "message";

/** A refusal. The message is written for the person at the screen and is shown as it is. */
export class TxGuardError extends Error {
  rule: GuardRule;
  constructor(rule: GuardRule, message: string) {
    super(message);
    this.name = "TxGuardError";
    this.rule = rule;
  }
}

function refuse(rule: GuardRule, message: string): never {
  throw new TxGuardError(rule, message);
}

export type TradeIntent = {
  kind: "trade";
  side: "buy" | "sell";
  token: Address;
  /** Ticker on the screen. Must be the one stored on chain. */
  symbol?: string;
  quote: Address;
  /** Decimals the typed amount was read with. */
  quoteDecimals?: number;
  extraTaxBps: number;
  payWithOkb: boolean;
  amountIn: bigint;
  minOut: bigint;
  /** When the price behind minOut was read, in ms. */
  quotedAt: number;
};
export type LaunchIntent = {
  kind: "launch";
  name: string;
  symbol: string;
  quote: Address;
  buyAmount: bigint;
  /** Who earns the creator fees: the zero address means the launching wallet. */
  feeRecipient: Address;
  extraTaxBps: number;
  /** Which starting market cap was picked. Required for a pair with another OKPad coin. */
  preset?: number;
};
export type GuardIntent =
  | TradeIntent
  | LaunchIntent
  /** amount 0 clears an old approval. */
  | { kind: "approve"; amount: bigint; for: TradeIntent | LaunchIntent }
  | { kind: "collect-fees"; token: Address }
  | { kind: "claim-fees"; quote: Address | null }
  | { kind: "claim-dividends" }
  | { kind: "sync-dividends" }
  | { kind: "bind-referrer"; referrer: Address }
  | { kind: "claim-referral"; asset: Address | null };

export type TxRequest = {
  account: Address;
  chain?: { id: number } | null;
  address: Address;
  abi: Abi | readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
  gas?: bigint;
};

type LaunchInfo = { token: Address; symbol: string; quote: Address; extraTaxBps: number; createdAt: bigint };
/** What X Layer says, never what a page or server says. */
export type ChainFacts = {
  /** The contracts that launched the token. */
  launched?: { suite: ProtocolSuite; info: LaunchInfo };
  /** The contracts whose dividend factory made this pool. */
  poolSuite?: ProtocolSuite;
  /** For a launch priced in another OKPad coin: what the launch contract takes, and what that coin is. */
  pairCoin?: { config: readonly [boolean, number, bigint, bigint, bigint]; launched: { suite: ProtocolSuite; info: LaunchInfo } };
};

const same = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const router = () => CHAINS.mainnet.swapRouter02 as Address;
const wokb = () => CHAINS.mainnet.wokb as Address;
const label = (suite: ProtocolSuite) => (suite.legacy ? " " + suite.label : "");
const VAULT = (process.env.NEXT_PUBLIC_REFERRAL_VAULT_ADDRESS || "").trim();
const VAULT_ABI = [
  { type: "function", name: "bindReferrer", stateMutability: "nonpayable", inputs: [{ type: "address" }], outputs: [] },
  { type: "function", name: "claimNative", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "claim", stateMutability: "nonpayable", inputs: [{ type: "address" }], outputs: [] },
] as const;

/** Every contract a transaction may go to or give an approval to, apart from tokens and dividend pools. */
export function pinnedContracts(): { name: string; address: Address }[] {
  return [
    { name: "Uniswap SwapRouter02", address: router() },
    ...ALL_SUITES.flatMap((suite) => [
      { name: `${suite.label} factory`, address: suite.factory },
      { name: `${suite.label} FeeRouter`, address: suite.feeRouter },
      { name: `${suite.label} LpLocker`, address: suite.lpLocker },
      { name: `${suite.label} TaxRouter`, address: suite.taxRouter },
      { name: `${suite.label} HolderDividendFactory`, address: suite.dividendFactory },
    ]),
  ];
}

function readCall(abi: Abi | readonly unknown[], data: Hex): { functionName: string; args: readonly unknown[] } {
  try {
    const { functionName, args } = decodeFunctionData({ abi: abi as Abi, data });
    return { functionName, args: (args ?? []) as readonly unknown[] };
  } catch {
    return refuse("function", "Stopped: this request calls something OKPad never asks for. Nothing was sent.");
  }
}

function wantFunction(got: string, want: string) {
  if (got !== want) refuse("function", "Stopped: this request does something other than what you pressed. Nothing was sent.");
}
function wantTarget(got: string, want: string) {
  if (!same(got, want)) refuse("target", "Stopped: this request goes to a contract that isn't OKPad's. Nothing was sent.");
}
function wantValue(got: bigint, want: bigint) {
  if (got !== want) refuse("value", "Stopped: the OKB in this request isn't what the page shows. Nothing was sent.");
}
function want(ok: boolean, what: string) {
  if (!ok) refuse("mismatch", `Stopped: the ${what} in this request isn't what the page shows. Nothing was sent.`);
}
function wantRecipient(got: unknown, account: Address) {
  if (!same(got, account)) refuse("recipient", "Stopped: this request would pay a wallet that isn't yours. Nothing was sent.");
}

/** Both sides are cleaned the same way, so a ticker with odd characters can't stop its holders from selling. */
const shownSymbol = (raw: string) => cleanDisplayText(cleanDisplayText(raw, 20), 20) || "TOKEN";

/** Facts about a trade that must hold before either its approval or the trade itself. */
function tradeRules(intent: TradeIntent, facts: ChainFacts) {
  const launched = facts.launched ?? refuse("provenance", NOT_OURS);
  const { info, suite } = launched;
  const asset = quoteByAddress(intent.quote) ?? refuse("mismatch", "Stopped: this token's pair coin isn't one OKPad supports. Nothing was sent.");
  want(same(info.token, intent.token), "token");
  want(same(info.quote, intent.quote), "pair coin");
  want(Number(info.extraTaxBps) === intent.extraTaxBps, "token tax");
  if (asset.kind === "coin" && !takesPairCoins(suite)) refuse("mismatch", NO_PAIR_COIN);
  want(intent.quoteDecimals === undefined || intent.quoteDecimals === asset.decimals, "amount");
  want(intent.symbol === undefined || shownSymbol(intent.symbol) === shownSymbol(info.symbol), "token name");
  if (intent.amountIn <= 0n) refuse("value", "Stopped: there is no amount to trade. Nothing was sent.");
  if (intent.minOut <= 0n) refuse("min-out", "Stopped: this trade has no lowest amount you would accept. Nothing was sent.");
  const native = asset.kind === "okb" || intent.payWithOkb;
  const taxed = intent.extraTaxBps > 0;
  return {
    asset,
    suite,
    native,
    taxed,
    spender: taxed ? suite.taxRouter : router(),
    spends: intent.side === "sell" ? intent.token : native ? null : intent.quote,
  };
}

function checkTrade(to: Address, call: { functionName: string; args: readonly unknown[] }, value: bigint, account: Address, intent: TradeIntent, facts: ChainFacts) {
  const { native, taxed, spender, asset } = tradeRules(intent, facts);
  const buy = intent.side === "buy";
  wantTarget(to, spender);
  wantValue(value, buy && native ? intent.amountIn : 0n);
  const wantMin = (min: unknown) => {
    if (typeof min !== "bigint" || min <= 0n || min < intent.minOut) refuse("min-out", "Stopped: this trade could pay you less than the page shows. Nothing was sent.");
  };

  if (taxed) {
    // The tax contract always pays whoever calls it, so there is no recipient to check.
    wantFunction(call.functionName, buy ? (asset.kind === "okb" ? "buyWithOkb" : "buyWithQuote") : "sellForQuote");
    want(same(call.args[0], intent.token), "token");
    if (call.args.length === 3) want(call.args[1] === intent.amountIn, "amount");
    wantMin(call.args[call.args.length - 1]);
    return;
  }

  let swap = call;
  let paysRouter = false;
  if (!buy && native) {
    wantFunction(call.functionName, "multicall");
    const parts = call.args[0] as readonly Hex[];
    if (parts.length !== 2) refuse("function", "Stopped: this request has extra steps in it. Nothing was sent.");
    swap = readCall(swapRouterAbi, parts[0]!);
    const unwrap = readCall(swapRouterAbi, parts[1]!);
    wantFunction(unwrap.functionName, "unwrapWETH9");
    wantMin(unwrap.args[0]);
    wantRecipient(unwrap.args[1], account);
    paysRouter = true;
  }
  const hop = native && asset.kind !== "okb";
  wantFunction(swap.functionName, hop ? "exactInput" : "exactInputSingle");
  const p = swap.args[0] as {
    path?: Hex; tokenIn?: Address; tokenOut?: Address; fee?: number; recipient: Address; amountIn: bigint; amountOutMinimum: bigint; sqrtPriceLimitX96?: bigint;
  };
  want(p.amountIn === intent.amountIn, "amount");
  wantMin(p.amountOutMinimum);
  if (paysRouter) want(same(p.recipient, ROUTER_ITSELF), "route");
  else wantRecipient(p.recipient, account);
  if (hop) {
    want(same(p.path, hopPath(intent.quote, intent.token, buy)), "route");
    return;
  }
  const money = asset.kind === "okb" ? wokb() : intent.quote;
  want(same(p.tokenIn, buy ? money : intent.token) && same(p.tokenOut, buy ? intent.token : money), "token");
  want(Number(p.fee) === POOL_FEE && p.sqrtPriceLimitX96 === 0n, "route");
}

/** Another OKPad coin as the pair: X Layer must agree with the row in this build on every point that sets the price. */
function pairCoinRules(asset: QuoteAsset, facts: ChainFacts) {
  if (!takesPairCoins(CURRENT_SUITE)) refuse("mismatch", NO_PAIR_COIN);
  const { config, launched } = facts.pairCoin ?? refuse("provenance", NO_PAIR_COIN);
  const [allowed, decimals, ...sizes] = config;
  if (!allowed) refuse("mismatch", `Stopped: ${asset.symbol} can't be used as a pair right now. Nothing was sent. Choose another pair.`);
  want(Number(decimals) === asset.decimals && sizes.every((size, i) => size === asset.presets[i]?.amount), "starting market cap");
  if (!takesPairCoins(launched.suite) || !same(launched.info.token, asset.address)) refuse("provenance", NO_PAIR_COIN);
  if (!same(launched.info.quote, asset.base?.address) || Number(launched.info.extraTaxBps) !== 0) refuse("mismatch", NO_PAIR_COIN);
}

function launchRules(intent: LaunchIntent, facts: ChainFacts) {
  const asset = quoteByAddress(intent.quote) ?? refuse("mismatch", "Stopped: that pair coin isn't one OKPad supports. Nothing was sent.");
  if (asset.kind === "coin") pairCoinRules(asset, facts);
  if (intent.extraTaxBps < 0 || intent.extraTaxBps > MAX_EXTRA_TAX_BPS) refuse("mismatch", "Stopped: that token tax is above OKPad's 5% limit. Nothing was sent.");
  return { asset, native: asset.kind === "okb", fee: parseOkb(LAUNCH_FEE_OKB) };
}

/** Every rule that needs no network. Throws TxGuardError when one fails. */
export function checkCall(request: TxRequest, intent: GuardIntent, facts: ChainFacts): void {
  const { account, address: to } = request;
  const value = request.value ?? 0n;
  const data = encodeFunctionData({ abi: request.abi as Abi, functionName: request.functionName, args: request.args } as never) as Hex;
  if (!request.chain || request.chain.id !== GUARD_CHAIN_ID) refuse("chain", WRONG_CHAIN);

  switch (intent.kind) {
    case "trade":
      return checkTrade(to, readCall(intent.extraTaxBps > 0 ? taxRouterAbi : swapRouterAbi, data), value, account, intent, facts);
    case "approve": {
      const call = readCall(erc20Abi, data);
      wantFunction(call.functionName, "approve");
      wantValue(value, 0n);
      let token: Address | null, spender: Address, needed: bigint;
      if (intent.for.kind === "trade") {
        const rules = tradeRules(intent.for, facts);
        [token, spender, needed] = [rules.spends, rules.spender, intent.for.amountIn];
      } else {
        const rules = launchRules(intent.for, facts);
        [token, spender, needed] = [rules.native ? null : intent.for.quote, CURRENT_SUITE.factory, intent.for.buyAmount];
      }
      if (!token) refuse("approval", "Stopped: paying with OKB never needs an approval. Nothing was sent.");
      wantTarget(to, token);
      if (!same(call.args[0], spender)) refuse("approval", "Stopped: this would let a contract that isn't OKPad's take your coins. Nothing was sent.");
      const amount = call.args[1] as bigint;
      if (amount !== intent.amount || (amount !== 0n && amount !== needed) || amount >= MAX_APPROVAL) {
        refuse("approval", "Stopped: this approval is for more than this trade needs. Nothing was sent.");
      }
      return;
    }
    case "launch": {
      const { native, fee, asset } = launchRules(intent, facts);
      const call = readCall(launchpadAbi, data);
      wantTarget(to, CURRENT_SUITE.factory);
      wantFunction(call.functionName, "launchQuoted");
      wantValue(value, fee + (native ? intent.buyAmount : 0n));
      const [name, symbol, , recipient, preset, , minTokens, quote, taxBps, quoteBuy] = call.args;
      want(name === intent.name && symbol === intent.symbol, "token name");
      if (!same(recipient, intent.feeRecipient)) refuse("recipient", "Stopped: the creator fees would go to a wallet you didn't choose. Nothing was sent.");
      want(same(quote, intent.quote), "pair coin");
      want(Number(taxBps) === intent.extraTaxBps, "token tax");
      want(quoteBuy === (native ? 0n : intent.buyAmount), "first buy");
      if (intent.buyAmount > 0n && (minTokens as bigint) <= 0n) refuse("min-out", "Stopped: the first buy has no lowest amount set. Nothing was sent.");
      if (intent.preset !== undefined || asset.kind === "coin") want(Number(preset) === intent.preset, "starting market cap");
      if (asset.kind === "coin" && (minTokens as bigint) < launchMinTokens(intent.buyAmount, asset.presets[Number(preset)]?.amount ?? 0n)) {
        refuse("min-out", "Stopped: the first buy could get you fewer tokens than the page shows. Nothing was sent.");
      }
      return;
    }
    case "collect-fees": {
      const launched = facts.launched ?? refuse("provenance", NOT_OURS);
      const call = readCall(lpLockerAbi, data);
      wantTarget(to, launched.suite.lpLocker);
      wantFunction(call.functionName, "collectFeesForToken");
      want(same(call.args[0], intent.token), "token");
      return wantValue(value, 0n);
    }
    case "claim-fees": {
      const suite = ALL_SUITES.find((row) => same(row.feeRouter, to));
      if (!suite) return wantTarget(to, "");
      if (intent.quote && quoteByAddress(intent.quote)?.kind === "coin" && !takesPairCoins(suite)) refuse("mismatch", NO_PAIR_COIN);
      const call = readCall(feeRouterAbi, data);
      wantFunction(call.functionName, intent.quote ? "claimCreatorFeesQuote" : "claimCreatorFees");
      if (intent.quote) want(same(call.args[0], intent.quote) && Boolean(quoteByAddress(intent.quote)), "coin");
      return wantValue(value, 0n);
    }
    case "claim-dividends":
    case "sync-dividends":
      if (!facts.poolSuite) refuse("provenance", "Stopped: this payout contract wasn't made by OKPad. Nothing was sent.");
      wantFunction(readCall(holderDividendPoolAbi, data).functionName, intent.kind === "claim-dividends" ? "claim" : "syncRewards");
      return wantValue(value, 0n);
    case "bind-referrer":
    case "claim-referral": {
      if (!VAULT) refuse("target", "Referrals aren't active on OKPad yet. Nothing was sent.");
      const call = readCall(VAULT_ABI, data);
      wantTarget(to, VAULT);
      if (intent.kind === "bind-referrer") {
        wantFunction(call.functionName, "bindReferrer");
        want(same(call.args[0], intent.referrer), "referrer");
      } else {
        wantFunction(call.functionName, intent.asset ? "claim" : "claimNative");
        if (intent.asset) want(same(call.args[0], intent.asset), "coin");
      }
      return wantValue(value, 0n);
    }
    default:
      return refuse("function", "Stopped: this request calls something OKPad never asks for. Nothing was sent.");
  }
}

/** One or two plain lines: what leaves, the least that comes back, and which contract does it. */
export function describeCall(request: TxRequest, intent: GuardIntent, facts: ChainFacts): string {
  const contract = (name: string, address: string = request.address) => ` Contract: ${name}, ${pillAddr(address)}.`;
  if (intent.kind === "trade") {
    const { asset, native, taxed, suite } = tradeRules(intent, facts);
    const symbol = cleanDisplayText(facts.launched!.info.symbol, 20) || "tokens";
    const money = native ? "OKB" : asset.symbol;
    const units = native ? 18 : asset.decimals;
    const buy = intent.side === "buy";
    const out = buy ? `${formatTokens(intent.minOut)} ${symbol}` : `${formatQuote(intent.minOut, units, 6)} ${money}`;
    const pay = buy ? `${formatUnits(intent.amountIn, units)} ${money}` : `${formatUnits(intent.amountIn, 18)} ${symbol}`;
    return `You send ${pay} and get at least ${out}.` + contract(taxed ? "OKPad TaxRouter" + label(suite) : "Uniswap router");
  }
  if (intent.kind === "approve") {
    const spender = (request.args?.[0] ?? "") as string;
    const selling = intent.for.kind === "trade" && intent.for.side === "sell";
    const asset = quoteByAddress(intent.for.quote)!;
    const symbol = selling ? cleanDisplayText(facts.launched?.info.symbol, 20) || "tokens" : asset.symbol;
    const name = intent.for.kind === "launch" ? "OKPad factory" : same(spender, router()) ? "Uniswap router" : "OKPad TaxRouter";
    if (intent.amount === 0n) return `This clears an old ${symbol} approval. Nothing leaves your wallet.` + contract(name, spender);
    return `This lets one contract take ${formatUnits(intent.amount, selling ? 18 : asset.decimals)} ${symbol} and no more.` + contract(name, spender);
  }
  if (intent.kind === "launch") {
    const { asset, native, fee } = launchRules(intent, facts);
    const okb = fee + (native ? intent.buyAmount : 0n);
    const extra = !native && intent.buyAmount > 0n ? ` and ${formatUnits(intent.buyAmount, asset.decimals)} ${asset.symbol}` : "";
    return `You send ${formatUnits(okb, 18)} OKB${extra}, and ${intent.symbol} is created.` + contract("OKPad factory");
  }
  const names: Record<string, string> = {
    "collect-fees": "OKPad LpLocker", "claim-fees": "OKPad FeeRouter", "claim-dividends": "OKPad dividend pool", "sync-dividends": "OKPad dividend pool",
  };
  return "Only the network fee leaves your wallet." + contract(names[intent.kind] ?? "OKPad ReferralVault");
}

const NO_PAIR_COIN = "Stopped: that OKPad coin can't be used as a pair here. Nothing was sent.";
const NOT_OURS = "Stopped: OKPad's contracts did not launch this token. Nothing was sent.";
const WRONG_CHAIN = "Switch your wallet to X Layer (chain 196) and try again. Nothing was sent.";
const UNREAD = "Couldn't check this with X Layer, so nothing was sent. Try again in a moment.";

function timed<T>(promise: Promise<T>, ms = READ_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TxGuardError("unread", UNREAD)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

const clients = new WeakMap<object, PublicClient>();

type RpcArgs = { method: string; params?: unknown };

/**
 * A contract saying no is an answer. Anything else means the next source should be asked.
 */
export function isRevert(error: unknown): boolean {
  let at: unknown = error;
  for (let depth = 0; at && depth < 8; depth += 1) {
    const { name, code, message, data } = at as { name?: string; code?: unknown; message?: string; data?: { code?: unknown; message?: string } };
    if (name === "TxGuardError") return false;
    if (name === "ContractFunctionRevertedError" || code === 3 || data?.code === 3 || /execution reverted/i.test(`${message ?? ""} ${data?.message ?? ""}`)) return true;
    at = (at as { cause?: unknown }).cause;
  }
  return false;
}

/** Asks one source after another, starting with the one that answered last, so a dead node costs its wait once. */
function inTurn(sources: ((args: RpcArgs) => Promise<unknown>)[]) {
  let first = 0;
  return async (args: RpcArgs): Promise<unknown> => {
    const start = first;
    for (let i = 0; i < sources.length; i += 1) {
      const at = (start + i) % sources.length;
      try {
        const answer = await timed(sources[at]!(args), NODE_TIMEOUT_MS);
        first = at;
        return answer;
      } catch (error) {
        if (isRevert(error)) {
          first = at;
          throw error;
        }
      }
    }
    // Never the last source's own error: wallets report an outage as -32603, which viem would turn into
    // "the contract said no". That told sellers their token was not ours and kept the way out closed.
    return refuse("unread", UNREAD);
  };
}

/**
 * X Layer read without OKPad's server in between: the public nodes first, then the person's own wallet.
 * The site's normal client asks /api/rpc first, so a tampered server could answer it with anything.
 */
export function independentClient(walletClient: Pick<WalletClient, "request">): PublicClient {
  const known = clients.get(walletClient);
  if (known) return known;
  const nodes = rpcUrlsFor(CHAINS.mainnet).map((url) => {
    const node = http(url, { timeout: NODE_TIMEOUT_MS, retryCount: 0 })({});
    return (args: RpcArgs) => node.request(args as never) as Promise<unknown>;
  });
  const request = inTurn([...nodes, (args) => walletClient.request(args as never) as Promise<unknown>]);
  const client = createPublicClient({ transport: custom({ request }, { retryCount: 0 }) }) as PublicClient;
  clients.set(walletClient, client);
  return client;
}

type Reader = Pick<PublicClient, "readContract" | "getCode">;
const launchedCache = new Map<string, NonNullable<ChainFacts["launched"]>>();

/** Which of our factories launched this token, asked of the factories themselves. */
async function readLaunch(client: Reader, token: Address, cache = launchedCache): Promise<NonNullable<ChainFacts["launched"]>> {
  const key = token.toLowerCase();
  const cached = cache.get(key);
  if (cached) return cached;
  let unread = false;
  const rows = await Promise.all(
    ALL_SUITES.map(async (suite) => {
      try {
        const info = (await client.readContract({ address: suite.factory, abi: launchpadAbi, functionName: "getTokenInfo", args: [token] })) as unknown as LaunchInfo;
        return info.createdAt > 0n && same(info.token, token) ? { suite, info } : null;
      } catch (error) {
        if (!isRevert(error)) unread = true;
        return null;
      }
    }),
  );
  const found = rows.find((row) => row !== null);
  if (found) {
    cache.set(key, found);
    return found;
  }
  return unread ? refuse("unread", UNREAD) : refuse("provenance", NOT_OURS);
}

/** What the launch contract new launches use says about a pair coin, and which contracts launched that coin. */
async function readPairCoin(client: Reader, coin: Address): Promise<NonNullable<ChainFacts["pairCoin"]>> {
  const [config, launched] = await Promise.all([
    client.readContract({ address: CURRENT_SUITE.factory, abi: quoteConfigAbi, functionName: "quoteConfig", args: [coin] }).catch((error: unknown) => refuse(isRevert(error) ? "provenance" : "unread", isRevert(error) ? NO_PAIR_COIN : UNREAD)),
    readLaunch(client, coin),
  ]);
  return { config, launched };
}

/** The pool names its token, and one of our dividend factories must name this pool back. */
async function readPoolSuite(client: Reader, pool: Address): Promise<ProtocolSuite> {
  let unread = false;
  const ask = async (run: () => Promise<unknown>) => {
    try {
      return await run();
    } catch (error) {
      if (!isRevert(error)) unread = true;
      return null;
    }
  };
  const token = await ask(() => client.readContract({ address: pool, abi: holderDividendPoolAbi, functionName: "launchToken" }));
  if (typeof token === "string") {
    for (const suite of ALL_SUITES) {
      const made = await ask(() => client.readContract({ address: suite.dividendFactory, abi: holderDividendFactoryAbi, functionName: "poolOf", args: [token as Address] }));
      if (same(made, pool) && !same(pool, ZERO_ADDRESS)) return suite;
    }
  }
  return unread ? refuse("unread", UNREAD) : refuse("provenance", "Stopped: this payout contract wasn't made by OKPad. Nothing was sent.");
}

const codeOk = new Set<string>();

/** The code at a contract must be the code we published. Checked once per page load and contract. */
export async function checkCode(client: Pick<PublicClient, "getCode">, address: Address, pins: Readonly<Record<string, string>> = PINNED_CODE_HASHES, seen = codeOk): Promise<void> {
  const key = address.toLowerCase();
  if (seen.has(key)) return;
  let code: Hex | undefined;
  try {
    code = await client.getCode({ address });
  } catch {
    refuse("unread", UNREAD);
  }
  const changed = "Stopped: the contract at this address isn't the one OKPad published. Nothing was sent. Please tell us on X.";
  if (!code || code === "0x") refuse("code", changed);
  if (Object.keys(pins).length > 0 && !same(pins[key], keccak256(code))) refuse("code", changed);
  seen.add(key);
}

/** False once the page shows another account than the one a request was made for. */
function stillShown(account: Address): boolean {
  const shown = guardSession();
  return shown === undefined || same(shown, account);
}

type GuardWallet = Pick<WalletClient, "writeContract" | "request" | "getChainId" | "getAddresses">;

async function checkWallet(walletClient: GuardWallet, account: Address) {
  const [chainId, accounts] = await timed(Promise.all([walletClient.getChainId(), walletClient.getAddresses()]));
  if (chainId !== GUARD_CHAIN_ID) refuse("chain", WRONG_CHAIN);
  if (!stillShown(account) || !accounts.some((row) => same(row, account))) {
    refuse("account", "Your wallet switched to another account, so this was stopped. Nothing was sent. Check the account and try again.");
  }
}

function checkFresh(intent: GuardIntent) {
  if (intent.kind !== "trade") return;
  const age = Date.now() - intent.quotedAt;
  if (!(age >= -5_000 && age <= MAX_QUOTE_AGE_MS)) refuse("stale-price", "That price is too old to trade on. Nothing was sent. Try again for a new one.");
}

/**
 * A tab left open since before a contract change must not keep sending. A launch needs a clear answer,
 * because the old factory would still take it. Everything else is tied to its token's own contracts.
 */
async function checkPage(intent: GuardIntent) {
  const state = await siteVersionState();
  const launch = intent.kind === "launch" || (intent.kind === "approve" && intent.for.kind === "launch");
  if (state === "old") refuse("stale-page", "OKPad was updated after you opened this page. Nothing was sent. Reload the page and try again.");
  if (state === "unknown" && launch) refuse("stale-page", "Couldn't check that this page is up to date. Nothing was sent. Reload the page and try again.");
}

let openHere = 0;

/** One OKPad tab at a time may have a request open, so two tabs can't both spend the same coins. */
async function inOneTab<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof window === "undefined" ? undefined : window.navigator?.locks;
  const counted = async () => {
    openHere += 1;
    try {
      return await run();
    } finally {
      openHere -= 1;
    }
  };
  if (!locks || openHere > 0) return counted();
  return new Promise<T>((resolve, reject) => {
    let granted = false;
    void locks
      .request("okpad-wallet-request", { ifAvailable: true }, async (lock) => {
        granted = true;
        if (!lock) refuse("other-tab", "Another OKPad tab has a request open in your wallet. Answer it or close that tab, then try again.");
        const done = counted();
        done.then(resolve, reject);
        // An abandoned prompt must not block every other tab for good.
        let timer: ReturnType<typeof setTimeout>;
        await Promise.race([done.catch(() => undefined), new Promise((end) => (timer = setTimeout(end, LOCK_LIMIT_MS)))]).finally(() => clearTimeout(timer));
      })
      // Some private windows have no locks at all. That must not stop anyone from selling.
      .catch((error) => (granted ? reject(error) : counted().then(resolve, reject)));
  });
}

export type GuardOptions = {
  walletClient: WalletClient;
  account: Address;
  /** Called with the plain summary right before the wallet opens. */
  onConfirm?: (summary: string) => void;
  /**
   * The site's normal client. Used for a sale only, and only when neither the public nodes nor the wallet
   * can read X Layer. Without it a node outage would lock people into a token. The contract, the wallet
   * that gets paid, the amount and the minimum are still checked against this build and the screen.
   */
  saleClient?: Reader;
  /** Tests only: where X Layer is read from, and which code hashes are pinned. walletCalls.test.ts keeps both out of the site. */
  client?: Reader;
  pins?: Readonly<Record<string, string>>;
};

const isSale = (intent: GuardIntent) => (intent.kind === "approve" ? intent.for : intent).kind === "trade" && ((intent.kind === "approve" ? intent.for : intent) as TradeIntent).side === "sell";
const FROM_SITE = " X Layer's public nodes didn't answer, so this was checked through OKPad's server. Compare the lowest amount with what you expect.";

/** `guarded({ walletClient, account }, intent).writeContract({ ... })` sends only what `intent` describes. */
export function guarded(options: GuardOptions, intent: GuardIntent) {
  return {
    async writeContract(asked: TxRequest): Promise<Hash> {
      // A private copy of the known fields: nothing can change after the checks, and nothing extra
      // (a data suffix, a delegation, another nonce) reaches the wallet unchecked.
      const request: TxRequest = {
        account: asked.account,
        chain: asked.chain,
        address: asked.address,
        abi: asked.abi,
        functionName: asked.functionName,
        args: structuredClone(asked.args),
        value: asked.value,
        gas: asked.gas,
      };
      const walletClient = options.walletClient as GuardWallet;
      const client = options.client ?? independentClient(walletClient);
      if (!same(request.account, options.account)) refuse("account", "Stopped: this request is for another account. Nothing was sent.");
      checkFresh(intent);
      await checkWallet(walletClient, options.account);

      const saleClient = isSale(intent) ? options.saleClient : undefined;
      let fromSite = false;
      /** Reads past our server. A sale that gets no answer there asks our server, and says so. */
      const read = async <T>(run: (from: Reader, own: boolean) => Promise<T>): Promise<T> => {
        try {
          return await timed(run(client, true), saleClient ? SALE_READ_TIMEOUT_MS : READ_TIMEOUT_MS);
        } catch (error) {
          if (!saleClient || !(error instanceof TxGuardError) || error.rule !== "unread") throw error;
          fromSite = true;
          return timed(run(saleClient, false));
        }
      };

      const facts: ChainFacts = {};
      const token = intent.kind === "trade" || intent.kind === "collect-fees" ? intent.token : intent.kind === "approve" && intent.for.kind === "trade" ? intent.for.token : null;
      // What our server says is never remembered, so the next attempt asks X Layer again.
      if (token) facts.launched = await read((from, own) => readLaunch(from, token, own ? launchedCache : new Map()));
      const launch = intent.kind === "launch" ? intent : intent.kind === "approve" && intent.for.kind === "launch" ? intent.for : null;
      if (launch && quoteByAddress(launch.quote)?.kind === "coin") facts.pairCoin = await read((from) => readPairCoin(from, launch.quote));
      if (intent.kind === "claim-dividends" || intent.kind === "sync-dividends") facts.poolSuite = await read((from) => readPoolSuite(from, request.address));
      checkCall(request, intent, facts);

      // For an approval the contract that gets the permission matters, not the token.
      const matters = intent.kind === "approve" ? (request.args![0] as Address) : facts.poolSuite ? facts.poolSuite.dividendFactory : request.address;
      await Promise.all([read((from, own) => checkCode(from, matters, options.pins, own && !options.pins ? codeOk : new Set())), timed(checkPage(intent))]);

      return inOneTab(async () => {
        // The checks above take a moment, and people switch accounts and networks in that moment.
        await checkWallet(walletClient, options.account);
        checkFresh(intent);
        options.onConfirm?.(describeCall(request, intent, facts) + (fromSite ? FROM_SITE : ""));
        return walletClient.writeContract(request as never);
      });
    },
  };
}

/** How long OKPad accepts a signed message for. */
export const MESSAGE_LIFETIME_MS = 5 * 60_000;

/**
 * Plain-text messages only. Each names okpad.family and carries its own time, so it means nothing to
 * another site and cannot be used here later. OKPad never asks for typed data or a raw hash, which is
 * what permit and order drainers need.
 */
export function checkMessage(message: string, now = Date.now()): void {
  const bad = (): never => refuse("message", "Stopped: this isn't a message OKPad asks people to sign.");
  if (!/^OKPad [A-Za-z ]+\n/.test(message)) bad();
  const lines = message.split("\n");
  if (lines[1] !== `Domain: ${APP_DOMAIN}`) bad();
  const stamp = /^(?:Timestamp|Issued at): (\d{13})$/m.exec(message);
  if (!stamp || Math.abs(now - Number(stamp[1])) > MESSAGE_LIFETIME_MS) bad();
}

export async function signOkpadMessage(walletClient: Pick<WalletClient, "signMessage">, account: Address, message: string): Promise<Hex> {
  checkMessage(message);
  if (!stillShown(account)) refuse("account", "Your wallet switched to another account. Check the account and try again.");
  return walletClient.signMessage({ account, message });
}
