/** On a phone, the padded footer social buttons must sit above the bottom tab bar. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("phone Earn and Trade lift the footer social buttons above the tab bar", () => {
  const app = read("components/LaunchApp.tsx");
  const footer = read("components/SiteFooter.tsx");

  // Earn and Trade share the home app footer. The old phone gap under main
  // (pb-24) plus footer mt-12 left the 430×932 Earn buttons 4.375px under the
  // tab bar, and the Trade buttons 25.25px under it, so a tap hit Explore.
  assert.match(app, /tab === "earn"/);
  assert.match(app, /tab === "trade"/);
  assert.match(app, /<TradeTab/);
  assert.match(app, /<EarnView/);
  assert.match(app, /<main id="main" className="[^"]*\bpb-0\b[^"]*\bmd:pb-6\b/);
  assert.doesNotMatch(app, /<main id="main" className="[^"]*\bpb-24\b/);
  assert.match(app, /<SiteFooter padded \/>/);
  assert.match(app, /aria-label="App sections"/);
  assert.match(app, /fixed inset-x-0 bottom-0 z-30/);

  assert.match(footer, /padded \? "mt-0 pb-28 md:mt-12 md:pb-0" : "mt-12"/);
  assert.match(footer, /padded \? "pt-4 pb-8" : "py-8"/);
  assert.match(footer, /aria-label=\{`OKPad on X \(\$\{APP_X_HANDLE\}\)`\}/);
  assert.match(footer, /aria-label="OKPad on GitHub"/);
  assert.match(read("lib/config.ts"), /APP_X_HANDLE = "@okpadfamily"/);
});
