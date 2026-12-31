import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("launch fee choices retain the permanent-recipient warning without repeating the split", () => {
  const step = source("../components/launch/StepFees.tsx");
  assert.match(step, /can't change who earns these fees after launch/);
  assert.doesNotMatch(step, /70%|creator side gets|split the same way/);
  assert.match(step, /Direct Uniswap trades skip it/);
});

test("the Earn introduction directs connected wallets to their balances", () => {
  const intro = source("../components/earn/EarnIntro.tsx");
  assert.match(intro, /creator fees and holder rewards/);
  assert.doesNotMatch(intro, /CREATOR_BPS|POOL_FEE/);
});

test("general pages leave fee distribution to the documentation", () => {
  for (const path of [
    "../components/home/HomeIntro.tsx",
    "../components/leaderboard/LeaderboardView.tsx",
    "../components/burn/BurnView.tsx",
    "../app/build/page.tsx",
  ]) {
    assert.doesNotMatch(source(path), /CREATOR_BPS|TREASURY_BPS|burn-split/);
  }
  assert.match(source("../components/token/TokenFigures.tsx"), /Estimated from trading volume/);
});
