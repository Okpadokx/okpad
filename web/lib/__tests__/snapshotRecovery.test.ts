import assert from "node:assert/strict";
import test from "node:test";
import { register } from "node:module";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const load = (path: string) => import(path);
const address = "0x1111111111111111111111111111111111111111";

test("a failed wallet search leaves the public snapshot available", async (t) => {
  const { fetchWalletSnapshot } = await load("../snapshotClient.ts");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(url);
    if (url.startsWith("/api/search")) throw new Error("offline");
    return Response.json({ deployed: true, launchFee: "0", blockNumber: null, chainId: 196, feeRouter: null, tokens: [], quoteUsdPrices: {}, tokenCount: 5 });
  }) as typeof fetch;
  const snapshot = await fetchWalletSnapshot("mainnet", address);
  assert.equal(snapshot.deployed, true);
  assert.equal(snapshot.tokenCount, 5);
  assert.deepEqual(snapshot.tokens, []);
  assert.equal(urls.length, 2);
});
