import test from "node:test";
import assert from "node:assert/strict";
import { dividendWalletAmounts, matchesDividendScope, planDividendClaims, singleDividendClaim } from "../dividendClaims.ts";

test("claim plan excludes empty balances and deduplicates pools case-insensitively", () => {
  const rows = [
    { pool: "0xAb", amount: 2n },
    { pool: "0xaB", amount: 3n },
    { pool: "0xcd", amount: 0n },
    { pool: "0xef", amount: 4n },
  ];
  assert.deepEqual(planDividendClaims(rows), [rows[0], rows[3]]);
});

test("an empty claim plan never requests a transaction", () => {
  assert.deepEqual(planDividendClaims([{ pool: "0xab", amount: 0n }]), []);
});

test("a failed balance read does not hide a positive claim", () => {
  assert.deepEqual(dividendWalletAmounts(5n, null), { amount: 5n, balance: null });
  assert.equal(dividendWalletAmounts(null, 10n), null);
  assert.equal(dividendWalletAmounts(0n, null), null);
  assert.deepEqual(dividendWalletAmounts(0n, 10n), { amount: 0n, balance: 10n });
});

test("concurrent claims for the same pool share one submission and release on failure", async () => {
  let calls = 0;
  let reject!: (error: Error) => void;
  const first = singleDividendClaim("196:wallet:0xAB", () => {
    calls++;
    return new Promise<void>((_, fail) => { reject = fail; });
  });
  const second = singleDividendClaim("196:wallet:0xab", async () => { calls++; });
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(calls, 1);
  reject(new Error("Rejected"));
  await assert.rejects(first, /Rejected/);
  await singleDividendClaim("196:wallet:0xab", async () => { calls++; });
  assert.equal(calls, 2);
});

test("stale wallet and chain results cannot be claimed", () => {
  const result = { account: "0xAb", chainKey: "mainnet", rows: [{}] };
  assert.equal(matchesDividendScope(result, "0xab", "mainnet"), true);
  assert.equal(matchesDividendScope(result, "0xcd", "mainnet"), false);
  assert.equal(matchesDividendScope(result, "0xab", "testnet"), false);
  assert.equal(matchesDividendScope(result, null, "mainnet"), false);
  assert.equal(matchesDividendScope({ rows: [] }, null, "mainnet"), true);
});
