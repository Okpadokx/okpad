import test from "node:test";
import assert from "node:assert/strict";
import { calculateExtraTax, splitProtocolFee, wokbPresetRange } from "../dist/index.js";

test("splitProtocolFee matches FeeRouter floor rounding and conserves wei", () => {
  const one = splitProtocolFee(1n);
  assert.equal(one.creatorShare, 1n);
  assert.equal(one.treasuryShare, 0n);
  assert.equal(one.buybackShare, 0n);

  const nine = splitProtocolFee(9n);
  assert.equal(nine.treasuryShare, 0n);
  assert.equal(nine.buybackShare, 1n);
  assert.equal(nine.creatorShare, 8n);

  const eth = splitProtocolFee(10n ** 18n);
  assert.equal(eth.creatorShare, 7n * 10n ** 17n);
  assert.equal(eth.treasuryShare, 10n ** 17n);
  assert.equal(eth.buybackShare, 2n * 10n ** 17n);
  assert.equal(eth.creatorShare + eth.treasuryShare + eth.buybackShare, eth.total);
});

test("calculateExtraTax caps at 500 bps", () => {
  const { tax, net } = calculateExtraTax(10_000n, 500);
  assert.equal(tax, 500n);
  assert.equal(net, 9_500n);
  assert.throws(() => calculateExtraTax(10_000n, 501), RangeError);
});

test("wokbPresetRange matches DirectLaunchFactory WOKB ticks", () => {
  const low = wokbPresetRange(0, true);
  assert.equal(low.tickLower, -172_600);
  assert.equal(low.tickUpper, 887_200);
  assert.equal(low.sqrtPriceX96, 14_160_672_437_088_442_034_756_227n);

  const high = wokbPresetRange(2, false);
  assert.equal(high.tickLower, -887_200);
  assert.equal(high.tickUpper, 154_200);
  assert.equal(high.sqrtPriceX96, 176_653_655_955_546_853_378_467_418_172_841n);

  assert.throws(() => wokbPresetRange(3, true), RangeError);
});
