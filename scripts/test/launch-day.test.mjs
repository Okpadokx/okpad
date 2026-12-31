import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  CONTRACTS,
  OWNER,
  encodeAddressCall,
  isLocalRpc,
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
  assert.match(docs, /XLAYER_OWNER_PRIVATE_KEY/);
  assert.equal(docs.includes(OWNER), true);
  assert.equal(docs.includes(CONTRACTS.FeeRouter), true);
  assert.equal(docs.includes(CONTRACTS.DirectLaunchFactory), true);
});

test("owner constant matches the live owner", () => {
  assert.equal(sameAddr(OWNER, "0x448311052223c8B090e9f5d0D5E33881f3AE97af"), true);
});
