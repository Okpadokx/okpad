// @okpad/mcp tests: tool definitions, input schema validation, and read-only handler
// wiring. Offline tools are exercised directly; live tools are only called with
// invalid inputs so no network access is needed. Nothing is signed or sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData } from "viem";
import { QUOTE_ASSETS, XLAYER_MAINNET_ADDRESSES as A, directLaunchFactoryAbi, holderDividendPoolAbi } from "@okpad/sdk";
import { TOOLS, callTool, jsonReplacer, ToolInputError } from "../dist/tools.js";
import { handleMessage, handleRaw, SERVER_NAME } from "../dist/server.js";

const CREATOR = "0xf9CA8656f11e9F867363fD42A737C6837244bA1A";
const POOL = "0x0C4635D1e3af24586Bd7BEe1Bc1fdE0f1d1705Ca";
const plain = (v) => JSON.parse(JSON.stringify(v, jsonReplacer));

async function expectInputError(name, args, pattern) {
  await assert.rejects(
    () => callTool(name, args),
    (err) => {
      assert.ok(err instanceof ToolInputError, name + " should throw ToolInputError, got " + err.constructor.name + ": " + err.message);
      if (pattern) assert.match(err.message, pattern);
      return true;
    },
  );
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

test("TOOLS defines 11 uniquely named okpad_ tools with descriptions", () => {
  assert.equal(TOOLS.length, 11);
  const names = TOOLS.map((t) => t.name);
  assert.equal(new Set(names).size, names.length);
  for (const t of TOOLS) {
    assert.match(t.name, /^okpad_[a-z0-9_]+$/);
    assert.equal(typeof t.description, "string");
    assert.ok(t.description.length > 20, t.name + " description");
  }
  assert.deepEqual([...names].sort(), [
    "okpad_build_dividend_tx",
    "okpad_build_launch_tx",
    "okpad_calculate_fee_split",
    "okpad_get_dividend_pool",
    "okpad_get_pool_market_stats",
    "okpad_get_protocol_state",
    "okpad_get_token",
    "okpad_list_quotes",
    "okpad_predict_dividend_pool",
    "okpad_v2_calculate_antisnipe_fee",
    "okpad_v2_validate_launch_config",
  ]);
});

test("every tool inputSchema is a JSON Schema object with typed properties and valid required keys", () => {
  for (const t of TOOLS) {
    const s = t.inputSchema;
    assert.equal(s.type, "object", t.name);
    assert.equal(typeof s.properties, "object", t.name);
    const props = Object.keys(s.properties);
    for (const key of s.required ?? []) assert.ok(props.includes(key), t.name + " requires undeclared " + key);
    for (const [key, prop] of Object.entries(s.properties)) {
      const p = prop;
      assert.equal(typeof p, "object", t.name + "." + key);
      assert.ok(p.type || p.oneOf || p.description, t.name + "." + key + " needs a type or description");
      if (p.pattern) assert.doesNotThrow(() => new RegExp(p.pattern), t.name + "." + key + " pattern");
    }
    for (const key of props.filter((k) => /token|pool|creator|recipient|treasury/i.test(k) && !/bps|amount|out|in/i.test(k))) {
      const p = s.properties[key];
      if (p.type === "string" && p.pattern) assert.equal(p.pattern, "^0x[0-9a-fA-F]{40}$", t.name + "." + key);
    }
  }
});

test("every tool is annotated read-only and non-destructive", () => {
  for (const t of TOOLS) {
    assert.ok(t.annotations, t.name + " annotations");
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.annotations.destructiveHint, false, t.name);
  }
});

test("address and bytes32 patterns accept valid values and reject malformed ones", () => {
  const addr = new RegExp(TOOLS.find((t) => t.name === "okpad_get_token").inputSchema.properties.token.pattern);
  assert.ok(addr.test(A.FeeRouter));
  assert.ok(addr.test(A.FeeRouter.toLowerCase()));
  for (const bad of ["0x123", A.FeeRouter + "00", A.FeeRouter.slice(2), "0x" + "g".repeat(40)]) assert.equal(addr.test(bad), false, bad);
  const salt = new RegExp(TOOLS.find((t) => t.name === "okpad_build_launch_tx").inputSchema.properties.salt.pattern);
  assert.ok(salt.test("0x" + "ab".repeat(32)));
  assert.equal(salt.test("0x" + "ab".repeat(31)), false);
  const uint = new RegExp(TOOLS.find((t) => t.name === "okpad_calculate_fee_split").inputSchema.properties.totalFeeWei.pattern);
  assert.ok(uint.test("0"));
  assert.ok(uint.test("123456789012345678901234567890"));
  for (const bad of ["-1", "1.5", "1e18", ""]) assert.equal(uint.test(bad), false, bad);
});

test("tools/list over JSON-RPC returns exactly the TOOLS definitions", async () => {
  const res = await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.deepEqual(res.result.tools, JSON.parse(JSON.stringify(TOOLS)));
  const init = await handleMessage({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.equal(init.result.serverInfo.name, SERVER_NAME);
});

// ---------------------------------------------------------------------------
// Input schema validation
// ---------------------------------------------------------------------------

test("arguments must be an object; arrays and primitives are rejected", async () => {
  for (const bad of [[], "x", 5, true]) await expectInputError("okpad_list_quotes", bad, /arguments must be an object/);
});

test("okpad_list_quotes rejects unknown categories and filters valid ones", async () => {
  await expectInputError("okpad_list_quotes", { category: "nope" }, /category must be one of/);
  await expectInputError("okpad_list_quotes", { category: 3 }, /category/);
  const all = plain(await callTool("okpad_list_quotes", undefined));
  assert.equal(all.count, 29);
  assert.equal(all.quotes.length, QUOTE_ASSETS.length);
  let sum = 0;
  for (const category of ["native", "stable", "bluechip", "xstock"]) {
    const part = plain(await callTool("okpad_list_quotes", { category }));
    assert.ok(part.quotes.every((q) => q.category === category));
    sum += part.count;
  }
  assert.equal(sum, 29);
});

test("address inputs are validated on every token/pool tool", async () => {
  await expectInputError("okpad_get_token", {}, /token must be a 0x-prefixed 20-byte address/);
  await expectInputError("okpad_get_token", { token: "0x123" }, /20-byte address/);
  await expectInputError("okpad_predict_dividend_pool", { token: 42 }, /20-byte address/);
  await expectInputError("okpad_get_pool_market_stats", { pool: "zz" }, /pool must be a 0x-prefixed 20-byte address/);
  await expectInputError("okpad_get_dividend_pool", {}, /provide token or pool/);
  await expectInputError("okpad_get_dividend_pool", { token: "bad" }, /20-byte address/);
  await expectInputError("okpad_build_launch_tx", { name: "A", symbol: "A", creator: "bad" }, /creator must be/);
});

test("integer and boolean inputs are validated", async () => {
  for (const bad of ["-1", "1.5", "1e3", "", "abc", null]) {
    await expectInputError("okpad_calculate_fee_split", { totalFeeWei: bad }, /non-negative integer/);
  }
  await expectInputError("okpad_calculate_fee_split", {}, /totalFeeWei/);
  await expectInputError("okpad_calculate_fee_split", { totalFeeWei: "1", holderDividendsEnabled: "yes" }, /must be a boolean/);
  await expectInputError("okpad_build_launch_tx", { symbol: "A", creator: CREATOR }, /name must be a string/);
  await expectInputError("okpad_build_launch_tx", { name: "A", symbol: "A", creator: CREATOR, extraTaxBps: 501 });
  await expectInputError("okpad_build_launch_tx", { name: "A", symbol: "A", creator: CREATOR, preset: 3 });
});

test("dividend tx builder validates action, holder, holders, and pool/token presence", async () => {
  await expectInputError("okpad_build_dividend_tx", {}, /action/);
  await expectInputError("okpad_build_dividend_tx", { action: "burn", pool: POOL }, /action must be one of/);
  await expectInputError("okpad_build_dividend_tx", { action: "stake", pool: POOL }, /action must be one of/);
  await expectInputError("okpad_build_dividend_tx", { action: "unstake", pool: POOL }, /action must be one of/);
  await expectInputError("okpad_build_dividend_tx", { action: "claimAll", pool: POOL }, /action must be one of/);
  await expectInputError("okpad_build_dividend_tx", { action: "claim" }, /provide pool or token/);
  await expectInputError("okpad_build_dividend_tx", { action: "claimFor", pool: POOL }, /holder is required for claimFor/);
  await expectInputError("okpad_build_dividend_tx", { action: "batchClaimFor", pool: POOL }, /holders must be a non-empty array/);
  await expectInputError("okpad_build_dividend_tx", { action: "batchClaimFor", pool: POOL, holders: [] }, /holders must be a non-empty array/);
  await expectInputError("okpad_build_dividend_tx", { action: "batchClaimFor", pool: POOL, holders: ["0x1234"] }, /20-byte address/);
});

test("V2 tools validate anti-snipe mode and unknown tools are rejected", async () => {
  await expectInputError("okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Nope", baseFeePips: 3000, launchFeePips: 500000 }, /antiSnipeMode/);
  await expectInputError("okpad_v2_calculate_antisnipe_fee", { baseFeePips: 3000, launchFeePips: 500000 });
  await expectInputError("does_not_exist", {}, /Unknown tool/);
});

test("tools/call surfaces validation failures as isError results, not protocol errors", async () => {
  const raw = await handleRaw(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "okpad_get_token", arguments: { token: "0x1" } } }));
  const res = JSON.parse(raw);
  assert.equal(res.id, 7);
  assert.equal(res.error, undefined);
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /20-byte address/);
});

// ---------------------------------------------------------------------------
// Read-only handler wiring (offline tools)
// ---------------------------------------------------------------------------

test("okpad_calculate_fee_split wires to SDK 70/10/20 math and conserves wei", async () => {
  for (const total of ["0", "1", "3", "10000000000000001", "999999999999999999999"]) {
    const off = plain(await callTool("okpad_calculate_fee_split", { totalFeeWei: total }));
    const on = plain(await callTool("okpad_calculate_fee_split", { totalFeeWei: total, holderDividendsEnabled: true }));
    const t = BigInt(total);
    assert.equal(BigInt(off.creatorShareWei) + BigInt(off.treasuryShareWei) + BigInt(off.buybackShareWei), t);
    assert.equal(BigInt(off.treasuryShareWei), (t * 1000n) / 10000n);
    assert.equal(BigInt(off.buybackShareWei), (t * 2000n) / 10000n);
    assert.equal(BigInt(off.creatorShareWei), t - (t * 1000n) / 10000n - (t * 2000n) / 10000n);
    assert.equal(off.holderDividendsEnabled, false);
    assert.equal(on.holderDividendsEnabled, true);
    assert.equal(on.creatorWalletWei, "0");
    assert.equal(on.holderDividendsWei, off.creatorShareWei);
    assert.equal(off.conserved, true);
  }
});

test("okpad_build_launch_tx (offline) returns unsigned launchQuoted calldata on chain 196", async () => {
  const out = plain(await callTool("okpad_build_launch_tx", { name: "Wire", symbol: "WIRE", creator: CREATOR, offline: true, salt: "0x" + "02".repeat(32) }));
  assert.equal(out.chainId, 196);
  const tx = out.tx ?? out.transaction ?? out;
  assert.equal(String(tx.to).toLowerCase(), A.DirectLaunchFactory.toLowerCase());
  const decoded = decodeFunctionData({ abi: directLaunchFactoryAbi, data: tx.data });
  assert.ok(["launch", "launchQuoted"].includes(decoded.functionName));
  assert.equal(decoded.args[0], "Wire");
  assert.equal(decoded.args[1], "WIRE");
  assert.equal(String(tx.value), "10000000000000000");
  assert.equal(out.signed ?? false, false);
});

test("okpad_build_dividend_tx wires each action to the matching HolderDividendPool selector", async () => {
  for (const action of ["claim", "syncRewards"]) {
    const out = plain(await callTool("okpad_build_dividend_tx", { action, pool: POOL }));
    assert.equal(out.tx.to, POOL);
    assert.equal(out.tx.chainId, 196);
    assert.equal(out.tx.value, "0");
    const decoded = decodeFunctionData({ abi: holderDividendPoolAbi, data: out.tx.data });
    assert.equal(decoded.functionName, action);
  }
  const one = plain(await callTool("okpad_build_dividend_tx", { action: "claimFor", pool: POOL, holder: CREATOR }));
  const oneDecoded = decodeFunctionData({ abi: holderDividendPoolAbi, data: one.tx.data });
  assert.equal(oneDecoded.functionName, "claimFor");
  assert.equal(oneDecoded.args[0].toLowerCase(), CREATOR.toLowerCase());
  const many = plain(await callTool("okpad_build_dividend_tx", { action: "batchClaimFor", pool: POOL, holders: [CREATOR, POOL] }));
  const manyDecoded = decodeFunctionData({ abi: holderDividendPoolAbi, data: many.tx.data });
  assert.equal(manyDecoded.functionName, "batchClaimFor");
  assert.equal(manyDecoded.args[0].length, 2);
});

test("okpad_v2_calculate_antisnipe_fee wires to the SDK decay curve", async () => {
  const at0 = plain(await callTool("okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Fast3s", baseFeePips: 3000, launchFeePips: 500000, elapsedSeconds: 0 }));
  const at3 = plain(await callTool("okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Fast3s", baseFeePips: 3000, launchFeePips: 500000, elapsedSeconds: 3 }));
  const off = plain(await callTool("okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: "Off", baseFeePips: 3000, launchFeePips: 500000, elapsedSeconds: 0 }));
  assert.equal(at0.effectiveFeePips, 500000);
  assert.equal(at3.effectiveFeePips, 3000);
  assert.equal(off.effectiveFeePips, 3000);
  const curve = plain(await callTool("okpad_v2_calculate_antisnipe_fee", { antiSnipeMode: 2, baseFeePips: 3000, launchFeePips: 500000, curve: true }));
  assert.equal(curve.antiSnipeModeName, "Medium20s");
  assert.ok(Array.isArray(curve.curve) && curve.curve.length >= 21);
});

test("okpad_v2_validate_launch_config wires to SDK validation and reports caps", async () => {
  const base = {
    launchToken: "0x1111111111111111111111111111111111111111",
    quoteToken: A.WOKB,
    tickSpacing: 60,
    sqrtPriceX96: "79228162514264337593543950336",
    antiSnipeMode: "Fast3s",
    buyTaxBps: 100,
    sellTaxBps: 100,
  };
  const ok = plain(await callTool("okpad_v2_validate_launch_config", base));
  assert.equal(ok.valid ?? ok.ok, true, JSON.stringify(ok).slice(0, 300));
  const bad = plain(await callTool("okpad_v2_validate_launch_config", { ...base, buyTaxBps: 501 }).catch((e) => ({ valid: false, error: e.message })));
  assert.equal(bad.valid ?? bad.ok, false);
});
