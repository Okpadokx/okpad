import assert from "node:assert/strict";
import test from "node:test";
import { buildReviewBody } from "../post-evidence-review.mjs";
import { hasEvidence } from "../independent-review.mjs";

test("a passing evidence review is a comment with an Evidence block", () => {
  const built = buildReviewBody({
    sha: "a".repeat(40),
    intent: "gate production",
    evidence: "contracts: 12 passed",
    screenshot: "launch-connect.png",
    blocking: [],
  });
  assert.equal(built.event, "COMMENT");
  assert.equal(built.verdict, "pass");
  assert.equal(hasEvidence(built.body), true);
  assert.match(built.body, /Blocking issues: none/);
});

test("a failed check requests changes and still includes evidence", () => {
  const built = buildReviewBody({
    sha: "b".repeat(40),
    intent: "gate production",
    evidence: "fork-launch failed",
    screenshot: "",
    blocking: ["fork-launch failed"],
  });
  assert.equal(built.event, "REQUEST_CHANGES");
  assert.equal(built.verdict, "fail");
  assert.equal(hasEvidence(built.body), true);
});
