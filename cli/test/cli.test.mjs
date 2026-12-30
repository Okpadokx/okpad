import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { decodeFunctionData } from "viem";
import {
  LAUNCH_FEE_WEI,
  XLAYER_MAINNET_ADDRESSES as A,
  computeAntiSnipeFee,
  directLaunchFactoryAbi,
  encodeLaunchQuotedCall,
} from "@okpad/sdk";
import { run } from "../dist/index.js";
import { fmtUnits, jsonStringify, table } from "../dist/format.js";
import { rpcCandidates } from "../dist/chain.js";

const SALT = "0x" + "01".repeat(32);

function json(out) {
  return JSON.parse(out.stdout);
}

// ---------------------------------------------------------------------------
// CLI surface
// ---------------------------------------------------------------------------

test("help lists every command and exits 0", async () => {
  const out = await run(["--help"]);
  assert.equal(out.exitCode, 0);
  for (const c of ["quotes", "tokens", "token <address>", "fee-router", "dividends <token>", "v2-validate", "launch --dry-run"]) {
    assert.ok(out.stdout.includes(c), `help missing ${c}`);
  }
  assert.ok(out.stdout.includes("--json"));
});

test("no command prints help with exit 1", async () => {
  const out = await run([]);
  assert.equal(out.exitCode, 1);
  assert.ok(out.stdout.includes("Usage: okpad"));
});

test("version prints 0.1.0", async () => {
  const out = await run(["--version"]);
  assert.equal(out.stdout.trim(), "0.1.0");
});

test("unknown command fails", async () => {
  const out = await run(["nope"]);
  assert.equal(out.exitCode, 1);
  assert.match(out.stderr, /Unknown command/);
});

test("unknown command with --json returns JSON error", async () => {
  const out = await run(["nope", "--json"]);
  assert.equal(out.exitCode, 1);
  assert.equal(json(out).ok, false);
});

test("unknown option fails", async () => {
  const out = await run(["quotes", "--bogus"]);
  assert.equal(out.exitCode, 1);
  assert.match(out.stderr, /bogus/);
});

test("option from another command is rejected", async () => {
  const out = await run(["quotes", "--limit", "3"]);
  assert.equal(out.exitCode, 1);
  assert.match(out.stderr, /--limit is not an option/);
});

test("private key flags are refused", async () => {
  for (const flag of ["--private-key", "--privateKey", "--mnemonic"]) {
    const out = await run(["launch", "--dry-run", flag, "0x00"]);
    assert.equal(out.exitCode, 1);
    assert.match(out.stderr, /never accepts private keys/);
  }
});

test("token requires a valid address", async () => {
  assert.equal((await run(["token"])).exitCode, 1);
  const bad = await run(["token", "0x123", "--json"]);
  assert.equal(bad.exitCode, 1);
  assert.match(json(bad).error, /20-byte address/);
});

test("dividends requires a token address", async () => {
  const out = await run(["dividends"]);
  assert.equal(out.exitCode, 1);
  assert.match(out.stderr, /Usage: okpad dividends/);
});

test("tokens rejects a non-numeric limit before any RPC call", async () => {
  const out = await run(["tokens", "--limit", "abc"]);
  assert.equal(out.exitCode, 1);
  assert.match(out.stderr, /--limit must be a non-negative integer/);
});

// ---------------------------------------------------------------------------
// v2-validate
// ---------------------------------------------------------------------------

test("v2-validate accepts off|3s|20s|60s and maps to SDK modes", async () => {
  const expected = { off: ["Off", 0], "3s": ["Fast3s", 3], "20s": ["Medium20s", 20], "60s": ["Slow60s", 60] };
  for (const [alias, [name, duration]] of Object.entries(expected)) {
    const out = await run(["v2-validate", "--anti-snipe", alias, "--buy-tax-bps", "100", "--sell-tax-bps", "200", "--json"]);
    assert.equal(out.exitCode, 0, alias);
    const body = json(out);
    assert.equal(body.ok, true);
    assert.equal(body.antiSnipe.mode, name);
    assert.equal(body.antiSnipe.durationSeconds, duration);
  }
});

test("v2-validate decay curve matches SDK computeAntiSnipeFee exactly", async () => {
  const out = await run(["v2-validate", "--anti-snipe", "20s", "--buy-tax-bps", "0", "--sell-tax-bps", "0", "--json"]);
  const body = json(out);
  assert.deepEqual(
    body.antiSnipe.curve.map((c) => c.elapsedSeconds),
    [0, 5, 10, 15, 20, 21],
  );
  for (const point of body.antiSnipe.curve) {
    const sdk = computeAntiSnipeFee({
      antiSnipeMode: "Medium20s",
      baseFeePips: 3000,
      launchFeePips: 500000,
      elapsedSeconds: point.elapsedSeconds,
    });
    assert.equal(point.effectiveFeePips, sdk.effectiveFeePips);
  }
  assert.equal(body.antiSnipe.curve[0].effectiveFeePips, 500000);
  assert.equal(body.antiSnipe.curve.at(-2).effectiveFeePips, 3000);
});

test("v2-validate with anti-snipe off keeps a flat base fee", async () => {
  const body = json(await run(["v2-validate", "--anti-snipe", "off", "--buy-tax-bps", "0", "--sell-tax-bps", "0", "--json"]));
  assert.ok(body.antiSnipe.curve.every((c) => c.effectiveFeePips === 3000));
});

test("v2-validate rejects tax above the 500 bps cap with exit 2", async () => {
  const out = await run(["v2-validate", "--anti-snipe", "3s", "--buy-tax-bps", "600", "--sell-tax-bps", "0", "--json"]);
  assert.equal(out.exitCode, 2);
  const body = json(out);
  assert.equal(body.ok, false);
  assert.ok(body.errors.some((e) => e.includes("buyTaxBps 600 exceeds MAX_TAX_BPS 500")));
});

test("v2-validate rejects an unknown anti-snipe mode", async () => {
  const out = await run(["v2-validate", "--anti-snipe", "5s", "--buy-tax-bps", "0", "--sell-tax-bps", "0"]);
  assert.equal(out.exitCode, 1);
  assert.match(out.stderr, /--anti-snipe must be one of/);
});

test("v2-validate requires its three flags", async () => {
  assert.match((await run(["v2-validate", "--buy-tax-bps", "0", "--sell-tax-bps", "0"])).stderr, /--anti-snipe/);
  assert.match((await run(["v2-validate", "--anti-snipe", "off", "--sell-tax-bps", "0"])).stderr, /--buy-tax-bps/);
  assert.match((await run(["v2-validate", "--anti-snipe", "off", "--buy-tax-bps", "0"])).stderr, /--sell-tax-bps/);
});

test("v2-validate --holder-dividends is binary: 100% of creator share to holders", async () => {
  const on = json(await run(["v2-validate", "--anti-snipe", "off", "--buy-tax-bps", "0", "--sell-tax-bps", "0", "--holder-dividends", "--json"]));
  assert.equal(on.input.holderDividendsEnabled, true);
  assert.equal(on.resolvedParams.holderDividendsEnabled, true);
  assert.equal(on.feeSplitPreview.holderDividendsWei, on.feeSplitPreview.creatorShareWei);
  assert.equal(on.feeSplitPreview.creatorWalletWei, "0");
  const off = json(await run(["v2-validate", "--anti-snipe", "off", "--buy-tax-bps", "0", "--sell-tax-bps", "0", "--json"]));
  assert.equal(off.feeSplitPreview.holderDividendsWei, "0");
  assert.equal(off.feeSplitPreview.creatorWalletWei, off.feeSplitPreview.creatorShareWei);
});

test("v2-validate text output shows the decay curve table", async () => {
  const out = await run(["v2-validate", "--anti-snipe", "60s", "--buy-tax-bps", "50", "--sell-tax-bps", "50"]);
  assert.equal(out.exitCode, 0);
  assert.match(out.stdout, /VALID/);
  assert.match(out.stdout, /Anti-snipe decay curve/);
  assert.match(out.stdout, /Slow60s \(60s decay window\)/);
});

test("v2-validate honours custom fee pips and rejects launch fee below base", async () => {
  const ok = json(
    await run(["v2-validate", "--anti-snipe", "3s", "--buy-tax-bps", "0", "--sell-tax-bps", "0", "--base-fee-pips", "1000", "--launch-fee-pips", "2000", "--json"]),
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.antiSnipe.curve[0].effectiveFeePips, 2000);
  const bad = await run(["v2-validate", "--anti-snipe", "3s", "--buy-tax-bps", "0", "--sell-tax-bps", "0", "--base-fee-pips", "5000", "--launch-fee-pips", "2000", "--json"]);
  assert.equal(bad.exitCode, 2);
  assert.equal(json(bad).ok, false);
});

// ---------------------------------------------------------------------------
// launch --dry-run
// ---------------------------------------------------------------------------

test("launch refuses to run without --dry-run", async () => {
  const out = await run(["launch", "--name", "My Token", "--symbol", "MTK"]);
  assert.equal(out.exitCode, 1);
  assert.match(out.stderr, /only supports --dry-run/);
});

test("launch --dry-run emits calldata identical to SDK encodeLaunchQuotedCall", async () => {
  const out = await run([
    "launch", "--dry-run", "--name", "My Token", "--symbol", "MTK", "--metadata-uri", "ipfs://example",
    "--salt", SALT, "--extra-tax-bps", "100", "--preset", "1", "--json",
  ]);
  assert.equal(out.exitCode, 0, out.stdout);
  const body = json(out);
  const expected = encodeLaunchQuotedCall({
    name: "My Token",
    symbol: "MTK",
    metadataURI: "ipfs://example",
    preset: 1,
    salt: SALT,
    quote: A.WOKB,
    extraTaxBps: 100,
  });
  assert.equal(body.transaction.to.toLowerCase(), A.DirectLaunchFactory.toLowerCase());
  assert.equal(body.transaction.data, expected.data);
  assert.equal(body.transaction.value, LAUNCH_FEE_WEI.toString());
  assert.equal(body.signed, false);
  assert.equal(body.broadcast, false);
  assert.equal(body.dryRun, true);
  const decoded = decodeFunctionData({ abi: directLaunchFactoryAbi, data: body.transaction.data });
  assert.equal(decoded.functionName, "launchQuoted");
  assert.equal(decoded.args[0], "My Token");
  assert.equal(decoded.args[1], "MTK");
  assert.equal(decoded.args[8], 100);
});

const SALT = "0x" + "11".repeat(32);

test("launch uses a new random salt each time unless one is given", async () => {
  const args = ["launch", "--dry-run", "--name", "A", "--symbol", "A", "--json"];
  const [one, two] = [json(await run(args)), json(await run(args))];
  assert.match(one.params.salt, /^0x[0-9a-f]{64}$/);
  assert.notEqual(one.params.salt, two.params.salt);
  assert.ok(!/^0x0+$/.test(one.params.salt));
  assert.equal(json(await run([...args, "--salt", SALT])).params.salt, SALT);
});

test("launch --dry-run resolves quote symbols and adds the initial OKB buy to value", async () => {
  const okb = json(await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--initial-okb-buy-wei", "5000000000000000", "--json"]));
  assert.equal(okb.transaction.value, (LAUNCH_FEE_WEI + 5000000000000000n).toString());
  const usdc = json(await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--quote", "USDC", "--quote-buy-amount", "1000000", "--json"]));
  assert.equal(usdc.params.quote.toLowerCase(), A.USDC.toLowerCase());
  assert.equal(usdc.params.quoteSymbol, "USDC");
  assert.equal(usdc.transaction.value, LAUNCH_FEE_WEI.toString());
  const byAddr = json(await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--quote", A.USDC.toLowerCase(), "--salt", SALT, "--json"]));
  assert.equal(byAddr.params.quote.toLowerCase(), A.USDC.toLowerCase());
  const noBuy = json(await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--quote", "USDC", "--salt", SALT, "--json"]));
  assert.equal(byAddr.transaction.data, noBuy.transaction.data);
});

test("launch --dry-run rejects invalid inputs", async () => {
  const tax = await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--extra-tax-bps", "501", "--json"]);
  assert.equal(tax.exitCode, 2);
  assert.match(json(tax).error, /extraTaxBps/);
  const quote = await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--quote", "NOPE"]);
  assert.match(quote.stderr, /Unknown quote/);
  const salt = await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--salt", "0x12"]);
  assert.match(salt.stderr, /--salt must be/);
  const preset = await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--preset", "3"]);
  assert.match(preset.stderr, /--preset must be 0, 1, or 2/);
  const missing = await run(["launch", "--dry-run", "--symbol", "A"]);
  assert.match(missing.stderr, /--name/);
  const longName = await run(["launch", "--dry-run", "--name", "x".repeat(33), "--symbol", "A", "--json"]);
  assert.equal(longName.exitCode, 2);
});

test("launch --dry-run non-OKB quote rejects an OKB initial buy", async () => {
  const out = await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--quote", "USDC", "--initial-okb-buy-wei", "1", "--json"]);
  assert.equal(out.exitCode, 2);
  assert.match(json(out).error, /initialOkbBuyWei must be 0/);
});

test("launch --holder-dividends works offline without --creator and excludes --fee-recipient", async () => {
  const noCreator = await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--holder-dividends", "--json"]);
  assert.equal(noCreator.exitCode, 0);
  const body = json(noCreator);
  assert.equal(body.params.feeRecipient.toLowerCase(), A.HolderDividendFactory.toLowerCase());
  assert.equal(body.holderDividendsEnabled, true);
  const both = await run([
    "launch", "--dry-run", "--name", "A", "--symbol", "A", "--holder-dividends",
    "--creator", "0xf9CA8656f11e9F867363fD42A737C6837244bA1A", "--fee-recipient", A.PLATFORM_TREASURY,
  ]);
  assert.match(both.stderr, /cannot be combined/);
});

test("launch text output labels the result unsigned", async () => {
  const out = await run(["launch", "--dry-run", "--name", "My Token", "--symbol", "MTK"]);
  assert.equal(out.exitCode, 0);
  assert.match(out.stdout, /unsigned/);
  assert.match(out.stdout, /DirectLaunchFactory/);
});

// ---------------------------------------------------------------------------
// formatting helpers
// ---------------------------------------------------------------------------

test("jsonStringify serializes bigints as decimal strings", () => {
  assert.equal(jsonStringify({ a: 123456789012345678901234567890n }), '{\n  "a": "123456789012345678901234567890"\n}');
});

test("fmtUnits formats and trims decimals", () => {
  assert.equal(fmtUnits(32000000000000000000n, 18), "32");
  assert.equal(fmtUnits(3000000000n, 6), "3,000");
  assert.equal(fmtUnits(1137310470743861n, 18), "0.001137");
});

test("table aligns columns", () => {
  const t = table(["A", "Bee"], [["xx", "1"], ["y", "2"]]);
  assert.deepEqual(t.split("\n"), ["A   Bee", "--  ---", "xx  1", "y   2"]);
});

test("rpcCandidates prefers an explicit URL", () => {
  assert.deepEqual(rpcCandidates("https://example.invalid"), ["https://example.invalid"]);
  assert.ok(rpcCandidates().length >= 1);
});

test("built binary runs through node", () => {
  const bin = fileURLToPath(new URL("../dist/index.js", import.meta.url));
  const res = spawnSync(process.execPath, [bin, "--version"], { encoding: "utf8" });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), "0.1.0");
});
