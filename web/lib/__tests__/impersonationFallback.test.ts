/** Fake OKPad coins must not become the first trade or enter the RPC fallback list. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { visibleExploreTokens } from "../config.ts";

const app = readFileSync(new URL("../../components/LaunchApp.tsx", import.meta.url), "utf8");

const fake = {
  address: "0xa8bF4f24A2462EEa648c24f2Dd6c371585Bb0000",
  name: "OkPad",
  symbol: "OKP",
  metadataURI: '{"twitter":"https://x.com/okpadfamily","website":"https://okpad.family"}',
};
const real = {
  address: "0xd435e90B35F2fBc04bf3b075830Ed6A2530C4a03",
  name: "Ok cat",
  symbol: "Okcat",
  metadataURI: "",
};

test("the first public token skips a fake OKPad coin", () => {
  assert.equal(visibleExploreTokens([fake, real])[0]?.address, real.address);
});

test("LaunchApp fallback and first selection hide impersonation tokens", () => {
  assert.match(app, /fallbackState\.tokens\.filter\(\(t\) => !isHiddenFromPublicLists\(t\)\)/);
  assert.match(app, /visibleExploreTokens\(boot\?\.tokens \?\? \[\]\)/);
  assert.doesNotMatch(app, /boot\?\.tokens\[0\]\?\.address/);
  assert.doesNotMatch(app, /fallbackState\.tokens\.filter\(\(t\) => !isHiddenExploreToken\(t\.address\)\)/);
});
