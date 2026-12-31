import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chartCoveredByPhoneBar } from "../phoneBarChart.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("a 390x844 token chart that reaches the Buy/Sell bar is treated as covered", () => {
  // Measured on latest main at 390x844: chart card 419.5–845.5, bar height 105.5.
  assert.equal(chartCoveredByPhoneBar({ top: 419.5, bottom: 845.5 }, 844, 105.5), true);
  assert.equal(chartCoveredByPhoneBar({ top: 576.5, bottom: 832.5 }, 844, 105.5), true);
  assert.equal(chartCoveredByPhoneBar({ top: 80, bottom: 700 }, 844, 105.5), false);
  assert.equal(chartCoveredByPhoneBar({ top: 900, bottom: 1100 }, 844, 105.5), false);
});

test("the phone token bar steps aside while it would cover the chart", () => {
  const bar = read("components/token/PhoneBar.tsx");
  const chart = read("components/PriceChart.tsx");
  assert.match(chart, /data-testid="price-chart"/);
  assert.match(bar, /chartCoveredByPhoneBar/);
  assert.match(bar, /data-testid="price-chart"/);
  assert.match(bar, /translate-y-full/);
  assert.match(bar, /data-chart-covered/);
});
