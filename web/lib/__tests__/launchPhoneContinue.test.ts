/** On a phone, launch Continue must sit above the bottom tab bar without scrolling. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("phone launch Continue stays above the bottom tab bar", () => {
  const wizard = read("components/launch/LaunchWizard.tsx");
  const app = read("components/LaunchApp.tsx");

  assert.match(wizard, /data-testid="launch-next"/);
  assert.match(wizard, /data-testid="launch-actions"/);
  assert.match(
    wizard,
    /max-md:fixed[^"]*max-md:bottom-\[calc\(3\.75rem\+env\(safe-area-inset-bottom\)\)\]/,
    "Continue must be pinned above the phone tab bar",
  );
  assert.match(wizard, /max-md:z-20/);
  assert.match(wizard, /max-md:pb-24/, "the launch card must leave room to scroll fields above the pinned Continue");
  assert.match(app, /aria-label="App sections"/);
  assert.match(app, /fixed inset-x-0 bottom-0 z-30/);
});
