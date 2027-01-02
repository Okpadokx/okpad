/** The holder count on a token page: exact when the balances add up, never a guess. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import type { Address } from "viem";
import { FakeChain, type FakeToken } from "./helpers/fakeChain.ts";
import { elements, render } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", { parentURL: import.meta.url, data: { mocks: {} } });
const { readTokenHoldersFull } = await import("../marketData.ts");
const { DEAD_ADDRESS, shownHolderCount } = await import("../marketDataParsers.ts");
const { CURRENT_SUITE } = await import("../suites.ts");
const { TokenFigures } = await import("../../components/token/TokenFigures.tsx" as string);

const at = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as Address;
const SUPPLY = 10n ** 27n;
const trader = at(0x77);

/** A token launched long ago, so its transfer history is only read in part. */
async function holders(id: number, balances: Record<string, bigint>) {
  const token: FakeToken = { address: at(id), pool: at(id + 1), creator: at(id + 2), symbol: "CAT", createdAt: 1n, balances: Object.fromEntries(Object.entries(balances).map(([who, n]) => [who === "pool" ? at(id + 1) : who, n])) };
  const chain = new FakeChain([{ factory: CURRENT_SUITE.factory, feeRouter: CURRENT_SUITE.feeRouter, tokens: [token], creatorFees: 0n, quoteFees: {} }]);
  globalThis.fetch = chain.fetch as typeof fetch;
  const row = { address: token.address, pool: token.pool, creator: token.creator, feeRecipient: token.creator, factory: CURRENT_SUITE.factory, totalSupply: SUPPLY, createdAt: 1n };
  return readTokenHoldersFull("mainnet", row as never, [trader], [], { latestBlock: chain.blockNumber, launchBlock: chain.blockNumber - 90_000n });
}

/** A token launched recently, so the log scan can cover every block. */
async function recentHolders(id: number, balances: Record<string, bigint>, down: string[] = []) {
  const token: FakeToken = { address: at(id), pool: at(id + 1), creator: at(id + 2), symbol: "CAT", createdAt: 1n, balances: Object.fromEntries(Object.entries(balances).map(([who, n]) => [who === "pool" ? at(id + 1) : who, n])) };
  const chain = new FakeChain([{ factory: CURRENT_SUITE.factory, feeRouter: CURRENT_SUITE.feeRouter, tokens: [token], creatorFees: 0n, quoteFees: {} }]);
  for (const address of down) chain.down.add(address.toLowerCase());
  globalThis.fetch = chain.fetch as typeof fetch;
  const row = { address: token.address, pool: token.pool, creator: token.creator, feeRecipient: token.creator, factory: CURRENT_SUITE.factory, totalSupply: SUPPLY, createdAt: 1n };
  return { chain, found: await readTokenHoldersFull("mainnet", row as never, [trader], [], { latestBlock: chain.blockNumber, launchBlock: chain.blockNumber - 20n }) };
}

const shown = (holderCount: number | null, holderCountComplete: boolean) => {
  const view = render(TokenFigures, { volume24hUsd: 0, txns24h: { buys: 0, sells: 0 }, holderCount, holderCountComplete, top10Pct: "0.00", paysHolders: false, pool: null });
  return elements(view.tree).find((e) => e.props.term === "Holders")!.props;
};

test("everyone sold: the pool holds the whole supply, so there are 0 holders", async () => {
  const found = await holders(0x100, { pool: SUPPLY });
  assert.deepEqual([found.holderCount, found.holderCountComplete], [0, true]);
  assert.deepEqual([shown(0, true).value, shown(0, true).note], ["0", "Nobody holds it right now"]);
});

test("the count is exact once the balances add up to the supply", async () => {
  const found = await holders(0x200, { pool: SUPPLY - 5n, [trader]: 5n });
  assert.deepEqual([found.holderCount, found.holderCountComplete], [1, true]);
});

test("a missing part of the supply leaves the count open", async () => {
  const some = await holders(0x300, { pool: SUPPLY - 6n, [trader]: 5n });
  assert.deepEqual([some.holderCount, some.holderCountComplete], [1, false]);
  const none = await holders(0x400, { pool: SUPPLY - 6n });
  assert.deepEqual([none.holderCount, none.holderCountComplete], [0, false]);
  assert.equal(shown(null, false).value, "Unknown");
});

test("a partial scan that found the pool shows 0+, and a missing read stays Unknown", async () => {
  const none = await holders(0x500, { pool: SUPPLY - 6n });
  assert.equal(none.holderCount, 0);
  assert.equal(none.holderCountComplete, false);
  assert.ok(none.holders.length > 0);
  assert.equal(shownHolderCount(none), 0);
  assert.deepEqual([shown(shownHolderCount(none), none.holderCountComplete).value, shown(shownHolderCount(none), none.holderCountComplete).note], ["0+", "No holders found so far"]);
  const poolAndBurn = await holders(0x600, { pool: SUPPLY - 12n, [DEAD_ADDRESS.toLowerCase()]: 6n });
  assert.equal(poolAndBurn.holderCount, 0);
  assert.ok(poolAndBurn.holders.some((row) => row.label === "Burn"));
  assert.equal(shownHolderCount(poolAndBurn), 0);
  assert.equal(shown(shownHolderCount(poolAndBurn), poolAndBurn.holderCountComplete).note, "No holders found so far");
  const lockerOnly = await holders(0x700, { [CURRENT_SUITE.lpLocker.toLowerCase()]: SUPPLY - 6n });
  assert.ok(lockerOnly.holders.some((row) => row.label === "LP Locker"));
  assert.equal(lockerOnly.holderCount, 0);
  assert.equal(shownHolderCount(lockerOnly), 0);
  assert.equal(shown(shownHolderCount(lockerOnly), lockerOnly.holderCountComplete).note, "No holders found so far");
  assert.equal(shownHolderCount({ holderCount: 0, holderCountComplete: true, holders: [] }), 0);
  assert.equal(shown(0, true).value, "0");
  assert.equal(shownHolderCount({ holderCount: 0, holderCountComplete: false, holders: [] }), null);
  assert.equal(shownHolderCount(null), null);
  assert.equal(shown(null, false).value, "Unknown");
  const view = (await import("node:fs")).readFileSync(new URL("../../components/TokenView.tsx", import.meta.url), "utf8");
  assert.match(view, /holderCount=\{shownHolderCount\(market\)\}/);
});

test("a finished log scan stays incomplete when balance reads fail", async () => {
  const ok = await recentHolders(0x800, { pool: SUPPLY - 6n });
  assert.equal(ok.found.holderCount, 0);
  assert.equal(ok.found.holderCountComplete, true);
  const failed = await recentHolders(0x900, { pool: SUPPLY - 6n }, [at(0x900)]);
  assert.equal(failed.found.holderCount, 0);
  assert.equal(failed.found.holderCountComplete, false);
  assert.equal(failed.found.holders.length, 0);
  assert.equal(shownHolderCount(failed.found), null);
  assert.equal(shown(shownHolderCount(failed.found), failed.found.holderCountComplete).value, "Unknown");
});
