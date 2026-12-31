import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const webRoot = path.resolve(import.meta.dirname, "..");
const srcPath = path.join(webRoot, "lib/rpcGuard.ts");
const src = fs.readFileSync(srcPath, "utf8");
const transpiled = ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const tmpModPath = path.join(webRoot, "test/.rpc-guard-compiled.mjs");
fs.writeFileSync(tmpModPath, transpiled);

const rpcGuard = await import(`${pathToFileURL(tmpModPath).href}?t=${Date.now()}`);
fs.unlinkSync(tmpModPath);

const {
  LruResponseCache,
  MAX_GET_LOGS_BLOCK_SPAN,
  MAX_RATE_LIMIT_IPS,
  MAX_RPC_BODY_BYTES,
  MAX_RPC_CACHE_ENTRIES,
  RPC_RATE_LIMIT_MAX_REQUESTS,
  SlidingWindowIpRateLimiter,
  canonicalCacheKey,
  extractClientIp,
  isByteLengthTooLarge,
  isCacheableRpcResponse,
  isContentLengthTooLarge,
  reinjectRpcId,
  validateGetLogsParams,
} = rpcGuard;

test("Guard 1: rejects oversized Content-Length before body read and checks actual byte length", () => {
  assert.equal(isContentLengthTooLarge(String(MAX_RPC_BODY_BYTES)), false);
  assert.equal(isContentLengthTooLarge(String(MAX_RPC_BODY_BYTES + 1)), true);
  assert.equal(isContentLengthTooLarge("999999999"), true);
  assert.equal(isContentLengthTooLarge(null), false);

  assert.equal(isByteLengthTooLarge("a".repeat(MAX_RPC_BODY_BYTES)), false);
  assert.equal(isByteLengthTooLarge("a".repeat(MAX_RPC_BODY_BYTES + 1)), true);
  // Multi-byte UTF-8 characters count by byte length, not JS char length
  assert.equal(isByteLengthTooLarge("\u00e9".repeat(MAX_RPC_BODY_BYTES / 2 + 1)), true);
});

test("Guard 2: eth_getLogs rejects earliest, unbounded spans, and spans > 100 blocks", () => {
  assert.equal(MAX_GET_LOGS_BLOCK_SPAN, 100n);
  assert.equal(validateGetLogsParams([{ fromBlock: "earliest", toBlock: "latest" }]).ok, false);
  assert.equal(validateGetLogsParams([{ fromBlock: "0x1", toBlock: "earliest" }]).ok, false);
  assert.equal(validateGetLogsParams([{ fromBlock: "0x1", toBlock: "latest" }]).ok, false);
  assert.equal(validateGetLogsParams([{ fromBlock: "0x1" }]).ok, false);
  assert.equal(validateGetLogsParams([{ fromBlock: "0x100", toBlock: "0x165" }]).ok, false); // span 101
  assert.equal(validateGetLogsParams([{ fromBlock: "0x200", toBlock: "0x100" }]).ok, false); // inverted

  // Valid bounded ranges (<= 100 blocks) and single blockHash pass
  assert.equal(validateGetLogsParams([{ fromBlock: "0x100", toBlock: "0x164" }]).ok, true); // span 100
  assert.equal(validateGetLogsParams([{ fromBlock: "0x100", toBlock: "0x100" }]).ok, true); // span 0
  assert.equal(validateGetLogsParams([{ fromBlock: "latest", toBlock: "latest" }]).ok, true);
  assert.equal(validateGetLogsParams([{ blockHash: "0x" + "11".repeat(32) }]).ok, true);
});

test("Guard 3: canonical cache key ignores JSON-RPC id and reinjects caller id", () => {
  const k1 = canonicalCacheKey("mainnet", { jsonrpc: "2.0", method: "eth_blockNumber", params: [] });
  const k2 = canonicalCacheKey("mainnet", { jsonrpc: "2.0", method: "eth_blockNumber" });
  assert.equal(k1, k2);

  // Different object key orders inside params still produce identical cache keys
  const k3 = canonicalCacheKey("mainnet", {
    method: "eth_getLogs",
    params: [{ toBlock: "0x164", fromBlock: "0x100", address: "0xabc" }],
  });
  const k4 = canonicalCacheKey("mainnet", {
    method: "eth_getLogs",
    params: [{ address: "0xabc", fromBlock: "0x100", toBlock: "0x164" }],
  });
  assert.equal(k3, k4);

  const cached = JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1234" });
  assert.deepEqual(JSON.parse(reinjectRpcId(cached, 42)), { jsonrpc: "2.0", id: 42, result: "0x1234" });
  assert.deepEqual(JSON.parse(reinjectRpcId(cached, "req-abc")), { jsonrpc: "2.0", id: "req-abc", result: "0x1234" });
  assert.deepEqual(JSON.parse(reinjectRpcId(cached, undefined)), { jsonrpc: "2.0", id: null, result: "0x1234" });
});

test("Guard 4: LruResponseCache enforces strict 500-entry cap with LRU eviction", () => {
  assert.equal(MAX_RPC_CACHE_ENTRIES, 500);
  const cache = new LruResponseCache(3);
  const now = 1_000_000;

  cache.set("k1", { body: "1", expires: now + 5000 }, now);
  cache.set("k2", { body: "2", expires: now + 5000 }, now);
  cache.set("k3", { body: "3", expires: now + 5000 }, now);
  // Touch k1 so k2 becomes least-recently-used
  assert.equal(cache.get("k1", now)?.body, "1");
  cache.set("k4", { body: "4", expires: now + 5000 }, now);

  assert.equal(cache.size, 3);
  assert.equal(cache.get("k2", now), undefined);
  assert.equal(cache.get("k1", now)?.body, "1");
  assert.equal(cache.get("k3", now)?.body, "3");
  assert.equal(cache.get("k4", now)?.body, "4");
});

test("Guard 5: SlidingWindowIpRateLimiter enforces 400 req/min and bounds IP map to 2000", () => {
  assert.equal(RPC_RATE_LIMIT_MAX_REQUESTS, 400);
  assert.equal(MAX_RATE_LIMIT_IPS, 2000);

  const limiter = new SlidingWindowIpRateLimiter(3, 60_000, 5);
  const t0 = 1_767_000_000_000;

  assert.equal(limiter.allow("1.2.3.4", t0).allowed, true);
  assert.equal(limiter.allow("1.2.3.4", t0 + 100).allowed, true);
  assert.equal(limiter.allow("1.2.3.4", t0 + 200).allowed, true);
  const blocked = limiter.allow("1.2.3.4", t0 + 300);
  assert.equal(blocked.allowed, false);
  assert.ok((blocked.retryAfterSec ?? 0) >= 1);

  // Window slides after 60s
  assert.equal(limiter.allow("1.2.3.4", t0 + 60_001).allowed, true);

  // Bounded IP map never exceeds maxIps
  for (let i = 0; i < 20; i++) {
    limiter.allow(`10.0.0.${i}`, t0 + 70_000 + i);
  }
  assert.ok(limiter.trackedIpCount <= 5);

  const fakeHeaders = new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" });
  assert.equal(extractClientIp(fakeHeaders), "203.0.113.9");
});

test("Guard 6: isCacheableRpcResponse rejects JSON-RPC error payloads and malformed JSON", () => {
  assert.equal(isCacheableRpcResponse(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0xc4" })), true);
  assert.equal(isCacheableRpcResponse(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" })), true);
  assert.equal(
    isCacheableRpcResponse(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "rate limit" } })),
    false,
  );
  assert.equal(isCacheableRpcResponse(JSON.stringify({ jsonrpc: "2.0", id: 1 })), false);
  assert.equal(isCacheableRpcResponse("not json"), false);
  assert.equal(isCacheableRpcResponse("[]"), false);
});

test("Guard 7: validateGetLogsParams enforces 32-byte hex blockHash and extractClientIp prefers Vercel/real-ip headers", () => {
  assert.equal(validateGetLogsParams([{ blockHash: "0x1234" }]).ok, false);
  assert.equal(validateGetLogsParams([{ blockHash: "not-hex" }]).ok, false);
  assert.equal(
    validateGetLogsParams([{ blockHash: "0x" + "ab".repeat(32), fromBlock: "0x1", toBlock: "0x2" }]).ok,
    false,
  );

  const spoofedHeaders = new Headers({
    "x-forwarded-for": "198.51.100.77",
    "x-vercel-forwarded-for": "203.0.113.42",
    "x-real-ip": "203.0.113.43",
  });
  assert.equal(extractClientIp(spoofedHeaders), "203.0.113.42");

  const realIpHeaders = new Headers({
    "x-forwarded-for": "198.51.100.77",
    "x-real-ip": "203.0.113.43",
  });
  assert.equal(extractClientIp(realIpHeaders), "203.0.113.43");
});
