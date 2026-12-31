/** A token whose only holder is the pool must show 0 holders, not Unknown. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { computeTopHolders, shownHolderCount } from "../marketDataParsers.ts";
import { elements } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", {
  parentURL: import.meta.url,
  data: { mocks: {} },
});

const POOL = "0xC45AAe3FdB861e6a97789fCC954eA9784EAFfa6c" as const;
const CREATOR = "0xf9cA8656F11E9f867363fd42A737C6837244bA1A" as const;
const LOCKER = "0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060" as const;
const SUPPLY = 1_000_000_000n * 10n ** 18n;

test("a pool-only token has holder count 0 and still lists the pool", () => {
  const result = computeTopHolders(
    [{ address: POOL, balance: SUPPLY }],
    SUPPLY,
    { pool: POOL, creator: CREATOR, lpLocker: LOCKER },
  );
  assert.equal(result.holderCount, 0);
  assert.equal(result.holders.length, 1);
  assert.equal(result.holders[0].label, "Pool");
  assert.equal(result.holders[0].pct, 100);
});

test("Holders shows 0 when the pool is the only holder, and Unknown only when nothing was found", () => {
  const poolOnly = {
    holderCount: 0,
    holderCountComplete: true,
    holders: [{ address: POOL, balance: SUPPLY.toString(), pct: 100, label: "Pool" }],
  };
  assert.equal(shownHolderCount(poolOnly), 0);
  assert.equal(shownHolderCount({ ...poolOnly, holderCountComplete: false }), 0);
  assert.equal(shownHolderCount({ holderCount: 0, holderCountComplete: false, holders: [] }), null);
  assert.equal(shownHolderCount(null), null);
  assert.equal(shownHolderCount({ holderCount: 3, holderCountComplete: false, holders: [{}, {}, {}] }), 3);
});

test("the token page and market scan keep a finished zero holder count", () => {
  const view = readFileSync(new URL("../../components/TokenView.tsx", import.meta.url), "utf8");
  const market = readFileSync(new URL("../marketData.ts", import.meta.url), "utf8");
  assert.match(view, /holderCount=\{shownHolderCount\(market\)\}/);
  assert.doesNotMatch(view, /market\.holderCount > 0 \? market\.holderCount : null/);
  assert.match(market, /holderCountComplete: complete/);
  assert.doesNotMatch(market, /holderCountComplete: complete && summary\.holderCount > 0/);
});

test("the Holders figure prints 0 instead of Unknown", async () => {
  const { TokenFigures } = (await import("../../components/token/TokenFigures.tsx")) as {
    TokenFigures: (p: object) => unknown;
  };
  const tree = TokenFigures({
    volume24hUsd: 0,
    txns24h: { buys: 0, sells: 0 },
    holderCount: 0,
    holderCountComplete: true,
    top10Pct: "0.00",
    paysHolders: false,
    pool: null,
  });
  const holders = elements(tree).find((node) => node.props.term === "Holders");
  assert.ok(holders);
  assert.equal(holders.props.value, "0");
});
