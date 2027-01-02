import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import http from "node:http";
import {
  CONTRACTS,
  OWNER,
  WOKB,
  ZERO,
  buybackPathReady,
  encodeAddressCall,
  expectedPreset0SqrtPrice,
  isLocalRpc,
  launchPoolGuard,
  sameAddr,
  SEL,
  siteShowsToken,
} from "../launch-day/lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("loopback RPC helper", () => {
  assert.equal(isLocalRpc("http://127.0.0.1:18547"), true);
  assert.equal(isLocalRpc("http://localhost:8545"), true);
  assert.equal(isLocalRpc("https://rpc.xlayer.tech"), false);
});

test("lock calldata encodes the token", () => {
  const token = "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe";
  const data = encodeAddressCall(SEL.setAndLockMainToken, token);
  assert.equal(data.slice(0, 10), SEL.setAndLockMainToken);
  assert.equal(data.length, 10 + 64);
  assert.equal(data.slice(-40).toLowerCase(), token.slice(2).toLowerCase());
});

test("siteShowsToken is case-insensitive", () => {
  const token = "0xAbCdEf0123456789AbCdEf0123456789AbCdEf01";
  assert.equal(siteShowsToken(`Official ${token.toLowerCase()}`, token), true);
  assert.equal(siteShowsToken("no address here", token), false);
});

test("verify-main-token refuses a missing token", () => {
  const r = spawnSync(process.execPath, [path.join(root, "scripts/launch-day/verify-main-token.mjs")], {
    encoding: "utf8",
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--token/);
});

test("verify-main-token help exits 0", () => {
  const r = spawnSync(process.execPath, [path.join(root, "scripts/launch-day/verify-main-token.mjs"), "--help"], {
    encoding: "utf8",
  });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Read-only/);
});

test("docs stress the one-shot dry run", () => {
  const docs = fs.readFileSync(path.join(root, "docs/launch-day.md"), "utf8");
  assert.match(docs, /setAndLockMainToken/);
  assert.match(docs, /Dry-run/);
  assert.match(docs, /cannot be undone/);
  assert.match(docs, /NEXT_PUBLIC_MAIN_TOKEN_ADDRESS/);
  assert.match(docs, /cast wallet import okpad-owner --interactive/);
  assert.match(docs, /--account okpad-owner/);
  assert.match(docs, /cast wallet import okpad-deployer --interactive/);
  assert.equal(docs.split("\n").some((line) => line.includes("cast send") && line.includes("--private-key")), false);
  assert.equal(docs.includes('--private-key "$'), false);
  assert.equal(docs.includes("XLAYER_OWNER_PRIVATE_KEY"), false);
  assert.equal(docs.includes(OWNER), true);
  assert.equal(docs.includes(CONTRACTS.FeeRouter), true);
  assert.equal(docs.includes(CONTRACTS.DirectLaunchFactory), true);
  assert.match(docs, /PoolPriceMismatch/);
  assert.match(docs, /pick a new salt/);
  assert.match(docs, /getPool/);
});

test("an existing predicted pool blocks launch", () => {
  const token = "0x1111111111111111111111111111111111111111";
  const expected = expectedPreset0SqrtPrice(token, WOKB);
  assert.equal(launchPoolGuard({ pool: ZERO, liveSqrtPriceX96: null, expectedSqrtPriceX96: expected }).blocked, false);
  const exists = launchPoolGuard({
    pool: "0x2222222222222222222222222222222222222222",
    liveSqrtPriceX96: expected,
    expectedSqrtPriceX96: expected,
  });
  assert.equal(exists.blocked, true);
  assert.equal(exists.reason, "pool already exists");
  const mismatch = launchPoolGuard({
    pool: "0x2222222222222222222222222222222222222222",
    liveSqrtPriceX96: expected + 1n,
    expectedSqrtPriceX96: expected,
  });
  assert.equal(mismatch.blocked, true);
  assert.equal(mismatch.wouldRevertPoolPriceMismatch, true);
  assert.equal(mismatch.reason, "PoolPriceMismatch");
});

test("owner constant matches the live owner", () => {
  assert.equal(sameAddr(OWNER, "0x448311052223c8B090e9f5d0D5E33881f3AE97af"), true);
});

test("buyback path fails when the RPC call has no revert data", () => {
  assert.equal(buybackPathReady({ ok: true, result: "0x" }, "0x19c48dd7"), true);
  assert.equal(buybackPathReady({ ok: false, data: "0x0665443c" }, "0x19c48dd7"), true);
  assert.equal(buybackPathReady({ ok: false, data: "0x19c48dd7" }, "0x19c48dd7"), false);
  assert.equal(buybackPathReady({ ok: false, data: "" }, "0x19c48dd7"), false);
  assert.equal(buybackPathReady({ ok: false, data: "0x" }, "0x19c48dd7"), false);
});

function padAddr(addr) {
  return addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

function startMockRpc({ pokeStatus = 200, pokeBody = null } = {}) {
  const token = "0x1111111111111111111111111111111111111111";
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      const reply = (result) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
      };
      if (body.method === "eth_chainId") return reply("0xc4");
      if (body.method !== "eth_call") {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { message: "unsupported" } }));
      }
      const data = String(body.params?.[0]?.data || "").toLowerCase();
      const to = String(body.params?.[0]?.to || "").toLowerCase();
      if (data.startsWith("0xa0d0ebc0")) {
        if (pokeStatus !== 200) {
          res.writeHead(pokeStatus, { "content-type": "text/plain" });
          return res.end("unavailable");
        }
        if (pokeBody) {
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, ...pokeBody }));
        }
      }
      if (data.startsWith("0x8da5cb5b")) return reply("0x" + padAddr(OWNER));
      if (data.startsWith("0x3fc15f15")) return reply("0x" + padAddr(token));
      if (data.startsWith("0x47c11372")) return reply("0x" + "1".padStart(64, "0"));
      if (data.startsWith("0x110aa907")) return reply("0x" + "1".padStart(64, "0"));
      if (data.startsWith("0x9898f1ca")) return reply("0x" + "1".padStart(64, "0"));
      if (data.startsWith("0xed8be217")) return reply("0x" + padAddr(WOKB));
      if (data.startsWith("0xa5e7afc0")) return reply("0x" + "1".padStart(64, "0"));
      if (data.startsWith("0xcab1ef67")) return reply("0x" + padAddr(WOKB));
      reply("0x" + "0".padStart(64, "0"));
      void to;
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}`, token });
    });
  });
}

function runNode(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { encoding: "utf8" });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("rehearsal signs with a keystore account and does not pass a raw key", () => {
  const src = fs.readFileSync(path.join(root, "scripts/launch-day/rehearse.mjs"), "utf8");
  assert.match(src, /--account/);
  assert.match(src, /okpad-owner/);
  assert.match(src, /okpad-deployer/);
  assert.match(src, /--password-file/);
  assert.equal(src.includes("XLAYER_OWNER_PRIVATE_KEY"), true);
  assert.match(src, /Never reads\s+XLAYER_OWNER_PRIVATE_KEY/);
  assert.match(src, /readLaunchPoolGuard/);
  assert.match(src, /pick a new salt/);
  assert.match(src, /buyWei: 0n/);
  assert.equal(src.includes("buyWei: 5n"), false);
  assert.match(src, /a launch buy must set a nonzero minTokensOut/);
});

test("a failed rehearsal deletes its temporary keystore directory", async () => {
  const before = new Set(fs.readdirSync("/tmp").filter((name) => name.startsWith("okpad-launch-day-")));
  const r = await runNode([
    path.join(root, "scripts/launch-day/rehearse.mjs"),
    "--fork-url",
    "http://127.0.0.1:1",
    "--port",
    "18562",
  ]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const leftover = fs.readdirSync("/tmp").filter((name) => name.startsWith("okpad-launch-day-") && !before.has(name));
  assert.deepEqual(leftover, [], "failed rehearsal left " + leftover.join(", "));
  const src = fs.readFileSync(path.join(root, "scripts/launch-day/rehearse.mjs"), "utf8");
  assert.equal(src.includes("process.exit(1)"), false);
  assert.match(src, /process\.exitCode = 1/);
  assert.match(src, /finally \{\n  cleanup\(\);/);
});

test("verify-main-token fails when pokeBuyback hits HTTP 503", async () => {
  const mock = await startMockRpc({ pokeStatus: 503 });
  try {
    const r = await runNode([
      path.join(root, "scripts/launch-day/verify-main-token.mjs"),
      "--rpc",
      mock.url,
      "--token",
      mock.token,
    ]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /FAIL\s+pokeBuyback no longer MainTokenNotLocked/);
    assert.match(r.stdout, /verify-main-token failed/);
  } finally {
    mock.server.close();
  }
});
