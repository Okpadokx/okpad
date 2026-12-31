import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("launch step title is an h2 under the page h1", () => {
  const src = read("components/launch/LaunchWizard.tsx");
  assert.match(src, /<h2 id=\{LAUNCH_HEADING_ID\}/);
  assert.doesNotMatch(src, /<h3 id=\{LAUNCH_HEADING_ID\}/);
});

test("docs resource links meet the 24px target size", () => {
  const src = read("app/docs/DocsComponents.tsx");
  assert.match(src, /inline-flex min-h-6 items-center text-mute/);
});
