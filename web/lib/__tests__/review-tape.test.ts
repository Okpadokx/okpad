import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Item 9
test("empty trade tapes say No recent trades", () => {
  const app = read("components/LaunchApp.tsx");
  const view = read("components/TokenView.tsx");
  assert.doesNotMatch(app, /No trades yet/);
  assert.doesNotMatch(view, /No trades recorded yet/);
  assert.equal((app.match(/No recent trades/g) ?? []).length, 1);
  assert.match(read("components/token/TokenTrades.tsx"), /No recent trades\./);
  assert.doesNotMatch(read("components/PriceChart.tsx"), /No trades yet/);
  // The home page leaves the section out instead of showing an empty one.
  assert.match(read("components/home/LatestTrades.tsx"), /if \(rows\.length === 0\) return null;/);
});
