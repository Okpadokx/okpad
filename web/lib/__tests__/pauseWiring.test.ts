import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL("../../components/" + p, import.meta.url), "utf8");

test("the pause switch is checked before the wallet opens, for launches and trades", () => {
  // Page text lives in messages/en.ts since the site text moved into message files.
  const launch = read("LaunchApp.tsx");
  const view = launch.slice(launch.indexOf("function LaunchView("));
  const stop = view.indexOf('pauseReason(siteControl, "launch"');
  assert.ok(stop > 0 && stop < view.indexOf("launch.imageUploading") + 2_000);
  assert.ok(stop < view.indexOf('setNote({ tone: "info", message: en.LaunchApp.checkingYourWalletAndBalance'));
  const trade = read("token/useTrade.ts");
  assert.match(trade, /const paused = pauseReason\(useSiteControl\(\), side\);/);
  assert.ok(trade.indexOf("if (paused) return fail(paused);") < trade.indexOf("await executeTrade("));
});

test("claiming and collecting never look at the pause switch", () => {
  for (const file of ["earn/EarnView.tsx", "HolderDividendsPanel.tsx", "ProfileView.tsx"]) assert.doesNotMatch(read(file), /pauseReason|useSiteControl/);
});
