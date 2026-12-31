import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

test("the referrals page is removed", () => {
  assert.equal(existsSync(new URL("../../app/referrals/page.tsx", import.meta.url)), false);
  assert.equal(existsSync(new URL("../../components/ReferralsPanel.tsx", import.meta.url)), false);
});
