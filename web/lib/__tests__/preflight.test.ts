import assert from "node:assert/strict";
import test from "node:test";
import { encodeErrorResult } from "viem";
import { explainRevert } from "../preflight.ts";

const V13_ERRORS = [
  ["OnlyBuybackExecutor", /designated buyback executor/i],
  ["InvalidAmount", /non-zero amount/i],
  ["InvalidRoute", /swap route is invalid/i],
  ["ZeroMinOut", /slippage floor/i],
  ["TwapUnavailable", /TWAP history/i],
  ["OnlyAuthorizedCollector", /owner, token creator, or fee recipient/i],
  ["DividendFactoryAlreadyLocked", /already locked/i],
  ["UnexpectedNft", /OKPad launch positions/i],
] as const;

test("explainRevert decodes all V1.3 custom error selectors into plain-language messages", () => {
  for (const [name, pattern] of V13_ERRORS) {
    const data = encodeErrorResult({
      abi: [{ type: "error", name, inputs: [] }],
      errorName: name,
    });
    const decoded = explainRevert({ data });
    assert.match(decoded, pattern, `expected ${name} selector to decode cleanly, got: ${decoded}`);
  }
});
