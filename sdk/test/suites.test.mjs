import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  V1_5_SUITE,
  XLAYER_MAINNET_ADDRESSES,
  allSuites,
  currentSuite,
  earliestSuiteDeployBlock,
  encodeBuyWithOkbCall,
  encodeClaimCreatorFeesCall,
  encodeCollectFeesCall,
  encodeLaunchQuotedCall,
  encodeSellForQuoteCall,
  findTokenSuite,
  getDividendPoolForToken,
  getTokenCreator,
  legacySuites,
  suiteForToken,
} from "../dist/index.js";

const manifest = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../deployments/xlayer-196.json"), "utf8"),
);
// Before the V1.6 switch the manifest itself is the V1.5 record; after it, previousV1_5 holds it.
const v15Record = String(manifest.version).startsWith("1.5") ? manifest : manifest.previousV1_5;
const switched = manifest.previousV1_5 !== undefined && !String(manifest.version).startsWith("1.5");
const lc = (a) => String(a).toLowerCase();

const V15_TOKEN = "0x00000000000000000000000000000000000015a1";
const NEW_TOKEN = "0x00000000000000000000000000000000000016b2";
const OTHER = "0x000000000000000000000000000000000000dead";
const V15_POOL = "0x00000000000000000000000000000000000015f0";
const NEW_POOL = "0x00000000000000000000000000000000000016f0";
const CREATOR = "0x000000000000000000000000000000000000c0de";

/** Fake chain: which factory launched which token, and pools per dividend factory. */
function fakeClient({ failOn } = {}) {
  const calls = [];
  const current = currentSuite();
  const launchedBy = new Map([[lc(V1_5_SUITE.factory), new Set([lc(V15_TOKEN)])]]);
  if (switched) launchedBy.set(lc(current.factory), new Set([lc(NEW_TOKEN)]));
  else launchedBy.get(lc(V1_5_SUITE.factory)).add(lc(NEW_TOKEN));
  const pools = new Map([[lc(V1_5_SUITE.dividendFactory), new Map([[lc(V15_TOKEN), V15_POOL]])]]);
  if (!pools.has(lc(current.dividendFactory))) pools.set(lc(current.dividendFactory), new Map());
  pools.get(lc(current.dividendFactory)).set(lc(NEW_TOKEN), NEW_POOL);
  return {
    calls,
    async readContract({ address, functionName, args }) {
      calls.push({ address: lc(address), functionName, args });
      if (failOn && lc(address) === lc(failOn)) throw new Error("rpc down");
      if (functionName === "isLaunchToken") return launchedBy.get(lc(address))?.has(lc(args[0])) ?? false;
      if (functionName === "creatorOf") return launchedBy.get(lc(address))?.has(lc(args[0])) ? CREATOR : "0x0000000000000000000000000000000000000000";
      if (functionName === "poolOf") return pools.get(lc(address))?.get(lc(args[0])) ?? "0x0000000000000000000000000000000000000000";
      if (functionName === "predictPool") return pools.get(lc(address))?.get(lc(args[0])) ?? "0x0000000000000000000000000000000000000001";
      throw new Error("unexpected " + functionName);
    },
  };
}

test("V1.5 suite record matches the deployment manifest", () => {
  assert.ok(v15Record, "manifest has a V1.5 record");
  assert.equal(lc(V1_5_SUITE.factory), lc(v15Record.contracts.DirectLaunchFactory));
  assert.equal(lc(V1_5_SUITE.feeRouter), lc(v15Record.contracts.FeeRouter));
  assert.equal(lc(V1_5_SUITE.lpLocker), lc(v15Record.contracts.LpLocker));
  assert.equal(lc(V1_5_SUITE.taxRouter), lc(v15Record.contracts.TaxRouter));
  assert.equal(lc(V1_5_SUITE.dividendFactory), lc(v15Record.contracts.HolderDividendFactory));
  assert.equal(V1_5_SUITE.deployBlock, BigInt(v15Record.deploymentBlock));
});

test("current suite follows addresses.ts, and the V1.5 suite is listed only once it is no longer current", () => {
  assert.equal(lc(currentSuite().factory), lc(manifest.contracts.DirectLaunchFactory));
  assert.equal(lc(currentSuite().dividendFactory), lc(manifest.contracts.HolderDividendFactory));
  if (switched) {
    assert.equal(legacySuites().length, 1);
    assert.equal(allSuites().length, 2);
    assert.notEqual(lc(currentSuite().factory), lc(V1_5_SUITE.factory));
  } else {
    assert.equal(legacySuites().length, 0);
    assert.equal(allSuites().length, 1);
  }
  assert.equal(earliestSuiteDeployBlock(), BigInt(v15Record.deploymentBlock));
});

test("a token launched on V1.5 resolves to the V1.5 suite", async () => {
  const client = fakeClient();
  const suite = await findTokenSuite(V15_TOKEN, client);
  assert.ok(suite);
  assert.equal(lc(suite.factory), lc(V1_5_SUITE.factory));
  assert.equal(lc(suite.feeRouter), lc(V1_5_SUITE.feeRouter));
  assert.equal(lc(suite.lpLocker), lc(V1_5_SUITE.lpLocker));
  assert.equal(lc(suite.taxRouter), lc(V1_5_SUITE.taxRouter));
  assert.equal(lc(suite.dividendFactory), lc(V1_5_SUITE.dividendFactory));
});

test("a token launched on the current suite resolves to the current suite", async () => {
  const suite = await findTokenSuite(NEW_TOKEN, fakeClient());
  assert.ok(suite);
  assert.equal(lc(suite.factory), lc(currentSuite().factory));
});

test("an unknown token is not an OKPad token, and suiteForToken falls back to current", async () => {
  assert.equal(await findTokenSuite(OTHER, fakeClient()), null);
  assert.equal(lc((await suiteForToken(OTHER, fakeClient())).factory), lc(currentSuite().factory));
});

test("an RPC failure is thrown, not reported as an unknown token", async () => {
  await assert.rejects(findTokenSuite(V15_TOKEN, fakeClient({ failOn: V1_5_SUITE.factory })), /rpc down/);
});

test("dividend pool lookup for a V1.5 token reads the V1.5 dividend factory", async () => {
  const client = fakeClient();
  const lookup = await getDividendPoolForToken(V15_TOKEN, { client });
  assert.equal(lc(lookup.factory), lc(V1_5_SUITE.dividendFactory));
  assert.equal(lc(lookup.pool), lc(V15_POOL));
  assert.equal(lookup.deployed, true);
});

test("dividend pool lookup honours an explicit factory override", async () => {
  const client = fakeClient();
  const lookup = await getDividendPoolForToken(V15_TOKEN, { client, factoryAddress: currentSuite().dividendFactory });
  assert.equal(lc(lookup.factory), lc(currentSuite().dividendFactory));
  assert.equal(client.calls.some((c) => c.functionName === "isLaunchToken"), false);
});

test("creator lookup for a V1.5 token reads the V1.5 factory", async () => {
  const creator = await getTokenCreator(V15_TOKEN, fakeClient());
  assert.equal(lc(creator), lc(CREATOR));
});

test("fee, claim and trade calls for a V1.5 token target the V1.5 contracts; defaults stay current", () => {
  assert.equal(lc(encodeCollectFeesCall(V15_TOKEN, V1_5_SUITE).to), lc(V1_5_SUITE.lpLocker));
  assert.equal(lc(encodeClaimCreatorFeesCall(V1_5_SUITE).to), lc(V1_5_SUITE.feeRouter));
  assert.equal(lc(encodeBuyWithOkbCall(V15_TOKEN, 1n, 0n, V1_5_SUITE).to), lc(V1_5_SUITE.taxRouter));
  assert.equal(lc(encodeSellForQuoteCall(V15_TOKEN, 1n, 0n, V1_5_SUITE).to), lc(V1_5_SUITE.taxRouter));
  assert.equal(lc(encodeCollectFeesCall(V15_TOKEN).to), lc(XLAYER_MAINNET_ADDRESSES.LpLocker));
  assert.equal(lc(encodeClaimCreatorFeesCall().to), lc(XLAYER_MAINNET_ADDRESSES.FeeRouter));
});

test("new launches always go to the current factory", () => {
  const call = encodeLaunchQuotedCall({
    name: "Suite",
    symbol: "STE",
    metadataURI: "",
    preset: 1,
    salt: "0x" + "11".repeat(32),
  });
  assert.equal(lc(call.to), lc(currentSuite().factory));
});
