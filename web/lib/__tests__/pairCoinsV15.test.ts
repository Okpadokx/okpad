/** While new coins launch on V1.5, no OKPad coin can be a pair, even if the list has rows. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import type { Address } from "viem";

process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS = "0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529";
register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { QUOTE_ASSETS, pairCoinAsset } = await import("../quotes.ts");
const CAT = pairCoinAsset({ symbol: "CAT", name: "Cat coin", address: "0x1111111111111111111111111111111111111cA7" as Address, base: "OKB", presets: ["1", "2", "3"] });
QUOTE_ASSETS.push(CAT);
const { readUsablePairCoins } = await import("../pairCoinStatus.ts");
const { checkCall, TxGuardError } = await import("../txGuard.ts");
const { CURRENT_SUITE, V1_5_SUITE } = await import("../suites.ts");
const { launchpadAbi } = await import("../abi.ts");

test("V1.5: no coin is offered, and nothing is asked for", async () => {
  assert.equal(CURRENT_SUITE.factory, V1_5_SUITE.factory);
  const fail = (async () => assert.fail("no request expected")) as never;
  const realFetch = globalThis.fetch;
  globalThis.fetch = fail;
  try {
    assert.equal((await readUsablePairCoins("mainnet", fail)).size, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("V1.5: the guard refuses such a launch even when every other fact fits", () => {
  const me = "0x00000000000000000000000000000000000000c1" as Address;
  const wokb = QUOTE_ASSETS[0]!.address;
  assert.throws(
    () =>
      checkCall(
        { account: me, chain: { id: 196 }, address: CURRENT_SUITE.factory, abi: launchpadAbi, functionName: "launchQuoted", args: ["Kit", "KIT", "{}", me, 0, `0x${"1".repeat(64)}`, 0n, CAT.address, 0, 0n], value: 10n ** 16n },
        { kind: "launch", name: "Kit", symbol: "KIT", quote: CAT.address, buyAmount: 0n, feeRecipient: me, extraTaxBps: 0, preset: 0 },
        { pairCoin: { config: [true, 18, 1n, 2n, 3n], launched: { suite: CURRENT_SUITE, info: { token: CAT.address, symbol: "CAT", quote: wokb, extraTaxBps: 0, createdAt: 1n } } } },
      ),
    (error: unknown) => error instanceof TxGuardError && error.rule === "mismatch",
  );
});
