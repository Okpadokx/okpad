import assert from "node:assert/strict";
import test from "node:test";
import { encodeErrorResult } from "viem";
import { explainRevert, isContractRevert, isPreflightUnread, preflightContract, PREFLIGHT_UNREAD, PreflightUnreadError } from "../preflight.ts";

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

test("a timeout or a failed read is not treated as a contract revert", async () => {
  const timeout = new Error("The network timed out");
  const http = Object.assign(new Error("HTTP request failed."), { name: "HttpRequestError" });
  assert.equal(isContractRevert(timeout), false);
  assert.equal(isContractRevert(http), false);
  const client = {
    simulateContract: async () => {
      throw timeout;
    },
  };
  await assert.rejects(
    () => preflightContract(client as never, {
      account: "0x1111111111111111111111111111111111111111",
      address: "0x2222222222222222222222222222222222222222",
      abi: [],
      functionName: "launchQuoted",
    }),
    (err: unknown) => {
      assert.equal(isPreflightUnread(err), true);
      assert.ok(err instanceof PreflightUnreadError);
      assert.match(String(err), /timed out/);
      assert.doesNotMatch(String(err), /would revert|would fail on X Layer/);
      return true;
    },
  );
  assert.match(PREFLIGHT_UNREAD, /nothing was sent/);
});

test("a contract revert is still explained, and is not reported as an unread check", async () => {
  const data = encodeErrorResult({
    abi: [{ type: "error", name: "SaltUsed", inputs: [] }],
    errorName: "SaltUsed",
  });
  const reverted = Object.assign(new Error("execution reverted"), {
    name: "ContractFunctionRevertedError",
    data,
  });
  assert.equal(isContractRevert(reverted), true);
  const client = {
    simulateContract: async () => {
      throw reverted;
    },
  };
  await assert.rejects(
    () => preflightContract(client as never, {
      account: "0x1111111111111111111111111111111111111111",
      address: "0x2222222222222222222222222222222222222222",
      abi: [],
      functionName: "launchQuoted",
    }),
    (err: unknown) => {
      assert.equal(isPreflightUnread(err), false);
      assert.match(String(err), /already used/);
      return true;
    },
  );
});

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
