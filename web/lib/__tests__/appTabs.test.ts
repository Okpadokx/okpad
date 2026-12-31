/** Home page tabs are pages: they have an address, a title and a place in the browser history. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { APP_TABS, hrefForTabChange, tabFromLocation, tabFromSearch, tabHref, tabTitle } from "../appTab.ts";

const app = readFileSync(new URL("../../components/LaunchApp.tsx", import.meta.url), "utf8");

test("every tab has its own address and title, and the address opens the same tab", () => {
  for (const tab of APP_TABS) assert.equal(tabFromSearch(new URL(tabHref(tab), "https://okpad.family").search), tab);
  assert.equal(tabHref("explore"), "/");
  assert.equal(new Set(APP_TABS.map(tabTitle)).size, APP_TABS.length);
  for (const bad of ["", "?tab=", "?tab=nope", "?ref=abc"]) assert.equal(tabFromSearch(bad), "explore");
  assert.equal(tabFromSearch("?tab=claim"), "earn");
  assert.equal(tabTitle("earn"), "Claim | OKPad");
});

test("switching tabs goes through the address, and the back button is followed", () => {
  // setTab may only be called by openTab and by the code that reads the address.
  assert.equal(app.match(/\bsetTab\(/g)?.length, 3);
  assert.match(app, /history\.pushState\(null, "", href\)/);
  assert.match(app, /hrefForTabChange\(window\.location\.pathname, window\.location\.search, next\)/);
  assert.match(app, /addEventListener\("popstate", follow\)/);
  assert.equal(app.match(/aria-current=\{tab ===/g)?.length, 3);
});

test("leaving /claim updates the address, including when Explore is selected", () => {
  assert.equal(tabFromLocation("/claim", ""), "earn");
  assert.equal(tabFromSearch(""), "explore");
  assert.equal(hrefForTabChange("/claim", "", "explore"), "/");
  assert.equal(hrefForTabChange("/claim", "", "launch"), "/?tab=launch");
  assert.equal(hrefForTabChange("/claim", "", "earn"), null);
  assert.equal(hrefForTabChange("/", "", "explore"), null);
  assert.equal(hrefForTabChange("/", "?tab=launch", "earn"), "/claim");
});
