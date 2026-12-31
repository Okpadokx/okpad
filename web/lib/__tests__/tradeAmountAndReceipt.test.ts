import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTradeAmount, parseOkb } from "../format.ts";
import { waitForSuccessfulReceipt } from "../receipts.ts";

test("sell amounts above 1,000,000 tokens parse instead of hitting the OKB ceiling", () => {
  assert.throws(() => parseOkb("1544576.797386457855733365"), /too large/i);
  assert.equal(parseTradeAmount("1544576.797386457855733365", "sell", 18), 1_544_576_797386457855733365n);
  assert.equal(parseTradeAmount("1000000000", "sell", 18), 1_000_000_000n * 10n ** 18n);
  assert.throws(() => parseTradeAmount("1000000001", "sell", 18), /too large/i);
  assert.throws(() => parseTradeAmount("abc", "sell", 18), /valid amount/i);
});

test("buy amounts keep the OKB ceiling and ERC-20 quote decimals", () => {
  assert.equal(parseTradeAmount("0.1", "buy", 18), 100_000_000_000_000_000n);
  assert.throws(() => parseTradeAmount("1000001", "buy", 18), /too large/i);
  assert.equal(parseTradeAmount("10.5", "buy", 6), 10_500_000n);
});

test("trade panels use parseTradeAmount for quotes, submits, and price impact", () => {
  const checks = readFileSync(new URL("../tradeChecks.ts", import.meta.url), "utf8");
  assert.equal(checks.includes("parseTradeAmount(cleaned, side, inputDecimals, payingWithCoin)"), true);
  const hook = readFileSync(new URL("../../components/token/useTrade.ts", import.meta.url), "utf8");
  assert.doesNotMatch(hook, /parseOkb\(|parseQuoteUnits\(/);
  // One panel for the token page and the Trade tab, so the two can't drift apart.
  for (const file of ["components/TokenView.tsx", "components/token/TradeTab.tsx"]) {
    assert.match(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"), /<TradePanel/, file);
  }
});

test("a reverted receipt is reported as a failure, a successful one is returned", async () => {
  const reverted = { waitForTransactionReceipt: async () => ({ status: "reverted", transactionHash: "0x1" }) };
  await assert.rejects(() => waitForSuccessfulReceipt(reverted as never, "0x1" as never, "Trade"), /failed on X Layer/);
  const ok = { waitForTransactionReceipt: async () => ({ status: "success", transactionHash: "0x2" }) };
  const receipt = await waitForSuccessfulReceipt(ok as never, "0x2" as never, "Trade");
  assert.equal(receipt.status, "success");
});

test("trade execution checks receipt status before reporting confirmation", () => {
  const src = readFileSync(new URL("../trade.ts", import.meta.url), "utf8");
  assert.equal(src.includes("waitForTransactionReceipt"), false);
  assert.equal(src.includes("waitForSuccessfulReceipt"), true);
});

test("profile and earn claims include ERC-20 quote creator fees", () => {
  const profile = readFileSync(new URL("../../components/ProfileView.tsx", import.meta.url), "utf8");
  const earn = readFileSync(new URL("../../components/earn/EarnView.tsx", import.meta.url), "utf8");
  assert.match(profile, /planCreatorClaims\(okbFees, quoteFees\.rows\)/);
  assert.match(earn, /planCreatorClaims\(claimable, quoteFeeResult\.rows\)/);
});
