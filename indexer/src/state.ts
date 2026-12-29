/**
 * Structured indexer state: cursor checkpoint, decoded events, derived token,
 * quote and dividend-pool records, and aggregate stats. Bigints are stored as
 * decimal strings so the JSON output is portable.
 */
import { WOKB } from "./config.js";
import { compareEvents, type IndexedEvent } from "./decode.js";

export const STATE_VERSION = 1;

export interface Cursor {
  /** Last block fully processed (inclusive). Null before the first sync. */
  lastBlock: number | null;
  lastBlockHash: string | null;
  updatedAt: string | null;
}

export interface TokenRecord {
  address: string;
  name: string;
  symbol: string;
  metadataURI: string;
  creator: string;
  feeRecipient: string;
  pool: string;
  positionId: string;
  quote: string;
  startingMc: string;
  extraTaxBps: number;
  launchedAtBlock: number;
  launchTx: string;
  lpLocked: boolean;
  dividendPool: string | null;
  initialBuy: { buyer: string; amountIn: string; tokensOut: string } | null;
  feesRoutedOkbWei: string;
  feeRouteCount: number;
  taxCollectedWei: string;
  taxedBuys: number;
  taxedSells: number;
}

export interface QuoteRecord {
  quote: string;
  allowed: boolean;
  decimals: number;
  presets: [string, string, string];
  updatedAtBlock: number;
}

export interface DividendPoolRecord {
  launchToken: string;
  pool: string;
  /** Uniswap V3 pool excluded from dividends (automatic-dividends PoolDeployed only; null for legacy events). */
  v3Pool: string | null;
  /** Single reward asset of the pool, zero address for native OKB (null for legacy events). */
  rewardAsset: string | null;
  deployedAtBlock: number;
  deployTx: string;
}

export interface IndexerStats {
  tokenCount: number;
  eventCount: number;
  eventsByName: Record<string, number>;
  eventsByContract: Record<string, number>;
  lpLockedCount: number;
  feeRouteCount: number;
  /** Sum of FeeRouted.totalFee (OKB-paired fees), wei. */
  feeRoutedOkbWei: string;
  creatorShareOkbWei: string;
  treasuryShareOkbWei: string;
  buybackShareOkbWei: string;
  buybackAccumulatedOkbWei: string;
  buybackBurnCount: number;
  creatorFeesClaimedOkbWei: string;
  treasuryFeesClaimedOkbWei: string;
  quoteFeeRouteCount: number;
  taxedBuyCount: number;
  taxedSellCount: number;
  taxCollectedWei: string;
  dividendPoolCount: number;
  allowedQuoteCount: number;
  unknownLogCount: number;
  warnings: string[];
}

export interface IndexerState {
  version: number;
  network: string;
  chainId: number;
  startBlock: number;
  cursor: Cursor;
  tokens: TokenRecord[];
  quotes: QuoteRecord[];
  dividendPools: DividendPoolRecord[];
  events: IndexedEvent[];
  stats: IndexerStats;
}

function emptyStats(): IndexerStats {
  return {
    tokenCount: 0,
    eventCount: 0,
    eventsByName: {},
    eventsByContract: {},
    lpLockedCount: 0,
    feeRouteCount: 0,
    feeRoutedOkbWei: "0",
    creatorShareOkbWei: "0",
    treasuryShareOkbWei: "0",
    buybackShareOkbWei: "0",
    buybackAccumulatedOkbWei: "0",
    buybackBurnCount: 0,
    creatorFeesClaimedOkbWei: "0",
    treasuryFeesClaimedOkbWei: "0",
    quoteFeeRouteCount: 0,
    taxedBuyCount: 0,
    taxedSellCount: 0,
    taxCollectedWei: "0",
    dividendPoolCount: 0,
    allowedQuoteCount: 0,
    unknownLogCount: 0,
    warnings: [],
  };
}

export function createEmptyState(chainId: number, startBlock: bigint): IndexerState {
  return {
    version: STATE_VERSION,
    network: "xlayer",
    chainId,
    startBlock: Number(startBlock),
    cursor: { lastBlock: null, lastBlockHash: null, updatedAt: null },
    tokens: [],
    quotes: [],
    dividendPools: [],
    events: [],
    stats: emptyStats(),
  };
}

function str(event: IndexedEvent, key: string): string {
  const value = event.args[key];
  return value === undefined ? "" : String(value);
}

function big(event: IndexedEvent, key: string): bigint {
  const value = event.args[key];
  return value === undefined || value === "" ? 0n : BigInt(String(value));
}

/**
 * Append new events (deduplicated by id) and rebuild all derived records.
 * Rebuilding from the full event list keeps derived state consistent after
 * resumes and reorg rollbacks.
 */
export function applyEvents(state: IndexerState, incoming: IndexedEvent[], unknownLogs = 0): number {
  const seen = new Set(state.events.map((e) => e.id));
  let added = 0;
  for (const event of incoming) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    state.events.push(event);
    added++;
  }
  state.events.sort(compareEvents);
  rebuildDerived(state, state.stats.unknownLogCount + unknownLogs);
  return added;
}

/** Drop every event above the given block (used for reorg rollback) and rebuild. */
export function rollbackAbove(state: IndexerState, block: number): number {
  const before = state.events.length;
  state.events = state.events.filter((e) => e.blockNumber <= block);
  rebuildDerived(state, state.stats.unknownLogCount);
  return before - state.events.length;
}

export function rebuildDerived(state: IndexerState, unknownLogCount = 0): void {
  const tokens = new Map<string, TokenRecord>();
  const quotes = new Map<string, QuoteRecord>();
  const pools = new Map<string, DividendPoolRecord>();
  const stats = emptyStats();
  stats.unknownLogCount = unknownLogCount;
  const sums = {
    feeRoutedOkb: 0n,
    creatorShareOkb: 0n,
    treasuryShareOkb: 0n,
    buybackShareOkb: 0n,
    buybackAccumulated: 0n,
    creatorClaimed: 0n,
    treasuryClaimed: 0n,
    taxCollected: 0n,
  };
  const warn = (message: string) => {
    if (stats.warnings.length < 100) stats.warnings.push(message);
  };

  // PositionLocked is emitted by LpLocker before TokenLaunched in the same launch
  // transaction, so launches are applied first and every other event afterwards.
  const ordered = [
    ...state.events.filter((e) => e.contract === "DirectLaunchFactory" && e.eventName === "TokenLaunched"),
    ...state.events.filter((e) => !(e.contract === "DirectLaunchFactory" && e.eventName === "TokenLaunched")),
  ];
  for (const event of ordered) {
    stats.eventCount++;
    stats.eventsByName[event.eventName] = (stats.eventsByName[event.eventName] ?? 0) + 1;
    stats.eventsByContract[event.contract] = (stats.eventsByContract[event.contract] ?? 0) + 1;
    const key = event.contract + "." + event.eventName;

    switch (key) {
      case "DirectLaunchFactory.TokenLaunched": {
        const address = str(event, "token");
        const existing = tokens.get(address);
        tokens.set(address, {
          address,
          name: str(event, "name"),
          symbol: str(event, "symbol"),
          metadataURI: str(event, "metadataURI"),
          creator: str(event, "creator"),
          feeRecipient: str(event, "feeRecipient"),
          pool: str(event, "pool"),
          positionId: str(event, "positionId"),
          quote: existing?.quote ?? WOKB,
          startingMc: str(event, "startingMcOkb"),
          extraTaxBps: existing?.extraTaxBps ?? 0,
          launchedAtBlock: event.blockNumber,
          launchTx: event.transactionHash,
          lpLocked: existing?.lpLocked ?? false,
          dividendPool: existing?.dividendPool ?? null,
          initialBuy: existing?.initialBuy ?? null,
          feesRoutedOkbWei: "0",
          feeRouteCount: 0,
          taxCollectedWei: "0",
          taxedBuys: 0,
          taxedSells: 0,
        });
        break;
      }
      case "DirectLaunchFactory.QuotedLaunch": {
        const token = tokens.get(str(event, "token"));
        if (!token) {
          warn("QuotedLaunch for unknown token " + str(event, "token") + " at block " + event.blockNumber);
          break;
        }
        token.quote = str(event, "quote");
        token.startingMc = str(event, "startingMc");
        token.extraTaxBps = Number(event.args.extraTaxBps ?? 0);
        break;
      }
      case "DirectLaunchFactory.QuoteConfigured": {
        const quote = str(event, "quote");
        quotes.set(quote, {
          quote,
          allowed: Boolean(event.args.allowed),
          decimals: Number(event.args.decimals ?? 0),
          presets: [str(event, "preset0"), str(event, "preset1"), str(event, "preset2")],
          updatedAtBlock: event.blockNumber,
        });
        break;
      }
      case "DirectLaunchFactory.InitialBuy":
      case "DirectLaunchFactory.InitialQuoteBuy": {
        const token = tokens.get(str(event, "token"));
        if (!token) break;
        token.initialBuy = {
          buyer: str(event, "buyer"),
          amountIn: event.eventName === "InitialBuy" ? str(event, "okbIn") : str(event, "quoteIn"),
          tokensOut: str(event, "tokensOut"),
        };
        break;
      }
      case "LpLocker.PositionLocked": {
        const token = tokens.get(str(event, "token"));
        if (!token) {
          warn("PositionLocked for unknown token " + str(event, "token") + " at block " + event.blockNumber);
          break;
        }
        if (token.positionId !== str(event, "tokenId")) {
          warn("PositionLocked tokenId mismatch for " + token.address + " at block " + event.blockNumber);
        }
        token.lpLocked = true;
        break;
      }
      case "FeeRouter.FeeRouted":
      case "FeeRouter.QuoteFeeRouted": {
        const total = big(event, "totalFee");
        const creator = big(event, "creatorShare");
        const treasury = big(event, "treasuryShare");
        const buyback = big(event, "buybackShare");
        if (creator + treasury + buyback !== total) {
          warn(event.eventName + " split does not sum to totalFee in " + event.id);
        }
        if (event.eventName === "FeeRouted") {
          stats.feeRouteCount++;
          sums.feeRoutedOkb += total;
          sums.creatorShareOkb += creator;
          sums.treasuryShareOkb += treasury;
          sums.buybackShareOkb += buyback;
          const token = tokens.get(str(event, "token"));
          if (token) {
            token.feesRoutedOkbWei = (BigInt(token.feesRoutedOkbWei) + total).toString();
            token.feeRouteCount++;
          }
        } else {
          stats.quoteFeeRouteCount++;
        }
        break;
      }
      case "FeeRouter.BuybackAccumulated":
        sums.buybackAccumulated += big(event, "amount");
        break;
      case "FeeRouter.BuybackAndBurn":
      case "FeeRouter.QuoteBuybackAndBurn":
        stats.buybackBurnCount++;
        break;
      case "FeeRouter.CreatorFeesClaimed":
        sums.creatorClaimed += big(event, "amount");
        break;
      case "FeeRouter.TreasuryFeesClaimed":
        sums.treasuryClaimed += big(event, "amount");
        break;
      case "TaxRouter.TaxedBuy":
      case "TaxRouter.TaxedSell": {
        const tax = big(event, "taxQuote");
        sums.taxCollected += tax;
        if (event.eventName === "TaxedBuy") stats.taxedBuyCount++;
        else stats.taxedSellCount++;
        const token = tokens.get(str(event, "token"));
        if (token) {
          token.taxCollectedWei = (BigInt(token.taxCollectedWei) + tax).toString();
          if (event.eventName === "TaxedBuy") token.taxedBuys++;
          else token.taxedSells++;
        }
        break;
      }
      case "HolderDividendFactory.PoolDeployed": {
        const launchToken = str(event, "launchToken");
        pools.set(launchToken, {
          launchToken,
          pool: str(event, "pool"),
          v3Pool: event.args.v3Pool !== undefined ? str(event, "v3Pool") : null,
          rewardAsset: event.args.rewardAsset !== undefined ? str(event, "rewardAsset") : null,
          deployedAtBlock: event.blockNumber,
          deployTx: event.transactionHash,
        });
        const token = tokens.get(launchToken);
        if (token) token.dividendPool = str(event, "pool");
        break;
      }
      default:
        break;
    }
  }

  const tokenList = [...tokens.values()].sort((a, b) => a.launchedAtBlock - b.launchedAtBlock);
  state.tokens = tokenList;
  state.quotes = [...quotes.values()].sort((a, b) => a.quote.localeCompare(b.quote));
  state.dividendPools = [...pools.values()].sort((a, b) => a.deployedAtBlock - b.deployedAtBlock);
  stats.tokenCount = tokenList.length;
  stats.lpLockedCount = tokenList.filter((t) => t.lpLocked).length;
  stats.dividendPoolCount = pools.size;
  stats.allowedQuoteCount = state.quotes.filter((q) => q.allowed).length;
  stats.feeRoutedOkbWei = sums.feeRoutedOkb.toString();
  stats.creatorShareOkbWei = sums.creatorShareOkb.toString();
  stats.treasuryShareOkbWei = sums.treasuryShareOkb.toString();
  stats.buybackShareOkbWei = sums.buybackShareOkb.toString();
  stats.buybackAccumulatedOkbWei = sums.buybackAccumulated.toString();
  stats.creatorFeesClaimedOkbWei = sums.creatorClaimed.toString();
  stats.treasuryFeesClaimedOkbWei = sums.treasuryClaimed.toString();
  stats.taxCollectedWei = sums.taxCollected.toString();
  state.stats = stats;
}
