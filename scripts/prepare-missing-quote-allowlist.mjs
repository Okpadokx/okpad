#!/usr/bin/env node
/**
 * Dry-run owner plan for the three xStock quotes that are live on X Layer
 * Mainnet 196 but not allowlisted on DirectLaunchFactory.
 *
 * This script never signs or broadcasts. It refuses --broadcast / SEND=1.
 *
 * Usage:
 *   node scripts/prepare-missing-quote-allowlist.mjs
 */
import { pathToFileURL } from "node:url";

const RPC_URL = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
const CHAIN_ID = 196;
const FACTORY = "0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529";
const FEE_ROUTER = "0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a";
const V3_FACTORY = "0x4B2ab38DBF28D31D467aA8993f6c2585981D6804";
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";
const USDC = "0xB6CEceAB302E2E4948951eE7843FC24E92933061";
const USDG = "0x4ae46a509F6b1D9056937BA4500cb143933D2dc8";
const USDT0 = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736";
const ZERO = "0x0000000000000000000000000000000000000000";
const FEES = [100, 500, 3000, 10000];
const STABLES = [
  { id: "USDC", address: USDC, decimals: 6 },
  { id: "USDG", address: USDG, decimals: 6 },
  { id: "USDT0", address: USDT0, decimals: 6 },
];

/** Addresses already recorded in this repo. Do not add others here. */
export const MISSING_QUOTES = [
  { id: "wCOINx", ticker: "COIN", address: "0x44C7eD7fFDF8465c9d27F60AEC845EEd3d49d56e" },
  { id: "wHOODx", ticker: "HOOD", address: "0x59801175a9b2248F9bf4Ba7f82E17045C4672ec8" },
  { id: "wAMZNx", ticker: "AMZN", address: "0x910cabdE3EBa7Fc1Ce64fD14bD680b9f60fA0F90" },
];

const SEL = {
  symbol: "0x95d89b41",
  name: "0x06fdde03",
  decimals: "0x313ce567",
  totalSupply: "0x18160ddd",
  balanceOf: "0x70a08231",
  allowedQuoteCount: "0x5a78a4ff",
  quoteConfig: "0x9cd57cad",
  owner: "0x8da5cb5b",
  quoteRoutesLocked: "0xa3be0265",
  quoteConversionRoutes: "0x2e5fee04",
  getPool: "0x1698ee82",
  liquidity: "0x1a686502",
  slot0: "0x3850c7bd",
  token0: "0x0dfe1681",
  setQuote: "0x7db7c83a",
  proposeQuoteConversionRoute: "0xcb1ba373",
  executeQuoteConversionRoute: "0x7f16d1e6",
};

function refuseBroadcast(argv = process.argv, env = process.env) {
  if (argv.includes("--broadcast") || argv.includes("--send") || env.SEND === "1" || env.BROADCAST === "1") {
    throw new Error("Refusing to sign or broadcast. This script only prints unsigned owner calldata.");
  }
}

function padAddr(address) {
  return address.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

function padUint(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function decodeUint(hex) {
  return BigInt(hex);
}

function decodeAddress(hex) {
  return `0x${hex.slice(-40)}`;
}

function decodeString(hex) {
  const data = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (data.length < 128) return "";
  const len = Number(BigInt(`0x${data.slice(64, 128)}`));
  const bytes = data.slice(128, 128 + len * 2);
  return Buffer.from(bytes, "hex").toString("utf8");
}

async function rpc(method, params) {
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await response.json();
  if (body.error) throw new Error(`${method}: ${body.error.message || JSON.stringify(body.error)}`);
  return body.result;
}

async function call(to, data) {
  return rpc("eth_call", [{ to, data }, "latest"]);
}

function encodeSetQuote(quote, decimals, preset0, preset1, preset2) {
  return (
    SEL.setQuote +
    padAddr(quote) +
    padUint(1) +
    padUint(decimals) +
    padUint(preset0) +
    padUint(preset1) +
    padUint(preset2)
  );
}

function encodeProposeRoute(quote, poolFee, intermediate, secondPoolFee, maxDeviationBps, minQuoteAmount, maxQuoteAmount) {
  return (
    SEL.proposeQuoteConversionRoute +
    padAddr(quote) +
    padUint(poolFee) +
    padAddr(intermediate) +
    padUint(secondPoolFee) +
    padUint(maxDeviationBps) +
    padUint(minQuoteAmount) +
    padUint(maxQuoteAmount)
  );
}

function stablePerQuote(sqrtPriceX96, token0IsQuote, quoteDecimals, stableDecimals) {
  const q192 = 2n ** 192n;
  const priceX192 = sqrtPriceX96 * sqrtPriceX96;
  if (sqrtPriceX96 === 0n) return 0n;
  // Return stable tokens per 1 whole quote token, scaled by 1e18.
  if (token0IsQuote) {
    return (priceX192 * 10n ** BigInt(quoteDecimals) * 10n ** 18n) / (q192 * 10n ** BigInt(stableDecimals));
  }
  return (q192 * 10n ** BigInt(quoteDecimals) * 10n ** 18n) / (priceX192 * 10n ** BigInt(stableDecimals));
}

function presetsFromPrice(stablePerQuote1e18) {
  if (stablePerQuote1e18 <= 0n) return null;
  // Same ~$3k / ~$9.375k / ~$18.75k starting notionals used by the other live xStock quotes.
  const preset0 = (3000n * 10n ** 18n * 10n ** 18n) / stablePerQuote1e18;
  return {
    preset0,
    preset1: (preset0 * 100n) / 32n,
    preset2: (preset0 * 200n) / 32n,
  };
}

async function inspectQuote(quote) {
  const code = await rpc("eth_getCode", [quote.address, "latest"]);
  const bytecodeBytes = code && code !== "0x" ? (code.length - 2) / 2 : 0;
  let symbol = null;
  let name = null;
  let decimals = null;
  let totalSupply = null;
  let readError = null;
  try {
    symbol = decodeString(await call(quote.address, SEL.symbol));
    name = decodeString(await call(quote.address, SEL.name));
    decimals = Number(decodeUint(await call(quote.address, SEL.decimals)));
    totalSupply = decodeUint(await call(quote.address, SEL.totalSupply)).toString();
  } catch (err) {
    readError = err instanceof Error ? err.message : String(err);
  }

  const cfg = await call(FACTORY, SEL.quoteConfig + padAddr(quote.address));
  const factoryAllowed = decodeUint(`0x${cfg.slice(2, 66)}`) === 1n;
  const routeRaw = await call(FEE_ROUTER, SEL.quoteConversionRoutes + padAddr(quote.address));
  const route = {
    intermediate: decodeAddress(`0x${routeRaw.slice(2, 66)}`),
    poolFee: Number(decodeUint(`0x${routeRaw.slice(66, 130)}`)),
    secondPoolFee: Number(decodeUint(`0x${routeRaw.slice(130, 194)}`)),
  };

  const pools = [];
  for (const stable of STABLES) {
    for (const fee of FEES) {
      const pool = decodeAddress(await call(V3_FACTORY, SEL.getPool + padAddr(quote.address) + padAddr(stable.address) + padUint(fee)));
      if (pool.toLowerCase() === ZERO) continue;
      const liquidity = decodeUint(await call(pool, SEL.liquidity));
      const token0 = decodeAddress(await call(pool, SEL.token0));
      const slot0 = await call(pool, SEL.slot0);
      const sqrtPriceX96 = decodeUint(`0x${slot0.slice(2, 66)}`);
      const quoteBal = decodeUint(await call(quote.address, SEL.balanceOf + padAddr(pool)));
      const stableBal = decodeUint(await call(stable.address, SEL.balanceOf + padAddr(pool)));
      pools.push({
        pair: `${quote.id}/${stable.id}`,
        fee,
        pool,
        liquidity: liquidity.toString(),
        sqrtPriceX96: sqrtPriceX96.toString(),
        token0,
        quoteBalance: quoteBal.toString(),
        stableBalance: stableBal.toString(),
        stableId: stable.id,
        stableAddress: stable.address,
        stableDecimals: stable.decimals,
        hasLiquidity: liquidity > 0n,
      });
    }
  }

  const live = bytecodeBytes > 0 && Boolean(symbol) && decimals !== null;
  const liquidPools = pools.filter((pool) => pool.hasLiquidity);
  const best = [...liquidPools].sort((a, b) => (BigInt(a.stableBalance) === BigInt(b.stableBalance) ? 0 : BigInt(a.stableBalance) > BigInt(b.stableBalance) ? -1 : 1))[0] || null;
  let price1e18 = 0n;
  let presets = null;
  if (best && decimals !== null) {
    price1e18 = stablePerQuote(
      BigInt(best.sqrtPriceX96),
      best.token0.toLowerCase() === quote.address.toLowerCase(),
      decimals,
      best.stableDecimals,
    );
    presets = presetsFromPrice(price1e18);
  }

  return {
    ...quote,
    live,
    bytecodeBytes,
    symbol,
    name,
    decimals,
    totalSupply,
    readError,
    factoryAllowed,
    conversionRouteConfigured: route.poolFee !== 0,
    pools,
    liquidPoolCount: liquidPools.length,
    bestPool: best,
    stablePerQuote1e18: price1e18.toString(),
    presets,
  };
}

export async function buildAllowlistPlan() {
  const chainId = Number(await rpc("eth_chainId", []));
  if (chainId !== CHAIN_ID) throw new Error(`expected chain 196, got ${chainId}`);
  const block = Number(await rpc("eth_blockNumber", []));
  const allowedQuoteCount = Number(decodeUint(await call(FACTORY, SEL.allowedQuoteCount)));
  const factoryOwner = decodeAddress(await call(FACTORY, SEL.owner));
  const feeOwner = decodeAddress(await call(FEE_ROUTER, SEL.owner));
  const routesLocked = decodeUint(await call(FEE_ROUTER, SEL.quoteRoutesLocked)) === 1n;

  const quotes = [];
  for (const quote of MISSING_QUOTES) quotes.push(await inspectQuote(quote));

  const unsigned = [];
  for (const quote of quotes) {
    if (!quote.live) {
      unsigned.push({ id: quote.id, skip: "token is not live on chain" });
      continue;
    }
    if (quote.factoryAllowed) {
      unsigned.push({ id: quote.id, skip: "factory already allows this quote" });
      continue;
    }
    if (!quote.presets || quote.decimals === null) {
      unsigned.push({ id: quote.id, skip: "no liquid Uniswap V3 stable pool to price presets" });
      continue;
    }
    unsigned.push({
      id: quote.id,
      setQuote: {
        to: FACTORY,
        data: encodeSetQuote(quote.address, quote.decimals, quote.presets.preset0, quote.presets.preset1, quote.presets.preset2),
        args: {
          quote: quote.address,
          allowed: true,
          decimals: quote.decimals,
          preset0: quote.presets.preset0.toString(),
          preset1: quote.presets.preset1.toString(),
          preset2: quote.presets.preset2.toString(),
        },
      },
      conversionRoute: quote.bestPool
        ? {
            needed: !quote.conversionRouteConfigured,
            routesLocked,
            propose: routesLocked && !quote.conversionRouteConfigured
              ? {
                  to: FEE_ROUTER,
                  data: encodeProposeRoute(
                    quote.address,
                    quote.bestPool.fee,
                    quote.bestPool.stableAddress,
                    500,
                    150,
                    1n,
                    BigInt(quote.bestPool.quoteBalance) > 1n ? quote.bestPool.quoteBalance : 1n,
                  ),
                  note: "FeeRouter routes are locked. Owner must propose, wait 48h, then executeQuoteConversionRoute. min/max are placeholders derived from current pool token balance and must be reviewed before sending.",
                }
              : null,
          }
        : { needed: true, reason: "no liquid pool" },
    });
  }

  return {
    chainId,
    block,
    allowedQuoteCount,
    factoryOwner,
    feeOwner,
    routesLocked,
    quotes,
    unsigned,
    uiDocs: "Do not list these quotes in the product until the live factory allows them.",
  };
}

async function main() {
  refuseBroadcast();
  const plan = await buildAllowlistPlan();
  console.log(JSON.stringify(plan, (_, value) => (typeof value === "bigint" ? value.toString() : value), 2));
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
