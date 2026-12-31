import { encodeFunctionData, decodeFunctionResult, type Address } from "viem";
import { CHAINS, type ChainKey } from "./chains";
import { MULTICALL3 } from "./config";
import { formatQuote, quotePerToken } from "./format";
import { allowExtraReads, getPublicClient, humanQuotePrice, nodeUnreachable } from "./rpc";
import { averageTick, PRICE_WINDOWS, pairCoinUsd } from "./pairCoinPrice";
import { QUOTE_ASSETS, quoteByAddress, type QuoteAsset } from "./quotes";
import type { TokenRow } from "./rpc";

const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as const;
const USDC = "0xB6CEceAB302E2E4948951eE7843FC24E92933061" as const;
const USDG = "0x4ae46a509F6b1D9056937BA4500cb143933D2dc8" as const;
const USDT0 = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736" as const;
const STABLES: { address: Address; decimals: number }[] = [
  { address: USDC, decimals: 6 },
  { address: USDG, decimals: 6 },
  { address: USDT0, decimals: 6 },
];
const FEES = [500, 3000, 10000, 100] as const;
const ZERO = "0x0000000000000000000000000000000000000000";

const factoryAbi = [
  {
    type: "function",
    name: "getPool",
    stateMutability: "view",
    inputs: [
      { name: "tokenA", type: "address" },
      { name: "tokenB", type: "address" },
      { name: "fee", type: "uint24" },
    ],
    outputs: [{ type: "address" }],
  },
] as const;

const poolReadAbi = [
  { type: "function", name: "token0", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "liquidity", stateMutability: "view", inputs: [], outputs: [{ type: "uint128" }] },
  {
    type: "function",
    name: "slot0",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "sqrtPriceX96", type: "uint160" },
      { name: "tick", type: "int24" },
      { name: "observationIndex", type: "uint16" },
      { name: "observationCardinality", type: "uint16" },
      { name: "observationCardinalityNext", type: "uint16" },
      { name: "feeProtocol", type: "uint8" },
      { name: "unlocked", type: "bool" },
    ],
  },
] as const;

const pairPoolAbi = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "owner", type: "address" }], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "observe",
    stateMutability: "view",
    inputs: [{ name: "secondsAgos", type: "uint32[]" }],
    outputs: [
      { name: "tickCumulatives", type: "int56[]" },
      { name: "secondsPerLiquidityCumulativeX128s", type: "uint160[]" },
    ],
  },
] as const;

const multicallAbi = [
  {
    type: "function",
    name: "aggregate3",
    stateMutability: "payable",
    inputs: [
      {
        name: "calls",
        type: "tuple[]",
        components: [
          { name: "target", type: "address" },
          { name: "allowFailure", type: "bool" },
          { name: "callData", type: "bytes" },
        ],
      },
    ],
    outputs: [
      {
        name: "returnData",
        type: "tuple[]",
        components: [
          { name: "success", type: "bool" },
          { name: "returnData", type: "bytes" },
        ],
      },
    ],
  },
] as const;

export function formatUsdMc(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "--";
  if (usd >= 1_000_000) return `~$${(usd / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (usd >= 1000) return `~$${(usd / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `~$${Math.round(usd).toLocaleString("en-US")}`;
}

export function quoteAmountLabel(asset: QuoteAsset, amount: bigint): string {
  const digits =
    asset.kind === "okb" || asset.id === "USDC"
      ? 0
      : asset.decimals <= 6
        ? 2
        : asset.decimals === 8
          ? 8
          : asset.decimals === 9
            ? 4
            : 2;
  return `${formatQuote(amount, asset.decimals, digits)} ${asset.symbol}`;
}

export function startingMcLabel(asset: QuoteAsset, amount: bigint, usdPrice: number): string {
  const units = Number(amount) / 10 ** asset.decimals;
  const usd = units * usdPrice;
  if (!Number.isFinite(usdPrice) || usdPrice <= 0 || !Number.isFinite(usd) || usd <= 0) return quoteAmountLabel(asset, amount);
  return formatUsdMc(usd);
}

export function fallbackUsdPrices(): Record<string, number> {
  const prices: Record<string, number> = {};
  for (const asset of QUOTE_ASSETS) prices[asset.id] = 0;
  return prices;
}

function plausibleUsd(asset: QuoteAsset, usd: number): boolean {
  if (!Number.isFinite(usd) || usd <= 0) return false;
  if (asset.kind === "okb") return usd >= 5 && usd <= 1_000;
  if (asset.kind === "usdc") return usd >= 0.95 && usd <= 1.05;
  if (asset.id === "xBTC") return usd >= 1_000 && usd <= 500_000;
  if (asset.id === "xETH") return usd >= 50 && usd <= 50_000;
  if (asset.id === "xSOL") return usd >= 1 && usd <= 5_000;
  if (asset.kind === "coin") return usd <= 20_000;
  return usd >= 0.01 && usd <= 20_000;
}

function spotUsd(sqrtPriceX96: bigint, token0: Address, asset: Address, assetDecimals: number, stableDecimals: number): number {
  if (sqrtPriceX96 === 0n) return 0;
  const priceX192 = sqrtPriceX96 * sqrtPriceX96;
  const q192 = 2n ** 192n;
  const assetIsToken0 = token0.toLowerCase() === asset.toLowerCase();
  const scale = 10n ** 12n;
  if (assetIsToken0) {
    const numer = priceX192 * 10n ** BigInt(assetDecimals) * scale;
    const denom = q192 * 10n ** BigInt(stableDecimals);
    return Number(numer / denom) / 1e12;
  }
  const numer = q192 * 10n ** BigInt(assetDecimals) * scale;
  const denom = priceX192 * 10n ** BigInt(stableDecimals);
  if (denom === 0n) return 0;
  return Number(numer / denom) / 1e12;
}

const MULTICALL_CHUNK = 48;

async function multicall(chainKey: ChainKey, calls: { target: Address; callData: `0x${string}` }[]) {
  if (calls.length === 0) return [];
  const client = getPublicClient(chainKey);
  const chunks: Array<{ target: Address; callData: `0x${string}` }[]> = [];
  for (let offset = 0; offset < calls.length; offset += MULTICALL_CHUNK) {
    chunks.push(calls.slice(offset, offset + MULTICALL_CHUNK));
  }
  const parts = await Promise.all(
    chunks.map(async (chunk) => {
      try {
        return (await client.readContract({
          address: MULTICALL3,
          abi: multicallAbi,
          functionName: "aggregate3",
          args: [chunk.map((call) => ({ target: call.target, allowFailure: true, callData: call.callData }))],
        })) as { success: boolean; returnData: `0x${string}` }[];
      } catch (error) {
        if (nodeUnreachable(error) || !allowExtraReads(chunk.length)) return chunk.map(() => ({ success: false, returnData: "0x" as `0x${string}` }));
        return Promise.all(
          chunk.map(async (call) => {
            try {
              const data = await client.call({ to: call.target, data: call.callData });
              return { success: true, returnData: (data.data || "0x") as `0x${string}` };
            } catch {
              return { success: false, returnData: "0x" as `0x${string}` };
            }
          }),
        );
      }
    }),
  );
  return parts.flat();
}

type PoolQuote = { usd: number; liquidity: bigint };

async function fetchOkxOkbUsd(): Promise<number> {
  const response = await fetch("https://www.okx.com/api/v5/market/ticker?instId=OKB-USDT", {
    signal: AbortSignal.timeout(1_500),
  });
  if (!response.ok) throw new Error("OKX ticker failed");
  const body = (await response.json()) as { data?: { last?: string }[] };
  const last = Number(body.data?.[0]?.last);
  if (!Number.isFinite(last) || last <= 0) throw new Error("Invalid OKX ticker");
  return last;
}

async function fetchCoinGeckoOkbUsd(): Promise<number> {
  const response = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=okb&vs_currencies=usd", {
    signal: AbortSignal.timeout(1_500),
  });
  if (!response.ok) throw new Error("CoinGecko failed");
  const body = (await response.json()) as { okb?: { usd?: number } };
  const usd = Number(body.okb?.usd);
  if (!Number.isFinite(usd) || usd <= 0) throw new Error("Invalid CoinGecko price");
  return usd;
}

async function publicUsdFallback(asset: QuoteAsset): Promise<number | null> {
  // Server only. The browser gets prices from OKPad and X Layer, so its policy lists no price site.
  if (asset.kind !== "okb" || typeof window !== "undefined") return null;
  try {
    return await Promise.any([fetchOkxOkbUsd(), fetchCoinGeckoOkbUsd()]);
  } catch {
    return null;
  }
}

type PoolCandidate = {
  asset: QuoteAsset;
  poolAsset: Address;
  stable: { address: Address; decimals: number };
  fee: number;
};

// Uniswap V3 pool addresses and token0 are immutable once deployed; cache them across refreshes.
const POOL_DISCOVERY_TTL_MS = 10 * 60_000;
const POOL_MISS_TTL_MS = 60_000;
const poolDiscoveryCache = new Map<string, { pool: Address | null; expires: number }>();
const poolToken0Cache = new Map<string, Address>();

async function readBestPoolUsdBatch(chainKey: ChainKey, assets: QuoteAsset[]): Promise<Map<string, PoolQuote>> {
  const factory = CHAINS[chainKey].v3Factory;
  const best = new Map<string, PoolQuote>();
  const nonStableAssets = assets.filter((asset) => asset.kind !== "usdc" && asset.kind !== "coin");
  if (!factory || nonStableAssets.length === 0) return best;

  const candidates: PoolCandidate[] = [];
  for (const asset of nonStableAssets) {
    const poolAsset = asset.kind === "okb" ? WOKB : asset.address;
    const stables =
      asset.kind === "stock" && asset.hop
        ? [...STABLES, { address: asset.hop.token, decimals: STABLES.find((item) => item.address.toLowerCase() === asset.hop?.token.toLowerCase())?.decimals ?? 6 }]
        : STABLES;
    for (const stable of stables) {
      for (const fee of FEES) candidates.push({ asset, poolAsset, stable, fee });
    }
  }

  const now = Date.now();
  const live: { candidate: PoolCandidate; pool: Address }[] = [];
  const uncached: PoolCandidate[] = [];

  for (const candidate of candidates) {
    const dKey = `${chainKey}:${candidate.poolAsset.toLowerCase()}:${candidate.stable.address.toLowerCase()}:${candidate.fee}`;
    const cached = poolDiscoveryCache.get(dKey);
    if (cached && cached.expires > now) {
      if (cached.pool) live.push({ candidate, pool: cached.pool });
    } else {
      uncached.push(candidate);
    }
  }

  if (uncached.length > 0) {
    const poolRows = await multicall(
      chainKey,
      uncached.map((candidate) => ({
        target: factory,
        callData: encodeFunctionData({
          abi: factoryAbi,
          functionName: "getPool",
          args: [candidate.poolAsset, candidate.stable.address, candidate.fee],
        }),
      })),
    );

    const stamped = Date.now();
    poolRows.forEach((row, index) => {
      const candidate = uncached[index];
      const dKey = `${chainKey}:${candidate.poolAsset.toLowerCase()}:${candidate.stable.address.toLowerCase()}:${candidate.fee}`;
      if (!row.success || !row.returnData || row.returnData === "0x") return;
      try {
        const pool = decodeFunctionResult({ abi: factoryAbi, functionName: "getPool", data: row.returnData }) as Address;
        if (!pool || pool.toLowerCase() === ZERO) {
          poolDiscoveryCache.set(dKey, { pool: null, expires: stamped + POOL_MISS_TTL_MS });
          return;
        }
        poolDiscoveryCache.set(dKey, { pool, expires: stamped + POOL_DISCOVERY_TTL_MS });
        live.push({ candidate, pool });
      } catch {
        /* skip */
      }
    });
  }

  if (live.length === 0) return best;

  const readCalls: { target: Address; callData: `0x${string}` }[] = [];
  const meta: Array<{ item: { candidate: PoolCandidate; pool: Address }; cachedToken0?: Address; offset: number }> = [];
  for (const item of live) {
    const t0Key = `${chainKey}:${item.pool.toLowerCase()}`;
    const cachedToken0 = poolToken0Cache.get(t0Key);
    const offset = readCalls.length;
    if (!cachedToken0) {
      readCalls.push({ target: item.pool, callData: encodeFunctionData({ abi: poolReadAbi, functionName: "token0" }) });
    }
    readCalls.push({ target: item.pool, callData: encodeFunctionData({ abi: poolReadAbi, functionName: "slot0" }) });
    readCalls.push({ target: item.pool, callData: encodeFunctionData({ abi: poolReadAbi, functionName: "liquidity" }) });
    meta.push({ item, cachedToken0, offset });
  }

  const reads = await multicall(chainKey, readCalls);

  const hopQuotes = new Map<string, PoolQuote>();
  for (const entry of meta) {
    const { item, cachedToken0, offset } = entry;
    const slotRow = cachedToken0 ? reads[offset] : reads[offset + 1];
    const liqRow = cachedToken0 ? reads[offset + 1] : reads[offset + 2];
    if (!slotRow?.success || !liqRow?.success) continue;

    let token0 = cachedToken0;
    if (!token0) {
      const token0Row = reads[offset];
      if (!token0Row?.success) continue;
      try {
        token0 = decodeFunctionResult({ abi: poolReadAbi, functionName: "token0", data: token0Row.returnData }) as Address;
        poolToken0Cache.set(`${chainKey}:${item.pool.toLowerCase()}`, token0);
      } catch {
        continue;
      }
    }

    try {
      const slot0 = decodeFunctionResult({ abi: poolReadAbi, functionName: "slot0", data: slotRow.returnData }) as readonly [bigint, ...unknown[]];
      const liquidity = decodeFunctionResult({ abi: poolReadAbi, functionName: "liquidity", data: liqRow.returnData }) as bigint;
      if (liquidity === 0n) continue;
      const usd = spotUsd(slot0[0], token0, item.candidate.poolAsset, item.candidate.asset.decimals, item.candidate.stable.decimals);
      if (!Number.isFinite(usd) || usd <= 0) continue;
      const stableIsUsd = STABLES.some((stable) => stable.address.toLowerCase() === item.candidate.stable.address.toLowerCase());
      const key = item.candidate.asset.id;
      if (stableIsUsd) {
        const current = best.get(key);
        if (!current || liquidity > current.liquidity) best.set(key, { usd, liquidity });
      } else {
        const current = hopQuotes.get(key);
        if (!current || liquidity > current.liquidity) hopQuotes.set(key, { usd, liquidity });
      }
    } catch {
      /* skip */
    }
  }

  for (const asset of nonStableAssets) {
    if (best.has(asset.id) || asset.kind !== "stock" || !asset.hop) continue;
    const hop = hopQuotes.get(asset.id);
    if (!hop) continue;
    const hopStable = STABLES.find((item) => item.address.toLowerCase() === asset.hop?.token.toLowerCase());
    const hopUsd = hopStable ? 1 : 0;
    if (hopUsd > 0) best.set(asset.id, { usd: hop.usd * hopUsd, liquidity: hop.liquidity });
  }
  return best;
}

/** Dollar prices of OKPad coins used as pairs, by id. A coin without a price that can be relied on is left out. */
async function readPairCoinUsd(chainKey: ChainKey, coins: QuoteAsset[], prices: Record<string, number>): Promise<Record<string, number>> {
  const factory = CHAINS[chainKey].v3Factory;
  if (!factory || coins.length === 0) return {};
  const poolRows = await multicall(
    chainKey,
    coins.map((coin) => ({ target: factory, callData: encodeFunctionData({ abi: factoryAbi, functionName: "getPool", args: [coin.address, coin.base!.address, 10_000] }) })),
  );
  const pools = coins.flatMap((coin, i) => {
    const row = poolRows[i];
    if (!row?.success || row.returnData === "0x") return [];
    const pool = decodeFunctionResult({ abi: factoryAbi, functionName: "getPool", data: row.returnData }) as Address;
    return pool.toLowerCase() === ZERO ? [] : [{ coin, pool }];
  });
  const PER_POOL = 2 + PRICE_WINDOWS.length;
  const reads = await multicall(
    chainKey,
    pools.flatMap(({ coin, pool }) => [
      { target: pool, callData: encodeFunctionData({ abi: poolReadAbi, functionName: "slot0" }) },
      { target: coin.base!.address, callData: encodeFunctionData({ abi: pairPoolAbi, functionName: "balanceOf", args: [pool] }) },
      ...PRICE_WINDOWS.map((seconds) => ({ target: pool, callData: encodeFunctionData({ abi: pairPoolAbi, functionName: "observe", args: [[seconds, 0]] }) })),
    ]),
  );
  const out: Record<string, number> = {};
  pools.forEach(({ coin }, i) => {
    const [slot, balance, ...windows] = reads.slice(i * PER_POOL, (i + 1) * PER_POOL);
    if (!slot?.success || !balance?.success) return;
    try {
      const at = windows.findIndex((row) => row.success && row.returnData !== "0x");
      const ticks = at < 0 ? null : (decodeFunctionResult({ abi: pairPoolAbi, functionName: "observe", data: windows[at]!.returnData }) as readonly [readonly bigint[], readonly bigint[]])[0];
      const usd = pairCoinUsd(
        {
          sqrtPriceX96: (decodeFunctionResult({ abi: poolReadAbi, functionName: "slot0", data: slot.returnData }) as readonly [bigint, ...unknown[]])[0],
          averageTick: ticks ? averageTick(ticks[0]!, ticks[1]!, PRICE_WINDOWS[at]!) : null,
          coinIsToken0: coin.address.toLowerCase() < coin.base!.address.toLowerCase(),
          baseBalance: decodeFunctionResult({ abi: pairPoolAbi, functionName: "balanceOf", data: balance.returnData }) as bigint,
          baseDecimals: coin.base!.decimals,
        },
        prices[coin.base!.symbol] ?? 0,
      );
      if (usd > 0) out[coin.id] = usd;
    } catch {
      /* no price for this one */
    }
  });
  return out;
}

const QUOTE_USD_FRESH_MS = 15_000;
const QUOTE_USD_STALE_MS = 120_000;
const quoteUsdCache = new Map<string, { freshUntil: number; staleUntil: number; prices: Record<string, number> }>();
const quoteUsdInflight = new Map<string, Promise<Record<string, number>>>();

export async function readQuoteUsdPrices(chainKey: ChainKey = "mainnet", wanted: QuoteAsset[] = QUOTE_ASSETS): Promise<Record<string, number>> {
  // A pair coin's price is worked out from OKB or a stablecoin, so that one is read along with it.
  const bases = new Set(wanted.flatMap((asset) => (asset.base ? [asset.base.symbol as string] : [])));
  const assets = [...wanted, ...QUOTE_ASSETS.filter((asset) => bases.has(asset.id) && !wanted.includes(asset))];
  const cacheKey = `${chainKey}:${assets.map((asset) => asset.id).sort().join(",")}`;
  const now = Date.now();
  const cached = quoteUsdCache.get(cacheKey);
  if (cached && cached.freshUntil > now) return { ...cached.prices };

  const pending = quoteUsdInflight.get(cacheKey);
  if (pending) {
    if (cached && cached.staleUntil > now) return { ...cached.prices };
    return pending.then((prices) => ({ ...prices }));
  }

  const task = (async () => {
    const prices = fallbackUsdPrices();
    for (const asset of assets) {
      if (asset.kind === "usdc") prices[asset.id] = 1;
    }
    const live = await readBestPoolUsdBatch(chainKey, assets);
    await Promise.all(
      assets.map(async (asset) => {
        if (asset.kind === "usdc") {
          prices[asset.id] = 1;
          return;
        }
        if (asset.kind === "coin") return;
        const quote = live.get(asset.id);
        if (quote && plausibleUsd(asset, quote.usd)) {
          prices[asset.id] = quote.usd;
          return;
        }
        const fallback = await publicUsdFallback(asset);
        if (fallback && plausibleUsd(asset, fallback)) prices[asset.id] = fallback;
      }),
    );
    const coins = assets.filter((asset) => asset.kind === "coin");
    const coinPrices = await readPairCoinUsd(chainKey, coins, prices).catch(() => ({}) as Record<string, number>);
    for (const coin of coins) if (plausibleUsd(coin, coinPrices[coin.id] ?? 0)) prices[coin.id] = coinPrices[coin.id]!;
    const stamped = Date.now();
    quoteUsdCache.set(cacheKey, {
      freshUntil: stamped + QUOTE_USD_FRESH_MS,
      staleUntil: stamped + QUOTE_USD_STALE_MS,
      prices: { ...prices },
    });
    return prices;
  })().finally(() => {
    quoteUsdInflight.delete(cacheKey);
  });

  quoteUsdInflight.set(cacheKey, task);
  if (cached && cached.staleUntil > now) {
    void task.catch(() => undefined);
    return { ...cached.prices };
  }
  return task.then((prices) => ({ ...prices }));
}

export function quoteUsdFor(token: Pick<TokenRow, "quote" | "quoteSymbol">, prices: Record<string, number>): number {
  const asset = quoteByAddress(token.quote);
  if (asset && prices[asset.id] > 0) return prices[asset.id];
  if (asset?.kind === "coin") return 0;
  if (token.quoteSymbol === "USDC" || token.quoteSymbol === "USDG" || token.quoteSymbol === "USDT0") return 1;
  return 0;
}

export async function attachUsdPrices(
  chainKey: ChainKey,
  tokens: TokenRow[],
  prices?: Record<string, number>,
): Promise<TokenRow[]> {
  if (tokens.length === 0) return tokens;
  const needed = QUOTE_ASSETS.filter((asset) =>
    tokens.some((token) => token.quote.toLowerCase() === asset.address.toLowerCase() || (asset.kind === "okb" && token.quoteSymbol === "OKB")),
  );
  const live = prices ?? (await readQuoteUsdPrices(chainKey, needed.length ? needed : QUOTE_ASSETS.filter((asset) => asset.kind === "okb")));
  return tokens.map((token) => {
    const quoteUsd = quoteUsdFor(token, live);
    const humanPrice = quotePerToken(token);
    const humanMc = humanQuotePrice(token.marketCap, token.quoteDecimals);
    return {
      ...token,
      quoteUsd,
      priceUsd: quoteUsd > 0 && Number.isFinite(humanPrice) ? humanPrice * quoteUsd : 0,
      marketCapUsd: quoteUsd > 0 && Number.isFinite(humanMc) ? humanMc * quoteUsd : 0,
    };
  });
}
