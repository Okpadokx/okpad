import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateReviews,
  hasEvidence,
  isIndependentReviewer,
  latestIndependentReviews,
  waitForIndependentReview,
  writerFamily,
} from "../independent-review.mjs";

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);
const EVIDENCE = "Evidence:\n\n```\nforge test: 2 passed\n```\n";

const review = (login, state, commit = SHA, submitted = "2026-12-31T18:00:00Z", body = EVIDENCE) => ({
  user: { login },
  state,
  commit_id: commit,
  submitted_at: submitted,
  body,
});

test("a cursor branch cannot pass on a cursor review alone", () => {
  assert.equal(writerFamily("cursor/production-gate-94dc")?.login, "cursor[bot]");
  assert.equal(isIndependentReviewer("cursor/production-gate-94dc", "cursor[bot]", "Okpadokx"), false);
  assert.equal(isIndependentReviewer("cursor/production-gate-94dc", "chatgpt-codex-connector[bot]", "Okpadokx"), true);
  const result = evaluateReviews([review("cursor[bot]", "COMMENTED")], SHA, "cursor/production-gate-94dc", "Okpadokx");
  assert.equal(result.ok, false);
  assert.equal(result.pending, true);
});

test("the pull request author cannot satisfy the check", () => {
  assert.equal(isIndependentReviewer("cursor/fix", "Okpadokx", "Okpadokx"), false);
});

test("the Actions reviewer can satisfy the check on any branch", () => {
  assert.equal(isIndependentReviewer("cursor/production-gate-94dc", "github-actions[bot]", "Okpadokx"), true);
  const result = evaluateReviews(
    [review("github-actions[bot]", "COMMENTED")],
    SHA,
    "cursor/production-gate-94dc",
    "Okpadokx",
  );
  assert.equal(result.ok, true);
});

test("a comment review without evidence does not pass", () => {
  assert.equal(hasEvidence("looks fine"), false);
  const result = evaluateReviews(
    [review("chatgpt-codex-connector[bot]", "COMMENTED", SHA, "2026-12-31T18:00:00Z", "nits on naming")],
    SHA,
    "cursor/production-gate-94dc",
    "Okpadokx",
  );
  assert.equal(result.ok, false);
  assert.equal(result.pending, true);
  assert.match(result.reason, /no evidence/);
});

test("an evidence review of the current commit passes, and a stale commit does not", () => {
  const stale = evaluateReviews(
    [review("chatgpt-codex-connector[bot]", "COMMENTED", OTHER)],
    SHA,
    "cursor/production-gate-94dc",
    "Okpadokx",
  );
  assert.equal(stale.ok, false);

  const fresh = evaluateReviews(
    [review("chatgpt-codex-connector[bot]", "COMMENTED", SHA)],
    SHA,
    "cursor/production-gate-94dc",
    "Okpadokx",
  );
  assert.equal(fresh.ok, true);
});

test("requested changes from the independent reviewer fail the check", () => {
  const result = evaluateReviews(
    [review("chatgpt-codex-connector[bot]", "CHANGES_REQUESTED")],
    SHA,
    "cursor/production-gate-94dc",
    "Okpadokx",
  );
  assert.equal(result.ok, false);
  assert.equal(result.pending, undefined);
  assert.match(result.reason, /requested changes/);
});

test("the latest review from the same reviewer wins", () => {
  const latest = latestIndependentReviews(
    [
      review("chatgpt-codex-connector[bot]", "CHANGES_REQUESTED", SHA, "2026-12-31T18:00:00Z"),
      review("chatgpt-codex-connector[bot]", "COMMENTED", SHA, "2026-12-31T18:05:00Z"),
    ],
    SHA,
    "cursor/fix",
    "Okpadokx",
  );
  assert.equal(latest.length, 1);
  assert.equal(latest[0].state, "COMMENTED");
});

test("waitForIndependentReview returns as soon as an evidence review appears", async () => {
  let calls = 0;
  const result = await waitForIndependentReview({
    token: "t",
    repo: "Okpadokx/okpad",
    prNumber: 1,
    headSha: SHA,
    headRef: "cursor/fix",
    authorLogin: "Okpadokx",
    timeoutMs: 50,
    intervalMs: 1,
    list: async () => {
      calls += 1;
      return calls === 1 ? [] : [review("chatgpt-codex-connector[bot]", "APPROVED")];
    },
  });
  assert.equal(result.ok, true);
  assert.ok(calls >= 2);
});
