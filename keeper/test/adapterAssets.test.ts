import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFunctionData, parseAbi, type Address } from "viem";
import { GenericPushAdapter, NATIVE, defaultRewardAssets, isNativeQuote, loadAdapter } from "../src/adapters.js";
import { loadConfig, WOKB } from "../src/config.js";
import type { DividendToken } from "../src/enumerate.js";

const zero = "0x0000000000000000000000000000000000000000" as Address;
const quote = "0x1111111111111111111111111111111111111111" as Address;
const token = { token: quote, distributor: quote, pool: quote, creator: quote, positionId: 1n, distributorDeployed: true, symbol: "T", quote } satisfies DividendToken;
const config = loadConfig({}, {});
const context = { config, block: 1n, rpc: {} } as never;

test("zero-address extra assets are normalized to one native reward", async () => {
  const adapter = new GenericPushAdapter(config, { extraAssets: [zero, zero, quote] });
  assert.deepEqual(await adapter.rewardAssets(context, token), [quote, NATIVE]);
  assert.deepEqual(await adapter.rewardAssets(context, { ...token, quote: WOKB }), [NATIVE, quote]);
  assert.deepEqual(defaultRewardAssets({ ...token, quote: zero }), [NATIVE]);
  assert.equal(isNativeQuote(WOKB), true);
});

test("generic native payouts encode the allocated amounts and harvest calls", async () => {
  const adapter = new GenericPushAdapter(config, {
    nativePayoutSignature: "distribute(address[] recipients, uint256[] amounts)",
    nativeHarvestSignature: "syncRewards()",
  });
  const nativeToken = { ...token, quote: WOKB };
  const harvest = await adapter.harvestCalls(context, nativeToken);
  assert.equal(harvest.length, 1);
  assert.equal(decodeFunctionData({ abi: parseAbi(["function syncRewards()"]), data: harvest[0]!.data }).functionName, "syncRewards");
  const plan = await adapter.planPayouts(context, nativeToken, NATIVE, [{ address: quote, balance: 2n }], 100n);
  assert.equal(plan.calls.length, 1);
  const decoded = decodeFunctionData({ abi: parseAbi(["function distribute(address[] recipients, uint256[] amounts)"]), data: plan.calls[0]!.data });
  assert.deepEqual(decoded.args, [[quote], [100n]]);
  assert.equal(loadAdapter({ ...config, adapter: "harvest-only" }).paysHolders, false);
});
