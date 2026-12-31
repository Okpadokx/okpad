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
  "components/launch/StepReview.tsx",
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

test("launch review keeps the launch cost and the tax", () => {
  const review = read("components/launch/StepReview.tsx");
  assert.match(review, /<Row label="Launch fee">/);
  assert.match(review, /<Row label="Extra tax">\{form\.taxBps \/ 100\}%<\/Row>/);
});

test("docs still explain where fees go", () => {
  const docs = read("app/docs/page.tsx");
  assert.match(docs, /id="fee-structure" title="Where fees go"/);
  assert.match(docs, /\$70 of that is for the creator, \$20 is set aside for buybacks and \$10 goes to/);
});
