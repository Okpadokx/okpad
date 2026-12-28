import type { Address } from "viem";
import { CHAINS } from "./chains";
import { formatQuote } from "./format";
import { getPublicClient } from "./rpc";
import { QUOTE_ASSETS, type QuoteAsset } from "./quotes";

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
const FALLBACK_OKB_USD = 84.5;
const TARGET_STOCK_USD_MC = 3000;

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

export function formatUsdMc(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "~$0 MC";
  if (usd >= 1_000_000) return `~$${(usd / 1_000_000).toFixed(1)}M MC`;
  if (usd >= 1000) return `~$${(usd / 1000).toFixed(1)}k MC`;
  return `~$${Math.round(usd).toLocaleString("en-US")} MC`;
}

export function quoteAmountLabel(asset: QuoteAsset, amount: bigint): string {
  const digits = asset.kind === "usdc" ? 0 : asset.kind === "okb" ? 0 : 2;
  return `${formatQuote(amount, asset.decimals, digits)} ${asset.symbol}`;
}

export function startingMcLabel(asset: QuoteAsset, amount: bigint, usdPrice: number): string {
  const units = Number(amount) / 10 ** asset.decimals;
  return `${formatUsdMc(units * usdPrice)} · ${quoteAmountLabel(asset, amount)}`;
}

export function fallbackUsdPrices(): Record<string, number> {
  const prices: Record<string, number> = {};
  for (const asset of QUOTE_ASSETS) {
    prices[asset.id] = fallbackUsdPrice(asset);
  }
  return prices;
}

function fallbackUsdPrice(asset: QuoteAsset): number {
  if (asset.kind === "usdc") return 1;
  if (asset.kind === "okb") return FALLBACK_OKB_USD;
  const start = asset.presets[0]?.amount ?? 0n;
  const units = Number(start) / 10 ** asset.decimals;
  return units > 0 ? TARGET_STOCK_USD_MC / units : 0;
}

function plausibleUsd(asset: QuoteAsset, usd: number): boolean {
  if (!Number.isFinite(usd) || usd <= 0) return false;
  if (asset.kind === "okb") return usd >= 5 && usd <= 1_000;
  if (asset.kind === "usdc") return usd >= 0.95 && usd <= 1.05;
  return usd >= 1 && usd <= 250_000;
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

async function readPoolUsd(
  asset: Address,
  assetDecimals: number,
  stable: Address,
  stableDecimals: number,
  fee: number,
): Promise<{ usd: number; liquidity: bigint } | null> {
  const chain = CHAINS.mainnet;
  if (!chain.v3Factory) return null;
  const client = getPublicClient("mainnet");
  try {
    const pool = (await client.readContract({
      address: chain.v3Factory,
      abi: factoryAbi,
      functionName: "getPool",
      args: [asset, stable, fee],
    })) as Address;
    if (!pool || pool === "0x0000000000000000000000000000000000000000") return null;
    const [token0, slot0, liquidity] = await Promise.all([
      client.readContract({ address: pool, abi: poolReadAbi, functionName: "token0" }),
      client.readContract({ address: pool, abi: poolReadAbi, functionName: "slot0" }),
      client.readContract({ address: pool, abi: poolReadAbi, functionName: "liquidity" }),
    ]);
    if (liquidity === 0n) return null;
    const usd = spotUsd(slot0[0], token0, asset, assetDecimals, stableDecimals);
    return { usd, liquidity };
  } catch {
    return null;
  }
}

async function bestUsd(asset: QuoteAsset, preferred?: { stable: Address; fee: number }): Promise<number | null> {
  const candidates: { stable: Address; decimals: number; fee: number }[] = [];
  if (preferred) {
    const known = STABLES.find((item) => item.address.toLowerCase() === preferred.stable.toLowerCase());
    candidates.push({ stable: preferred.stable, decimals: known?.decimals ?? 6, fee: preferred.fee });
  }
  for (const stable of STABLES) {
    for (const fee of FEES) {
      if (preferred && stable.address.toLowerCase() === preferred.stable.toLowerCase() && fee === preferred.fee) continue;
      candidates.push({ stable: stable.address, decimals: stable.decimals, fee });
    }
  }

  if (preferred) {
    const preferredQuote = await readPoolUsd(
      asset.address,
      asset.decimals,
      preferred.stable,
      STABLES.find((item) => item.address.toLowerCase() === preferred.stable.toLowerCase())?.decimals ?? 6,
      preferred.fee,
    );
    if (preferredQuote && plausibleUsd(asset, preferredQuote.usd)) return preferredQuote.usd;
  }

  const quotes = await Promise.all(
    candidates
      .filter((candidate) => !(preferred && candidate.stable.toLowerCase() === preferred.stable.toLowerCase() && candidate.fee === preferred.fee))
      .map((candidate) => readPoolUsd(asset.address, asset.decimals, candidate.stable, candidate.decimals, candidate.fee)),
  );
  let best: { usd: number; liquidity: bigint } | null = null;
  for (const quote of quotes) {
    if (!quote || !plausibleUsd(asset, quote.usd)) continue;
    if (!best || quote.liquidity > best.liquidity) best = quote;
  }
  return best?.usd ?? null;
}

export async function readQuoteUsdPrices(): Promise<Record<string, number>> {
  const prices = fallbackUsdPrices();
  await Promise.all(
    QUOTE_ASSETS.map(async (asset) => {
      if (asset.kind === "usdc") {
        prices[asset.id] = 1;
        return;
      }
      const preferred =
        asset.kind === "okb"
          ? { stable: USDC, fee: 500 }
          : asset.hop
            ? { stable: asset.hop.token, fee: asset.hop.feeOut }
            : undefined;
      const live = await bestUsd(asset.kind === "okb" ? { ...asset, address: WOKB } : asset, preferred);
      if (live && plausibleUsd(asset, live)) prices[asset.id] = live;
    }),
  );
  return prices;
}
