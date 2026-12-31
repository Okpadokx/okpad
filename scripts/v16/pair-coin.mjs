#!/usr/bin/env node
/**
 * Lets new coins be paired with an OKPad coin, on the V1.6 contracts only. Checks the coin against every rule first and
 * sends nothing unless asked. The rules and the reasons for each number are in docs/pair-coins.md.
 *
 *   node scripts/v16/pair-coin.mjs --status                    every pair coin and its buyback route, read only
 *   node scripts/v16/pair-coin.mjs <coin>                      checks one coin and prints the calls, read only
 *   node scripts/v16/pair-coin.mjs <coin> --list               the same, for turning the coin on
 *   node scripts/v16/pair-coin.mjs <coin> --finish-route       48 hours later: turns the proposed buyback route on
 *   node scripts/v16/pair-coin.mjs <coin> --off                no new launches with it; coins that use it keep trading
 *   node scripts/v16/pair-coin.mjs <coin> --write-list         puts the coin in the site's and the SDK's list
 *
 * --list, --finish-route and --off only print their calls. To send them add --execute and --approve <TICKER>, with the
 * owner's key in XLAYER_DEPLOYER_PRIVATE_KEY. The key is never printed or saved. A coin that fails a rule cannot be
 * turned on with this tool. Steps that are already done are skipped, so it is safe to run again after an interruption.
 * Options: --rpc <url> (default https://rpc.xlayer.tech), --site <url> (default https://okpad.family, for the hidden list
 * and the names of earlier coins).
 */
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { factoryFor } from "./set-quotes.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ZERO = "0x" + "0".repeat(40);
const COIN_FEE = 10_000;
const BASES = ["OKB", "USDC", "USDG", "USDT0"];
const LIST_FILES = ["web/lib/pairCoins.ts", "sdk/src/pairCoins.ts"];

export const LIMITS = {
  /** OKB or stablecoin that the coin's own locked position could pay out, in dollars. */
  minDepthUsd: 20_000,
  minAgeSeconds: 7 * 24 * 3600,
  /** The same window FeeRouter averages over before it converts a buyback share. */
  historySeconds: 1_800,
  /** How far the price now may be from that average. */
  maxDriftBps: 1_000,
  startUsd: 3_000,
  /** One buyback conversion, in dollars. */
  minConvertUsd: 5,
  maxConvertUsd: 100,
  routeDeviationBps: 500,
  /** An on-chain start size this far from the target is worth setting again. */
  refreshBps: 2_500,
};

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const usd = (n) => "$" + n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : n >= 1 ? 2 : 10 });

/** Cuts an amount to a few leading digits, so the numbers can be read and compared by eye. */
export function roundAmount(value, digits = 3) {
  const text = value.toString();
  if (text.length <= digits) return value;
  return BigInt(text.slice(0, digits)) * 10n ** BigInt(text.length - digits);
}

/** `dollars` worth of an 18 decimal coin, rounded for reading. */
export function coinAmount(dollars, priceUsd, digits = 3) {
  if (!(priceUsd > 0) || !Number.isFinite(priceUsd)) throw new Error("the coin has no price");
  return roundAmount(BigInt(Math.round((dollars / priceUsd) * 1e6)) * 10n ** 12n, digits);
}

/** Three starting market caps with the steps every other pair has: 32, 100 and 200. */
export function presetsFor(priceUsd) {
  const start = coinAmount(LIMITS.startUsd, priceUsd);
  return [start, (start * 100n) / 32n, (start * 200n) / 32n];
}

/** token1 per token0 at a price, as a plain number. */
const ratioOf = (sqrtPriceX96) => (Number(sqrtPriceX96) / 2 ** 96) ** 2;
const ratioAt = (tick) => 1.0001 ** tick;

/** Base coins the locked position holds at a price, without fees or other people's liquidity. */
export function lockedBase({ liquidity, tickLower, tickUpper, coinIsToken0, ratio }) {
  const at = Math.sqrt(Math.min(Math.max(ratio, ratioAt(tickLower)), ratioAt(tickUpper)));
  const L = Number(liquidity);
  return coinIsToken0 ? L * (at - Math.sqrt(ratioAt(tickLower))) : L * (1 / at - 1 / Math.sqrt(ratioAt(tickUpper)));
}

/** Every rule with its answer. `facts` comes from readFacts, and anything that could not be read fails its rule. */
export function checkRules(facts, names) {
  const { info, pool } = facts;
  const rule = (text, pass, detail) => ({ text, pass: Boolean(pass), detail });
  const drift = pool?.averageUsd > 0 ? Math.abs(pool.nowUsd / pool.averageUsd - 1) * 10_000 : null;
  return [
    rule("Launched by OKPad's V1.6 contracts", facts.launchedByV16, facts.launchedByV16 ? "yes" : facts.launchedByV15 ? "no, this is a V1.5 coin" : "no, V1.6 did not launch it"),
    rule("Paired directly with OKB or a stablecoin", facts.base, facts.base ? `paired with ${facts.base.symbol}` : info ? `paired with ${info.quote}, which is not one of ${BASES.join(", ")}` : "unknown"),
    rule("No extra tax", info && Number(info.extraTaxBps) === 0, info ? `${Number(info.extraTaxBps) / 100}% tax` : "unknown"),
    rule("Doesn't pay its fees to holders", facts.dividendPool !== undefined && same(facts.dividendPool, ZERO), facts.dividendPool === undefined ? "unknown" : same(facts.dividendPool, ZERO) ? "fees go to a wallet" : "has a holder payout contract"),
    rule("18 decimals", facts.decimals === 18, facts.decimals === undefined ? "unknown" : `${facts.decimals} decimals`),
    rule(`At least ${usd(LIMITS.minDepthUsd)} of ${facts.base?.symbol ?? "OKB or stablecoin"} in its locked position`, pool?.depthUsd >= LIMITS.minDepthUsd, pool ? `${usd(pool.depthUsd)} at the lower of the price now and the 30 minute average` : "unknown"),
    rule(`Launched at least ${LIMITS.minAgeSeconds / 86_400} days ago`, facts.ageSeconds >= LIMITS.minAgeSeconds, info ? `${(facts.ageSeconds / 86_400).toFixed(1)} days` : "unknown"),
    rule("Its pool remembers at least 30 minutes of prices", pool?.averageUsd > 0, pool ? (pool.averageUsd > 0 ? "yes" : `no, it keeps ${pool.slots} prices; see the note below`) : "unknown"),
    rule(`Price now within ${LIMITS.maxDriftBps / 100}% of the 30 minute average`, drift !== null && drift <= LIMITS.maxDriftBps, drift === null ? "unknown" : `${(drift / 100).toFixed(1)}% away`),
    rule("Clean name and ticker that copy nothing", names?.problems.length === 0, names ? names.problems.join("; ") || "nothing found" : "could not be checked"),
    rule("Not hidden on OKPad", names?.hidden === false, names?.hidden === false ? "not on the hidden list" : names?.hidden ? "hidden" : "could not be checked"),
  ];
}

/** Uses the site's own rules for names, so the tool and the site can never disagree about an impersonator. */
export async function checkNames(site, address, info) {
  register(pathToFileURL(path.join(REPO, "web/scripts/ts-ext-loader.mjs")).href);
  const lib = (name) => import(pathToFileURL(path.join(REPO, "web/lib", name + ".ts")).href);
  const [{ isHiddenExploreToken, isImpersonationToken }, { okpadBrandWarning }, copycat, { FIXED_QUOTE_ASSETS, QUOTE_ASSETS }, { cleanDisplayText }] = await Promise.all(
    ["config", "brandWarning", "copycat", "quotes", "tokenText"].map(lib),
  );
  const problems = [];
  const { name, symbol, metadataURI } = info;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,11}$/.test(symbol)) problems.push("the ticker has more than plain letters and digits");
  if (!/^[\x20-\x7e]{1,32}$/.test(name) || cleanDisplayText(name, 40) !== name) problems.push("the name has unusual characters");
  const token = { address, name, symbol, metadataURI };
  if (isImpersonationToken(token) || okpadBrandWarning(token)) problems.push("it uses the OKPad name or links");
  const get = async (route) => {
    const res = await fetch(new URL(route, site), { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`${site} answered ${res.status}`);
    return res.json();
  };
  const [moderation, directory] = await Promise.all([get("/api/moderation"), get("/api/token-directory?address=" + address.toLowerCase())]);
  if (!Array.isArray(moderation.hidden) || !Array.isArray(directory.tokens)) throw new Error(`${site} gave an answer this tool doesn't know`);
  // The site keeps its own copy of the launch list, and an answer without this coin proves nothing about earlier ones.
  if (!directory.tokens.some((row) => same(row.address, address))) throw new Error(`${site} does not know this coin yet`);
  const targets = [
    ...copycat.quoteAssetTargets(QUOTE_ASSETS),
    ...copycat.WELL_KNOWN_COINS,
    ...copycat.OKPAD_BRAND,
    ...directory.tokens.map((row) => ({ kind: "okpad-token", name: row.name, symbol: row.symbol, address: row.address, launchIndex: row.launchIndex, createdAt: row.createdAt, factory: row.factory })),
  ];
  for (const hit of copycat.findCopycatMatches({ name, symbol, address }, targets)) {
    if (hit.match === "same" || hit.kind !== "okpad-token") problems.push(`its ${hit.field} ${hit.match === "same" ? "is the same as" : "is close to"} ${hit.target}`);
  }
  if (FIXED_QUOTE_ASSETS.some((asset) => [asset.symbol, asset.ticker].some((text) => text?.toLowerCase() === symbol.toLowerCase()))) problems.push("another pair already has this ticker");
  const hidden = isHiddenExploreToken(address) || moderation.hidden.some((row) => same(row, address));
  return { problems: [...new Set(problems)], hidden };
}

export const ABI = [
  "function owner() view returns (address)",
  "function isLaunchToken(address) view returns (bool)",
  "function getTokenInfo(address) view returns ((address token, address creator, address feeRecipient, string name, string symbol, string metadataURI, uint256 createdAt, address pool, uint256 positionId, uint256 startingMcOkb, bool tokenIsToken0, address quote, uint256 startingMc, uint16 extraTaxBps, uint8 quoteDecimals))",
  "function quoteConfig(address) view returns (bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)",
  "function allowedQuoteCount() view returns (uint256)",
  "function allowedQuotes(uint256) view returns (address)",
  "function setQuote(address quote, bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)",
  "function poolOf(address) view returns (address)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function getPool(address,address,uint24) view returns (address)",
  "function positionManager() view returns (address)",
  "function v3Factory() view returns (address)",
  "function positions(uint256) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 a, uint256 b, uint128 c, uint128 d)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function observe(uint32[]) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)",
  "function increaseObservationCardinalityNext(uint16)",
  "function quoteRoutesLocked() view returns (bool)",
  "function quoteConversionRoutes(address) view returns (address intermediate, uint24 poolFee, uint24 secondPoolFee, uint16 maxDeviationBps, uint64 lastConvertTime, uint256 minQuoteAmount, uint256 maxQuoteAmount)",
  "function pendingQuoteRoutes(address) view returns (address intermediate, uint24 poolFee, uint24 secondPoolFee, uint16 maxDeviationBps, uint64 executeAfter, uint256 minQuoteAmount, uint256 maxQuoteAmount)",
  "function quoteRoutePaused(address) view returns (bool)",
  "function pendingBuybackQuote(address) view returns (uint256)",
  "function setQuoteConversionRoute(address quote, uint24 poolFee, address intermediate, uint24 secondPoolFee, uint16 maxDeviationBps, uint256 minQuoteAmount, uint256 maxQuoteAmount)",
  "function proposeQuoteConversionRoute(address quote, uint24 poolFee, address intermediate, uint24 secondPoolFee, uint16 maxDeviationBps, uint256 minQuoteAmount, uint256 maxQuoteAmount)",
  "function executeQuoteConversionRoute(address quote)",
];

/** Reads everything the rules need from X Layer. */
export async function readFacts(read, now, contracts, bases, coin) {
  const [launchedByV16, launchedByV15] = await Promise.all([read(contracts.factory, "isLaunchToken", [coin]), contracts.v15Factory ? read(contracts.v15Factory, "isLaunchToken", [coin]).catch(() => false) : false]);
  const facts = { launchedByV16, launchedByV15, base: null, ageSeconds: 0 };
  if (!launchedByV16) return facts;
  const info = await read(contracts.factory, "getTokenInfo", [coin]);
  const [dividendPool, decimals] = await Promise.all([read(contracts.dividendFactory, "poolOf", [coin]), read(coin, "decimals")]);
  Object.assign(facts, { info, dividendPool, decimals: Number(decimals), ageSeconds: Number(now - info.createdAt), base: bases.find((row) => same(row.address, info.quote)) ?? null });
  if (!facts.base) return facts;

  const [v3Factory, positionManager] = await Promise.all([read(contracts.feeRouter, "v3Factory"), read(contracts.locker, "positionManager")]);
  const okb = bases.find((row) => row.symbol === "OKB");
  const okbPrices = [];
  for (const stable of bases.filter((row) => row !== okb)) {
    const pool = await read(v3Factory, "getPool", [okb.address, stable.address, 500]);
    if (same(pool, ZERO)) continue;
    const ratio = ratioOf((await read(pool, "slot0"))[0]);
    okbPrices.push((BigInt(okb.address) < BigInt(stable.address) ? ratio : 1 / ratio) * 10 ** (18 - stable.decimals));
  }
  okbPrices.sort((a, b) => a - b);
  // One pool that was just pushed around must not set the size of a listing.
  if (okbPrices.length < 2 || okbPrices.at(-1) > okbPrices[0] * 1.03) throw new Error("the OKB price can't be read safely right now: its stablecoin pools disagree. Try again in a few minutes");
  facts.okbUsd = okbPrices[Math.floor(okbPrices.length / 2)];

  const pool = info.pool;
  if (!same(await read(v3Factory, "getPool", [coin, info.quote, COIN_FEE]), pool)) throw new Error("the coin's pool is not its 1% Uniswap pool");
  const [slot0, position, average] = await Promise.all([
    read(pool, "slot0"),
    read(positionManager, "positions", [info.positionId]),
    read(pool, "observe", [[LIMITS.historySeconds, 0]]).then(([ticks]) => Math.floor(Number(ticks[1] - ticks[0]) / LIMITS.historySeconds), () => null),
  ]);
  const coinIsToken0 = info.tokenIsToken0;
  const baseUsd = facts.base === okb ? facts.okbUsd : 1;
  const toUsd = (ratio) => (coinIsToken0 ? ratio : 1 / ratio) * 10 ** (18 - facts.base.decimals) * baseUsd;
  const nowUsd = toUsd(ratioOf(slot0[0]));
  const averageUsd = average === null ? 0 : toUsd(ratioAt(average));
  const lower = averageUsd > 0 && averageUsd < nowUsd ? ratioAt(average) : ratioOf(slot0[0]);
  const held = lockedBase({ liquidity: position[7], tickLower: Number(position[5]), tickUpper: Number(position[6]), coinIsToken0, ratio: lower });
  facts.pool = { address: pool, nowUsd, averageUsd, slots: Number(slot0[4]), depthUsd: (held / 10 ** facts.base.decimals) * baseUsd };
  return facts;
}

export async function readState(read, contracts, coin, base) {
  const [config, route, pending, paused, waiting] = await Promise.all([
    read(contracts.factory, "quoteConfig", [coin]),
    read(contracts.feeRouter, "quoteConversionRoutes", [coin]),
    read(contracts.feeRouter, "pendingQuoteRoutes", [coin]),
    read(contracts.feeRouter, "quoteRoutePaused", [coin]),
    read(contracts.feeRouter, "pendingBuybackQuote", [coin]),
  ]);
  const baseRoute = base && base.symbol !== "OKB" ? await read(contracts.feeRouter, "quoteConversionRoutes", [base.address]) : null;
  return {
    allowed: config[0], decimals: Number(config[1]), presets: [config[2], config[3], config[4]],
    route: Number(route[1]) === 0 ? null : { min: route[5], max: route[6], intermediate: route[0], secondPoolFee: Number(route[2]) },
    pending: pending[4] === 0n ? null : { executeAfter: pending[4] },
    paused, waiting,
    /** The stablecoin's own direct route, which the coin's route must continue on. Null when it has none. */
    baseRoute: baseRoute && Number(baseRoute[1]) !== 0 && same(baseRoute[0], ZERO) ? { poolFee: Number(baseRoute[1]) } : null,
  };
}

const farFrom = (value, target) => value * 10_000n > target * BigInt(10_000 + LIMITS.refreshBps) || target * 10_000n > value * BigInt(10_000 + LIMITS.refreshBps);

/** Calls that turn the coin on, or bring an older listing up to date. Empty when nothing is left to do. */
export function listCalls(contracts, coin, facts, state) {
  const price = facts.pool.averageUsd;
  const presets = presetsFor(price);
  const calls = [];
  const notes = [];
  if (!state.allowed || state.decimals !== 18 || farFrom(state.presets[0], presets[0])) {
    calls.push({ to: contracts.factory, contract: "DirectLaunchFactory", functionName: "setQuote", args: [coin, true, 18, ...presets] });
  }
  const min = coinAmount(LIMITS.minConvertUsd, price, 2);
  const max = coinAmount(LIMITS.maxConvertUsd, price, 2);
  const viaStable = facts.base.symbol !== "OKB";
  if (viaStable && !state.baseRoute) {
    notes.push(`${facts.base.symbol} has no direct buyback route to OKB, so none can be proposed for this coin. Its 20% buyback share waits in FeeRouter.`);
  } else if (state.route) {
    const args = [coin, COIN_FEE, state.route.intermediate, state.route.secondPoolFee, LIMITS.routeDeviationBps, min, max];
    if (farFrom(state.route.max, max)) calls.push({ to: contracts.feeRouter, contract: "FeeRouter", functionName: "setQuoteConversionRoute", args });
  } else if (!state.pending) {
    const args = [coin, COIN_FEE, viaStable ? facts.base.address : ZERO, viaStable ? state.baseRoute.poolFee : 0, LIMITS.routeDeviationBps, min, max];
    calls.push({ to: contracts.feeRouter, contract: "FeeRouter", functionName: "proposeQuoteConversionRoute", args });
  }
  return { calls, notes };
}

export const offCalls = (contracts, coin, state) =>
  state.allowed ? [{ to: contracts.factory, contract: "DirectLaunchFactory", functionName: "setQuote", args: [coin, false, state.decimals, ...state.presets] }] : [];

/** One list file with the coin's row added or replaced. Rows are never removed. */
export function withRow(text, row) {
  const match = /( *\/\/ pair-coins:start\n)([\s\S]*?)( *\/\/ pair-coins:end)/.exec(text);
  if (!match) throw new Error("the list markers are missing");
  const line = `  { symbol: ${JSON.stringify(row.symbol)}, name: ${JSON.stringify(row.name)}, address: "${row.address}", base: "${row.base}", presets: [${row.presets.map((p) => `"${p}"`).join(", ")}] },\n`;
  const rows = match[2].split("\n").filter((old) => old.trim()).map((old) => old + "\n");
  const at = rows.findIndex((old) => old.toLowerCase().includes(row.address.toLowerCase()));
  if (at >= 0) rows[at] = line;
  else rows.push(line);
  return text.slice(0, match.index) + match[1] + rows.join("") + match[3] + text.slice(match.index + match[0].length);
}

export function v16Contracts() {
  const readJson = (rel) => (fs.existsSync(path.join(REPO, rel)) ? JSON.parse(fs.readFileSync(path.join(REPO, rel), "utf8")) : null);
  const manifest = readJson("deployments/xlayer-196.json");
  const file = readJson("deployments/xlayer-196-v1-6.json");
  const source = String(manifest.version).startsWith("1.6") ? manifest : file;
  if (!source) throw new Error("this repository has no V1.6 deployment on record");
  const c = source.contracts;
  return { factory: factoryFor("1.6", manifest, file), feeRouter: c.FeeRouter, locker: c.LpLocker, dividendFactory: c.HolderDividendFactory, v15Factory: factoryFor("1.5", manifest, file) };
}

async function main(argv) {
  const flags = ["--status", "--list", "--finish-route", "--off", "--write-list", "--execute", "--help"];
  const valued = ["--rpc", "--site", "--approve"];
  const options = {};
  const coins = [];
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (flags.includes(word)) options[word] = true;
    else if (valued.includes(word)) options[word] = argv[++i] ?? "";
    else if (word.startsWith("--")) throw new Error(`unknown option ${word}`);
    else coins.push(word);
  }
  const actions = ["--list", "--finish-route", "--off", "--write-list"].filter((flag) => options[flag]);
  if (options["--help"] || actions.length > 1 || coins.length > 1 || (options["--status"] ? coins.length || actions.length : coins.length !== 1) || (options["--execute"] && !actions.some((flag) => flag !== "--write-list"))) {
    throw new Error("usage: node scripts/v16/pair-coin.mjs --status | <coin> [--list | --finish-route | --off | --write-list] [--execute --approve <TICKER>] [--rpc <url>] [--site <url>]");
  }
  const viemDir = ["web", "sdk", "keeper"].map((d) => path.join(REPO, d, "node_modules/viem/_esm")).find((d) => fs.existsSync(d));
  if (!viemDir) throw new Error("run this first: npm --prefix web ci");
  const viem = await import(pathToFileURL(path.join(viemDir, "index.js")).href);
  const abi = viem.parseAbi(ABI);
  const transport = viem.http(options["--rpc"] ?? "https://rpc.xlayer.tech", { retryCount: 5, retryDelay: 500 });
  const pub = viem.createPublicClient({ transport, pollingInterval: 500 });
  if ((await pub.getChainId()) !== 196) throw new Error("that RPC is not X Layer (chain 196)");
  const read = (address, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
  const contracts = v16Contracts();
  const quotes = JSON.parse(fs.readFileSync(path.join(REPO, "deployments/xlayer-196-quotes.json"), "utf8")).quotes;
  const bases = BASES.map((symbol) => quotes.find((row) => row.symbol === symbol)).map(({ symbol, address, decimals }) => ({ symbol, address, decimals }));
  const now = (await pub.getBlock()).timestamp;
  const coinsOf = (amount) => Number(viem.formatUnits(amount, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 });
  const showState = (state, price) => {
    console.log(`  New launches: ${state.allowed ? "on" : "off"}${state.presets[0] > 0n ? `, starting at ${state.presets.map(coinsOf).join(" / ")} coins${price > 0 ? ` (now ${usd(Number(viem.formatUnits(state.presets[0], 18)) * price)} for the first)` : ""}` : ""}`);
    const wait = state.pending ? Number(state.pending.executeAfter - now) : 0;
    console.log(`  Buyback route: ${state.route ? (state.paused ? "paused" : "on") : state.pending ? (wait > 0 ? `proposed, can be turned on in ${(wait / 3600).toFixed(1)} hours` : "proposed, ready for --finish-route") : "none"}. Waiting to be converted: ${coinsOf(state.waiting)} coins`);
  };

  if (options["--status"]) {
    const count = Number(await read(contracts.factory, "allowedQuoteCount"));
    const listed = [];
    for (let i = 0; i < count; i++) {
      const quote = await read(contracts.factory, "allowedQuotes", [BigInt(i)]);
      if (await read(contracts.factory, "isLaunchToken", [quote])) listed.push(quote);
    }
    console.log(`V1.6 launch contract ${contracts.factory}: ${listed.length} OKPad coin${listed.length === 1 ? "" : "s"} ever turned on as a pair.`);
    for (const coin of listed) {
      const facts = await readFacts(read, now, contracts, bases, coin);
      console.log(`\n${facts.info.symbol} (${facts.info.name}) ${coin}`);
      if (facts.pool) console.log(`  Locked depth ${usd(facts.pool.depthUsd)}, price ${usd(facts.pool.averageUsd || facts.pool.nowUsd)}`);
      const state = await readState(read, contracts, coin, facts.base);
      showState(state, facts.pool?.averageUsd ?? 0);
      if (state.allowed && facts.pool?.averageUsd > 0 && farFrom(state.presets[0], presetsFor(facts.pool.averageUsd)[0])) console.log("  The start sizes are out of date. Run --list again, then --write-list.");
      if (state.allowed && !(facts.pool?.depthUsd >= LIMITS.minDepthUsd)) console.log(`  Its locked depth is under ${usd(LIMITS.minDepthUsd)}. Consider --off.`);
    }
    return;
  }

  if (!viem.isAddress(coins[0], { strict: false })) throw new Error("the coin must be an address (0x and 40 letters and digits)");
  const coin = viem.getAddress(coins[0]);
  const facts = await readFacts(read, now, contracts, bases, coin);
  const site = options["--site"] ?? "https://okpad.family";
  let names = null;
  let namesError = "";
  if (facts.info) names = await checkNames(site, coin, facts.info).catch((error) => ((namesError = error.message), null));
  const rules = checkRules(facts, names);
  // The name is printed as JSON, so characters that would rearrange the terminal are visible instead.
  console.log(facts.info ? `${JSON.stringify(facts.info.symbol)} ${JSON.stringify(facts.info.name)} ${coin}` : coin);
  for (const row of rules) console.log(`  ${row.pass ? "PASS" : "FAIL"}  ${row.text}: ${row.detail}`);
  if (namesError) console.log(`  Names and the hidden list could not be checked: ${namesError}`);
  const failed = rules.filter((row) => !row.pass).length;
  console.log(failed ? `${failed} of ${rules.length} rules fail. This coin can't be turned on as a pair.` : `All ${rules.length} rules pass. It is still the owner's decision: look at the coin, its creator and its holders before turning it on.`);
  if (!facts.launchedByV16) return actions.length ? Promise.reject(new Error("nothing to do for this coin")) : undefined;

  const creatorHolds = await read(coin, "balanceOf", [facts.info.creator]);
  console.log(`  The creator ${facts.info.creator} holds ${(Number(viem.formatUnits(creatorHolds, 18)) / 1e7).toFixed(2)}% of the supply.`);
  if (facts.pool && facts.pool.averageUsd === 0) {
    const data = viem.encodeFunctionData({ abi, functionName: "increaseObservationCardinalityNext", args: [2000] });
    console.log(`  Note: anyone can make the pool keep more prices. Send ${data} to ${facts.pool.address}, wait 30 minutes and check again.`);
  }
  if (facts.pool) console.log(`  Price: ${usd(facts.pool.nowUsd)} now, ${facts.pool.averageUsd > 0 ? usd(facts.pool.averageUsd) + " over 30 minutes" : "no average"}${facts.base.symbol === "OKB" ? `, with OKB at ${usd(facts.okbUsd)}` : ""}`);
  const state = await readState(read, contracts, coin, facts.base);
  console.log("On X Layer now:");
  showState(state, facts.pool?.averageUsd ?? 0);

  if (options["--write-list"]) {
    if (!state.allowed) throw new Error("turn the coin on in the launch contract first (--list --execute)");
    if (failed) throw new Error("the coin fails a rule, so it does not go into the list");
    const row = { symbol: facts.info.symbol, name: facts.info.name, address: coin, base: facts.base.symbol, presets: state.presets.map(String) };
    for (const file of LIST_FILES) {
      const full = path.join(REPO, file);
      fs.writeFileSync(full, withRow(fs.readFileSync(full, "utf8"), row));
      console.log(`Wrote ${file}`);
    }
    console.log("Now check the address on the explorer, run: node scripts/ci/address-guard.mjs --write\nand publish the site. The coin shows in the launch form once the new site is live.");
    return;
  }

  let calls = [];
  if (options["--off"]) calls = offCalls(contracts, coin, state);
  else if (options["--finish-route"]) {
    if (state.route) console.log("The buyback route is already on.");
    else if (!state.pending) throw new Error("no route was proposed. Run --list first");
    else {
      if (now < state.pending.executeAfter) console.log("The 48 hours are not over yet, so the contract would refuse this call now.");
      calls = [{ to: contracts.feeRouter, contract: "FeeRouter", functionName: "executeQuoteConversionRoute", args: [coin] }];
    }
  } else if (failed === 0) {
    const plan = listCalls(contracts, coin, facts, state);
    calls = plan.calls;
    for (const note of plan.notes) console.log("Note: " + note);
  }
  if (calls.length === 0) {
    if (actions.length && failed && options["--list"]) throw new Error("this coin fails a rule, so nothing was sent");
    return console.log(failed && !actions.length ? "" : "Nothing left to send.");
  }
  console.log(`\nCalls from the owner wallet, in this order:`);
  for (const call of calls) {
    const item = abi.find((row) => row.name === call.functionName);
    console.log(`  ${call.contract} ${call.to}\n    ${call.functionName}(${call.args.map((value, i) => `${item.inputs[i].name}=${value}`).join(", ")})\n    data ${viem.encodeFunctionData({ abi, functionName: call.functionName, args: call.args })}`);
  }
  if (!options["--execute"]) return console.log("\nNothing was sent. Add --execute and --approve <TICKER> to send.");

  if (options["--approve"] !== facts.info.symbol) throw new Error(`to confirm this coin by hand, add --approve ${JSON.stringify(facts.info.symbol)}. Nothing was sent`);
  if (options["--finish-route"] && now < state.pending.executeAfter) throw new Error("the 48 hours are not over yet. Nothing was sent");
  const owner = await read(calls[0].to, "owner");
  if ((await pub.getCode({ address: owner })) !== undefined) throw new Error(`the owner ${owner} is a contract (multisig or timelock), so send the calls above through it. See scripts/v16/MULTISIG.md`);
  let key = process.env.XLAYER_DEPLOYER_PRIVATE_KEY?.trim() ?? "";
  if (key && !key.startsWith("0x")) key = "0x" + key;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("put the owner's private key in XLAYER_DEPLOYER_PRIVATE_KEY. Nothing was sent");
  const { privateKeyToAccount } = await import(pathToFileURL(path.join(viemDir, "accounts/index.js")).href);
  const account = privateKeyToAccount(key);
  if (!same(account.address, owner)) throw new Error(`that key belongs to ${account.address}, but the owner is ${owner}. Nothing was sent`);
  const wallet = viem.createWalletClient({ account, transport });
  for (const [i, call] of calls.entries()) {
    const request = { address: call.to, abi, functionName: call.functionName, args: call.args };
    const gas = ((await pub.estimateContractGas({ ...request, account })) * 3n) / 2n;
    const hash = await wallet.writeContract({ ...request, gas, chain: null });
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (receipt.status !== "success") throw new Error(`${call.functionName} failed: ${hash}. Run the same command again to continue`);
    console.log(`${i + 1}/${calls.length} ${call.functionName}  ${hash}`);
  }
  const after = await readState(read, contracts, coin, facts.base);
  const done = options["--off"] ? !after.allowed : options["--finish-route"] ? after.route : after.allowed && (after.route || after.pending || (facts.base.symbol !== "OKB" && !state.baseRoute));
  if (!done) throw new Error("the contracts don't show the change. Check the transactions above");
  console.log("Done. On X Layer now:");
  showState(after, facts.pool?.averageUsd ?? 0);
  if (options["--list"]) console.log("Next: run --write-list and publish the site, and run --finish-route in 48 hours.");
  if (options["--off"]) console.log("Keep the coin's row in the site's list: coins that use it still need it.");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error("pair-coin: " + (e.shortMessage ?? e.message));
    process.exit(1);
  });
}
