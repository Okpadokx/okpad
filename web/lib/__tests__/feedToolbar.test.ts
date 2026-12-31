/** The explore sort row keeps each label on one line when the toolbar is tight. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const toolbar = readFileSync(new URL("../../components/home/FeedToolbar.tsx", import.meta.url), "utf8");

test("explore sort labels stay on one line", () => {
  assert.match(toolbar, /\{ id: "mcap", label: "Market cap" \}/);
  const sorts = toolbar.slice(toolbar.indexOf('aria-label="Sort tokens by"'), toolbar.indexOf("ViewToggle"));
  const button = sorts.slice(sorts.indexOf("<button"), sorts.indexOf("</button>"));
  assert.match(button, /whitespace-nowrap/);
  assert.match(button, /shrink-0/);
});
