import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buybackStage, creatorShareOf, dividendPoolFor, holdingsUsd, sumByAsset, totalUsd, usdOf } from "../earnings.ts";
import { ZERO_ADDRESS } from "../config.ts";
import { socialUrl } from "../metadata.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const okb = (amount: bigint) => ({ symbol: "OKB", decimals: 18, amount });
const usdc = (amount: bigint) => ({ symbol: "USDC", decimals: 6, amount });
const TOKEN = "0x00000000000000000000000000000000000000Aa";
const POOL = "0x00000000000000000000000000000000000000Bb";

test("the creator's part of uncollected fees is 70%, rounded down", () => {
  assert.equal(creatorShareOf(10_000n), 7_000n);
  assert.equal(creatorShareOf(1n), 0n);
});

test("a dollar total is only given when every asset has a price", () => {
  assert.equal(usdOf(okb(2n * 10n ** 18n), { OKB: 80 }), 160);
  assert.equal(totalUsd([okb(10n ** 18n), usdc(5_000_000n)], { OKB: 80, USDC: 1 }), 85);
  assert.equal(totalUsd([okb(10n ** 18n), usdc(5_000_000n)], { OKB: 80 }), null);
  assert.equal(totalUsd([okb(1n)], { OKB: 0 }), null);
  assert.equal(totalUsd([], {}), 0);
});

test("amounts of one asset are added up and empty ones dropped", () => {
  const rows = [okb(1n), usdc(0n), okb(2n)];
  assert.deepEqual(sumByAsset(rows), [okb(3n)]);
  assert.equal(rows[0]!.amount, 1n, "input rows stay as they were");
});

test("a dividend pool must be the token's own fee recipient", () => {
  const token = { address: TOKEN, feeRecipient: POOL } as const;
  assert.equal(dividendPoolFor(token, POOL.toLowerCase(), null), POOL);
  assert.equal(dividendPoolFor(token, null, TOKEN.toLowerCase()), POOL);
  assert.equal(dividendPoolFor(token, TOKEN, null), null, "a pool the fees do not go to");
  assert.equal(dividendPoolFor(token, null, POOL), null, "a pool of another token");
  assert.equal(dividendPoolFor({ address: TOKEN, feeRecipient: ZERO_ADDRESS }, ZERO_ADDRESS, null), null);
});

test("the burn page knows whether an official token exists", () => {
  assert.equal(buybackStage(null), "unknown");
  assert.equal(buybackStage({ mainToken: ZERO_ADDRESS, mainTokenLocked: false }), "waiting");
  assert.equal(buybackStage({ mainToken: TOKEN, mainTokenLocked: false }), "chosen");
  assert.equal(buybackStage({ mainToken: TOKEN, mainTokenLocked: true }), "running");
  assert.doesNotMatch(read("components/burn/BurnView.tsx"), /Unset/);
});

test("holdings are valued from priced tokens only", () => {
  const row = (balance: bigint, priceUsd: number) => ({ balance, token: { priceUsd, tokenDecimals: 18 } });
  assert.equal(holdingsUsd([row(10n ** 18n, 2), row(10n ** 18n, 0)]), 2);
  assert.equal(holdingsUsd([row(10n ** 18n, 0)]), null);
});

test("profile links only point at X and Telegram", () => {
  assert.equal(socialUrl("okpad", "x"), "https://x.com/okpad");
  assert.equal(socialUrl("okpad", "telegram"), "https://t.me/okpad");
  assert.equal(socialUrl("a/b?c", "x"), "");
  assert.equal(socialUrl("", "x"), "");
});

test("without a wallet the Earn page shows one connect button and no claim buttons", () => {
  const src = read("components/earn/EarnView.tsx");
  assert.ok(src.indexOf("if (!account) return <EarnIntro") < src.indexOf('data-testid="earn-claim"'));
  assert.equal((read("components/earn/EarnIntro.tsx").match(/<button/g) ?? []).length, 1);
});
