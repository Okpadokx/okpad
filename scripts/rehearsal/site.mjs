/**
 * Runs the site's own code (web/lib of the checkout in --repo) against the local chain. Launches, trades, fee
 * collection, creator claims and dividends go through the functions the pages call, with a local test wallet.
 * Started by run.mjs, one process per action, because the site reads its addresses when it is loaded.
 */
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

const input = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const { repo, rpcUrl, action, keys } = input;
process.env.NEXT_PUBLIC_XLAYER_RPC_URL = rpcUrl;
register(pathToFileURL(path.join(repo, "web/scripts/ts-ext-loader.mjs")).href);

// The site also reads the public X Layer nodes directly, past its own server. Here the local chain answers for them,
// and nothing may leave this machine during a rehearsal.
const PUBLIC_NODES = new Set(["rpc.xlayer.tech", "xlayerrpc.okx.com"]);
let nodeReads = 0;
const realFetch = globalThis.fetch;
const blocked = [];
globalThis.fetch = (url, init) => {
  const host = new URL(typeof url === "string" ? url : url.url ?? url.href).hostname;
  if (host === "127.0.0.1") return realFetch(url, init);
  if (PUBLIC_NODES.has(host) && init?.body) {
    nodeReads += 1;
    return realFetch(rpcUrl, init);
  }
  blocked.push(host);
  return Promise.reject(new Error("rehearsal blocked a request to " + host));
};

const lib = (name) => import(pathToFileURL(path.join(repo, "web/lib", name + ".ts")).href);
const { loadViem, rpcClient } = await import("./chain.mjs");
const viem = await loadViem(repo);
const [config, suites, rpc, trade, claims, dividends, quotes, abi, metadata, gas, preflight, receipts, vanity, launchForm, chains, launchReceipt, txGuard] =
  await Promise.all(["config", "suites", "rpc", "trade", "creatorClaims", "dividends", "quotes", "abi", "metadata", "gasBuffer",
    "preflight", "receipts", "vanity", "launchForm", "chains", "launchReceipt", "txGuard"].map(lib));

const chainKey = "mainnet";
const raw = rpcClient(rpcUrl);
const client = rpc.getPublicClient(chainKey);
client.pollingInterval = 20;
const accounts = Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, viem.privateKeyToAccount(v)]));
const wallets = Object.fromEntries(
  Object.entries(accounts).map(([k, account]) => [k, viem.createWalletClient({ account, chain: chains.viemChainFor(chainKey), transport: viem.http(rpcUrl) })]),
);
/** Every request goes through the site's own transaction guard, as on the pages. */
const guardedWallet = (who, intent) => txGuard.guarded({ walletClient: wallets[who], account: accounts[who].address }, intent);
const checks = [];
const text = (v) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));
const check = (name, ok, detail = {}) => {
  checks.push({ name, ok: Boolean(ok), detail: JSON.parse(text(detail)) });
  console.log((ok ? "  ok   " : "  FAIL ") + name + "  " + text(detail));
  return Boolean(ok);
};
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const balance = (token, who, blockNumber) =>
  token ? client.readContract({ address: token, abi: abi.erc20Abi, functionName: "balanceOf", args: [who], blockNumber }) : client.getBalance({ address: who, blockNumber });

/** What a transaction added to (or took from) a balance, without its gas. One transaction per block here. */
async function change(hash, token, who) {
  const receipt = await client.getTransactionReceipt({ hash });
  const [before, after] = await Promise.all([balance(token, who, receipt.blockNumber - 1n), balance(token, who, receipt.blockNumber)]);
  return after - before + (token ? 0n : receipt.gasUsed * receipt.effectiveGasPrice);
}

async function listTokens() {
  const state = await rpc.readLaunchpadState(chainKey);
  return { state, find: (address) => state.tokens.find((t) => same(t.address, address)) };
}

/** The steps of submit() in web/components/LaunchApp.tsx. run.mjs checks that the page still builds the same call. */
async function launch({ name, symbol, quoteId, devBuy, taxBps, holderDividends }) {
  const account = accounts.creator.address;
  const quote = quotes.QUOTE_ASSETS.find((q) => q.id === quoteId);
  const cost = launchForm.launchCost(devBuy, quote, "0.01");
  const value = cost.totalOkb;
  const recipient = holderDividends ? config.HOLDER_DIVIDEND_FACTORY_ADDRESS : config.ZERO_ADDRESS;
  const salt = viem.keccak256(viem.toHex(symbol + Date.now()));
  const cleanName = metadata.sanitizeLaunchText(name, 32);
  const cleanSymbol = metadata.sanitizeLaunchText(symbol, 12);
  const intent = { kind: "launch", name: cleanName, symbol: cleanSymbol, quote: quote.address, buyAmount: cost.buyAmount, feeRecipient: recipient, extraTaxBps: taxBps };
  const chain = chains.viemChainFor(chainKey);
  if (quote.kind !== "okb" && cost.buyAmount > 0n) {
    const hash = await guardedWallet("creator", { kind: "approve", amount: cost.buyAmount, for: intent }).writeContract({ account, chain, address: quote.address, abi: abi.erc20Abi, functionName: "approve", args: [config.LAUNCHPAD_ADDRESS, cost.buyAmount] });
    await receipts.waitForSuccessfulReceipt(client, hash, "Approval");
  }
  const args = [
    cleanName, cleanSymbol,
    metadata.encodeMetadata({ description: "Rehearsal token", image: "", twitter: "", telegram: "", website: "" }),
    recipient, 0, salt, cost.buyAmount > 0n ? 1n : 0n, quote.address, taxBps, quote.kind === "okb" ? 0n : cost.buyAmount,
  ];
  const nonce = await client.readContract({
    address: config.LAUNCHPAD_ADDRESS, abi: viem.parseAbi(["function creatorNonce(address) view returns (uint256)"]), functionName: "creatorNonce", args: [account],
  });
  const predicted = vanity.predictLaunchTokenAddress(config.LAUNCHPAD_ADDRESS, account, args[0], args[1], salt, nonce);
  const request = { account, address: config.LAUNCHPAD_ADDRESS, abi: abi.launchpadAbi, functionName: "launchQuoted", args, value };
  await preflight.preflightContract(client, request);
  const gasLimit = await gas.launchContractGas(client, request);
  const hash = await guardedWallet("creator", intent).writeContract({ ...request, chain, gas: gasLimit });
  const receipt = await receipts.waitForSuccessfulReceipt(client, hash, "Transaction");
  const launched = launchReceipt.readLaunchedToken(receipt);
  check(`${symbol}: launched, address matches the site's prediction`, launched && same(launched.address, predicted), { token: launched?.address, predicted });
  check(`${symbol}: launch fits one X Layer transaction (2^24 gas)`, receipt.gasUsed < 16_777_216n && gasLimit <= 16_777_216n, { gasUsed: receipt.gasUsed, gasLimit });
  if (cost.buyAmount > 0n) {
    const got = await balance(launched.address, account);
    const share = Number(got) / 1e27;
    const shown = launchForm.firstBuyShare(cost.buyAmount, quote.presets[0].amount);
    check(`${symbol}: first buy gives the share the page shows`, Math.abs(share - shown) / shown < 0.01, { received: share, shown });
  }
  return { address: launched.address, symbol, quoteId, taxBps, holderDividends, factory: config.LAUNCHPAD_ADDRESS };
}

const spotNumber = (spot) => {
  const p = (Number(spot.sqrtPriceX96) / 2 ** 96) ** 2;
  return spot.tokenIsToken0 ? p : 1 / p; // quote units per token unit
};

/** One trade exactly as the token page does it, checked against the page's own quote and price impact. */
async function tradeOnce(row, side, amountIn, payWithOkb, label) {
  const who = accounts.trader.address;
  const asset = quotes.quoteByAddress(row.quote);
  const isOkb = asset.kind === "okb";
  const useHop = payWithOkb && !isOkb;
  const common = { chainKey, token: row.address, factory: row.factory, quote: row.quote, extraTaxBps: row.extraTaxBps, side, payWithOkb, amountIn };
  const spot = await trade.readPoolSpotPrice(chainKey, row.pool, row.address);
  const hopQuotePerOkb = useHop ? await trade.readHopSpotQuotePerOkb(chainKey, row.quote) : null;
  const quoted = await trade.quoteTrade(common);
  const impact = trade.computePriceImpactBps({ side, amountIn, quoteOut: quoted, poolSpot: spot, extraTaxBps: row.extraTaxBps, useHop, hopQuotePerOkb });
  const minOut = trade.computeMinAmountOut(quoted, trade.parseSlippageBps("1"));
  const { hash } = await trade.executeTrade({ ...common, walletClient: wallets.trader, account: who, minOut, slippageBps: 100, symbol: row.symbol, quoteDecimals: asset.decimals });
  const native = isOkb || useHop ? null : row.quote;
  const [inToken, outToken] = side === "buy" ? [native, row.address] : [row.address, native];
  const received = await change(hash, outToken, who);
  const paid = -(await change(hash, inToken, who));
  check(`${label}: received exactly what the page quoted`, received === quoted && received >= minOut, { quoted, received });
  check(`${label}: paid exactly the amount entered`, paid === amountIn, { entered: amountIn, paid });
  if (row.extraTaxBps > 0) {
    const receipt = await client.getTransactionReceipt({ hash });
    const taxAbi = viem.parseAbi([
      "event TaxedBuy(address indexed token, address indexed buyer, uint256 quoteIn, uint256 taxQuote, uint256 tokensOut)",
      "event TaxedSell(address indexed token, address indexed seller, uint256 tokensIn, uint256 taxQuote, uint256 quoteOut)",
    ]);
    const [event] = viem.parseEventLogs({ abi: taxAbi, logs: receipt.logs });
    const base = side === "buy" ? amountIn : (event?.args.quoteOut ?? 0n) + (event?.args.taxQuote ?? 0n);
    check(`${label}: ${row.extraTaxBps / 100}% tax taken once, on the right amount`, event && event.args.taxQuote === (base * BigInt(row.extraTaxBps)) / 10_000n, { base, tax: event?.args.taxQuote });
  }
  // Independent price impact: inside one liquidity range the average price is sqrt(before * after).
  const after = await trade.readPoolSpotPrice(chainKey, row.pool, row.address);
  const moved = Math.sqrt(spotNumber(after) / spotNumber(spot));
  const fees = 0.99 * (useHop ? 0.9995 : 1);
  const expected = 10_000 * (1 - fees * (side === "buy" ? 1 / moved : moved));
  check(`${label}: price impact shown matches the pool`, impact !== null && Math.abs(impact - expected) <= (useHop ? 25 : 10), { shownBps: impact, expectedBps: Math.round(expected) });
  return hash;
}

/** Someone else trades between the quote and the transaction: the stale trade must fail and cost nothing but gas. */
async function slippageGuard(row, label) {
  const amountIn = viem.parseEther("0.5");
  const who = accounts.trader.address;
  const common = { chainKey, token: row.address, factory: row.factory, quote: row.quote, extraTaxBps: row.extraTaxBps, side: "buy", payWithOkb: true };
  const quoted = await trade.quoteTrade({ ...common, amountIn });
  const front = viem.parseEther("5");
  await trade.executeTrade({ ...common, amountIn: front, walletClient: wallets.other, account: accounts.other.address, minOut: 1n, slippageBps: 5_000 });
  const before = await balance(row.address, who);
  let message = null;
  try {
    await trade.executeTrade({ ...common, amountIn, walletClient: wallets.trader, account: who, minOut: trade.computeMinAmountOut(quoted, 100), slippageBps: 100 });
  } catch (error) {
    message = String(error.message).slice(0, 160);
  }
  check(`${label}: a trade past the 1% slippage limit is refused`, message !== null && (await balance(row.address, who)) === before, { message });
  // The page checks before sending. The chain must refuse it as well, in case the price moves after that check.
  const stale = trade.computeMinAmountOut(quoted, 100);
  const call = row.extraTaxBps > 0
    ? { address: suites.suiteForToken(row).taxRouter, abi: abi.taxRouterAbi, functionName: "buyWithOkb", args: [row.address, stale] }
    : { address: chains.CHAINS.mainnet.swapRouter02, abi: abi.swapRouterAbi, functionName: "exactInputSingle",
        args: [{ tokenIn: chains.CHAINS.mainnet.wokb, tokenOut: row.address, fee: 10000, recipient: who, amountIn, amountOutMinimum: stale, sqrtPriceLimitX96: 0n }] };
  const hash = await wallets.trader.writeContract({ ...call, value: amountIn, gas: 1_000_000n, chain: chains.viemChainFor(chainKey) });
  const receipt = await client.waitForTransactionReceipt({ hash });
  check(`${label}: the same stale trade also reverts on-chain`, receipt.status === "reverted" && (await balance(row.address, who)) === before, { hash });
}

/** The wallet stays open for eleven minutes, so the trade reaches the chain after its time limit: it must do nothing. */
async function expiryGuard(row, side, amountIn, payWithOkb, label) {
  const who = accounts.trader.address;
  const common = { chainKey, token: row.address, factory: row.factory, quote: row.quote, extraTaxBps: row.extraTaxBps, side, payWithOkb, amountIn };
  const native = payWithOkb || quotes.quoteByAddress(row.quote).kind === "okb" ? null : row.quote;
  const minOut = trade.computeMinAmountOut(await trade.quoteTrade(common), 100);
  let hash = null;
  const slow = new Proxy(wallets.trader, {
    get: (wallet, key) => {
      if (key !== "writeContract") return wallet[key];
      return async (request) => {
        if (request.functionName !== "approve") {
          await raw("evm_increaseTime", [660]);
          await raw("evm_mine");
        }
        return (hash = await wallet.writeContract(request));
      };
    },
  });
  let message = null;
  await trade.executeTrade({ ...common, walletClient: slow, account: who, minOut, slippageBps: 100 }).catch((error) => (message = String(error.message).slice(0, 160)));
  const receipt = await client.getTransactionReceipt({ hash });
  const [paid, got] = await Promise.all((side === "buy" ? [native, row.address] : [row.address, native]).map((token) => change(hash, token, who)));
  check(`${label}: a trade confirmed after its time limit does nothing`, message !== null && receipt.status === "reverted" && paid === 0n && got === 0n, { message, paid, got });
}

async function tradeAll(addresses, { guard = true } = {}) {
  const { find } = await listTokens();
  const E = viem.parseEther;
  for (const address of addresses) {
    const row = find(address);
    if (!check(`${address}: listed by the site before trading`, row)) continue;
    const label = `${row.symbol} (${suites.findSuite(row.factory)?.label})`;
    const asset = quotes.quoteByAddress(row.quote);
    if (asset.kind === "okb") {
      await tradeOnce(row, "buy", E("0.01"), true, `${label} small buy`);
      await tradeOnce(row, "buy", E("3"), true, `${label} large buy`);
      await tradeOnce(row, "sell", (await balance(row.address, accounts.trader.address)) / 3n, true, `${label} sell`);
      if (guard) await slippageGuard(row, label);
      if (guard && row.extraTaxBps === 0) {
        await expiryGuard(row, "buy", E("0.01"), true, `${label} buy`);
        await expiryGuard(row, "sell", (await balance(row.address, accounts.trader.address)) / 10n, true, `${label} sell`);
      }
      continue;
    }
    const units = 10n ** BigInt(asset.decimals);
    await tradeOnce(row, "buy", 200n * units, false, `${label} buy with ${asset.symbol}`);
    if (row.extraTaxBps === 0) {
      await tradeOnce(row, "buy", E("1"), true, `${label} buy with OKB`);
      await tradeOnce(row, "sell", (await balance(row.address, accounts.trader.address)) / 3n, true, `${label} sell for OKB`);
    } else {
      const refused = await trade.quoteTrade({ chainKey, token: row.address, factory: row.factory, quote: row.quote, extraTaxBps: row.extraTaxBps, side: "buy", payWithOkb: true, amountIn: E("1") }).then(() => null, (e) => e.message);
      check(`${label}: paying OKB for a taxed ${asset.symbol} pair is refused`, refused, { refused });
    }
    await tradeOnce(row, "sell", (await balance(row.address, accounts.trader.address)) / 3n, false, `${label} sell for ${asset.symbol}`);
    if (guard && row.extraTaxBps === 0) {
      for (const payWithOkb of [true, false]) {
        const money = payWithOkb ? "OKB" : asset.symbol;
        await expiryGuard(row, "buy", payWithOkb ? E("0.01") : units, payWithOkb, `${label} buy with ${money}`);
        await expiryGuard(row, "sell", (await balance(row.address, accounts.trader.address)) / 10n, payWithOkb, `${label} sell for ${money}`);
      }
    }
  }
}

async function earn(addresses) {
  await raw("evm_increaseTime", [400]);
  await raw("evm_mine");
  const { find } = await listTokens();
  const creator = accounts.creator.address;
  const ctx = { chainKey, client, walletClient: wallets.creator, account: creator };
  const rows = addresses.map(find).filter(Boolean);
  for (const row of rows) {
    const dividend = await dividends.resolveDividendPool(chainKey, row);
    if (dividend.enabled) continue;
    const suite = suites.suiteForToken(row);
    const read = async () => (await rpc.readCreatorFees(chainKey, creator)).total + (await rpc.readCreatorQuoteFees(chainKey, creator)).rows.reduce((s, r) => s + r.amount, 0n);
    const before = await read();
    await claims.preflightPoolFees(ctx, row);
    const hash = await claims.collectPoolFees(ctx, row);
    const receipt = await client.getTransactionReceipt({ hash });
    check(`${row.symbol} (${suite.label}): Collect fees pays the creator, through that suite's locker`, (await read()) > before && same(receipt.to, suite.lpLocker), { added: (await read()) - before });
  }

  const okb = await rpc.readCreatorFees(chainKey, creator);
  const erc20 = await rpc.readCreatorQuoteFees(chainKey, creator);
  const plan = claims.planCreatorClaims(okb, erc20.rows);
  const suitesWithFees = new Set(plan.map((c) => c.suite.label));
  check("creator claim: every suite with fees is in the plan", !okb.failed && !erc20.failed && suitesWithFees.size === input.expectClaimSuites, { plan: claims.describeClaims(plan) });
  const quoteBefore = new Map();
  for (const c of plan) if (c.quote) quoteBefore.set(c.quote, await balance(c.quote, creator));
  const outcome = await claims.claimCreatorBalances(ctx, plan);
  const left = await rpc.readCreatorFees(chainKey, creator);
  const leftQuotes = await rpc.readCreatorQuoteFees(chainKey, creator);
  check("creator claim: all claims confirmed, nothing left", outcome.claimed.length === plan.length && left.total === 0n && leftQuotes.rows.length === 0, { claimed: outcome.claimed.length, note: claims.claimResultNote(outcome, false).message });
  for (const [quote, before] of quoteBefore) {
    const expected = plan.filter((c) => same(c.quote, quote)).reduce((s, c) => s + c.amount, 0n);
    check(`creator claim: ${quotes.quoteByAddress(quote).symbol} arrived in full`, (await balance(quote, creator)) - before === expected, { expected });
  }

  const holder = accounts.trader.address;
  for (const row of rows) {
    const state = await dividends.readDividendState(chainKey, row, holder);
    if (!state.enabled) continue;
    const label = `${row.symbol} (${suites.findSuite(row.factory)?.label}) dividends`;
    check(`${label}: page shows the pool, your balance and what is waiting`, state.deployed && state.eligibleBalance === (await balance(row.address, holder)) && state.round.waitingRewards > 0n, { waiting: state.round?.waitingRewards, minRound: state.round?.minRoundReward });
    const sync = await dividends.syncDividendPoolRewards({ chainKey, walletClient: wallets.trader, account: holder, pool: state.pool });
    const ready = await dividends.readDividendState(chainKey, row, holder);
    check(`${label}: Sync fees closes a round`, sync.roundClosed && ready.pending > 0n, { message: sync.message, pending: ready.pending });
    const estimate = Number(ready.round.lastRoundAmount) / Math.max(1, Number(state.round.waitingRewards));
    check(`${label}: waiting amount shown before the sync is a fair estimate`, estimate > 0.6 && estimate < 2.5, { shown: state.round.waitingRewards, round: ready.round.lastRoundAmount });
    const request = { account: holder, address: state.pool, abi: abi.holderDividendPoolAbi, functionName: "claim" };
    const hash = await guardedWallet("trader", { kind: "claim-dividends" }).writeContract({ ...request, chain: chains.viemChainFor(chainKey), gas: await gas.bufferedContractGas(client, request) });
    await receipts.waitForSuccessfulReceipt(client, hash, "Claim");
    check(`${label}: claim pays the pending amount`, (await change(hash, null, holder)) === ready.pending, { pending: ready.pending });
  }
}

const result = {};
try {
  if (action === "launch") {
    result.tokens = [];
    for (const spec of input.specs) result.tokens.push(await launch(spec));
  } else if (action === "trade") await tradeAll(input.tokens, input);
  else if (action === "earn") await earn(input.tokens);
  else if (action === "list") {
    const { state, find } = await listTokens();
    check("site lists every expected token and says the list is complete", input.tokens.every(find) && !state.incompleteSuites, { listed: state.tokens.length, expected: input.tokens.length, incomplete: state.incompleteSuites });
    if (input.absent?.length) check("site does not list tokens of the suite it no longer knows", !input.absent.some(find), { absent: input.absent });
    for (const address of input.tokens) {
      const row = find(address);
      check(`${row?.symbol}: listed with a price and pool balance`, row && row.price > 0n && row.poolTokenBalance > 0n, { suite: suites.findSuite(row?.factory)?.label, price: row?.price, quoteInPool: row?.poolQuoteBalance });
    }
  } else if (action === "launch-refused") {
    const message = await launch(input.specs[0]).then(() => null, (e) => String(e.message).split("\n")[0].slice(0, 160));
    check("a launch on the closed suite is refused before anything is sent", message !== null, { message });
  } else throw new Error("unknown action " + action);
} catch (error) {
  check(`${action} finished without an unexpected error`, false, { error: String(error.stack ?? error).slice(0, 1500) });
}
if (nodeReads) console.log("  note: the local chain answered " + nodeReads + " read(s) meant for X Layer's public nodes");
if (blocked.length) console.log("  note: blocked " + blocked.length + " request(s) to " + [...new Set(blocked)].join(", "));
fs.writeFileSync(input.out, text({ checks, blocked, ...result }));
process.exit(0);
