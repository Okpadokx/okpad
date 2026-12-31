import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const MISSING = [
  "0x44C7eD7fFDF8465c9d27F60AEC845EEd3d49d56e",
  "0x59801175a9b2248F9bf4Ba7f82E17045C4672ec8",
  "0x910cabdE3EBa7Fc1Ce64fD14bD680b9f60fA0F90",
];

test("UI quote list does not advertise factory-rejected COIN HOOD AMZN quotes", () => {
  const quotes = readFileSync(new URL("../quotes.ts", import.meta.url), "utf8");
  const docs = readFileSync(new URL("../../app/docs/page.tsx", import.meta.url), "utf8");
  for (const address of MISSING) {
    assert.equal(quotes.toLowerCase().includes(address.toLowerCase()), false, address);
    assert.equal(docs.toLowerCase().includes(address.toLowerCase()), false, address);
  }
  assert.match(quotes, /wBABAx/);
});

test("missing-quote allowlist script refuses to broadcast", () => {
  const src = readFileSync(new URL("../../../scripts/prepare-missing-quote-allowlist.mjs", import.meta.url), "utf8");
  assert.match(src, /Refusing to sign or broadcast/);
  assert.match(src, /--broadcast/);
  assert.equal(src.includes("eth_sendTransaction"), false);
  assert.equal(src.includes("eth_sendRawTransaction"), false);
});
