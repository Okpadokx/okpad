/** The site with its real V1.6 addresses: V1.5 coins stay listed and on V1.5 contracts, test launches stay hidden. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { ALL_SUITES, CURRENT_SUITE, V1_5_SUITE, suiteForToken } = await import("../suites.ts");
const { visibleExploreTokens } = await import("../config.ts");
const { PINNED_CODE_HASHES } = await import("../codeHashes.ts");
const { pinnedContracts } = await import("../txGuard.ts");
const read = (file: string) => JSON.parse(readFileSync(new URL("../../../" + file, import.meta.url), "utf8"));

const OKCAT = { address: "0xD435e90B35F2fBc04bf3b075830Ed6A2530C4a03", name: "Ok cat", symbol: "Okcat", factory: V1_5_SUITE.factory };

test("the site launches on the deployed V1.6 contracts and keeps V1.5 as the earlier version", () => {
  const { contracts, deploymentBlock } = read("deployments/xlayer-196-v1-6.json");
  assert.equal(CURRENT_SUITE.factory, contracts.DirectLaunchFactory);
  assert.equal(CURRENT_SUITE.feeRouter, contracts.FeeRouter);
  assert.equal(CURRENT_SUITE.lpLocker, contracts.LpLocker);
  assert.equal(CURRENT_SUITE.taxRouter, contracts.TaxRouter);
  assert.equal(CURRENT_SUITE.dividendFactory, contracts.HolderDividendFactory);
  assert.equal(CURRENT_SUITE.deployBlock, BigInt(deploymentBlock));
  assert.deepEqual(ALL_SUITES, [CURRENT_SUITE, V1_5_SUITE]);
});

test("Okcat stays listed and on the V1.5 contracts, and the V1.6 test launches do not show", () => {
  const { launches } = read("docs/live-tests/xlayer-196-v1-6-step10.json") as { launches: { token: string; name: string; symbol: string }[] };
  assert.equal(launches.length, 3);
  const rows = [OKCAT, ...launches.map(({ token, name, symbol }) => ({ address: token, name, symbol, factory: CURRENT_SUITE.factory }))];
  assert.deepEqual(visibleExploreTokens(rows), [OKCAT]);
  assert.equal(suiteForToken(OKCAT), V1_5_SUITE);
});

test("the code of both versions and of the Burn Map is pinned", () => {
  const pinned = pinnedContracts().map(({ address }) => address.toLowerCase());
  assert.equal(pinned.length, 13);
  assert.deepEqual(Object.keys(PINNED_CODE_HASHES).sort(), pinned.sort());
});
