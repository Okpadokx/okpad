import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("in-text cobalt links stay underlined so they do not rely on color alone", () => {
  for (const file of [
    "components/TokenView.tsx",
    "components/token/TokenHero.tsx",
    "components/profile/ProfileHeader.tsx",
    "components/profile/Holdings.tsx",
    "components/AddressLink.tsx",
    "components/CreatorHoldings.tsx",
    "components/TokenComments.tsx",
  ]) {
    const src = read(file);
    assert.doesNotMatch(src, /text-cobalt hover:underline/, file);
    assert.match(src, /text-cobalt underline/, file);
  }
});
