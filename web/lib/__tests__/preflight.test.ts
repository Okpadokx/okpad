import assert from "node:assert/strict";
import test from "node:test";
import { encodeErrorResult } from "viem";
import { explainRevert, isContractRevert, isPreflightUnread, preflightContract, preflightContractRetry, PREFLIGHT_UNREAD, PreflightUnreadError } from "../preflight.ts";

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

test("an unread launch check is retried once, and a revert is not retried", async () => {
  let calls = 0;
  const flaky = {
    simulateContract: async () => {
      calls += 1;
      if (calls === 1) throw new Error("The network timed out");
    },
  };
  await preflightContractRetry(flaky as never, {
    account: "0x1111111111111111111111111111111111111111",
    address: "0x2222222222222222222222222222222222222222",
    abi: [],
    functionName: "launchQuoted",
  }, async () => {});
  assert.equal(calls, 2);

  let revertCalls = 0;
  const reverted = {
    simulateContract: async () => {
      revertCalls += 1;
      throw Object.assign(new Error("execution reverted"), { name: "ContractFunctionRevertedError" });
    },
  };
  await assert.rejects(() => preflightContractRetry(reverted as never, {
    account: "0x1111111111111111111111111111111111111111",
    address: "0x2222222222222222222222222222222222222222",
    abi: [],
    functionName: "launchQuoted",
  }, async () => {}));
  assert.equal(revertCalls, 1);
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
