// Offline checks that MCP tools find tokens and dividend pools on the suite that launched them,
// both before and after the V1.6 switch. A local JSON-RPC stand-in answers for every suite, so no
// network and no transactions are involved.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { decodeFunctionData, encodeFunctionResult, parseAbi } from "viem";
import {
  V1_5_SUITE,
  currentSuite,
  directLaunchFactoryAbi,
  holderDividendFactoryAbi,
  lpLockerAbi,
} from "@okpad/sdk";
import { callTool } from "../dist/tools.js";

const manifest = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../../deployments/xlayer-196.json"), "utf8"));
const lc = (a) => String(a).toLowerCase();
const current = currentSuite();

const V15_TOKEN = "0x00000000000000000000000000000000000015a1";
const NEW_TOKEN = "0x00000000000000000000000000000000000016b2";
const UNKNOWN = "0x000000000000000000000000000000000000dead";
const CREATOR = "0x000000000000000000000000000000000000c0de";
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";
const NPM = "0x315e413a11ab0df498ef83873012430ca36638ae";

// Each suite: factory -> tokens, locker, dividend factory -> pools.
const suites = [
  { factory: V1_5_SUITE.factory, locker: V1_5_SUITE.lpLocker, dividends: V1_5_SUITE.dividendFactory, tokens: [V15_TOKEN], poolBase: "15f0" },
];
if (lc(current.factory) !== lc(V1_5_SUITE.factory)) {
  suites.push({ factory: current.factory, locker: current.lpLocker, dividends: current.dividendFactory, tokens: [NEW_TOKEN], poolBase: "16f0" });
} else {
  suites[0].tokens.push(NEW_TOKEN);
}
const poolFor = (suite, token) => "0x" + suite.poolBase + lc(token).slice(6);
const suiteOfToken = (token) => suites.find((s) => s.tokens.some((t) => lc(t) === lc(token)));

const npmAbi = parseAbi(["function ownerOf(uint256 tokenId) view returns (address)"]);
const seen = [];

function answer(to, data) {
  const target = lc(to);
  seen.push(target);
  for (const suite of suites) {
    if (target === lc(suite.factory)) {
      const call = decodeFunctionData({ abi: directLaunchFactoryAbi, data });
      const token = call.args?.[0];
      const mine = suite.tokens.some((t) => lc(t) === lc(token));
      if (call.functionName === "isLaunchToken") return encodeFunctionResult({ abi: directLaunchFactoryAbi, functionName: "isLaunchToken", result: mine });
      if (call.functionName === "feeRecipientOf") return encodeFunctionResult({ abi: directLaunchFactoryAbi, functionName: "feeRecipientOf", result: mine ? poolFor(suite, token) : "0x0000000000000000000000000000000000000000" });
      if (call.functionName === "getTokenInfo") {
        if (!mine) throw new Error("revert");
        return encodeFunctionResult({
          abi: directLaunchFactoryAbi,
          functionName: "getTokenInfo",
          result: {
            token, creator: CREATOR, feeRecipient: poolFor(suite, token), name: "Suite", symbol: "STE", metadataURI: "",
            createdAt: 1n, pool: "0x0000000000000000000000000000000000000abc", positionId: 7n, startingMcOkb: 1n,
            tokenIsToken0: true, quote: WOKB, startingMc: 1n, extraTaxBps: 0, quoteDecimals: 18,
          },
        });
      }
    }
    if (target === lc(suite.locker)) {
      const call = decodeFunctionData({ abi: lpLockerAbi, data });
      if (call.functionName === "positionOf") {
        const mine = suite.tokens.some((t) => lc(t) === lc(call.args[0]));
        return encodeFunctionResult({ abi: lpLockerAbi, functionName: "positionOf", result: mine ? 7n : 0n });
      }
    }
    if (target === lc(suite.dividends)) {
      const call = decodeFunctionData({ abi: holderDividendFactoryAbi, data });
      const token = call.args?.[0];
      const mine = suite.tokens.some((t) => lc(t) === lc(token));
      if (call.functionName === "poolOf" || call.functionName === "predictPool") {
        return encodeFunctionResult({ abi: holderDividendFactoryAbi, functionName: call.functionName, result: mine ? poolFor(suite, token) : "0x0000000000000000000000000000000000000000" });
      }
    }
  }
  if (target === NPM) {
    const call = decodeFunctionData({ abi: npmAbi, data });
    return encodeFunctionResult({ abi: npmAbi, functionName: "ownerOf", result: call.args[0] === 7n ? lockerOfPosition() : "0x0000000000000000000000000000000000000000" });
  }
  throw new Error("unexpected call to " + to);
}

// Both suites use position id 7 in this stand-in; ownerOf is answered per suite by the locker read order,
// so give each suite's locker the NFT only when it is the one asked. Simpler: report the locker that
// recorded the position for the token being checked. The stand-in tracks the last locker queried.
let lastLocker = null;
function lockerOfPosition() {
  return lastLocker ?? "0x0000000000000000000000000000000000000000";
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
          if (msg.method === "eth_call") {
            const { to, data } = msg.params[0];
            if (suites.some((s) => lc(s.locker) === lc(to))) lastLocker = to;
            return { jsonrpc: "2.0", id: msg.id, result: answer(to, data) };
          }
          return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "unsupported " + msg.method } };
        } catch (err) {
          return { jsonrpc: "2.0", id: msg.id, error: { code: 3, message: "execution reverted" } };
        }
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(Array.isArray(parsed) ? replies : replies[0]));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const before = process.env.OKPAD_RPC_URL;
  process.env.OKPAD_RPC_URL = "http://127.0.0.1:" + server.address().port;
  try {
    await fn();
  } finally {
    if (before === undefined) delete process.env.OKPAD_RPC_URL;
    else process.env.OKPAD_RPC_URL = before;
    await new Promise((resolve) => server.close(resolve));
  }
}

const v15Suite = suites[0];

test("okpad_get_token recognizes a V1.5 token and reads its own locker and dividend factory", async () => {
  await withStandIn(async () => {
    seen.length = 0;
    const out = await callTool("okpad_get_token", { token: V15_TOKEN });
    assert.equal(out.isLaunchToken, true);
    assert.equal(lc(out.launchFactory), lc(V1_5_SUITE.factory));
    assert.equal(out.lpLocked, true);
    assert.equal(lc(out.holderDividends.deployedPool), lc(poolFor(v15Suite, V15_TOKEN)));
    assert.equal(out.holderDividends.enabled, true);
    assert.ok(seen.includes(lc(V1_5_SUITE.lpLocker)));
    assert.ok(seen.includes(lc(V1_5_SUITE.dividendFactory)));
    if (lc(current.factory) !== lc(V1_5_SUITE.factory)) {
      assert.equal(out.suite, "V1.5");
      assert.equal(seen.includes(lc(current.lpLocker)), false);
      assert.equal(seen.includes(lc(current.dividendFactory)), false);
    }
  });
});

test("okpad_get_token recognizes a token from the current suite", async () => {
  await withStandIn(async () => {
    const out = await callTool("okpad_get_token", { token: NEW_TOKEN });
    assert.equal(out.isLaunchToken, true);
    assert.equal(lc(out.launchFactory), lc(current.factory));
    assert.equal(out.suite, "current");
  });
});

test("okpad_get_token still says no for a token no suite launched", async () => {
  await withStandIn(async () => {
    const out = await callTool("okpad_get_token", { token: UNKNOWN });
    assert.equal(out.isLaunchToken, false);
  });
});

test("okpad_predict_dividend_pool uses the V1.5 dividend factory for a V1.5 token", async () => {
  await withStandIn(async () => {
    const out = await callTool("okpad_predict_dividend_pool", { token: V15_TOKEN });
    assert.equal(lc(out.holderDividendFactory), lc(V1_5_SUITE.dividendFactory));
    assert.equal(lc(out.deployedPool), lc(poolFor(v15Suite, V15_TOKEN)));
  });
});

test("okpad_build_dividend_tx claim resolves a V1.5 token to its V1.5 pool", async () => {
  await withStandIn(async () => {
    const out = await callTool("okpad_build_dividend_tx", { action: "claim", token: V15_TOKEN });
    assert.equal(lc(out.pool), lc(poolFor(v15Suite, V15_TOKEN)));
    assert.equal(lc(out.tx.to), lc(poolFor(v15Suite, V15_TOKEN)));
    assert.equal(out.poolSource, "deployed");
  });
});

test("manifest agrees with the suites the stand-in uses", () => {
  assert.equal(lc(current.factory), lc(manifest.contracts.DirectLaunchFactory));
});
