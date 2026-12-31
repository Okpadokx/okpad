/** An OKPad coin as a pair: when collecting is worth the gas, without trusting its small pool. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFunctionData, encodeFunctionResult, type Abi, type Address, type Hex } from "viem";
import { factoryAbi } from "../src/abis.js";
import { WOKB } from "../src/config.js";
import { RpcClient } from "../src/rpc.js";
import { loadThresholds, quoterV2Abi, resolveThresholdFor, type LivePriceEntry } from "../src/thresholds.js";

const FACTORY = "0x00000000000000000000000000000000000000f1" as Address;
const CAT = "0x0000000000000000000000000000000000000ca7" as Address;
const E = 10n ** 18n;
const ABI = [...factoryAbi, ...quoterV2Abi] as Abi;
const table = loadThresholds();
const okbUsd = table.byAddress.get(WOKB.toLowerCase())!.usdPrice!;
// 15 million coins were worth 3,000 dollars when the owner listed the coin.
const START = 15_000_000n * E;

function world(over: { launched?: boolean; okbPerCoin?: number; quoterDown?: boolean; down?: boolean } = {}) {
  let calls = 0;
  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    maxRetries: 1,
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const { id, params } = JSON.parse(String(init.body)) as { id: number; params: [{ data: Hex }] };
      calls += 1;
      const { functionName: fn, args } = decodeFunctionData({ abi: ABI, data: params[0].data });
      const no = () => new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code: 3, message: "execution reverted" } }));
      if (over.down || (over.quoterDown && fn === "quoteExactInputSingle")) return no();
      const amountIn = (args?.[0] as { amountIn?: bigint })?.amountIn ?? 0n;
      const result: Record<string, unknown> = {
        isLaunchToken: over.launched ?? true,
        quoteConfig: [true, 18, START, START * 3n, START * 6n],
        getTokenInfo: { token: CAT, creator: CAT, feeRecipient: CAT, name: "Cat", symbol: "CAT", metadataURI: "", createdAt: 1n, pool: CAT, positionId: 1n, startingMcOkb: 1n, tokenIsToken0: true, quote: WOKB, startingMc: 1n, extraTaxBps: 0, quoteDecimals: 18 },
        quoteExactInputSingle: [BigInt(Math.round(Number(amountIn) * (over.okbPerCoin ?? 0) * 0.99)), 1n, 0, 0n],
      };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: encodeFunctionResult({ abi: ABI, functionName: fn, result: result[fn] } as never) }));
    },
  });
  const cache = new Map<string, LivePriceEntry>();
  const config = { roundCloseOverrides: {}, minPayout: {}, thresholdScaleBps: 10_000n, defaultMinPayout: 0n, livePriceRefresh: true, quoterV2: CAT, addresses: { factory: FACTORY } };
  return { cache, calls: () => calls, coins: async (kind: "roundClose" | "holderPayout", more = {}) => Number((await resolveThresholdFor(rpc, 100n, table, cache, CAT, kind, { ...config, ...more })) / E) };
}
const about = (value: number, target: number) => assert.ok(Math.abs(value - target) <= target * 0.01, `${value} is not about ${target}`);

test("pair coin thresholds follow its price today, and it is read once per run", async () => {
  // Twice the listing price, so half the coins make 1.50 dollars.
  const w = world({ okbPerCoin: 0.0004 / okbUsd });
  about(await w.coins("roundClose"), 1.5 / 0.0004);
  const after = w.calls();
  about(await w.coins("holderPayout"), 0.15 / 0.0004);
  assert.equal(w.calls(), after);
  assert.equal(w.cache.get(CAT)?.source, "live");
});

test("a pool that was pushed around, or can't be read, falls back to the owner's own numbers", async () => {
  for (const [over, source] of [[{ okbPerCoin: 1 }, "static-clamped"], [{ okbPerCoin: 1e-12 }, "static-clamped"], [{ quoterDown: true }, "static-fallback"]] as const) {
    const w = world(over);
    about(await w.coins("roundClose"), 1.5 / 0.0002);
    assert.equal(w.cache.get(CAT)?.source, source);
  }
  about(await world({ okbPerCoin: 1 }).coins("roundClose", { livePriceRefresh: false }), 1.5 / 0.0002);
});

test("overrides win, and other unknown quotes keep the old behaviour", async () => {
  assert.equal(await world().coins("roundClose", { roundCloseOverrides: { [CAT]: 7n * E } }), 7);
  assert.equal(await world({ launched: false }).coins("roundClose"), 0);
  assert.equal(await world({ down: true }).coins("roundClose"), 0);
});
