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

test("launch keeps OKPad's four steps and its own preview rows", () => {
  const form = read("lib/launchForm.ts");
  const steps = form.slice(form.indexOf("export const LAUNCH_STEPS"), form.indexOf("] as const;"));
  assert.equal((steps.match(/\{ id: /g) ?? []).length, 4);
  for (const step of ['id: "token"', 'id: "market"', 'id: "fees"', 'id: "review"']) {
    assert.ok(steps.includes(step), step);
  }
  assert.doesNotMatch(steps, /Trading/);
  const preview = read("components/launch/TokenPreview.tsx");
  assert.doesNotMatch(preview, /Fee recipient/);
  assert.doesNotMatch(preview, /\["Market cap"/);
  assert.equal(existsSync(new URL("../../components/token/TokenAbout.tsx", import.meta.url)), false);
});

test("launch and token pages drop filler hints without dropping OKPad sections", () => {
  const fees = read("components/launch/StepFees.tsx");
  for (const gone of [
    "You can't change who earns these fees after launch.",
    "All optional, but they can't be added or changed later.",
    "Fees build up for the wallet you launch with.",
  ]) {
    assert.ok(!fees.includes(gone), gone);
  }
  assert.match(fees, /Who earns the creator fees\?/);
  const market = read("components/launch/StepMarket.tsx");
  assert.ok(!market.includes("A higher start means each buyer gets fewer tokens."));
  assert.match(market, /more OKB than this wallet holds/);
  const view = read("components/TokenView.tsx");
  assert.ok(!view.includes("Not a review of this token."));
  for (const kept of ["Contract facts", "TokenFigures", "CreatorHoldings", "LP Locked Forever"]) {
    assert.ok(view.includes(kept), kept + " missing from the token page");
  }
});

test("home cards keep OKPad's design and drop the pair and tax line", () => {
  const card = read("components/home/TokenCard.tsx");
  for (const kept of ["PriceChange", "Sparkline", "WatchButton", "marketCapText(token)", "<TokenAge"]) {
    assert.ok(card.includes(kept), kept);
  }
  assert.ok(!card.includes("quoteSymbol} pair"));
  assert.ok(!card.includes("% tax"));
});

test("docs still explain where fees go", () => {
  const docs = read("app/docs/page.tsx");
  assert.match(docs, /id="fee-structure" title="Where fees go"/);
  assert.match(docs, /\$70 of that is for the creator, \$20 is set aside for buybacks and \$10 goes to/);
});

test("launch preview shows supply, opening market cap, launch fee and creator fee", () => {
  const preview = read("components/launch/TokenPreview.tsx");
  for (const label of ["Supply", "Opening market cap", "Launch fee", "Creator fee"]) {
    assert.ok(preview.includes('["' + label + '"'), label + " missing from the preview");
  }
  assert.match(preview, /launchFee !== null \? formatEther\(launchFee\)/);
  assert.doesNotMatch(preview, /70%|20%|10%|creator side gets/i);
});

test("the OKB logo renders next to the pair currency", () => {
  assert.equal(existsSync(new URL("../../public/quotes/okb.png", import.meta.url)), true);
  const logo = read("components/QuoteLogo.tsx");
  assert.match(logo, /OKB: "\/quotes\/okb\.png"/);
  assert.match(logo, /data-testid="quote-logo"/);
  for (const file of [
    "components/launch/PairPicker.tsx",
    "components/launch/TokenPreview.tsx",
    "components/token/TradePanel.tsx",
    "components/token/TokenHero.tsx",
    "components/token/TokenFigures.tsx",
  ]) {
    assert.match(read(file), /<QuoteLogo/, file + " does not show the quote logo");
  }
});
