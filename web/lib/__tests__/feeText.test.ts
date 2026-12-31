/** The fee shares are explained once, in the docs under "Where fees go". Everywhere else says at most what someone pays or earns. */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { CREATOR_BPS, POOL_FEE } from "../config.ts";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const pages = ["app", "components"].flatMap((dir) =>
  (readdirSync(new URL(dir, root), { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx")).map((f) => `${dir}/${f}`),
);
const DOCS = "app/docs/page.tsx";
/** A share written out, or worked out from the contract's numbers for display. */
const SHARE = /\b(70|20|10) ?% (of|to|creator|buyback|platform|treasury|share)|\b70 ?\/ ?(10|20)\b|(CREATOR|BUYBACK|TREASURY)_BPS \/|pct\((CREATOR|BUYBACK|TREASURY)_BPS\)/;

test("no page but the docs says how the fee is shared", () => {
  assert.ok(pages.length > 60);
  for (const file of pages) if (file !== DOCS) assert.doesNotMatch(read(file), SHARE, file);
  for (const file of ["public/llms.txt", "lib/buildGuide.ts", "lib/exampleCoins.ts"]) assert.doesNotMatch(read(file), SHARE, file);
  assert.equal(existsSync(new URL("components/analytics/FeeShares.tsx", root)), false);
});

test("the docs give the shares in one section only", () => {
  const docs = read(DOCS);
  const from = docs.indexOf('<SectionCard id="fee-structure"');
  const to = docs.indexOf("</SectionCard>", from);
  for (const name of ["CREATOR_BPS", "BUYBACK_BPS", "TREASURY_BPS"]) assert.ok(docs.slice(from, to).includes(`pct(${name})`), name);
  assert.doesNotMatch(docs.slice(0, from) + docs.slice(to), SHARE);
});

test("the home header has one line about earning and no percentages", () => {
  const intro = read("components/home/HomeIntro.tsx");
  assert.equal((intro.match(/Creators earn on every trade\./g) ?? []).length, 1);
  assert.doesNotMatch(intro, /%[^"`]*fee|_BPS|POOL_FEE/);
  assert.ok((intro.match(/<dt /g) ?? []).length <= 2);
});

test("where money is at stake the plain fact stays, and matches the contract", () => {
  const earns = (POOL_FEE / 10_000) * (CREATOR_BPS / 10_000);
  assert.ok(read("components/launch/StepFees.tsx").includes(`Whoever you pick earns ${earns}% of every trade.`));
  const panel = read("components/token/TradePanel.tsx");
  assert.match(panel, /Fees included/);
  assert.match(panel, /1% pool fee/);
  assert.match(panel, /% token tax/);
});
