import test from "node:test";
import assert from "node:assert/strict";
import { parseOkb, parseQuoteUnits } from "../format.ts";

test("parseQuoteUnits parses 6, 8, and 18 decimal amounts without floating-point precision loss", () => {
  assert.equal(parseQuoteUnits("", 18), 0n);
  assert.equal(parseQuoteUnits("0", 6), 0n);
  assert.equal(parseQuoteUnits("100.25", 6), 100_250_000n);
  assert.equal(parseQuoteUnits("0.06197703", 8), 6_197_703n);
  assert.equal(parseQuoteUnits("1.234567890123456789", 18), 1_234_567_890_123_456_789n);
  assert.equal(parseQuoteUnits("1000000.000000000000000001", 18), 1_000_000_000_000_000_000_000_001n);
  assert.equal(parseQuoteUnits("1.5", 18), parseOkb("1.5"));
});

test("parseQuoteUnits rejects negative, non-numeric, excess decimal, and oversized inputs", () => {
  assert.throws(() => parseQuoteUnits("abc", 6), /valid amount/i);
  assert.throws(() => parseQuoteUnits("-1", 6), /valid amount/i);
  assert.throws(() => parseQuoteUnits("1e5", 6), /valid amount/i);
  assert.throws(() => parseQuoteUnits("1.1234567", 6), /more than 6 decimal/i);
  assert.throws(() => parseQuoteUnits("1.123456789", 8), /more than 8 decimal/i);
  assert.throws(() => parseQuoteUnits("1000000001", 6), /too large/i);
  assert.throws(() => parseQuoteUnits("1", 19), /Unsupported token decimals/i);
});
