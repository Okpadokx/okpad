/** While the site's current suite is V1.5, nothing legacy is read or listed. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { FakeChain } from "./helpers/fakeChain.ts";

process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS = "0xcf454931d8f6bf6cc13dbfff85ff1fc320319529";
process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS = "0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a";
register("../../scripts/ts-ext-loader.mjs", import.meta.url);

const suites = await import("../suites.ts");
const rpc = await import("../rpc.ts");

const CREATOR = "0x00000000000000000000000000000000000000c1" as const;
const chain = new FakeChain([
  {
    factory: suites.V1_5_SUITE.factory,
    feeRouter: suites.V1_5_SUITE.feeRouter,
    tokens: [{ address: "0x0000000000000000000000000000000000000501", pool: "0x0000000000000000000000000000000000000502", creator: CREATOR, symbol: "OLD", createdAt: 100n }],
    creatorFees: 3n,
    quoteFees: {},
  },
]);
globalThis.fetch = chain.fetch as typeof fetch;

test("V1.5 as the current suite leaves no legacy suite, whatever the address case", () => {
  assert.equal(suites.LEGACY_SUITES.length, 0);
  assert.equal(suites.ALL_SUITES.length, 1);
  assert.equal(suites.findSuite(suites.V1_5_SUITE.factory)?.legacy, false);
});

test("token list costs the same RPC calls as before and tags the launch factory", async () => {
  chain.reset();
  const state = await rpc.readLaunchpadState("mainnet");
  assert.deepEqual(state.tokens.map((token) => token.symbol), ["OLD"]);
  assert.equal(state.tokens[0].factory?.toLowerCase(), suites.V1_5_SUITE.factory.toLowerCase());
  assert.equal("incompleteSuites" in state, false);
  // header, tokenAt, getTokenInfo and market multicalls
  assert.equal(chain.requests.length, 4);
});

test("creator fee reads use one call to one router", async () => {
  chain.reset();
  const fees = await rpc.readCreatorFees("mainnet", CREATOR);
  assert.equal(fees.total, 3n);
  assert.equal(chain.requests.length, 1);
});
