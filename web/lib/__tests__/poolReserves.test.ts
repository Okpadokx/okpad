import assert from "node:assert/strict";
import test from "node:test";
import { poolReserves } from "../poolReserves.ts";

const E18 = 10n ** 18n;
const base = { quoteDecimals: 18, quoteSymbol: "OKB", quoteUsd: 86.83, tokenDecimals: 18, totalSupply: 10n ** 27n, priceUsd: 0.000008675, symbol: "OKP" };

test("a pool everyone sold back into shows its real OKB next to the total", () => {
  const pool = poolReserves({ ...base, poolQuoteBalance: 8504267801214448n, poolTokenBalance: 10n ** 27n })!;
  assert.match(pool.quote, /^0\.008504 OKB \(\$0\.7/);
  assert.equal(pool.tokens, "1B OKP (100% of supply)");
  assert.match(pool.total, /^\$8\.6/);
});

test("no dollar price leaves the total out, and a missing balance shows nothing", () => {
  assert.equal(poolReserves({ ...base, quoteUsd: 0, priceUsd: 0, poolQuoteBalance: E18, poolTokenBalance: 950_500_000n * E18 })!.total, "");
  assert.equal(poolReserves({ ...base, poolQuoteBalance: E18, poolTokenBalance: undefined }), null);
});
