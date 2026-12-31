import test from "node:test";
import assert from "node:assert/strict";
import { computeTopHolders } from "../marketDataParsers.ts";

// Item 8: top 10 holders share excludes the pool, burned tokens and the LP locker.
test("top10Pct excludes pool, burn addresses and LP locker but counts the next holders", () => {
  const pool = "0x00000000000000000000000000000000000000a1" as const;
  const locker = "0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64" as const;
  const dead = "0x000000000000000000000000000000000000dEaD" as const;
  const creator = "0x00000000000000000000000000000000000000c1" as const;
  const supply = 1_000_000_000n * 10n ** 18n;
  const traders = Array.from({ length: 11 }, (_, i) => ({
    address: `0x000000000000000000000000000000000000${(0x1000 + i).toString(16)}` as `0x${string}`,
    balance: BigInt(11 - i) * 1_000_000n * 10n ** 18n, // 11M, 10M, ... 1M
  }));
  const result = computeTopHolders(
    [
      { address: pool, balance: 900_000_000n * 10n ** 18n },
      { address: locker, balance: 5_000_000n * 10n ** 18n },
      { address: dead, balance: 4_000_000n * 10n ** 18n },
      { address: creator, balance: 12_000_000n * 10n ** 18n },
      ...traders,
    ],
    supply,
    { pool, creator, lpLocker: locker },
  );
  // Top 10 real holders: creator 12M + traders 11M..3M = 12 + (11+10+...+3) = 12 + 63 = 75M = 7.5%
  assert.equal(result.top10Pct, 7.5);
  assert.equal(result.holders[0].label, "Pool");
});
