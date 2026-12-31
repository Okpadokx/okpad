import assert from "node:assert/strict";
import test from "node:test";
import { compactRow, pickListed, publicList, searchText, searchTokens } from "../publicList.ts";
import type { LaunchSnapshot, SnapshotToken } from "../snapshotCodec.ts";

function row(id: number, decimals: number, balance: string): SnapshotToken {
  return {
    address: "0x" + id.toString(16).padStart(40, "0"), name: "Coin " + id, symbol: "C" + id,
    metadataURI: "", quoteDecimals: decimals, poolQuoteBalance: balance, quoteUsd: "1",
    marketCap: "0", startingMc: "1", marketCapUsd: "0", volume24hUsd: "0",
    txns24h: { buys: 0, sells: 0 },
  } as SnapshotToken;
}

test("public list ranks pool value using the full on-chain decimal count", () => {
  const low = row(1, 40, (10n ** 37n).toString());
  const high = row(2, 36, (2n * 10n ** 36n).toString());
  const rest = [3, 4, 5, 6].map((id) => row(id, 18, "0"));
  const listed = pickListed([low, high, ...rest], 5);
  assert.ok(listed.includes(high));
  assert.ok(!listed.includes(low));
});

test("public list helpers handle empty searches and compact long metadata", () => {
  const token = row(1, 18, "0");
  assert.equal(searchText("  ＣＯＩＮ  "), "coin");
  assert.deepEqual(searchTokens([], "coin"), []);
  assert.deepEqual(searchTokens([token], "c"), []);
  assert.equal(searchTokens([token], "Coin 1")[0]?.address, token.address);
  const long = { ...token, metadataURI: JSON.stringify({ description: "x".repeat(800), symbol: "C1" }) };
  assert.equal(JSON.parse(compactRow(long).metadataURI).description.length, 140);
  const snapshot = { tokens: [] } as unknown as LaunchSnapshot;
  assert.equal(publicList(snapshot, 5), snapshot);
});
