import test from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, toFunctionSelector } from "viem";
import {
  XLAYER_MAINNET_ADDRESSES as A,
  buildPartnerLaunchPlan,
  computeDirectLaunchDeploySalt,
  directLaunchFactoryAbi,
  encodeBuybackAndBurnCall,
  encodeBuybackAndBurnQuoteCall,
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

test("executeBuybackAndBurn(amountIn, minTokensOut) encodes the V1.3 selector", () => {
  const call = encodeBuybackAndBurnCall(5n, 1n);
  assert.equal(call.to, A.FeeRouter);
  assert.equal(call.value, 0n);
  assert.equal(call.data.slice(0, 10), toFunctionSelector("executeBuybackAndBurn(uint256,uint256)"));
  const d = decodeFunctionData({ abi: feeRouterAbi, data: call.data });
  assert.deepEqual(d.args, [5n, 1n]);
  assert.throws(() => encodeBuybackAndBurnCall(0n, 1n), /amountIn/);
  assert.throws(() => encodeBuybackAndBurnCall(1n, 0n), /minTokensOut/);
});

test("executeBuybackAndBurnQuote encodes quote, amountIn, path and both minimums", () => {
  const path = encodeV3Path([A.USDC, A.WOKB], [500]);
  assert.equal((path.length - 2) / 2, 43);
  validateQuoteToWokbPath(A.USDC, path);
  const call = encodeBuybackAndBurnQuoteCall(A.USDC, 1000n, path, 10n, 20n);
  assert.equal(call.data.slice(0, 10), toFunctionSelector("executeBuybackAndBurnQuote(address,uint256,bytes,uint256,uint256)"));
  const d = decodeFunctionData({ abi: feeRouterAbi, data: call.data });
  assert.equal(d.args[1], 1000n);
  assert.equal(d.args[2].toLowerCase(), path.toLowerCase());
  assert.equal(d.args[3], 10n);
  assert.equal(d.args[4], 20n);

  const twoHop = encodeV3Path([A.USDG, A.USDC, A.WOKB], [100, 500]);
  validateQuoteToWokbPath(A.USDG, twoHop);
  assert.throws(() => validateQuoteToWokbPath(A.USDG, path), /start with the quote/);
  assert.throws(() => validateQuoteToWokbPath(A.USDC, encodeV3Path([A.USDC, A.USDG], [500])), /end with WOKB/);
  assert.throws(() => validateQuoteToWokbPath(A.USDC, encodeV3Path([A.USDC, A.WOKB], [0])), /fee/);
  assert.throws(() => encodeBuybackAndBurnQuoteCall(A.WOKB, 1n, path, 1n, 1n), /QuoteMismatch/);
  assert.throws(() => encodeBuybackAndBurnQuoteCall(A.USDC, 1n, path, 0n, 1n), /minWokbOut/);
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
