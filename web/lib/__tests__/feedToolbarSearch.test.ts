/** At 768px the home and explore search field must keep the full placeholder. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const src = readFileSync(new URL("../../components/home/FeedToolbar.tsx", import.meta.url), "utf8");

test("the explore search field stays wide enough for its placeholder at tablet width", () => {
  assert.match(src, /placeholder="Name, ticker or address"/);
  const search = src.slice(src.indexOf("function SearchBox"), src.indexOf("function ViewToggle"));
  // 15rem is 240px: 155px of placeholder text plus the field padding and the slash hint.
  assert.match(search, /min-w-\[15rem\]/);
  assert.match(search, /shrink-0/);
  assert.doesNotMatch(search, /className="relative w-full min-w-0 /);
});

test("the tablet filter row wraps instead of squeezing the search field", () => {
  const toolbar = src.slice(src.indexOf("export function FeedToolbar"), src.indexOf("function SearchBox"));
  const filterRow = toolbar.match(/className="order-1 [^"]+"/)?.[0] ?? "";
  assert.match(filterRow, /flex-wrap/);
  assert.doesNotMatch(filterRow, /md:flex-nowrap/);
});
