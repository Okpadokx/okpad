/**
 * scripts/v16/pair-coin.mjs against a stand-in X Layer and a stand-in site: every rule can fail on its own, nothing is
 * sent without the flag, the ticker and the owner's key, and a finished step is never sent twice.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import test, { after, before } from "node:test";
import { decodeFunctionData, encodeFunctionResult, getAddress, keccak256, parseAbi, parseTransaction } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ABI, LIMITS, checkRules, coinAmount, lockedBase, presetsFor, roundAmount, v16Contracts, withRow } from "../../scripts/v16/pair-coin.mjs";

const TOOL = path.resolve(import.meta.dirname, "../../scripts/v16/pair-coin.mjs");
const abi = parseAbi(ABI);
const C = v16Contracts();
const ZERO = "0x0000000000000000000000000000000000000000";
const COIN = getAddress("0x1111111111111111111111111111111111111ca7");
const OTHER = getAddress("0x2222222222222222222222222222222222222222");
const V3F = getAddress("0x" + "f3".repeat(20));
const NPM = getAddress("0x" + "a7".repeat(20));
const POOL = getAddress("0x" + "90".repeat(20));
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";
const USDG = "0x4ae46a509F6b1D9056937BA4500cb143933D2dc8";
// Public test keys. They hold nothing on any real network.
const OWNER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const STRANGER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const OWNER = privateKeyToAccount(OWNER_KEY).address;
const NOW = 1_800_000_000n;
const HOUR = 3600n;
const E = 10n ** 18n;

const sqrtX96 = (ratio) => BigInt(Math.round(Math.sqrt(ratio) * 2 ** 60)) * 2n ** 36n;
const tickOf = (ratio) => Math.floor(Math.log(ratio) / Math.log(1.0001));
/** OKB for one coin with 240 OKB sold into a pool that opened at 32: (32 + 240)^2 / 32 / 1e9. */
const PRICE = 272 ** 2 / 32 / 1e9;
const LIQUIDITY = BigInt(Math.round(272 / Math.sqrt(PRICE))) * E;

let world;
const fresh = () => ({
  launched: true, launchedV15: false, name: "Cat coin", symbol: "CAT", metadataURI: "{}", quote: WOKB, tax: 0, dividendPool: ZERO, decimals: 18,
  createdAt: NOW - 30n * 24n * HOUR, price: PRICE, average: PRICE, start: 32 / 1e9, history: true, liquidity: LIQUIDITY,
  okbUsd: [84, 84.2, 83.9], config: [false, 0, 0n, 0n, 0n], route: null, pending: null, stableRoute: 500, ownerCode: "0x", hidden: [], siteDown: false,
  directory: [], now: NOW, sent: [],
});

function answer(to, data) {
  const at = to.toLowerCase();
  const { functionName: fn, args = [] } = decodeFunctionData({ abi, data });
  const give = (result) => encodeFunctionResult({ abi, functionName: fn, result });
  const w = world;
  const is = (address) => at === address.toLowerCase();
  const stablePool = (i) => "0x" + (0xaa00 + i).toString(16).padStart(40, "0");
  if (fn === "owner") return give(OWNER);
  if (fn === "isLaunchToken") return give(is(C.factory) ? w.launched : w.launchedV15);
  if (fn === "getTokenInfo") return give({ token: COIN, creator: OTHER, feeRecipient: OTHER, name: w.name, symbol: w.symbol, metadataURI: w.metadataURI, createdAt: w.createdAt, pool: POOL, positionId: 7n, startingMcOkb: 32n * E, tokenIsToken0: true, quote: w.quote, startingMc: 32n * E, extraTaxBps: w.tax, quoteDecimals: 18 });
  if (fn === "poolOf") return give(w.dividendPool);
  if (fn === "decimals") return give(w.decimals);
  if (fn === "balanceOf") return give(10_000_000n * E);
  if (fn === "v3Factory") return give(V3F);
  if (fn === "positionManager") return give(NPM);
  if (fn === "getPool") {
    if (args[2] === 10_000) return give(POOL);
    const stable = args[1].toLowerCase();
    return give(stable === "0xb6ceceab302e2e4948951ee7843fc24e92933061" ? stablePool(0) : stable === USDG.toLowerCase() ? stablePool(1) : stablePool(2));
  }
  if (fn === "slot0") {
    const i = Number(BigInt(at) - 0xaa00n);
    if (is(POOL)) return give([sqrtX96(w.price), tickOf(w.price), 0, 300, 300, 0, true]);
    // WOKB sorts above USDC, USDG and USDT0, so the pools hold dollars as token0.
    return give([sqrtX96(1e12 / w.okbUsd[i]), 0, 0, 1, 1, 0, true]);
  }
  if (fn === "observe") return w.history ? give([[0n, BigInt(tickOf(w.average)) * BigInt(args[0][0])], [0n, 0n]]) : null;
  if (fn === "positions") return give([0n, ZERO, COIN, w.quote, 10_000, tickOf(w.start), 887_200, w.liquidity, 0n, 0n, 0n, 0n]);
  if (fn === "allowedQuoteCount") return give(1n);
  if (fn === "allowedQuotes") return give(COIN);
  if (fn === "quoteConfig") return give(w.config);
  if (fn === "quoteConversionRoutes") {
    if (args[0].toLowerCase() !== COIN.toLowerCase()) return give([ZERO, w.stableRoute, 0, 50, 0n, 1n, 2n]);
    return give(w.route ?? [ZERO, 0, 0, 0, 0n, 0n, 0n]);
  }
  if (fn === "pendingQuoteRoutes") return give(w.pending ?? [ZERO, 0, 0, 0, 0n, 0n, 0n]);
  if (fn === "quoteRoutePaused") return give(false);
  if (fn === "pendingBuybackQuote") return give(5n * E);
  throw new Error("no answer for " + fn);
}

/** Applies what a sent transaction would do, so the tool can see its own result. */
function mine(raw) {
  const tx = parseTransaction(raw);
  const { functionName: fn, args } = decodeFunctionData({ abi, data: tx.data });
  world.sent.push({ to: tx.to, fn, args });
  if (fn === "setQuote") world.config = args.slice(1);
  if (fn === "proposeQuoteConversionRoute") world.pending = [args[2], args[1], args[3], args[4], world.now + 48n * HOUR, args[5], args[6]];
  if (fn === "executeQuoteConversionRoute") {
    const p = world.pending;
    world.route = [p[0], p[1], p[2], p[3], 0n, p[5], p[6]];
    world.pending = null;
  }
  return keccak256(raw);
}

let rpc, site;
before(async () => {
  const listen = (handler) =>
    new Promise((resolve) => {
      const server = http.createServer(async (req, res) => {
        let body = "";
        for await (const part of req) body += part;
        const { status = 200, json } = handler(req, body);
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(json));
      });
      server.listen(0, "127.0.0.1", () => resolve(server));
    });
  rpc = await listen((_req, body) => {
    const { id, method, params } = JSON.parse(body);
    const ok = (result) => ({ json: { jsonrpc: "2.0", id, result } });
    const hash = "0x" + "b".repeat(64);
    switch (method) {
      case "eth_chainId": return ok("0xc4");
      case "eth_getBlockByNumber": return ok({ number: "0x10", timestamp: "0x" + world.now.toString(16), hash, transactions: [], baseFeePerGas: "0x1", gasLimit: "0x1", gasUsed: "0x0" });
      case "eth_getCode": return ok(world.ownerCode);
      case "eth_getTransactionCount": case "eth_maxPriorityFeePerGas": case "eth_gasPrice": return ok("0x1");
      case "eth_blockNumber": return ok("0x10");
      case "eth_estimateGas": return ok("0x186a0");
      case "eth_sendRawTransaction": return ok(mine(params[0]));
      case "eth_getTransactionReceipt": return ok({ transactionHash: params[0], status: "0x1", blockNumber: "0x10", blockHash: hash, transactionIndex: "0x0", from: OWNER, to: C.factory, cumulativeGasUsed: "0x1", gasUsed: "0x1", effectiveGasPrice: "0x1", contractAddress: null, logs: [], logsBloom: "0x" + "0".repeat(512), type: "0x2" });
      case "eth_call": {
        const data = answer(params[0].to, params[0].data);
        return data === null ? { json: { jsonrpc: "2.0", id, error: { code: 3, message: "execution reverted" } } } : ok(data);
      }
      default: return { json: { jsonrpc: "2.0", id, error: { code: -32601, message: "no " + method } } };
    }
  });
  site = await listen((req) => {
    if (world.siteDown) return { status: 503, json: {} };
    if (req.url.startsWith("/api/moderation")) return { json: { hidden: world.hidden } };
    return { json: { tokens: [{ address: COIN.toLowerCase(), name: world.name, symbol: world.symbol, createdAt: String(world.createdAt), launchIndex: 5, factory: C.factory }, ...world.directory] } };
  });
});
after(() => {
  rpc.close();
  site.close();
});

const url = (server) => "http://127.0.0.1:" + server.address().port;
function run(args, key) {
  const { XLAYER_DEPLOYER_PRIVATE_KEY: _never, ...env } = process.env;
  return new Promise((resolve) => {
    const child = spawn("node", ["--no-warnings", TOOL, ...args, "--rpc", url(rpc), "--site", url(site)], { env: { ...env, ...(key ? { XLAYER_DEPLOYER_PRIVATE_KEY: key } : {}) } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
  });
}
const failing = (out) => out.split("\n").filter((line) => /^ {2}FAIL/.test(line));

test("a good coin passes every rule, the calls are printed and nothing is sent", async () => {
  world = fresh();
  const { code, out } = await run([COIN]);
  assert.equal(code, 0, out);
  assert.deepEqual(failing(out), []);
  assert.match(out, /All 11 rules pass\. It is still the owner's decision/);
  assert.match(out, /setQuote\(quote=0x1{36}/i);
  assert.match(out, /allowed=true, decimals=18/);
  assert.match(out, /proposeQuoteConversionRoute\(.*poolFee=10000, intermediate=0x0{40}, secondPoolFee=0, maxDeviationBps=500/);
  assert.match(out, /Nothing was sent/);
  assert.equal(world.sent.length, 0);
});

const BAD = [
  ["not launched by V1.6", (w) => (w.launched = false), /Launched by OKPad's V1\.6/],
  ["paired with another launch coin", (w) => (w.quote = OTHER), /Paired directly with OKB or a stablecoin/],
  ["extra tax", (w) => (w.tax = 100), /No extra tax: 1% tax/],
  ["pays holders", (w) => (w.dividendPool = OTHER), /Doesn't pay its fees to holders/],
  ["other decimals", (w) => (w.decimals = 6), /18 decimals: 6 decimals/],
  ["thin pool", (w) => (w.liquidity = LIQUIDITY / 2n), /At least \$20,000 of OKB/],
  ["too new", (w) => (w.createdAt = NOW - 6n * 24n * HOUR), /Launched at least 7 days ago: 6\.0 days/],
  ["no price history", (w) => (w.history = false), /remembers at least 30 minutes/],
  ["price just pumped", (w) => (w.price = PRICE * 1.2), /within 10% of the 30 minute average: 20\.\d% away/],
  ["OKPad's own name", (w) => (w.name = "OKPad Cat"), /Clean name and ticker/],
  ["a stock's ticker", (w) => (w.symbol = "NVDA"), /Clean name and ticker/],
  ["a dollar's ticker", (w) => (w.symbol = "USDC"), /Clean name and ticker/],
  ["odd characters in the ticker", (w) => (w.symbol = "C\u0410T"), /Clean name and ticker/],
  ["a name an older coin has", (w) => (w.directory = [{ address: OTHER, name: "C A T coin", symbol: "KAT", createdAt: "1700000000", launchIndex: 1, factory: C.factory }]), /Clean name and ticker/],
  ["hidden", (w) => (w.hidden = [COIN.toLowerCase()]), /Not hidden on OKPad: hidden/],
  ["site not answering", (w) => (w.siteDown = true), /Not hidden on OKPad: could not be checked/],
];
for (const [what, spoil, expected] of BAD) {
  test(`refused, even with the owner's key: ${what}`, async () => {
    world = fresh();
    spoil(world);
    const { code, out } = await run([COIN, "--list", "--execute", "--approve", world.symbol], OWNER_KEY);
    assert.equal(code, 1, out);
    assert.ok(failing(out).some((line) => expected.test(line)), out);
    assert.match(out, /This coin can't be turned on as a pair/);
    assert.equal(world.sent.length, 0);
  });
}

test("a pump right before listing changes neither the depth nor the start size", async () => {
  world = fresh();
  const calm = (await run([COIN])).out;
  world.price = PRICE * 1.09;
  const lifted = (await run([COIN])).out;
  const line = (out, text) => out.split("\n").find((row) => row.includes(text));
  assert.equal(line(calm, "setQuote("), line(lifted, "setQuote("));
  assert.equal(line(calm, "locked position"), line(lifted, "locked position"));
});

test("disagreeing OKB pools stop the tool", async () => {
  world = fresh();
  world.okbUsd = [84, 84, 60];
  const { code, out } = await run([COIN]);
  assert.equal(code, 1);
  assert.match(out, /pools disagree/);
});

test("sending needs the flag, the ticker, the environment key and the right wallet", async () => {
  world = fresh();
  const list = [COIN, "--list", "--execute"];
  for (const [args, key, message] of [
    [[COIN, "--execute"], OWNER_KEY, /usage/],
    [[COIN, "--list", "--off"], OWNER_KEY, /usage/],
    [[COIN, "--write-list", "--execute"], OWNER_KEY, /usage/],
    [[COIN, "--lisst"], OWNER_KEY, /unknown option/],
    [list, OWNER_KEY, /add --approve "CAT"/],
    [[...list, "--approve", "DOG"], OWNER_KEY, /add --approve "CAT"/],
    [[...list, "--approve", "CAT"], undefined, /XLAYER_DEPLOYER_PRIVATE_KEY/],
    [[...list, "--approve", "CAT"], STRANGER_KEY, /but the owner is/],
  ]) {
    const { code, out } = await run(args, key);
    assert.equal(code, 1, out);
    assert.match(out, message);
    if (key) assert.ok(!out.includes(key.slice(2)), "the key is never printed");
  }
  world.ownerCode = "0x6001";
  const multisig = await run([...list, "--approve", "CAT"], OWNER_KEY);
  assert.match(multisig.out, /multisig or timelock/);
  assert.equal(world.sent.length, 0);
});

test("list, wait 48 hours, finish the route, turn off: each step once", async () => {
  world = fresh();
  const send = (...args) => run([COIN, ...args, "--execute", "--approve", "CAT"], OWNER_KEY);
  const on = await send("--list");
  assert.equal(on.code, 0, on.out);
  assert.deepEqual(world.sent.map((tx) => tx.fn), ["setQuote", "proposeQuoteConversionRoute"]);
  assert.equal(world.sent[0].to.toLowerCase(), C.factory.toLowerCase());
  assert.equal(world.sent[1].to.toLowerCase(), C.feeRouter.toLowerCase());
  const [, allowed, decimals, p0, p1, p2] = world.sent[0].args;
  assert.deepEqual([allowed, decimals, p1, p2], [true, 18, (p0 * 100n) / 32n, (p0 * 200n) / 32n]);
  const startUsd = (Number(p0) / 1e18) * PRICE * 84;
  assert.ok(Math.abs(startUsd - 3_000) < 30, `starts at ${startUsd} dollars`);
  const [, , , , , min, max] = world.sent[1].args;
  assert.ok(Math.abs((Number(min) / 1e18) * PRICE * 84 - 5) < 0.5 && Math.abs((Number(max) / 1e18) * PRICE * 84 - 100) < 10);

  assert.match((await send("--list")).out, /Nothing left to send/);
  const early = await send("--finish-route");
  assert.match(early.out, /48 hours are not over yet\. Nothing was sent/);
  assert.equal(world.sent.length, 2);
  world.now += 48n * HOUR;
  assert.match((await run([COIN])).out, /ready for --finish-route/);
  assert.equal((await send("--finish-route")).code, 0);
  assert.match((await send("--finish-route")).out, /already on/);
  assert.deepEqual(world.sent.map((tx) => tx.fn).slice(2), ["executeQuoteConversionRoute"]);

  // Hidden or fallen coins can always be turned off, with their sizes kept as they are.
  world.hidden = [COIN];
  world.liquidity = 1n;
  world.history = false;
  const off = await send("--off");
  assert.equal(off.code, 0, off.out);
  assert.deepEqual(world.sent.at(-1).args.slice(1), [false, 18, p0, p1, p2]);
  assert.match(off.out, /New launches: off/);
  assert.match((await send("--off")).out, /Nothing left to send/);
  assert.equal(world.sent.length, 4);
});

test("status shows the state and warns about old start sizes and thin pools", async () => {
  world = fresh();
  const [p0, p1, p2] = presetsFor(PRICE * 84);
  world.config = [true, 18, p0 * 2n, p1, p2];
  world.liquidity = LIQUIDITY / 4n;
  const { code, out } = await run(["--status"]);
  assert.equal(code, 0, out);
  assert.match(out, /CAT \(Cat coin\)/);
  assert.match(out, /start sizes are out of date/);
  assert.match(out, /Consider --off/);
  assert.equal(world.sent.length, 0);
});

test("a coin paired with a stablecoin converts through that stablecoin's own route", async () => {
  world = fresh();
  world.quote = USDG;
  // The same dollar price and depth with 6 decimals: 0.000194 USDG for one coin.
  const ratio = PRICE * 84 * 1e-12;
  world.price = world.average = ratio;
  world.start = (32 / 1e9) * 84 * 1e-12;
  world.liquidity = BigInt(Math.round((272 * 84) / Math.sqrt(PRICE * 84))) * 10n ** 12n;
  const { code, out } = await run([COIN]);
  assert.equal(code, 0, out);
  assert.match(out, new RegExp(`intermediate=${USDG}, secondPoolFee=500`));
  world.stableRoute = 0;
  const none = await run([COIN]);
  assert.match(none.out, /no direct buyback route to OKB/);
  assert.doesNotMatch(none.out, /proposeQuoteConversionRoute/);
});

test("numbers: start sizes, rounding and locked depth", () => {
  assert.equal(roundAmount(123_456n), 123_000n);
  assert.equal(coinAmount(3_000, 0.0002), 15_000_000n * E);
  assert.throws(() => coinAmount(3_000, 0), /no price/);
  const range = { liquidity: LIQUIDITY, tickLower: tickOf(32 / 1e9), tickUpper: 887_200, coinIsToken0: true };
  assert.ok(Math.abs(lockedBase({ ...range, ratio: PRICE }) / 1e18 - 240) < 0.5);
  assert.equal(lockedBase({ ...range, ratio: 1e-12 }), 0, "sold back to the start, nothing is left");
  // The other token order gives the same depth.
  const flipped = { liquidity: LIQUIDITY, tickLower: -887_200, tickUpper: -tickOf(32 / 1e9), coinIsToken0: false, ratio: 1 / PRICE };
  assert.ok(Math.abs(lockedBase(flipped) / 1e18 - 240) < 0.5);
  assert.ok(checkRules({ launchedByV16: false }, null).every((row) => !row.pass), "nothing passes unread");
  assert.equal(LIMITS.minDepthUsd, 20_000);
});

test("the list keeps every other row and replaces the coin's own", () => {
  const empty = "a\n  // pair-coins:start\n  // pair-coins:end\nb\n";
  const row = { symbol: "CAT", name: 'Cat "x" coin', address: COIN, base: "OKB", presets: ["1", "2", "3"] };
  const one = withRow(empty, row);
  const two = withRow(one, { ...row, symbol: "DOG", address: OTHER });
  assert.equal(two.split("\n").length, 7);
  const again = withRow(two, { ...row, presets: ["4", "5", "6"] });
  assert.equal(again.split("\n").length, 7);
  assert.match(again, /"CAT", name: "Cat \\"x\\" coin".*\["4", "5", "6"\]/);
  assert.match(again, /"DOG"/);
  assert.throws(() => withRow("nothing here", row), /markers/);
});
