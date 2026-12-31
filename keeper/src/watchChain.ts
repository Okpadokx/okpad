/**
 * Chain reads for the read-only watcher (watch.ts). Nothing here can sign or send a transaction.
 *
 * Every value is read at one block, so balances and the amounts owed always belong together.
 */
import { existsSync, readFileSync } from "node:fs";
import { decodeEventLog, decodeFunctionResult, encodeEventTopics, getAddress, isAddress, keccak256, parseAbi, type Abi, type Address, type Hex } from "viem";
import { WOKB } from "./config.js";
import { encodeCall } from "./chain.js";
import { isExecutionError, isRangeLimitError, RpcError, type RpcClient } from "./rpc.js";

export const ZERO = "0x0000000000000000000000000000000000000000" as Address;

export const watchAbi = parseAbi([
  "function owner() view returns (address)",
  "function pendingOwner() view returns (address)",
  // DirectLaunchFactory
  "function launchFeeOKB() view returns (uint256)",
  "function dividendFactory() view returns (address)",
  "function dividendFactoryLocked() view returns (bool)",
  "function tokenCount() view returns (uint256)",
  "function tokenAt(uint256 index) view returns (address)",
  "function allowedQuoteCount() view returns (uint256)",
  "function allowedQuotes(uint256 index) view returns (address)",
  "function quoteConfig(address quote) view returns (bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)",
  "function getTokenInfo(address token) view returns ((address token, address creator, address feeRecipient, string name, string symbol, string metadataURI, uint256 createdAt, address pool, uint256 positionId, uint256 startingMcOkb, bool tokenIsToken0, address quote, uint256 startingMc, uint16 extraTaxBps, uint8 quoteDecimals))",
  "function positionManager() view returns (address)",
  // FeeRouter
  "function platformTreasury() view returns (address)",
  "function factory() view returns (address)",
  "function locker() view returns (address)",
  "function taxRouter() view returns (address)",
  "function wiringLocked() view returns (bool)",
  "function taxRouterLocked() view returns (bool)",
  "function quoteRoutesLocked() view returns (bool)",
  "function mainToken() view returns (address)",
  "function mainTokenLocked() view returns (bool)",
  "function buybackCooldown() view returns (uint32)",
  "function buybackPacingWindow() view returns (uint32)",
  "function minBuybackOkb() view returns (uint256)",
  "function maxBuybackOkb() view returns (uint256)",
  "function buybackCallerReward() view returns (uint256)",
  "function buybackCallerRewardMaxBps() view returns (uint16)",
  "function buybackTwapWindow() view returns (uint32)",
  "function buybackMinTwapWindow() view returns (uint32)",
  "function buybackMaxDeviationBps() view returns (uint16)",
  "function quoteConversionRoutes(address quote) view returns (address intermediate, uint24 poolFee, uint24 secondPoolFee, uint16 maxDeviationBps, uint64 lastConvertTime, uint256 minQuoteAmount, uint256 maxQuoteAmount)",
  "function quoteRoutePaused(address quote) view returns (bool)",
  "function treasuryFees() view returns (uint256)",
  "function treasuryFeesQuote(address quote) view returns (uint256)",
  "function pendingBuybackOKB() view returns (uint256)",
  "function pendingBuybackQuote(address quote) view returns (uint256)",
  "function creatorFees(address recipient) view returns (uint256)",
  "function creatorFeesQuote(address recipient, address quote) view returns (uint256)",
  // LpLocker, dividend pools, ERC-20 and ERC-721
  "function factoryLocked() view returns (bool)",
  "function pendingTokenFees(address token) view returns (uint256)",
  "function poolOf(address launchToken) view returns (address)",
  "function rewardAsset() view returns (address)",
  "function totalReceived() view returns (uint256)",
  "function totalClaimed() view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
]);

/** Every event an owner action emits. Their tx hashes go into the alert. */
export const adminEventAbi = parseAbi([
  "event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner)",
  "event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)",
  "event LaunchFeeUpdated(uint256 launchFeeOKB)",
  "event DividendFactorySet(address indexed dividendFactory)",
  "event QuoteConfigured(address indexed quote, bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)",
  "event WiringLocked(address indexed factory, address indexed locker)",
  "event TaxRouterLocked(address indexed taxRouter)",
  "event TaxRouterSet(address indexed taxRouter)",
  "event FactorySet(address indexed factory)",
  "event MainTokenLocked(address indexed token)",
  "event BuybackScheduleUpdated(uint32 cooldown, uint32 pacingWindow, uint256 minBuybackOkb, uint256 maxBuybackOkb)",
  "event BuybackCallerRewardUpdated(uint256 callerRewardOkb, uint16 callerRewardMaxBps)",
  "event BuybackPriceGuardUpdated(uint32 twapWindow, uint32 minTwapWindow, uint16 maxDeviationBps)",
  "event QuoteConversionRouteUpdated(address indexed quote, uint24 poolFee, address indexed intermediate, uint24 secondPoolFee, uint16 maxDeviationBps, uint256 minQuoteAmount, uint256 maxQuoteAmount)",
  "event QuoteConversionRoutesLocked()",
  "event QuoteConversionRoutePaused(address indexed quote, bool paused)",
  "event QuoteConversionRouteProposed(address indexed quote, uint24 poolFee, address indexed intermediate, uint24 secondPoolFee, uint16 maxDeviationBps, uint256 minQuoteAmount, uint256 maxQuoteAmount, uint64 executeAfter)",
  "event QuoteConversionRouteCancelled(address indexed quote)",
]);

const ADMIN_TOPICS = adminEventAbi.map((e) => encodeEventTopics({ abi: [e] as Abi, eventName: e.name })[0] as string);

export interface WatchSuite {
  label: string;
  /** Contract name to address, as in the deployment manifest. */
  contracts: Record<string, Address>;
  /** The treasury the manifest records. It is immutable on-chain, so a difference is always serious. */
  treasury: Address | null;
}

interface ManifestRecord {
  version?: string;
  platformTreasury?: string;
  contracts?: Record<string, string>;
}

const REQUIRED = ["DirectLaunchFactory", "FeeRouter", "LpLocker", "HolderDividendFactory"] as const;

function suiteFrom(record: ManifestRecord, fallbackVersion: string, treasury: string | undefined): WatchSuite {
  const contracts: Record<string, Address> = {};
  for (const [name, value] of Object.entries(record.contracts ?? {})) {
    if (typeof value === "string" && isAddress(value)) contracts[name] = getAddress(value);
  }
  for (const name of REQUIRED) if (!contracts[name]) throw new Error(`Deployment manifest has no valid ${name}`);
  return {
    label: "V" + String(record.version ?? fallbackVersion),
    contracts,
    treasury: treasury && isAddress(treasury) ? getAddress(treasury) : null,
  };
}

/** The current deployment, V1.5 once it becomes previousV1_5, and any extra manifest that exists. */
export function loadSuites(manifestPaths: string[]): WatchSuite[] {
  const suites = new Map<string, WatchSuite>();
  for (const path of manifestPaths) {
    if (!existsSync(path)) continue;
    const m = JSON.parse(readFileSync(path, "utf8")) as ManifestRecord & { previousV1_5?: ManifestRecord };
    const found = [suiteFrom(m, "unknown", m.platformTreasury)];
    if (m.previousV1_5) found.push(suiteFrom(m.previousV1_5, "1.5", m.previousV1_5.platformTreasury ?? m.platformTreasury));
    for (const s of found) {
      const key = s.contracts.DirectLaunchFactory!.toLowerCase();
      if (!suites.has(key)) suites.set(key, s);
    }
  }
  if (suites.size === 0) throw new Error(`No deployment manifest found: ${manifestPaths.join(", ")}`);
  return [...suites.values()];
}

/** Facts about a launch that can never change, cached between runs. */
export interface TokenRecord {
  recipient: Address;
  quote: Address;
  positionId: string;
  dividendPool: Address;
}

export interface SolvencyLine {
  /** What is short, for example "FeeRouter native OKB". */
  what: string;
  has: string;
  owes: string;
}

export interface SuiteReading {
  /** Every admin-controlled value, as text, keyed by a readable name. */
  settings: Record<string, string>;
  codeHashes: Record<string, string>;
  tokens: Record<string, TokenRecord>;
  shortfalls: SolvencyLine[];
  /** FeeRouter balance per asset ("OKB" or a quote address). */
  feeBalances: Record<string, string>;
  /** Smallest change per asset that counts as large, a third of the smallest launch size (about 1,000 dollars). */
  feeFloors: Record<string, string>;
}

export interface AdminEvent {
  contract: string;
  name: string;
  args: Record<string, string>;
  tx: string;
  block: string;
}

export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  const concurrency = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 1;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : String(value);
}

export class SuiteReader {
  constructor(
    private readonly rpc: RpcClient,
    private readonly suite: WatchSuite,
    private readonly block: bigint,
    private readonly concurrency = 6,
  ) {}

  private async read<T>(to: Address, fn: string, args: readonly unknown[] = []): Promise<T> {
    const raw = await this.rpc.call({ to, data: encodeCall(watchAbi, fn, args) }, this.block);
    return decodeFunctionResult({ abi: watchAbi as Abi, functionName: fn, data: raw as Hex } as never) as T;
  }

  /** null when the contract does not have the function. A network failure still throws. */
  private async readOptional<T>(to: Address, fn: string, args: readonly unknown[] = []): Promise<T | null> {
    try {
      const raw = await this.rpc.call({ to, data: encodeCall(watchAbi, fn, args) }, this.block);
      if (raw === "0x") return null;
      return decodeFunctionResult({ abi: watchAbi as Abi, functionName: fn, data: raw as Hex } as never) as T;
    } catch (error) {
      if (error instanceof RpcError && isExecutionError(error)) return null;
      throw error;
    }
  }

  async run(cachedTokens: Record<string, TokenRecord>): Promise<SuiteReading> {
    const c = this.suite.contracts;
    const codeHashes: Record<string, string> = {};
    await mapLimit(Object.entries(c), this.concurrency, async ([name, address]) => {
      codeHashes[name] = keccak256((await this.rpc.getCode(address, this.block)) as Hex);
    });

    const count = Number(await this.read<bigint>(c.DirectLaunchFactory!, "allowedQuoteCount"));
    const quotes = await mapLimit(Array.from({ length: count }, (_, i) => BigInt(i)), this.concurrency, (i) =>
      this.read<Address>(c.DirectLaunchFactory!, "allowedQuotes", [i]).then(getAddress),
    );
    const { settings, presets } = await this.settings(quotes);
    const tokens = await this.tokens(cachedTokens);
    const { shortfalls, feeBalances } = await this.solvency(tokens, quotes);

    const feeFloors: Record<string, string> = {};
    for (const q of quotes) feeFloors[q === WOKB ? "OKB" : q] = (presets.get(q)! / 3n || 1n).toString();
    return { settings, codeHashes, tokens, shortfalls, feeBalances, feeFloors };
  }

  private async settings(quotes: Address[]): Promise<{ settings: Record<string, string>; presets: Map<Address, bigint> }> {
    const c = this.suite.contracts;
    const plan: [string, string][] = [];
    for (const name of ["DirectLaunchFactory", "FeeRouter", "LpLocker", "LaunchpadTokenDeployer", "HolderDividendFactory"]) {
      if (c[name]) plan.push([name, "owner"], [name, "pendingOwner"]);
    }
    for (const fn of ["launchFeeOKB", "dividendFactory", "dividendFactoryLocked"]) plan.push(["DirectLaunchFactory", fn]);
    for (const fn of [
      "platformTreasury", "factory", "locker", "taxRouter", "wiringLocked", "taxRouterLocked", "quoteRoutesLocked", "mainToken", "mainTokenLocked",
      "buybackCooldown", "buybackPacingWindow", "minBuybackOkb", "maxBuybackOkb", "buybackCallerReward", "buybackCallerRewardMaxBps",
      "buybackTwapWindow", "buybackMinTwapWindow", "buybackMaxDeviationBps",
    ]) plan.push(["FeeRouter", fn]);
    plan.push(["LpLocker", "factory"], ["LpLocker", "factoryLocked"], ["HolderDividendFactory", "taxRouter"]);
    if (c.LaunchpadTokenDeployer) plan.push(["LaunchpadTokenDeployer", "factory"]);

    const settings: Record<string, string> = {};
    await mapLimit(plan, this.concurrency, async ([name, fn]) => {
      const v = await this.readOptional<unknown>(c[name]!, fn);
      if (v !== null) settings[`${name}.${fn}`] = text(v);
    });

    const presets = new Map<Address, bigint>();
    await mapLimit(quotes, this.concurrency, async (q) => {
      const cfg = await this.read<readonly [boolean, number, bigint, bigint, bigint]>(c.DirectLaunchFactory!, "quoteConfig", [q]);
      presets.set(q, cfg[2]);
      settings[`quote ${q} allowed`] = text(cfg[0]);
      settings[`quote ${q} sizes`] = cfg.slice(1).map(text).join("/");
      if (q === WOKB) return;
      const r = await this.readOptional<readonly [Address, number, number, number, bigint, bigint, bigint]>(c.FeeRouter!, "quoteConversionRoutes", [q]);
      // Index 4 is lastConvertTime, which changes on every ordinary conversion.
      if (r) settings[`route ${q}`] = [r[0], r[1], r[2], r[3], r[5], r[6]].map(text).join("/");
      const paused = await this.readOptional<boolean>(c.FeeRouter!, "quoteRoutePaused", [q]);
      if (paused !== null) settings[`route ${q} paused`] = text(paused);
    });
    return { settings, presets };
  }

  private async tokens(cached: Record<string, TokenRecord>): Promise<Record<string, TokenRecord>> {
    const c = this.suite.contracts;
    const count = Number(await this.read<bigint>(c.DirectLaunchFactory!, "tokenCount"));
    const known = Object.keys(cached).length;
    // Launches are append-only, so only the new ones need reading.
    const start = known <= count ? known : 0;
    const out: Record<string, TokenRecord> = start === 0 ? {} : { ...cached };
    const added = await mapLimit(Array.from({ length: count - start }, (_, i) => BigInt(start + i)), this.concurrency, async (i) => {
      const token = getAddress(await this.read<Address>(c.DirectLaunchFactory!, "tokenAt", [i]));
      const info = await this.read<{ feeRecipient: Address; quote: Address; positionId: bigint }>(c.DirectLaunchFactory!, "getTokenInfo", [token]);
      const pool = await this.read<Address>(c.HolderDividendFactory!, "poolOf", [token]);
      const record: TokenRecord = {
        recipient: getAddress(info.feeRecipient),
        quote: getAddress(info.quote),
        positionId: info.positionId.toString(),
        dividendPool: getAddress(pool),
      };
      return [token, record] as const;
    });
    for (const [token, record] of added) out[token] = record;
    return out;
  }

  private balance(asset: Address, who: Address): Promise<bigint> {
    return asset === ZERO ? this.rpc.getBalance(who, this.block) : this.read<bigint>(asset, "balanceOf", [who]);
  }

  private async solvency(tokens: Record<string, TokenRecord>, quotes: Address[]) {
    const c = this.suite.contracts;
    const router = c.FeeRouter!;
    const locker = c.LpLocker!;
    const shortfalls: SolvencyLine[] = [];
    const short = (what: string, has: bigint, owes: bigint) => {
      if (has < owes) shortfalls.push({ what, has: has.toString(), owes: owes.toString() });
    };

    // FeeRouter: treasury, buyback and creator balances, per asset.
    const recipients = new Map<Address, Set<Address>>();
    for (const t of Object.values(tokens)) {
      if (!recipients.has(t.quote)) recipients.set(t.quote, new Set());
      recipients.get(t.quote)!.add(t.recipient);
    }
    const feeBalances: Record<string, string> = {};
    await mapLimit(quotes, this.concurrency, async (q) => {
      const native = q === WOKB;
      const owed = await Promise.all([
        native ? this.read<bigint>(router, "treasuryFees") : this.read<bigint>(router, "treasuryFeesQuote", [q]),
        native ? this.read<bigint>(router, "pendingBuybackOKB") : this.read<bigint>(router, "pendingBuybackQuote", [q]),
      ]);
      for (const r of recipients.get(q) ?? []) {
        owed.push(await (native ? this.read<bigint>(router, "creatorFees", [r]) : this.read<bigint>(router, "creatorFeesQuote", [r, q])));
      }
      const has = await this.balance(native ? ZERO : q, router);
      feeBalances[native ? "OKB" : q] = has.toString();
      short(`FeeRouter ${native ? "OKB" : q}`, has, owed.reduce((a, b) => a + b, 0n));
    });

    // LpLocker: it must still own every LP position and hold every parked fee. Dividend pools: what they still owe.
    const positionManager = getAddress(await this.read<Address>(locker, "positionManager"));
    await mapLimit(Object.entries(tokens), this.concurrency, async ([token, t]) => {
      const holder = await this.readOptional<Address>(positionManager, "ownerOf", [BigInt(t.positionId)]);
      if (holder === null || getAddress(holder) !== locker) short(`LpLocker LP position ${t.positionId} of ${token}`, 0n, 1n);
      const parked = await this.read<bigint>(locker, "pendingTokenFees", [token]);
      if (parked > 0n) short(`LpLocker parked fees of ${token}`, await this.balance(token as Address, locker), parked);
      if (t.dividendPool !== ZERO) {
        const [asset, received, claimed] = await Promise.all([
          this.read<Address>(t.dividendPool, "rewardAsset"),
          this.read<bigint>(t.dividendPool, "totalReceived"),
          this.read<bigint>(t.dividendPool, "totalClaimed"),
        ]);
        short(`Dividend pool ${t.dividendPool}`, await this.balance(getAddress(asset), t.dividendPool), received - claimed);
      }
    });
    shortfalls.sort((a, b) => a.what.localeCompare(b.what));
    return { shortfalls, feeBalances };
  }

  /** Owner actions between two blocks, in chunks the public RPCs accept. */
  async adminEvents(from: bigint, chunk = 100n): Promise<AdminEvent[]> {
    const names = new Map(Object.entries(this.suite.contracts).map(([n, a]) => [a.toLowerCase(), n]));
    const out: AdminEvent[] = [];
    let start = from;
    let size = chunk;
    while (start <= this.block) {
      const end = start + size - 1n < this.block ? start + size - 1n : this.block;
      let logs;
      try {
        logs = await this.rpc.getLogs({ fromBlock: start, toBlock: end, address: [...names.keys()], topics: [ADMIN_TOPICS] });
      } catch (error) {
        if (size > 1n && error instanceof RpcError && isRangeLimitError(error)) {
          size /= 2n;
          continue;
        }
        throw error;
      }
      for (const log of logs) {
        const d = decodeEventLog({ abi: adminEventAbi, data: log.data as Hex, topics: log.topics as [Hex, ...Hex[]] });
        const args: Record<string, string> = {};
        for (const [k, v] of Object.entries((d.args ?? {}) as Record<string, unknown>)) args[k] = text(v);
        out.push({
          contract: names.get(log.address.toLowerCase()) ?? log.address,
          name: d.eventName,
          args,
          tx: log.transactionHash,
          block: BigInt(log.blockNumber).toString(),
        });
      }
      start = end + 1n;
    }
    return out;
  }
}
