import test from "node:test";
import assert from "node:assert/strict";
import { dividendWalletAmounts, planDividendClaims } from "../dividendClaims.ts";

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
