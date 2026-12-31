import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { isAppTab } from "../appTab.ts";
import { linkHost, linkLabel } from "../outsideLink.ts";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const load = (path: string) => import(path);

test("tab selection rejects unknown and empty values", () => {
  for (const tab of ["explore", "launch", "trade", "earn", "burn"]) assert.equal(isAppTab(tab), true);
  for (const value of [null, undefined, "", "Trade", 0, []]) assert.equal(isAppTab(value), false);
});

test("external links reject unsafe schemes and credentials", () => {
  for (const value of [null, "", "http://example.org", "javascript:alert(1)", "https://x.com@example.org"]) {
    assert.equal(linkHost(value), null);
  }
  assert.equal(linkLabel("https://www.example.org/path/?q=1"), "example.org/path");
  assert.equal(linkLabel("not a URL"), "");
  assert.equal(linkLabel("https://example.org/" + "a".repeat(80)).length, 34);
});

test("trading contracts are case insensitive and reject unknown addresses", async () => {
  const { isTradingContract } = await load("../tradingContracts.ts");
  const { CHAINS } = await load("../chains.ts");
  assert.equal(isTradingContract(CHAINS.mainnet.swapRouter02.toUpperCase()), true);
  assert.equal(isTradingContract("0x0000000000000000000000000000000000000000"), false);
});

test("hop paths omit native and unknown quotes and reverse the route for sells", async () => {
  const { hopPath } = await load("../hopPath.ts");
  const { QUOTE_ASSETS } = await load("../quotes.ts");
  const token = "0x1111111111111111111111111111111111111111";
  const native = QUOTE_ASSETS.find((q: { kind: string }) => q.kind === "okb");
  const stable = QUOTE_ASSETS.find((q: { kind: string }) => q.kind === "usdc");
  assert.equal(hopPath(native.address, token, true), null);
  assert.equal(hopPath("0x0000000000000000000000000000000000000000", token, true), null);
  assert.equal(hopPath(stable.address, stable.address, true), null);
  assert.equal(hopPath(stable.address, native.address, false), null);
  assert.match(hopPath(stable.address, token, true), /^0x[0-9a-f]+$/i);
  assert.notEqual(hopPath(stable.address, token, true), hopPath(stable.address, token, false));
});
