import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

/** Pages people use to launch, trade and browse. The full fee split belongs in the docs only. */
const USER_PAGES = [
  "components/launch/LaunchWizard.tsx",
  "components/launch/StepToken.tsx",
  "components/launch/StepMarket.tsx",
  "components/launch/StepFees.tsx",
  "components/token/TokenAbout.tsx",
  "components/launch/TokenPreview.tsx",
  "components/TokenView.tsx",
  "components/token/TokenFigures.tsx",
  "components/token/TradePanel.tsx",
  "components/home/HomeIntro.tsx",
  "components/leaderboard/LeaderboardView.tsx",
  "components/profile/FeeTokens.tsx",
  "components/earn/EarnIntro.tsx",
  "components/earn/EarnView.tsx",
  "components/burn/BurnView.tsx",
  "components/analytics/AnalyticsView.tsx",
  "app/build/page.tsx",
];

const SPLIT_COPY = [
  /creator side gets/i,
  /split the same way/i,
  /Fees included/,
  /Where (a|the) [^"<]*fee goes/i,
  /\b(70|20|10)% of (the |every )?(1% )?(pool |trading )?fee/i,
  /\{CREATOR_BPS \/ 100\}%<\/strong> of/,
  /\{share\}/,
];

test("launch, token and browsing pages do not show the fee split", () => {
  for (const file of USER_PAGES) {
    const source = read(file);
    for (const pattern of SPLIT_COPY) {
      assert.doesNotMatch(source, pattern, file + " shows fee split copy: " + pattern);
    }
  }
  assert.equal(existsSync(new URL("../../components/analytics/FeeShares.tsx", import.meta.url)), false);
});

test("launch preview keeps the launch cost and the tax", () => {
  const preview = read("components/launch/TokenPreview.tsx");
  assert.match(preview, /\["Launch fee", LAUNCH_FEE_OKB \+ " OKB"\]/);
  assert.match(preview, /\["Creator fee", form\.taxBps \/ 100 \+ "%"\]/);
  const labels = [...preview.matchAll(/^\s+\["([^"]+)", /gm)].map((m) => m[1]);
  assert.deepEqual(labels, ["Supply", "Launch fee", "Fee recipient", "Creator fee"]);
});

test("launch has two steps: token details, then trading", () => {
  const form = read("lib/launchForm.ts");
  const steps = form.slice(form.indexOf("export const LAUNCH_STEPS"), form.indexOf("] as const;"));
  assert.equal((steps.match(/\{ id: /g) ?? []).length, 2);
  assert.match(steps, /id: "token"/);
  assert.match(steps, /id: "fees", label: "Trading"/);
  const wizard = read("components/launch/LaunchWizard.tsx");
  assert.doesNotMatch(wizard, /StepReview|Launch steps/);
});

test("token About panel shows at most five info rows and no contract facts", () => {
  const about = read("components/token/TokenAbout.tsx");
  const block = about.slice(about.indexOf("const rows:"), about.indexOf("return ("));
  const rows = (block.match(/\["/g) ?? []).length;
  assert.ok(rows <= 5, "About panel defines " + rows + " rows");
  assert.ok(rows >= 4, "About panel defines " + rows + " rows");
  const view = read("components/TokenView.tsx");
  for (const gone of ["Contract facts", "TokenFigures", "TradeFlowBar", "CreatorHoldings", "Fees included"]) {
    assert.ok(!view.includes(gone), gone + " is back on the token page");
  }
});

test("home and Explore cards show only image, name, ticker, market cap and age", () => {
  for (const file of ["components/home/TokenCard.tsx", "components/home/TrendingRow.tsx"]) {
    const card = read(file);
    for (const gone of ["PriceChange", "Sparkline", "WatchButton", "% tax", "pair}", "pair "]) {
      assert.ok(!card.includes(gone), file + " shows " + gone);
    }
    assert.match(card, /marketCapText\(token\)/);
    assert.match(card, /<TokenAge/);
  }
});

test("docs still explain where fees go", () => {
  const docs = read("app/docs/page.tsx");
  assert.match(docs, /id="fee-structure" title="Where fees go"/);
  assert.match(docs, /\$70 of that is for the creator, \$20 is set aside for buybacks and \$10 goes to/);
});
