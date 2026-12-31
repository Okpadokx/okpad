import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { decodeFunctionData } from "viem";
import { directLaunchFactoryAbi, holderDividendPoolAbi } from "@okpad/sdk";

const SERVER = path.resolve(import.meta.dirname, "../dist/index.js");
const DEPLOYED = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../../deployments/xlayer-196.json"), "utf8")).contracts;
/** The go-live rehearsal has no internet. Everywhere else these tests read X Layer. */
const LIVE = { skip: process.env.OKPAD_SKIP_LIVE_TESTS === "1" && "no internet in the rehearsal" };
const CREATOR = "0x1111111111111111111111111111111111111111";
const OKTEST = "0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F";

/** Spawns the stdio server, sends messages, and resolves once expected responses arrive. */
function runServer(messages, expected, { framing = "newline", env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...env } });
    let out = "";
    let err = "";
    const responses = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("timeout; stdout=" + out + " stderr=" + err));
    }, 90_000);
    child.stderr.on("data", (d) => (err += d));
    child.stdout.on("data", (d) => {
      out += d;
      if (framing === "newline") {
        const lines = out.split("\n");
        out = lines.pop();
        for (const line of lines) if (line.trim()) responses.push(JSON.parse(line));
      } else {
        for (;;) {
          const end = out.indexOf("\r\n\r\n");
          if (end === -1) break;
          const len = Number(/content-length:\s*(\d+)/i.exec(out.slice(0, end))[1]);
          if (out.length < end + 4 + len) break;
          responses.push(JSON.parse(out.slice(end + 4, end + 4 + len)));
          out = out.slice(end + 4 + len);
        }
      }
      if (responses.length >= expected) {
        clearTimeout(timer);
        child.stdin.end();
        child.kill();
        resolve(responses);
      }
    });
    child.on("error", reject);
    for (const m of messages) {
      const raw = typeof m === "string" ? m : JSON.stringify(m);
      if (framing === "content-length") child.stdin.write("Content-Length: " + Buffer.byteLength(raw) + "\r\n\r\n" + raw);
      else child.stdin.write(raw + "\n");
    }
  });
}

const call = (id, name, args = {}) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
const structured = (res) => res.result.structuredContent;

test("initialize negotiates protocol version and tools/list exposes 11 tools", async () => {
  const res = await runServer(
    [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { jsonrpc: "2.0", id: 3, method: "ping" },
    ],
    3,
  );
  assert.equal(res.length, 3);
  assert.equal(res[0].result.protocolVersion, "2025-06-18");
  assert.equal(res[0].result.serverInfo.name, "@okpad/mcp");
  assert.deepEqual(res[0].result.capabilities.tools, { listChanged: false });
  const names = res[1].result.tools.map((t) => t.name);
  assert.deepEqual(names, [
    "okpad_list_quotes",
    "okpad_get_protocol_state",
    "okpad_get_token",
    "okpad_calculate_fee_split",
    "okpad_predict_dividend_pool",
    "okpad_build_launch_tx",
    "okpad_build_dividend_tx",
    "okpad_v2_calculate_antisnipe_fee",
    "okpad_v2_validate_launch_config",
    "okpad_get_dividend_pool",
    "okpad_get_pool_market_stats",
  ]);
  for (const t of res[1].result.tools) assert.equal(t.inputSchema.type, "object");
  assert.deepEqual(res[2].result, {});
});

test("JSON-RPC errors: parse error, unknown method, unknown tool", async () => {
  const res = await runServer(
    ["{not json", { jsonrpc: "2.0", id: 9, method: "does/not/exist" }, call(10, "okpad_nope")],
    3,
  );
  assert.equal(res[0].error.code, -32700);
  assert.equal(res[1].error.code, -32601);
  assert.equal(res[2].error.code, -32602);
});

test("Content-Length framing is accepted and echoed", async () => {
  const res = await runServer([{ jsonrpc: "2.0", id: 1, method: "tools/list" }], 1, { framing: "content-length" });
  assert.equal(res[0].result.tools.length, 11);
});

test("okpad_list_quotes lists 29 quotes and filters by category", async () => {
  const res = await runServer([call(1, "okpad_list_quotes"), call(2, "okpad_list_quotes", { category: "stable" }), call(3, "okpad_list_quotes", { category: "meme" })], 3);
  assert.equal(structured(res[0]).count, 29);
  assert.deepEqual(structured(res[1]).quotes.map((q) => q.symbol), ["USDC", "USDG", "USDT0"]);
  assert.equal(res[2].result.isError, true);
});

test("okpad_calculate_fee_split is wei-exact and binary", async () => {
  const res = await runServer(
    [call(1, "okpad_calculate_fee_split", { totalFeeWei: "1000003" }), call(2, "okpad_calculate_fee_split", { totalFeeWei: "1000003", holderDividendsEnabled: true })],
    2,
  );
  const off = structured(res[0]);
  assert.equal(off.treasuryShareWei, "100000");
  assert.equal(off.buybackShareWei, "200000");
  assert.equal(off.creatorShareWei, "700003");
  assert.equal(off.creatorWalletWei, "700003");
  assert.equal(off.conserved, true);
  const on = structured(res[1]);
  assert.equal(on.holderDividendsWei, "700003");
  assert.equal(on.creatorWalletWei, "0");
});

test("okpad_build_launch_tx builds unsigned launch calldata offline", async () => {
  const res = await runServer(
    [
      call(1, "okpad_build_launch_tx", { name: "Alpha", symbol: "ALPHA", creator: CREATOR, offline: true }),
      call(2, "okpad_build_launch_tx", { name: "Beta", symbol: "BETA", creator: CREATOR, quote: "USDC", extraTaxBps: 200, offline: true }),
      call(3, "okpad_build_launch_tx", {
        name: "Div",
        symbol: "DIV",
        creator: CREATOR,
        holderDividendsEnabled: true,
        predictedDividendPool: "0x4444444444444444444444444444444444444444",
        offline: true,
      }),
      call(4, "okpad_build_launch_tx", { name: "Bad", symbol: "BAD", creator: CREATOR, quote: "DOGE", offline: true }),
      call(5, "okpad_build_launch_tx", { name: "Tax", symbol: "TAX", creator: CREATOR, extraTaxBps: 501, offline: true }),
    ],
    5,
  );
  const a = structured(res[0]);
  assert.equal(a.tx.to, DEPLOYED.DirectLaunchFactory);
  assert.equal(a.tx.chainId, 196);
  assert.equal(a.tx.value, "10000000000000000");
  assert.equal(decodeFunctionData({ abi: directLaunchFactoryAbi, data: a.tx.data }).functionName, "launch");

  const b = structured(res[1]);
  const decodedB = decodeFunctionData({ abi: directLaunchFactoryAbi, data: b.tx.data });
  assert.equal(decodedB.functionName, "launchQuoted");
  assert.equal(decodedB.args[8], 200);

  const d = structured(res[2]);
  assert.equal(d.feeRecipient.toLowerCase(), DEPLOYED.HolderDividendFactory.toLowerCase()); // V1.3: HolderDividendFactory
  assert.equal(d.predictedDividendPool.toLowerCase(), "0x4444444444444444444444444444444444444444");
  assert.equal(d.creatorShareRouting.holderDividendBps, 7000);
  assert.equal(d.creatorShareRouting.creatorWalletBps, 0);

  assert.equal(res[3].result.isError, true);
  assert.equal(res[4].result.isError, true);
});

test("okpad_build_dividend_tx encodes claim, claimFor, batchClaimFor, syncRewards and rejects staking for a given pool", async () => {
  const pool = "0x5555555555555555555555555555555555555555";
  const res = await runServer(
    [
      call(1, "okpad_build_dividend_tx", { action: "claim", pool }),
      call(2, "okpad_build_dividend_tx", { action: "claimFor", pool, holder: CREATOR }),
      call(3, "okpad_build_dividend_tx", { action: "batchClaimFor", pool, holders: [CREATOR, pool] }),
      call(4, "okpad_build_dividend_tx", { action: "syncRewards", pool }),
      call(5, "okpad_build_dividend_tx", { action: "stake", pool, amount: "1000" }),
      call(6, "okpad_build_dividend_tx", { action: "claimFor", pool }),
    ],
    6,
  );
  const fn = (r) => decodeFunctionData({ abi: holderDividendPoolAbi, data: structured(r).tx.data });
  assert.equal(fn(res[0]).functionName, "claim");
  assert.equal(fn(res[1]).functionName, "claimFor");
  assert.equal(fn(res[2]).functionName, "batchClaimFor");
  assert.equal(fn(res[2]).args[0].length, 2);
  assert.equal(fn(res[3]).functionName, "syncRewards");
  assert.equal(structured(res[0]).tx.to, pool);
  assert.equal(structured(res[0]).tx.chainId, 196);
  assert.equal(res[4].result.isError, true);
  assert.equal(res[5].result.isError, true);
});

test("live X Layer 196: protocol state, token info, dividend pool prediction, dividend launch", LIVE, async () => {
  const res = await runServer(
    [
      call(1, "okpad_get_protocol_state"),
      call(2, "okpad_get_token", { token: OKTEST }),
      call(3, "okpad_predict_dividend_pool", { token: OKTEST }),
      call(4, "okpad_build_launch_tx", { name: "Agent", symbol: "AGENT", creator: CREATOR, holderDividendsEnabled: true }),
      call(5, "okpad_build_dividend_tx", { action: "claim", token: OKTEST }),
      call(6, "okpad_get_token", { token: CREATOR }),
    ],
    6,
  );
  for (const r of res) assert.equal(r.result.isError, false, JSON.stringify(r));
  const state = structured(res[0]);
  assert.equal(state.chainId, 196);
  assert.equal(state.allowedQuoteCount, "29");
  assert.equal(state.launchFeeOKB, "10000000000000000");
  assert.equal(state.contracts.HolderDividendFactory, DEPLOYED.HolderDividendFactory);
  assert.equal(state.holderDividendFactoryDeployed, true);
  assert.ok(BigInt(state.tokenCount) >= 0n);

  // OKTEST was a legacy V1 test token; V1.1 starts with a clean board.
  const tok = structured(res[1]);
  assert.equal(tok.isLaunchToken, false);

  const pred = structured(res[2]);
  assert.match(pred.predictedPool, /^0x[0-9a-fA-F]{40}$/);

  const launch = structured(res[3]);
  assert.equal(launch.predictionSource, "live-xlayer-196");
  assert.equal(launch.feeRecipient.toLowerCase(), DEPLOYED.HolderDividendFactory.toLowerCase()); // V1.3: HolderDividendFactory
  assert.equal(launch.holderDividendsEnabled, true);

  assert.equal(structured(res[4]).pool, pred.predictedPool);
  assert.equal(structured(res[5]).isLaunchToken, false);
});

test("RPC failover reaches the OKX endpoint when the primary is unreachable", LIVE, async () => {
  const res = await runServer([call(1, "okpad_get_protocol_state")], 1, { env: { OKPAD_RPC_URL: "https://127.0.0.1:9/unreachable" } });
  assert.equal(res[0].result.isError, false, JSON.stringify(res[0]));
  assert.equal(structured(res[0]).allowedQuoteCount, "29");
});

test("okpad_v2_calculate_antisnipe_fee matches OKPadV2Hook decay vectors for all modes", async () => {
  const res = await runServer(
    [
      call(1, "okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Off", baseFeePips: 10000, launchFeePips: 300000, elapsedSeconds: 0 }),
      call(2, "okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Fast3s", baseFeePips: 10000, launchFeePips: 100000, elapsedSeconds: 1 }),
      call(3, "okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Medium20s", baseFeePips: 10000, launchFeePips: 210000, elapsedSeconds: 10 }),
      call(4, "okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: 3, baseFeePips: 10000, launchFeePips: 310000, elapsedSeconds: 30 }),
      call(5, "okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Slow60s", baseFeePips: 10000, launchFeePips: 310000, elapsedSeconds: 0, exempt: true }),
      call(6, "okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Slow60s", baseFeePips: 10000, launchFeePips: 310000, launchTimestamp: "1000", timestamp: "1060" }),
      call(7, "okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Fast3s", baseFeePips: 10000, launchFeePips: 100000, curve: true }),
      call(8, "okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Turbo", baseFeePips: 10000, launchFeePips: 100000 }),
      call(9, "okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Fast3s", baseFeePips: 20000, launchFeePips: 10000 }),
    ],
    9,
  );
  assert.equal(structured(res[0]).effectiveFeePips, 10000);
  assert.equal(structured(res[1]).effectiveFeePips, 70000);
  assert.equal(structured(res[2]).effectiveFeePips, 110000);
  const slow = structured(res[3]);
  assert.equal(slow.effectiveFeePips, 160000);
  assert.equal(slow.effectiveFeeBps, 1600);
  assert.equal(slow.antiSnipeModeName, "Slow60s");
  assert.equal(slow.durationSeconds, 60);
  assert.equal(slow.chainId, 196);
  assert.equal(structured(res[4]).effectiveFeePips, 10000);
  assert.equal(structured(res[5]).effectiveFeePips, 10000);
  assert.equal(structured(res[5]).elapsedSeconds, "60");
  assert.deepEqual(structured(res[6]).curve.map((c) => c.effectiveFeePips), [100000, 70000, 40000, 10000, 10000]);
  assert.equal(res[7].result.isError, true);
  assert.equal(res[8].result.isError, true);
});

test("okpad_v2_validate_launch_config enforces V2 tax caps, exempt list, modules, and binary dividends", async () => {
  const base = {
    launchToken: "0x1111111111111111111111111111111111111111",
    quoteToken: "0x2222222222222222222222222222222222222222",
    feeRecipient: CREATOR,
    buyTaxBps: 100,
    sellTaxBps: 200,
    baseFeePips: 10000,
    launchFeePips: 300000,
    tickSpacing: 60,
    sqrtPriceX96: "79228162514264337593543950336",
    antiSnipeMode: "Medium20s",
    modules: { antiMev: true, autoBurn: true, autoBurnBps: 500, antiMevMaxSwapBps: 100 },
    exemptWallets: [CREATOR],
  };
  const wallets = (n) => Array.from({ length: n }, (_, i) => "0x" + (0x1000 + i).toString(16).padStart(40, "0"));
  const res = await runServer(
    [
      call(1, "okpad_v2_validate_launch_config", base),
      call(2, "okpad_v2_validate_launch_config", { ...base, buyTaxBps: 501 }),
      call(3, "okpad_v2_validate_launch_config", { ...base, sellTaxBps: 501 }),
      call(4, "okpad_v2_validate_launch_config", { ...base, exemptWallets: wallets(32) }),
      call(5, "okpad_v2_validate_launch_config", { ...base, exemptWallets: wallets(33) }),
      call(6, "okpad_v2_validate_launch_config", { ...base, holderDividendsEnabled: true, holderDividendShareBps: 5000 }),
      call(7, "okpad_v2_validate_launch_config", { ...base, holderDividendsEnabled: true }),
      call(8, "okpad_v2_validate_launch_config", { ...base, modules: { autoBurn: true, deepenLp: true, autoBurnBps: 3000, deepenLpBps: 2500 } }),
    ],
    8,
  );
  for (const r of res) assert.equal(r.result.isError, false, JSON.stringify(r));
  const ok = structured(res[0]);
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.equal(ok.antiSnipeMode.name, "Medium20s");
  assert.equal(ok.moduleFlags, 3);
  assert.equal(ok.resolvedParams.sqrtPriceX96, "79228162514264337593543950336");
  assert.equal(ok.limits.maxExemptWallets, 32);

  assert.equal(structured(res[1]).ok, false);
  assert.match(structured(res[1]).errors.join(" "), /buyTaxBps/);
  assert.equal(structured(res[2]).ok, false);
  assert.match(structured(res[2]).errors.join(" "), /sellTaxBps/);
  assert.equal(structured(res[3]).ok, true);
  assert.equal(structured(res[3]).distinctExemptWallets, 32);
  assert.equal(structured(res[4]).ok, false);
  assert.match(structured(res[4]).errors.join(" "), /TooManyExemptWallets/);
  assert.equal(structured(res[5]).ok, false);
  assert.match(structured(res[5]).errors.join(" "), /partial split/);
  assert.equal(structured(res[6]).ok, true);
  assert.equal(structured(res[6]).resolvedParams.holderDividendsEnabled, true);
  assert.equal(structured(res[7]).ok, false);
  assert.match(structured(res[7]).errors.join(" "), /MAX_MODULE_ALLOCATION_BPS/);
});

test("okpad_get_dividend_pool reads live X Layer 196 dividend state and validates inputs", LIVE, async () => {
  const res = await runServer(
    [
      call(1, "okpad_get_dividend_pool", { token: OKTEST, account: CREATOR }),
      call(2, "okpad_get_dividend_pool", {}),
      call(3, "okpad_get_dividend_pool", { token: "0xbad" }),
    ],
    3,
  );
  assert.equal(res[0].result.isError, false, JSON.stringify(res[0]));
  const div = structured(res[0]);
  assert.equal(div.chainId, 196);
  assert.equal(div.factory, DEPLOYED.HolderDividendFactory);
  assert.equal(div.poolImplementation, DEPLOYED.HolderDividendPool);
  assert.equal(div.token, OKTEST);
  assert.match(div.pool, /^0x[0-9a-fA-F]{40}$/);
  assert.match(div.predictedPool, /^0x[0-9a-fA-F]{40}$/);
  assert.equal(typeof div.deployed, "boolean");
  assert.equal(div.account, CREATOR);
  assert.equal(typeof div.totalEligibleSupply, "string");
  assert.equal(typeof div.eligibleBalance, "string");
  assert.equal(typeof div.waitingForNextRound, "string");
  assert.equal(div.roundsPaid === null || typeof div.roundsPaid === "string", true);
  assert.equal(div.totalStaked, undefined);
  assert.equal(div.userStake, undefined);
  assert.equal(typeof div.pendingDividends, "string");
  assert.equal(typeof div.totalDistributed, "string");

  assert.equal(res[1].result.isError, true);
  assert.equal(res[2].result.isError, true);
});

test("okpad_get_pool_market_stats returns 24h volume, % change, txns, and optional recent trades", async () => {
  const OKTEST_POOL = "0xbDCF0003F88ce0A8a8ed4039f16A9FB4E7e57596";
  const MISSING_POOL = "0x9999999999999999999999999999999999999999";

  const mockServer = http.createServer((req, res) => {
    const url = req.url || "";
    if (url === `/pools/${OKTEST_POOL.toLowerCase()}`) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          data: {
            id: `x-layer_${OKTEST_POOL.toLowerCase()}`,
            type: "pool",
            attributes: {
              name: "OKTEST / WOKB 1%",
              pool_name: "OKTEST / WOKB",
              base_token_price_usd: "0.000002658",
              base_token_price_native_currency: "0.0000000319",
              quote_token_price_usd: "84.04",
              fdv_usd: "2658.15",
              market_cap_usd: null,
              reserve_in_usd: "2728.18",
              volume_usd: { h24: "8.36" },
              price_change_percentage: { h1: "0", h6: "0", h24: "-2.117" },
              transactions: {
                h24: { buys: 1, sells: 2, buyers: 1, sellers: 1, unique_traders: 1 },
              },
              pool_created_at: "2026-12-27T23:56:38Z",
            },
            relationships: {
              base_token: { data: { id: `x-layer_${OKTEST.toLowerCase()}`, type: "token" } },
              quote_token: {
                data: { id: "x-layer_0xe538905cf8410324e03a5a23c1c177a474d59b2b", type: "token" },
              },
            },
          },
        }),
      );
      return;
    }
    if (url === `/pools/${OKTEST_POOL.toLowerCase()}/trades`) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          data: [
            {
              id: "t1",
              type: "trade",
              attributes: {
                tx_hash: "0xdeadbeef",
                block_number: 79650001,
                block_timestamp: "2026-12-28T00:10:00Z",
                kind: "buy",
                volume_in_usd: "3.50",
                price_from_in_usd: "84.04",
                price_to_in_usd: "0.000002658",
                from_token_amount: "0.0416",
                to_token_amount: "1316779.5",
                tx_from_address: CREATOR,
              },
            },
          ],
        }),
      );
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ errors: [{ status: "404", title: "Not Found" }] }));
  });

  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const { port } = mockServer.address();
  const apiBase = `http://127.0.0.1:${port}`;

  try {
    const res = await runServer(
      [
        call(1, "okpad_get_pool_market_stats", { pool: OKTEST_POOL }),
        call(2, "okpad_get_pool_market_stats", { pool: OKTEST_POOL, includeRecentTrades: true }),
        call(3, "okpad_get_pool_market_stats", { pool: "0xinvalid" }),
        call(4, "okpad_get_pool_market_stats", { pool: MISSING_POOL }),
      ],
      4,
      { env: { OKPAD_MARKET_API_BASE: apiBase } },
    );

    assert.equal(res[0].result.isError, false, JSON.stringify(res[0]));
    const stats = structured(res[0]);
    assert.equal(stats.chainId, 196);
    assert.equal(stats.poolAddress, OKTEST_POOL);
    assert.equal(stats.volume24hUsd, 8.36);
    assert.equal(stats.priceChange24hPct, -2.117);
    assert.equal(stats.txns24h.total, 3);
    assert.equal(stats.txns24h.buys, 1);
    assert.equal(stats.txns24h.sells, 2);

    assert.equal(res[1].result.isError, false, JSON.stringify(res[1]));
    const withTrades = structured(res[1]);
    assert.equal(withTrades.recentTradesCount, 1);
    assert.equal(withTrades.recentTrades[0].txHash, "0xdeadbeef");
    assert.equal(withTrades.recentTrades[0].kind, "buy");

    assert.equal(res[2].result.isError, true);
    assert.equal(res[3].result.isError, true);
  } finally {
    await new Promise((resolve) => mockServer.close(resolve));
  }
});
