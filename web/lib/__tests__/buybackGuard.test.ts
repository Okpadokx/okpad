import test from "node:test";
import assert from "node:assert/strict";
import { computeBuybackMinOut, isAutomaticBuybackActive } from "../buyback.ts";

const MAIN = "0x3333333333333333333333333333333333333333";
const ZERO = "0x0000000000000000000000000000000000000000";

test("isAutomaticBuybackActive requires deployed network and locked non-zero main token", () => {
  assert.equal(isAutomaticBuybackActive({ deployed: true, mainTokenLocked: true, mainToken: MAIN }), true);
  assert.equal(isAutomaticBuybackActive({ deployed: false, mainTokenLocked: true, mainToken: MAIN }), false);
  assert.equal(isAutomaticBuybackActive({ deployed: true, mainTokenLocked: false, mainToken: MAIN }), false);
  assert.equal(isAutomaticBuybackActive({ deployed: true, mainTokenLocked: true, mainToken: ZERO }), false);
  assert.equal(isAutomaticBuybackActive({ deployed: true, mainTokenLocked: true, mainToken: null }), false);
});

test("computeBuybackMinOut enforces a non-trivial slippage floor and rejects zero/dust quotes", () => {
  assert.equal(computeBuybackMinOut(10_000n), 9_900n);
  assert.equal(computeBuybackMinOut(10_000n, 50n), 9_950n);
  assert.throws(() => computeBuybackMinOut(0n), /Unable to quote/);
  assert.throws(() => computeBuybackMinOut(1n), /Unable to quote/);
  assert.throws(() => computeBuybackMinOut(2n, 5_000n), /too small/);
  assert.throws(() => computeBuybackMinOut(10_000n, 10_000n), /Invalid buyback slippage/);
});
