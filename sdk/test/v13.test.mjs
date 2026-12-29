import test from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, toFunctionSelector } from "viem";
import {
  XLAYER_MAINNET_ADDRESSES as A,
  buildPartnerLaunchPlan,
  computeDirectLaunchDeploySalt,
  directLaunchFactoryAbi,
  encodePokeBuybackCall,
  encodeConvertQuoteToBuybackCall,
  encodeSwapPendingTokenFeesCall,
  encodeV3Path,
  feeRouterAbi,
  lpLockerAbi,
  validateQuoteToWokbPath,
} from "../dist/index.js";

const TOKEN = "0x3333333333333333333333333333333333333333";
const CREATOR = "0x1111111111111111111111111111111111111111";

test("V1.3 factory ABI exposes creatorNonce, creatorOf and dividendFactory, not launchNonce", () => {
  const names = directLaunchFactoryAbi.filter((e) => e.type === "function").map((e) => e.name);
  for (const fn of ["creatorNonce", "creatorOf", "dividendFactory", "dividendFactoryLocked"]) assert.ok(names.includes(fn), fn);
  assert.ok(!names.includes("launchNonce"));
});

test("deploy salt still encodes keccak256(abi.encode(creator, salt, nonce)) with the creator nonce", () => {
  const salt = "0x" + "ab".repeat(32);
  assert.equal(computeDirectLaunchDeploySalt(CREATOR, salt, 6n).length, 66);
  assert.notEqual(computeDirectLaunchDeploySalt(CREATOR, salt, 6n), computeDirectLaunchDeploySalt(CREATOR, salt, 7n));
});

test("feeRouterAbi omits removed executor buyback functions (buybacks are automatic)", () => {
  const names = feeRouterAbi.filter((e) => e.type === "function").map((e) => e.name);
  for (const removed of ["buybackExecutor", "setBuybackExecutor", "executeBuybackAndBurn", "executeBuybackAndBurnQuote"]) {
    assert.ok(!names.includes(removed), `expected ${removed} to be removed`);
  }
});

test("pokeBuyback() encodes the permissionless buyback selector", () => {
  const call = encodePokeBuybackCall();
  assert.equal(call.to, A.FeeRouter);
  assert.equal(call.value, 0n);
  assert.equal(call.data.slice(0, 10), toFunctionSelector("pokeBuyback()"));
  const d = decodeFunctionData({ abi: feeRouterAbi, data: call.data });
  assert.equal(d.functionName, "pokeBuyback");
});

test("convertQuoteToBuyback(quote) encodes the permissionless quote conversion selector", () => {
  const call = encodeConvertQuoteToBuybackCall(A.USDC);
  assert.equal(call.to, A.FeeRouter);
  assert.equal(call.value, 0n);
  assert.equal(call.data.slice(0, 10), toFunctionSelector("convertQuoteToBuyback(address)"));
  const d = decodeFunctionData({ abi: feeRouterAbi, data: call.data });
  assert.equal(d.args[0].toLowerCase(), A.USDC.toLowerCase());
  assert.throws(() => encodeConvertQuoteToBuybackCall(A.WOKB), /QuoteMismatch/);
});

test("encodeV3Path and validateQuoteToWokbPath validate canonical 1-3 hop routes", () => {
  const path = encodeV3Path([A.USDC, A.WOKB], [500]);
  assert.equal((path.length - 2) / 2, 43);
  validateQuoteToWokbPath(A.USDC, path);

  const twoHop = encodeV3Path([A.USDG, A.USDC, A.WOKB], [100, 500]);
  validateQuoteToWokbPath(A.USDG, twoHop);
  assert.throws(() => validateQuoteToWokbPath(A.USDG, path), /start with the quote/);
  assert.throws(() => validateQuoteToWokbPath(A.USDC, encodeV3Path([A.USDC, A.USDG], [500])), /end with WOKB/);
  assert.throws(() => validateQuoteToWokbPath(A.USDC, encodeV3Path([A.USDC, A.WOKB], [0])), /fee/);
});

test("swapPendingTokenFees(token, amountIn, minQuoteOut) encodes the LpLocker call", () => {
  const call = encodeSwapPendingTokenFeesCall(TOKEN, 7n, 3n);
  assert.equal(call.to, A.LpLocker);
  assert.equal(call.data.slice(0, 10), toFunctionSelector("swapPendingTokenFees(address,uint256,uint256)"));
  const d = decodeFunctionData({ abi: lpLockerAbi, data: call.data });
  assert.equal(d.args[0].toLowerCase(), TOKEN);
  assert.equal(d.args[1], 7n);
  assert.equal(d.args[2], 3n);
  assert.throws(() => encodeSwapPendingTokenFeesCall(TOKEN, 7n, 0n), /minQuoteOut/);
  assert.ok(lpLockerAbi.some((e) => e.type === "error" && e.name === "TwapUnavailable"));
});

test("dividend launch plan survives an unavailable prediction resolver", async () => {
  const plan = await buildPartnerLaunchPlan(
    { partnerId: "p", displayName: "P" },
    { name: "Div", symbol: "DIV", creator: CREATOR, holderDividendsEnabled: true },
    {
      resolver: {
        async predictToken() { throw new Error("offline"); },
        async predictPool() { throw new Error("offline"); },
      },
    },
  );
  assert.equal(plan.feeRecipient.toLowerCase(), A.HolderDividendFactory.toLowerCase());
  assert.equal(plan.predictedDividendPool, null);
  const custom = "0x5555555555555555555555555555555555555555";
  const plan2 = await buildPartnerLaunchPlan(
    { partnerId: "p", displayName: "P" },
    { name: "Div", symbol: "DIV", creator: CREATOR, holderDividendsEnabled: true },
    { dividendFactory: custom, resolver: { async predictToken() { return TOKEN; }, async predictPool() { return TOKEN; } } },
  );
  assert.equal(plan2.feeRecipient.toLowerCase(), custom);
});
