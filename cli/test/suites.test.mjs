// Offline checks that the CLI finds tokens launched on V1.5 before and after the V1.6 switch.
// A local JSON-RPC stand-in answers for every suite. No network, no transactions.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { decodeFunctionData, encodeFunctionResult, parseAbi } from "viem";
import { V1_5_SUITE, currentSuite, directLaunchFactoryAbi, holderDividendFactoryAbi, lpLockerAbi, feeRouterAbi } from "@okpad/sdk";

const CLI = path.resolve(import.meta.dirname, "../dist/index.js");
const lc = (a) => String(a).toLowerCase();
const current = currentSuite();
const V15_TOKEN = "0x00000000000000000000000000000000000015a1";
const NEW_TOKEN = "0x00000000000000000000000000000000000016b2";
const CREATOR = "0x000000000000000000000000000000000000c0de";
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";
const NPM = "0x315e413a11ab0df498ef83873012430ca36638ae";
const ZERO = "0x0000000000000000000000000000000000000000";

const suites = [{ factory: V1_5_SUITE.factory, locker: V1_5_SUITE.lpLocker, dividends: V1_5_SUITE.dividendFactory, feeRouter: V1_5_SUITE.feeRouter, tokens: [V15_TOKEN], poolBase: "15f0" }];
if (lc(current.factory) !== lc(V1_5_SUITE.factory)) {
  suites.push({ factory: current.factory, locker: current.lpLocker, dividends: current.dividendFactory, feeRouter: current.feeRouter, tokens: [NEW_TOKEN], poolBase: "16f0" });
} else {
  suites[0].tokens.push(NEW_TOKEN);
}
const poolFor = (suite, token) => "0x" + suite.poolBase + lc(token).slice(6);
const npmAbi = parseAbi(["function ownerOf(uint256 tokenId) view returns (address)"]);
const seen = [];
let lastLocker = null;

function answer(to, data) {
  const target = lc(to);
  seen.push(target);
  for (const suite of suites) {
    const mine = (token) => suite.tokens.some((t) => lc(t) === lc(token));
    if (target === lc(suite.factory)) {
      const call = decodeFunctionData({ abi: directLaunchFactoryAbi, data });
      const token = call.args?.[0];
      switch (call.functionName) {
        case "isLaunchToken":
          return encodeFunctionResult({ abi: directLaunchFactoryAbi, functionName: "isLaunchToken", result: mine(token) });
        case "feeRecipientOf":
          return encodeFunctionResult({ abi: directLaunchFactoryAbi, functionName: "feeRecipientOf", result: mine(token) ? poolFor(suite, token) : ZERO });
        case "tokenCount":
          return encodeFunctionResult({ abi: directLaunchFactoryAbi, functionName: "tokenCount", result: BigInt(suite.tokens.length) });
        case "tokenAt":
          return encodeFunctionResult({ abi: directLaunchFactoryAbi, functionName: "tokenAt", result: suite.tokens[Number(call.args[0])] });
        case "getTokenInfo":
          if (!mine(token)) throw new Error("revert");
          return encodeFunctionResult({
            abi: directLaunchFactoryAbi,
            functionName: "getTokenInfo",
            result: { token, creator: CREATOR, feeRecipient: poolFor(suite, token), name: "Suite", symbol: "STE", metadataURI: "", createdAt: 1n, pool: "0x0000000000000000000000000000000000000abc", positionId: 7n, startingMcOkb: 1n, tokenIsToken0: true, quote: WOKB, startingMc: 1n, extraTaxBps: 0, quoteDecimals: 18 },
          });
      }
    }
    if (target === lc(suite.locker)) {
      lastLocker = suite.locker;
      const call = decodeFunctionData({ abi: lpLockerAbi, data });
      if (call.functionName === "positionOf") return encodeFunctionResult({ abi: lpLockerAbi, functionName: "positionOf", result: mine(call.args[0]) ? 7n : 0n });
    }
    if (target === lc(suite.dividends)) {
      const call = decodeFunctionData({ abi: holderDividendFactoryAbi, data });
      if (call.functionName === "poolCount") return encodeFunctionResult({ abi: holderDividendFactoryAbi, functionName: "poolCount", result: BigInt(suite.tokens.length) });
      if (call.functionName === "poolOf" || call.functionName === "predictPool") {
        return encodeFunctionResult({ abi: holderDividendFactoryAbi, functionName: call.functionName, result: mine(call.args[0]) ? poolFor(suite, call.args[0]) : ZERO });
      }
    }
    if (target === lc(suite.feeRouter)) {
      const call = decodeFunctionData({ abi: feeRouterAbi, data });
      if (call.functionName === "creatorFees") return encodeFunctionResult({ abi: feeRouterAbi, functionName: "creatorFees", result: 5n });
    }
  }
  if (target === NPM) return encodeFunctionResult({ abi: npmAbi, functionName: "ownerOf", result: lastLocker ?? ZERO });
  throw new Error("unexpected call to " + to);
}

async function withStandIn(fn) {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const parsed = JSON.parse(body);
      const batch = Array.isArray(parsed) ? parsed : [parsed];
      const replies = batch.map((msg) => {
        try {
          if (msg.method === "eth_chainId") return { jsonrpc: "2.0", id: msg.id, result: "0xc4" };
          if (msg.method === "eth_blockNumber") return { jsonrpc: "2.0", id: msg.id, result: "0x5000000" };
          if (msg.method === "eth_call") return { jsonrpc: "2.0", id: msg.id, result: answer(msg.params[0].to, msg.params[0].data) };
          return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "unsupported " + msg.method } };
        } catch {
          return { jsonrpc: "2.0", id: msg.id, error: { code: 3, message: "execution reverted" } };
        }
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(Array.isArray(parsed) ? replies : replies[0]));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await fn("http://127.0.0.1:" + server.address().port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function runCli(args, rpc) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args, "--rpc", rpc, "--json"], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => resolve({ code, out, err }));
    child.on("error", reject);
  });
}

test("cli token recognizes a V1.5 token and reads the V1.5 locker", async () => {
  await withStandIn(async (rpc) => {
    seen.length = 0;
    const res = await runCli(["token", V15_TOKEN], rpc);
    assert.equal(res.code, 0, res.out + res.err);
    const data = JSON.parse(res.out);
    assert.equal(data.isLaunchToken, true);
    assert.equal(lc(data.launchFactory), lc(V1_5_SUITE.factory));
    assert.equal(lc(data.lpLock.locker), lc(V1_5_SUITE.lpLocker));
    assert.equal(data.lpLock.locked, true);
  });
});

test("cli tokens lists V1.5 tokens alongside current ones", async () => {
  await withStandIn(async (rpc) => {
    const res = await runCli(["tokens"], rpc);
    assert.equal(res.code, 0, res.out + res.err);
    const data = JSON.parse(res.out);
    const listed = data.tokens.map((t) => lc(t.token));
    assert.ok(listed.includes(lc(V15_TOKEN)), "V1.5 token listed");
    assert.ok(listed.includes(lc(NEW_TOKEN)), "current token listed");
    assert.equal(Number(data.tokenCount), suites.reduce((n, s) => n + s.tokens.length, 0));
  });
});

test("cli tokens --limit reads only that many tokens", async () => {
  await withStandIn(async (rpc) => {
    const res = await runCli(["tokens", "--limit", "1"], rpc);
    assert.equal(res.code, 0, res.out + res.err);
    const data = JSON.parse(res.out);
    assert.equal(data.tokens.length, 1);
    assert.equal(Number(data.tokenCount), suites.reduce((n, s) => n + s.tokens.length, 0));
  });
});

test("cli dividends reads a V1.5 token through the V1.5 dividend factory", async () => {
  await withStandIn(async (rpc) => {
    seen.length = 0;
    const res = await runCli(["dividends", V15_TOKEN], rpc);
    // The stand-in does not model pool state, so the command may stop after finding the pool.
    // What matters here is which dividend factory it asked and which pool it then read.
    const v15Pool = lc(poolFor(suites[0], V15_TOKEN));
    assert.ok(seen.includes(lc(V1_5_SUITE.dividendFactory)), "asked the V1.5 dividend factory");
    assert.ok(seen.includes(v15Pool) || lc(res.out).includes(v15Pool.slice(2)), "read the V1.5 pool: " + res.out + res.err);
    if (lc(current.dividendFactory) !== lc(V1_5_SUITE.dividendFactory)) {
      assert.equal(seen.includes(lc(current.dividendFactory)), false, "did not ask the current dividend factory");
    }
  });
});
