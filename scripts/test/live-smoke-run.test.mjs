import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fallbackKeccak, keccak256, predictor } from "../live-smoke/salt.mjs";

const REPO = path.resolve(import.meta.dirname, "../..");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "live-smoke-test-"));
const bin = path.join(root, "bin");
const key = "0x" + "ab".repeat(32);
const fixture = {
  factory: "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe",
  creator: "0x1111111111111111111111111111111111111111",
  deployer: "0x04dC30216042379926887F1B29beFF071c891233",
  nonce: "0",
  name: "Offline smoke",
  symbol: "OFF",
};
let mined;
let count = 0;

before(() => {
  fs.mkdirSync(bin);
  // The mock is the only cast on PATH's leading directory and rejects every RPC except offline://smoke.
  fs.writeFileSync(path.join(bin, "cast"),
    '#!/usr/bin/env bash\nexec node "$MOCK_REPO/scripts/test/fixtures/live-smoke-cast.mjs" "$@"\n',
    { mode: 0o755 });
  fs.chmodSync(path.join(bin, "cast"), 0o755);
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

function run(extra = {}, args = []) {
  const dir = path.join(root, String(++count));
  fs.mkdirSync(dir);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !name.startsWith("LIVE_SMOKE_") && !name.startsWith("MOCK_") && !/PRIVATE_KEY/.test(name)));
  Object.assign(env, {
    PATH: bin + path.delimiter + process.env.PATH,
    XLAYER_RPC_URL: "offline://smoke",
    LIVE_SMOKE_PRIVATE_KEY: key,
    MOCK_REPO: REPO,
    MOCK_DIR: dir,
  }, extra);
  const result = spawnSync("bash", [path.join(REPO, "scripts/live-smoke/run.sh"), ...args], {
    env, encoding: "utf8", timeout: 60000,
  });
  assert.ifError(result.error);
  const log = path.join(dir, "calls.jsonl");
  const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
  const output = result.stdout + result.stderr;
  assert.equal(output.toLowerCase().includes(key.slice(2)), false, "output contains the private key");
  const stateFile = path.join(dir, "state.json");
  return {
    ...result,
    output,
    calls,
    sends: calls.filter(c => c[0] === "send"),
    predictions: calls.filter(c => c[0] === "call" && c[2]?.startsWith("predictToken(")),
    state: fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : {},
  };
}

function supplied(extra = {}) {
  assert.ok(mined, "mining must run first");
  return {
    LIVE_SMOKE_SALT: mined.salt,
    LIVE_SMOKE_NAME: mined.name,
    LIVE_SMOKE_SYMBOL: mined.symbol,
    ...extra,
  };
}

function success(r) {
  assert.equal(r.status, 0, r.output);
}

function failure(r, pattern) {
  assert.notEqual(r.status, 0, r.output);
  assert.match(r.output, pattern);
}

test("local CREATE2 prediction matches a recorded factory result", () => {
  const salt = Buffer.from("07".padStart(64, "0"), "hex");
  for (const hash of [keccak256, fallbackKeccak]) {
    assert.equal(
      "0x" + predictor(fixture, hash)(salt).subarray(12).toString("hex"),
      "0x9bcf82a3911f161e7d2201ed2034c9d4d06083ca",
    );
  }
  assert.equal(fallbackKeccak(Buffer.alloc(0)).toString("hex"),
    "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
});

test("mining only prints a reusable salt and sends no transaction", () => {
  const r = run({}, ["--mine-only"]);
  success(r);
  const salt = /^export LIVE_SMOKE_SALT=(0x[0-9a-f]{64})$/m.exec(r.stdout)?.[1];
  const nameLine = /^export LIVE_SMOKE_NAME=(.*)$/m.exec(r.stdout)?.[1];
  const symbol = /^export LIVE_SMOKE_SYMBOL=(.*)$/m.exec(r.stdout)?.[1];
  assert.ok(salt && nameLine && symbol, r.output);
  const name = nameLine.replace(/^Smoke\\ /, "Smoke ");
  assert.match(name, /^Smoke \d+$/);
  mined = { salt, name, symbol };
  assert.equal(r.sends.length, 0);
  assert.equal(r.predictions.length, 1);
  assert.match(r.stdout, /predicted 0x[0-9a-fA-F]{36}[0][cC][0][cC]/);
});

test("automatic mining completes the full smoke run with one on-chain prediction", () => {
  const expected = {
    image: "https://example.invalid/image.webp",
    twitter: "https://x.com/example",
    telegram: "https://t.me/example",
    website: "https://example.invalid",
  };
  const r = run({
    LIVE_SMOKE_IMAGE: expected.image,
    LIVE_SMOKE_TWITTER: expected.twitter,
    LIVE_SMOKE_TELEGRAM: expected.telegram,
    LIVE_SMOKE_WEBSITE: expected.website,
  });
  success(r);
  assert.equal(r.predictions.length, 1);
  assert.equal(r.calls.filter(c => c[0] === "keccak").length, 0);
  assert.equal(r.sends.length, 6);
  assert.match(r.state.token, /0c0c$/i);
  const { description, ...metadata } = JSON.parse(r.state.metadata);
  assert.equal(description, "live smoke");
  assert.deepEqual(metadata, expected);
  for (const [field, value] of Object.entries(expected)) {
    assert.ok(r.stdout.includes(field + " expected " + value), r.output);
    assert.ok(r.stdout.includes(field + " observed " + value), r.output);
  }
  assert.match(r.stdout, /claim observed remaining creator fees 0/);
  assert.match(r.stdout, /live smoke passed/);
});

test("a supplied salt is used without mining and equivalent JSON metadata passes", () => {
  const r = run(supplied({ MOCK_MODE: "reordered" }));
  success(r);
  assert.equal(r.state.salt, mined.salt);
  assert.equal(r.state.name, mined.name);
  assert.equal(r.state.symbol, mined.symbol);
  assert.equal(r.predictions.length, 1);
  assert.equal(r.sends.length, 6);
  assert.match(r.stdout, /metadata match/);
});

test("invalid or stale salts and prediction mismatches stop before any transaction", () => {
  failure(run(supplied({ LIVE_SMOKE_SALT: "0x1234" })), /LIVE_SMOKE_SALT must be/);
  failure(run(supplied({ LIVE_SMOKE_NAME: "" })), /Set LIVE_SMOKE_NAME and LIVE_SMOKE_SYMBOL/);

  const options = { ...fixture, nonce: "3", name: mined.name, symbol: mined.symbol };
  const predict = predictor(options);
  let bad;
  for (let i = 0; i < 10; i++) {
    const candidate = Buffer.alloc(32, i);
    if (!predict(candidate).subarray(12).toString("hex").endsWith("0c0c")) {
      bad = "0x" + candidate.toString("hex");
      break;
    }
  }
  assert.ok(bad);
  const invalid = run(supplied({ LIVE_SMOKE_SALT: bad }));
  failure(invalid, /predicted address does not end in 0C0C/);
  assert.equal(invalid.sends.length, 0);

  const changed = run(supplied({ MOCK_MODE: "prediction-mismatch" }));
  failure(changed, /local prediction does not match the factory/);
  assert.equal(changed.sends.length, 0);

  const nonceChanged = run(supplied({ MOCK_NONCE: "4" }));
  failure(nonceChanged, /predicted address does not end in 0C0C|local prediction does not match the factory/);
  assert.equal(nonceChanged.sends.length, 0);
});

for (const mode of ["mismatch:image", "mismatch:twitter", "mismatch:telegram", "mismatch:website",
  "missing-field", "invalid-json", "truncated"]) {
  test("metadata failure stops before trading: " + mode, () => {
    const r = run(supplied({ MOCK_MODE: mode }));
    failure(r, /metadata|image expected/);
    assert.equal(r.sends.length, 1);
    assert.doesNotMatch(r.output, /live smoke passed/);
    if (mode.startsWith("mismatch:")) {
      const field = mode.split(":")[1];
      assert.ok(r.stdout.includes(field + " observed https://example.invalid/different"), r.output);
    }
  });
}

test("command errors never print the private key", () => {
  const r = run(supplied({ MOCK_MODE: "send-error", LIVE_SMOKE_IMAGE: "https://example.invalid/" + key }));
  failure(r, /send failed with \[REDACTED\]/);
  assert.match(r.stderr, /and \[REDACTED\]/);
  assert.match(r.stdout, /https:\/\/example.invalid\/\[REDACTED\]/);
});
