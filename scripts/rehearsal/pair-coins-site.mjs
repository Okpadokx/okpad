/** The site's own code (web/lib of the rehearsal's copy) with a coin paired with another OKPad coin. Started by pair-coins.mjs. */
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

const file = process.argv[2];
const input = JSON.parse(fs.readFileSync(file, "utf8"));
const { repo, url, phase, cat, contracts: C, keys } = input;
process.env.NEXT_PUBLIC_XLAYER_RPC_URL = url;
process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS = C.DirectLaunchFactory;
process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS = C.FeeRouter;
process.env.NEXT_PUBLIC_LP_LOCKER_ADDRESS = C.LpLocker;
process.env.NEXT_PUBLIC_TAX_ROUTER_ADDRESS = C.TaxRouter;
process.env.NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS = C.HolderDividendFactory;
process.env.NEXT_PUBLIC_DEPLOY_BLOCK = String(input.block);
register(pathToFileURL(path.join(repo, "web/scripts/ts-ext-loader.mjs")).href);
// Nothing may leave this machine. The public X Layer nodes are answered by the local chain.
const realFetch = globalThis.fetch;
globalThis.fetch = (at, init) => {
  const host = new URL(typeof at === "string" ? at : (at.url ?? at.href)).hostname;
  if (host === "127.0.0.1") return realFetch(at, init);
  return /xlayer/.test(host) && init?.body ? realFetch(url, init) : Promise.reject(new Error("blocked " + host));
};

const lib = (name) => import(pathToFileURL(path.join(repo, "web/lib", name + ".ts")).href);
const { loadViem } = await import("./chain.mjs");
const viem = await loadViem(repo);
const [abi, chains, claims, codeHashes, launchForm, launchMath, launchReceipt, prices, quotes, reserves, rpc, status, trade, txGuard, gas, preflight, pages] = await Promise.all(
  ["abi", "chains", "creatorClaims", "codeHashes", "launchForm", "launchMath", "launchReceipt", "prices", "quotes", "poolReserves", "rpc", "pairCoinStatus", "trade", "txGuard", "gasBuffer", "preflight", "format"].map(lib),
);
const chainKey = "mainnet";
const client = rpc.getPublicClient(chainKey);
client.pollingInterval = 20;
let failed = 0;
const text = (v) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));
const check = (what, ok, detail = {}) => {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}    site: ${what} ${text(detail)}`);
};
// The code check stays on, against the code that runs here.
for (const key of Object.keys(codeHashes.PINNED_CODE_HASHES)) delete codeHashes.PINNED_CODE_HASHES[key];
for (const { address } of txGuard.pinnedContracts()) {
  const code = await client.getCode({ address });
  if (code) codeHashes.PINNED_CODE_HASHES[address.toLowerCase()] = viem.keccak256(code);
}
const accounts = Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, viem.privateKeyToAccount(v)]));
const walletOf = (who) => viem.createWalletClient({ account: accounts[who], chain: chains.viemChainFor(chainKey), transport: viem.http(url) });
const balance = (token, who) => (token ? client.readContract({ address: token, abi: abi.erc20Abi, functionName: "balanceOf", args: [who] }) : client.getBalance({ address: who }));
const E = 10n ** 18n;
const coin = quotes.quoteByAddress(cat);
const nobodyHidden = async () => new Set();
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

async function tokenRow(address) {
  const state = await rpc.readLaunchpadState(chainKey);
  const row = state.tokens.find((t) => same(t.address, address));
  const [priced] = await prices.attachUsdPrices(chainKey, [row]);
  return priced;
}

/** One trade as the token page does it: its quote, its price impact, its guard. */
async function tradeOnce(row, side, payWithOkb, amountIn) {
  const who = accounts.trader.address;
  const common = { chainKey, token: row.address, factory: row.factory, quote: row.quote, extraTaxBps: 0, side, payWithOkb, amountIn };
  const [spot, hop, quoted] = [await trade.readPoolSpotPrice(chainKey, row.pool, row.address), payWithOkb ? await trade.readHopSpotQuotePerOkb(chainKey, row.quote) : null, await trade.quoteTrade(common)];
  const impact = trade.computePriceImpactBps({ side, amountIn, quoteOut: quoted, poolSpot: spot, useHop: payWithOkb, hopQuotePerOkb: hop });
  const paid = side === "sell" ? row.address : payWithOkb ? null : cat;
  const got = side === "buy" ? row.address : payWithOkb ? null : cat;
  const before = await balance(got, who);
  const lines = [];
  const { receipt } = await trade.executeTrade({ ...common, walletClient: walletOf("trader"), account: who, minOut: trade.computeMinAmountOut(quoted, 100), slippageBps: 100, symbol: row.symbol, quoteDecimals: 18, onStep: (s) => s.detail && lines.push(s.detail) });
  let received = (await balance(got, who)) - before;
  if (got === null) received += receipt.gasUsed * receipt.effectiveGasPrice;
  const label = `${side} ${payWithOkb ? "with OKB through every pool" : "with the pair coin"}`;
  // A sale for OKB also pays gas for its approval, so that one is compared with room for gas.
  const room = got === null ? E / 1000n : 0n;
  check(`${label}: received what the page quoted`, received >= quoted - room && received <= quoted, { quoted, received });
  const leftovers = await Promise.all([paid, got, cat].filter(Boolean).map((t) => balance(t, chains.CHAINS.mainnet.swapRouter02)));
  check(`${label}: every pool counted and nothing left in the router, impact ${impact === null ? "unknown" : (impact / 100).toFixed(2) + "%"}`, leftovers.every((x) => x === 0n) && impact !== null && impact >= (payWithOkb ? 195 : 98), { wallet: lines.at(-1) });
  return { quoted, impact };
}

const result = {};
if (phase === "trade") {
  check("the coin is in the list and can be picked", coin?.kind === "coin" && (await status.readUsablePairCoins(chainKey, nobodyHidden)).has(coin.id), { symbol: coin?.symbol });
  const catUsd = (await prices.readQuoteUsdPrices(chainKey))[coin.id];
  const startUsd = catUsd * Number(coin.presets[0].amount / E);
  check("starts at about 3,000 dollars", Math.abs(startUsd - 3_000) < 60, { catUsd, startUsd });

  // The steps of submit() in LaunchApp.tsx, with a first buy in the pair coin.
  const who = accounts.kitCreator.address;
  const buyAmount = coin.presets[0].amount / 20n;
  const pay = await walletOf("trader").writeContract({ address: cat, abi: viem.erc20Abi, functionName: "transfer", args: [who, buyAmount], chain: null });
  await client.waitForTransactionReceipt({ hash: pay });
  const intent = { kind: "launch", name: "Moon Kitten", symbol: "KITTEN", quote: cat, buyAmount, feeRecipient: viem.zeroAddress, extraTaxBps: 0, preset: 0 };
  const guarded = (made) => txGuard.guarded({ walletClient: walletOf("kitCreator"), account: who, onConfirm: (line) => console.log("        wallet: " + line) }, made);
  const chain = chains.viemChainFor(chainKey);
  const approval = await guarded({ kind: "approve", amount: buyAmount, for: intent }).writeContract({ account: who, chain, address: cat, abi: abi.erc20Abi, functionName: "approve", args: [C.DirectLaunchFactory, buyAmount] });
  await client.waitForTransactionReceipt({ hash: approval });
  const args = ["Moon Kitten", "KITTEN", JSON.stringify({ description: "The kitten of Moon Cat." }), viem.zeroAddress, 0, viem.keccak256("0x4b17"), launchMath.launchMinTokens(buyAmount, coin.presets[0].amount), cat, 0, buyAmount];
  const request = { account: who, address: C.DirectLaunchFactory, abi: abi.launchpadAbi, functionName: "launchQuoted", args, value: 10n ** 16n };
  await preflight.preflightContract(client, request);
  const hash = await guarded(intent).writeContract({ ...request, chain, gas: await gas.launchContractGas(client, request) });
  const receipt = await client.waitForTransactionReceipt({ hash });
  const kit = launchReceipt.readLaunchedToken(receipt).address;
  result.kit = kit;
  const share = Number(await balance(kit, who)) / 1e27;
  check("launched with a first buy in the pair coin", receipt.status === "success" && Math.abs(share / launchForm.firstBuyShare(buyAmount, coin.presets[0].amount) - 1) < 0.02, { share });

  let row = await tokenRow(kit);
  check("dollar value goes through the pair coin's pool", row.quoteSymbol === "MCAT" && Math.abs(row.marketCapUsd / (Number(row.marketCap / E) * catUsd) - 1) < 0.02 && pages.tokenPriceText(row).startsWith("~$"), { marketCapUsd: row.marketCapUsd, price: pages.tokenPriceText(row), pool: reserves.poolReserves(row) });
  await tradeOnce(row, "buy", true, E / 2n);
  await tradeOnce(row, "sell", true, (await balance(kit, accounts.trader.address)) / 2n);
  await tradeOnce(row, "buy", false, 2_500_000n * E);
  await tradeOnce(row, "sell", false, (await balance(kit, accounts.trader.address)) / 3n);

  const ctx = { chainKey, client, walletClient: walletOf("kitCreator"), account: who };
  await claims.collectPoolFees(ctx, { address: kit, factory: C.DirectLaunchFactory });
  const fees = await rpc.readCreatorQuoteFees(chainKey, who);
  // V1.5 is not on this chain, so its balances read as failed here. The V1.6 row is what counts.
  check("creator fees are owed in the pair coin", fees.rows.length === 1 && fees.rows[0].symbol === "MCAT", { amount: fees.rows[0]?.amount });
  const before = await balance(cat, who);
  const outcome = await claims.claimCreatorBalances(ctx, claims.planCreatorClaims({ rows: [] }, fees.rows));
  check("and claimed", (await balance(cat, who)) - before === fees.rows[0].amount && outcome.failed.length === 0, { note: claims.claimResultNote(outcome, false).message });

  // One big trade in the pair coin's pool must not lift anything the site shows in dollars.
  const snapshot = await client.request({ method: "evm_snapshot" });
  row = await tokenRow(await kit);
  const catRow = await tokenRow(cat);
  const big = await trade.quoteTrade({ chainKey, token: cat, factory: catRow.factory, quote: catRow.quote, side: "buy", payWithOkb: true, amountIn: 1_000n * E });
  await trade.executeTrade({ chainKey, token: cat, factory: catRow.factory, quote: catRow.quote, extraTaxBps: 0, side: "buy", payWithOkb: true, amountIn: 1_000n * E, walletClient: walletOf("trader"), account: accounts.trader.address, minOut: trade.computeMinAmountOut(big, 100), slippageBps: 100, symbol: catRow.symbol, quoteDecimals: catRow.quoteDecimals });
  await new Promise((resolve) => setTimeout(resolve, 15_500)); // the site keeps a price for 15 seconds
  const [catAfter, after] = [await tokenRow(cat), await tokenRow(kit)];
  check("a pump of the pair coin does not lift the new coin's dollar value", catAfter.marketCapUsd > catRow.marketCapUsd * 5 && Math.abs(after.marketCapUsd / row.marketCapUsd - 1) < 0.02, { pairBefore: catRow.marketCapUsd, pairAfter: catAfter.marketCapUsd, before: row.marketCapUsd, after: after.marketCapUsd });
  await client.request({ method: "evm_revert", params: [snapshot] });
}
if (phase === "delisted") {
  check("a delisted coin is not offered any more", (await status.readUsablePairCoins(chainKey, nobodyHidden)).size === 0);
  const intent = { kind: "launch", name: "Late", symbol: "LATE", quote: cat, buyAmount: 0n, feeRecipient: viem.zeroAddress, extraTaxBps: 0, preset: 0 };
  const late = { account: accounts.kitCreator.address, chain: { id: 196 }, address: C.DirectLaunchFactory, abi: abi.launchpadAbi, functionName: "launchQuoted", args: ["Late", "LATE", "{}", viem.zeroAddress, 0, viem.keccak256("0x01"), 0n, cat, 0, 0n], value: 10n ** 16n };
  const refused = await txGuard.guarded({ walletClient: walletOf("kitCreator"), account: accounts.kitCreator.address }, intent).writeContract(late).then(() => "", (error) => error.message);
  check("and the guard refuses a launch with it", /can't be used as a pair right now/.test(refused), { refused });
  const row = await tokenRow(input.kit);
  await tradeOnce(row, "buy", true, E / 10n);
  await tradeOnce(row, "sell", true, (await balance(input.kit, accounts.trader.address)) / 2n);
  await claims.collectPoolFees({ chainKey, client, walletClient: walletOf("trader"), account: accounts.trader.address }, { address: input.kit, factory: C.DirectLaunchFactory });
  check("coins that use it still trade and collect", row.quoteSymbol === "MCAT");
}
fs.writeFileSync(file, JSON.stringify({ ...input, result }));
process.exit(failed ? 1 : 0);
