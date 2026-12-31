import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { launchFaq } from "../launchFaq.ts";

test("the launch FAQ covers each task in English and Chinese", () => {
  assert.deepEqual(launchFaq.map((item) => item.id), ["launch", "buy", "sell", "claim", "fees", "liquidity"]);
  for (const item of launchFaq) {
    assert.ok(item.en.question && item.en.answer);
    assert.match(item.zh.question, /[\u4e00-\u9fff]/);
    assert.match(item.zh.answer, /[\u4e00-\u9fff]/);
  }
  const fees = launchFaq.find((item) => item.id === "fees")!;
  for (const text of [fees.en.answer, fees.zh.answer]) {
    for (const share of ["1%", "70%", "20%", "10%"]) assert.ok(text.includes(share));
  }
});

test("the docs layout renders the FAQ", () => {
  const layout = readFileSync(new URL("../../app/docs/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /<LaunchFaq\s*\/>/);
});
