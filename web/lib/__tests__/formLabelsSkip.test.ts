import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("jump search and token comments have accessible names", () => {
  const jump = read("components/CommandJump.tsx");
  assert.match(jump, /aria-label="Search token, ticker, or address"/);
  const comments = read("components/TokenComments.tsx");
  assert.match(comments, /htmlFor="token-comment"/);
  assert.match(comments, /id="token-comment"/);
});

test("inner pages expose a skip link to the main landmark", () => {
  for (const file of [
    "app/analytics/page.tsx",
    "app/leaderboard/page.tsx",
    "app/referrals/page.tsx",
    "app/docs/layout.tsx",
    "app/moderate/page.tsx",
    "components/LegalPage.tsx",
    "components/ProfileView.tsx",
    "components/NotFoundPage.tsx",
  ]) {
    assert.match(read(file), /skip-link/, file);
    assert.match(read(file), /href="#main"/, file);
  }
  for (const file of [
    "components/analytics/AnalyticsView.tsx",
    "components/leaderboard/LeaderboardView.tsx",
    "app/docs/page.tsx",
    "app/referrals/page.tsx",
    "app/moderate/page.tsx",
    "components/LegalPage.tsx",
    "components/ProfileView.tsx",
    "components/NotFoundPage.tsx",
  ]) {
    assert.match(read(file), /id="main"/, file);
  }
});
