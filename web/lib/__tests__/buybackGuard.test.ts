import assert from "node:assert/strict";
import test from "node:test";
import { canExecuteBuyback, computeBuybackMinOut, isBuybackExecutor } from "../buyback.ts";
import { ZERO_ADDRESS } from "../config.ts";

const EXECUTOR = "0xf9CA8656f11e9F867363fD42A737C6837244bA1A";
const OTHER = "0x1111111111111111111111111111111111111111";
const MAIN_TOKEN = "0x2222222222222222222222222222222222222222";

test("isBuybackExecutor matches case-insensitively and rejects zero or missing addresses", () => {
  assert.equal(isBuybackExecutor(EXECUTOR, EXECUTOR), true);
  assert.equal(isBuybackExecutor(EXECUTOR.toLowerCase() as `0x${string}`, EXECUTOR), true);
  assert.equal(isBuybackExecutor(OTHER, EXECUTOR), false);
  assert.equal(isBuybackExecutor(null, EXECUTOR), false);
  assert.equal(isBuybackExecutor(EXECUTOR, ZERO_ADDRESS), false);
});

test("canExecuteBuyback gates execution to buybackExecutor with locked main token and positive balance", () => {
  const base = {
    deployed: true,
    account: EXECUTOR as `0x${string}`,
    buybackExecutor: EXECUTOR as `0x${string}`,
    mainTokenLocked: true,
    mainToken: MAIN_TOKEN as `0x${string}`,
    pendingBuybackOKB: 10n ** 16n,
  };
  assert.equal(canExecuteBuyback(base), true);
  assert.equal(canExecuteBuyback({ ...base, account: OTHER }), false);
  assert.equal(canExecuteBuyback({ ...base, mainTokenLocked: false }), false);
  assert.equal(canExecuteBuyback({ ...base, mainToken: ZERO_ADDRESS }), false);
  assert.equal(canExecuteBuyback({ ...base, pendingBuybackOKB: 0n }), false);
  assert.equal(canExecuteBuyback({ ...base, deployed: false }), false);
});

test("computeBuybackMinOut enforces a non-trivial slippage floor and rejects zero/dust quotes", () => {
  // 1000 tokens quoted -> 990 minOut at default 1% slippage
  assert.equal(computeBuybackMinOut(1000n), 990n);
  assert.equal(computeBuybackMinOut(10n ** 18n, 200n), 98n * 10n ** 16n);
  // Refuses zero, 1-wei, or dust quotes so the UI can never send an unprotected minTokensOut = 1n buyback
  assert.throws(() => computeBuybackMinOut(0n), /Refusing to send an unprotected buyback/);
  assert.throws(() => computeBuybackMinOut(1n), /Refusing to send an unprotected buyback/);
  assert.throws(() => computeBuybackMinOut(2n), /too small/);
  assert.throws(() => computeBuybackMinOut(1000n, 10_000n), /Invalid buyback slippage/);
});
