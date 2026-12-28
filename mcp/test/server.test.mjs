import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { decodeFunctionData } from "viem";
import { directLaunchFactoryAbi, holderDividendPoolAbi } from "@okpad/sdk";

const SERVER = path.resolve(import.meta.dirname, "../dist/index.js");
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

test("initialize negotiates protocol version and tools/list exposes 7 tools", async () => {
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
  assert.equal(res[0].result.tools.length, 7);
});

test("okpad_list_quotes lists 32 quotes and filters by category", async () => {
  const res = await runServer([call(1, "okpad_list_quotes"), call(2, "okpad_list_quotes", { category: "stable" }), call(3, "okpad_list_quotes", { category: "meme" })], 3);
  assert.equal(structured(res[0]).count, 32);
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
  assert.equal(a.tx.to, "0x404d34F44eE7774d87b2de1F67553b3B94b756bc");
  assert.equal(a.tx.chainId, 196);
  assert.equal(a.tx.value, "10000000000000000");
  assert.equal(decodeFunctionData({ abi: directLaunchFactoryAbi, data: a.tx.data }).functionName, "launch");

  const b = structured(res[1]);
  const decodedB = decodeFunctionData({ abi: directLaunchFactoryAbi, data: b.tx.data });
  assert.equal(decodedB.functionName, "launchQuoted");
  assert.equal(decodedB.args[8], 200);

  const d = structured(res[2]);
  assert.equal(d.feeRecipient.toLowerCase(), "0x4444444444444444444444444444444444444444");
  assert.equal(d.creatorShareRouting.holderDividendBps, 7000);
  assert.equal(d.creatorShareRouting.creatorWalletBps, 0);

  assert.equal(res[3].result.isError, true);
  assert.equal(res[4].result.isError, true);
});

test("okpad_build_dividend_tx encodes stake, unstake, claimAll, syncRewards for a given pool", async () => {
  const pool = "0x5555555555555555555555555555555555555555";
  const res = await runServer(
    [
      call(1, "okpad_build_dividend_tx", { action: "stake", pool, amount: "1000" }),
      call(2, "okpad_build_dividend_tx", { action: "unstake", pool, amount: "500" }),
      call(3, "okpad_build_dividend_tx", { action: "claimAll", pool }),
      call(4, "okpad_build_dividend_tx", { action: "syncRewards", pool }),
      call(5, "okpad_build_dividend_tx", { action: "stake", pool }),
    ],
    5,
  );
  const fn = (r) => decodeFunctionData({ abi: holderDividendPoolAbi, data: structured(r).tx.data });
  assert.equal(fn(res[0]).functionName, "stake");
  assert.equal(fn(res[0]).args[0], 1000n);
  assert.equal(fn(res[1]).functionName, "unstake");
  assert.equal(fn(res[2]).functionName, "claimAll");
  assert.equal(fn(res[3]).functionName, "syncRewards");
  assert.equal(structured(res[0]).tx.to, pool);
  assert.equal(structured(res[0]).tx.chainId, 196);
  assert.equal(res[4].result.isError, true);
});

test("live X Layer 196: protocol state, token info, dividend pool prediction, dividend launch", async () => {
  const res = await runServer(
    [
      call(1, "okpad_get_protocol_state"),
      call(2, "okpad_get_token", { token: OKTEST }),
      call(3, "okpad_predict_dividend_pool", { token: OKTEST }),
      call(4, "okpad_build_launch_tx", { name: "Agent", symbol: "AGENT", creator: CREATOR, holderDividendsEnabled: true }),
      call(5, "okpad_build_dividend_tx", { action: "claimAll", token: OKTEST }),
      call(6, "okpad_get_token", { token: CREATOR }),
    ],
    6,
  );
  for (const r of res) assert.equal(r.result.isError, false, JSON.stringify(r));
  const state = structured(res[0]);
  assert.equal(state.chainId, 196);
  assert.equal(state.allowedQuoteCount, "32");
  assert.equal(state.launchFeeOKB, "10000000000000000");
  assert.equal(state.contracts.HolderDividendFactory, "0x0E5A639F612164c4fA7F4a90400f5Ea50E86a675");
  assert.equal(state.holderDividendFactoryDeployed, true);
  assert.ok(BigInt(state.tokenCount) >= 6n);

  const tok = structured(res[1]);
  assert.equal(tok.isLaunchToken, true);
  assert.equal(tok.symbol, "OKTEST");
  assert.equal(tok.lpLocked, true);
  assert.equal(tok.quote.symbol, "OKB");

  const pred = structured(res[2]);
  assert.match(pred.predictedPool, /^0x[0-9a-fA-F]{40}$/);
  assert.equal(pred.predictedPool, tok.holderDividends.predictedPool);

  const launch = structured(res[3]);
  assert.equal(launch.predictionSource, "live-xlayer-196");
  assert.equal(launch.feeRecipient, launch.predictedDividendPool);
  assert.equal(launch.holderDividendsEnabled, true);

  assert.equal(structured(res[4]).pool, pred.predictedPool);
  assert.equal(structured(res[5]).isLaunchToken, false);
});

test("RPC failover reaches the OKX endpoint when the primary is unreachable", async () => {
  const res = await runServer([call(1, "okpad_get_protocol_state")], 1, { env: { OKPAD_RPC_URL: "https://127.0.0.1:9/unreachable" } });
  assert.equal(res[0].result.isError, false, JSON.stringify(res[0]));
  assert.equal(structured(res[0]).allowedQuoteCount, "32");
});
