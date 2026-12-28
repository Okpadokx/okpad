import { encodeFunctionData, decodeFunctionResult, type Address } from "viem";
import { CHAINS, type ChainKey } from "./chains";
import { MULTICALL3 } from "./config";
import { formatQuote } from "./format";
import { getPublicClient, humanQuotePrice } from "./rpc";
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
  if (usd >= 1_000_000) return `~$${(usd / 1_000_000).toFixed(1)}M MC`;
  if (usd >= 1000) return `~$${(usd / 1000).toFixed(1)}k MC`;
  return `~$${Math.round(usd).toLocaleString("en-US")} MC`;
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
  const amountLabel = quoteAmountLabel(asset, amount);
  const units = Number(amount) / 10 ** asset.decimals;
  const usd = units * usdPrice;
  if (!Number.isFinite(usdPrice) || usdPrice <= 0 || !Number.isFinite(usd) || usd <= 0) return amountLabel;
  return `${formatUsdMc(usd)} · ${amountLabel}`;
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
  const rows: { success: boolean; returnData: `0x${string}` }[] = [];
  for (let offset = 0; offset < calls.length; offset += MULTICALL_CHUNK) {
    const chunk = calls.slice(offset, offset + MULTICALL_CHUNK);
    try {
      const part = (await client.readContract({
        address: MULTICALL3,
        abi: multicallAbi,
        functionName: "aggregate3",
        args: [chunk.map((call) => ({ target: call.target, allowFailure: true, callData: call.callData }))],
      })) as { success: boolean; returnData: `0x${string}` }[];
      rows.push(...part);
    } catch {
      for (const call of chunk) {
        try {
          const data = await client.call({ to: call.target, data: call.callData });
          rows.push({ success: true, returnData: (data.data || "0x") as `0x${string}` });
        } catch {
          rows.push({ success: false, returnData: "0x" as `0x${string}` });
        }
      }
    }
  }
  return rows;
}

type PoolQuote = { usd: number; liquidity: bigint };

async function readBestPoolUsd(
  chainKey: ChainKey,
  asset: Address,
  assetDecimals: number,
  stables: { address: Address; decimals: number }[],
): Promise<PoolQuote | null> {
  const factory = CHAINS[chainKey].v3Factory;
  if (!factory) return null;
  const candidates = stables.flatMap((stable) => FEES.map((fee) => ({ stable, fee })));
  const poolRows = await multicall(
    chainKey,
    candidates.map((candidate) => ({
      target: factory,
      callData: encodeFunctionData({
        abi: factoryAbi,
        functionName: "getPool",
        args: [asset, candidate.stable.address, candidate.fee],
      }),
    })),
  );

  const live: { pool: Address; stable: { address: Address; decimals: number } }[] = [];
  poolRows.forEach((row, index) => {
    if (!row.success || !row.returnData || row.returnData === "0x") return;
    try {
      const pool = decodeFunctionResult({ abi: factoryAbi, functionName: "getPool", data: row.returnData }) as Address;
      if (!pool || pool.toLowerCase() === ZERO) return;
      live.push({ pool, stable: candidates[index].stable });
    } catch {
      /* skip */
    }
  });
  if (live.length === 0) return null;

  const reads = await multicall(
    chainKey,
    live.flatMap((item) => [
      { target: item.pool, callData: encodeFunctionData({ abi: poolReadAbi, functionName: "token0" }) },
      { target: item.pool, callData: encodeFunctionData({ abi: poolReadAbi, functionName: "slot0" }) },
      { target: item.pool, callData: encodeFunctionData({ abi: poolReadAbi, functionName: "liquidity" }) },
    ]),
  );

  let best: PoolQuote | null = null;
  live.forEach((item, index) => {
    const token0Row = reads[index * 3];
    const slotRow = reads[index * 3 + 1];
    const liqRow = reads[index * 3 + 2];
    if (!token0Row?.success || !slotRow?.success || !liqRow?.success) return;
    try {
      const token0 = decodeFunctionResult({ abi: poolReadAbi, functionName: "token0", data: token0Row.returnData }) as Address;
      const slot0 = decodeFunctionResult({ abi: poolReadAbi, functionName: "slot0", data: slotRow.returnData }) as readonly [bigint, ...unknown[]];
      const liquidity = decodeFunctionResult({ abi: poolReadAbi, functionName: "liquidity", data: liqRow.returnData }) as bigint;
      if (liquidity === 0n) return;
      const usd = spotUsd(slot0[0], token0, asset, assetDecimals, item.stable.decimals);
      if (!Number.isFinite(usd) || usd <= 0) return;
      if (!best || liquidity > best.liquidity) best = { usd, liquidity };
    } catch {
      /* skip */
    }
  });
  return best;
}

async function publicUsdFallback(asset: QuoteAsset): Promise<number | null> {
  if (asset.kind !== "okb") return null;
  try {
    const response = await fetch("https://www.okx.com/api/v5/market/ticker?instId=OKB-USDT", {
      signal: AbortSignal.timeout(1500),
    });
    if (response.ok) {
      const body = (await response.json()) as { data?: { last?: string }[] };
      const last = Number(body.data?.[0]?.last);
      if (Number.isFinite(last) && last > 0) return last;
    }
  } catch {
    /* try CoinGecko */
  }
  try {
    const response = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=okb&vs_currencies=usd", {
      signal: AbortSignal.timeout(1500),
    });
    if (response.ok) {
      const body = (await response.json()) as { okb?: { usd?: number } };
      const usd = Number(body.okb?.usd);
      if (Number.isFinite(usd) && usd > 0) return usd;
    }
  } catch {
    return null;
  }
  return null;
}

type PoolCandidate = {
  asset: QuoteAsset;
  poolAsset: Address;
  stable: { address: Address; decimals: number };
  fee: number;
};

async function readBestPoolUsdBatch(chainKey: ChainKey, assets: QuoteAsset[]): Promise<Map<string, PoolQuote>> {
  const factory = CHAINS[chainKey].v3Factory;
  const best = new Map<string, PoolQuote>();
  if (!factory || assets.length === 0) return best;

  const candidates: PoolCandidate[] = [];
  for (const asset of assets) {
    const poolAsset = asset.kind === "okb" ? WOKB : asset.address;
    const stables =
      asset.kind === "usdc"
        ? STABLES.filter((item) => item.address.toLowerCase() !== asset.address.toLowerCase())
        : asset.kind === "stock" && asset.hop
          ? [...STABLES, { address: asset.hop.token, decimals: STABLES.find((item) => item.address.toLowerCase() === asset.hop?.token.toLowerCase())?.decimals ?? 6 }]
          : STABLES;
    for (const stable of stables) {
      for (const fee of FEES) candidates.push({ asset, poolAsset, stable, fee });
    }
  }

  const poolRows = await multicall(
    chainKey,
    candidates.map((candidate) => ({
      target: factory,
      callData: encodeFunctionData({
        abi: factoryAbi,
        functionName: "getPool",
        args: [candidate.poolAsset, candidate.stable.address, candidate.fee],
      }),
    })),
  );

  const live: { candidate: PoolCandidate; pool: Address }[] = [];
  poolRows.forEach((row, index) => {
    if (!row.success || !row.returnData || row.returnData === "0x") return;
    try {
      const pool = decodeFunctionResult({ abi: factoryAbi, functionName: "getPool", data: row.returnData }) as Address;
      if (!pool || pool.toLowerCase() === ZERO) return;
      live.push({ candidate: candidates[index], pool });
    } catch {
      /* skip */
    }
  });
  if (live.length === 0) return best;

  const reads = await multicall(
    chainKey,
    live.flatMap((item) => [
      { target: item.pool, callData: encodeFunctionData({ abi: poolReadAbi, functionName: "token0" }) },
      { target: item.pool, callData: encodeFunctionData({ abi: poolReadAbi, functionName: "slot0" }) },
      { target: item.pool, callData: encodeFunctionData({ abi: poolReadAbi, functionName: "liquidity" }) },
    ]),
  );

  const hopQuotes = new Map<string, PoolQuote>();
  live.forEach((item, index) => {
    const token0Row = reads[index * 3];
    const slotRow = reads[index * 3 + 1];
    const liqRow = reads[index * 3 + 2];
    if (!token0Row?.success || !slotRow?.success || !liqRow?.success) return;
    try {
      const token0 = decodeFunctionResult({ abi: poolReadAbi, functionName: "token0", data: token0Row.returnData }) as Address;
      const slot0 = decodeFunctionResult({ abi: poolReadAbi, functionName: "slot0", data: slotRow.returnData }) as readonly [bigint, ...unknown[]];
      const liquidity = decodeFunctionResult({ abi: poolReadAbi, functionName: "liquidity", data: liqRow.returnData }) as bigint;
      if (liquidity === 0n) return;
      const usd = spotUsd(slot0[0], token0, item.candidate.poolAsset, item.candidate.asset.decimals, item.candidate.stable.decimals);
      if (!Number.isFinite(usd) || usd <= 0) return;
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
  });

  for (const asset of assets) {
    if (best.has(asset.id) || asset.kind !== "stock" || !asset.hop) continue;
    const hop = hopQuotes.get(asset.id);
    if (!hop) continue;
    const hopStable = STABLES.find((item) => item.address.toLowerCase() === asset.hop?.token.toLowerCase());
    const hopUsd = hopStable ? 1 : 0;
    if (hopUsd > 0) best.set(asset.id, { usd: hop.usd * hopUsd, liquidity: hop.liquidity });
  }
  return best;
}

const quoteUsdCache = new Map<string, { expires: number; prices: Record<string, number> }>();

export async function readQuoteUsdPrices(chainKey: ChainKey = "mainnet", assets: QuoteAsset[] = QUOTE_ASSETS): Promise<Record<string, number>> {
  const cacheKey = `${chainKey}:${assets.map((asset) => asset.id).sort().join(",")}`;
  const cached = quoteUsdCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return { ...cached.prices };

  const prices = fallbackUsdPrices();
  const live = await readBestPoolUsdBatch(chainKey, assets);
  await Promise.all(
    assets.map(async (asset) => {
      const quote = live.get(asset.id);
      if (quote && plausibleUsd(asset, quote.usd)) {
        prices[asset.id] = quote.usd;
        return;
      }
      if (asset.kind === "usdc") {
        prices[asset.id] = 1;
        return;
      }
      const fallback = await publicUsdFallback(asset);
      if (fallback && plausibleUsd(asset, fallback)) prices[asset.id] = fallback;
    }),
  );
  quoteUsdCache.set(cacheKey, { expires: Date.now() + 15_000, prices: { ...prices } });
  return prices;
}

export function quoteUsdFor(token: Pick<TokenRow, "quote" | "quoteSymbol">, prices: Record<string, number>): number {
  const asset = quoteByAddress(token.quote);
  if (asset && prices[asset.id] > 0) return prices[asset.id];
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
    const humanPrice = humanQuotePrice(token.price, token.quoteDecimals);
    const humanMc = humanQuotePrice(token.marketCap, token.quoteDecimals);
    return {
      ...token,
      quoteUsd,
      priceUsd: quoteUsd > 0 && Number.isFinite(humanPrice) ? humanPrice * quoteUsd : 0,
      marketCapUsd: quoteUsd > 0 && Number.isFinite(humanMc) ? humanMc * quoteUsd : 0,
    };
  });
}
