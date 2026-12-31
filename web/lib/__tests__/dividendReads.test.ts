/** Which tokens pay their holders: a failed read must stay open, never become "no". */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import type { Address } from "viem";
import { elements, render, text } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", { parentURL: import.meta.url, data: { mocks: { "@/components/WalletSession": ["useWalletSession"] } } });
const { resolveDividendPool } = await import("../dividends.ts");
const { plainCollectError } = await import("../creatorClaims.ts");
const { CURRENT_SUITE } = await import("../suites.ts");
const { useDividendTokens } = await import("../../components/home/hooks.ts" as string);
const { EarnView } = await import("../../components/earn/EarnView.tsx" as string);
const { DividendList } = await import("../../components/earn/DividendList.tsx" as string);
const { LatestTrades } = await import("../../components/home/LatestTrades.tsx" as string);
const { CHAINS } = await import("../chains.ts");

const row = (n: number) => ({ address: ("0x" + String(n).padStart(40, "0")) as Address, feeRecipient: CURRENT_SUITE.factory, factory: CURRENT_SUITE.factory, symbol: "T" + n, quoteSymbol: "OKB", quoteDecimals: 18 });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
let requests = 0;
const down = (async () => {
  requests += 1;
  throw new TypeError("fetch failed");
}) as typeof fetch;

test("an outage does not say that a token pays nobody", async () => {
  globalThis.fetch = down;
  await assert.rejects(resolveDividendPool("mainnet", row(1)));
});

test("the 'pays holders' filter asks for 500 tokens in a few requests and stays open while X Layer is down", async (t) => {
  globalThis.fetch = down;
  requests = 0;
  const tokens = Array.from({ length: 500 }, (_, i) => row(i + 1));
  const view = render(() => useDividendTokens("mainnet", tokens, true), {});
  t.after(view.unmount);
  await settle();
  assert.ok(requests <= 20, `${requests} requests`);
  assert.equal((view.tree as { checked: boolean }).checked, false);
});

test("without any token on the site the Earn page does not check forever", async (t) => {
  globalThis.fetch = down;
  (globalThis as Record<string, unknown>).__mocks = { "@/components/WalletSession": { useWalletSession: () => ({ openLogin() {} }) } };
  const props = { account: row(9).address, chainKey: "mainnet", creatorClaim: { total: 0n, rows: [], failed: false }, tokens: [], usdPrices: {}, ready: true, deployed: true, onDone() {}, onLaunch() {} };
  const view = render(EarnView, props);
  t.after(view.unmount);
  await settle();
  const list = elements(view.tree).find((e) => e.type === DividendList)!;
  assert.notEqual(list.props.data, null);
});

test("an error after some fees were collected does not say that nothing was sent", () => {
  const cancelled = Object.assign(new Error("User rejected the request."), { code: 4001 });
  assert.match(plainCollectError(cancelled, 0, "x"), /Nothing was sent/);
  assert.equal(plainCollectError(cancelled, 2, "x"), "Fees of 2 tokens were collected. For the next one: You cancelled the request in your wallet.");
});

test("a sale is not shown as made by the Uniswap router", () => {
  const token = row(1);
  const trade = (trader: string) => ({ kind: "sell", token: token.address, trader, okb: 1n, tokens: 1n, txHash: "0x" + "1".repeat(64), blockNumber: 1n });
  const by = (trader: string) => text(render(LatestTrades, { trades: [trade(trader)], tokens: [token], explorer: "" }).tree).includes("by ");
  assert.equal(by(CHAINS.mainnet.swapRouter02!), false);
  assert.equal(by(row(5).address), true);
});
