/** The leaderboard page with answers shaped like the live ones. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { elements, render, text } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", {
  parentURL: import.meta.url,
  data: { mocks: { "@/components/WalletSession": ["useWalletSession"], "@/components/home/hooks": ["useDividendTokens"], "@/lib/rpc": ["readLaunchpadState"], "@/lib/snapshotClient": ["fetchLaunchSnapshot"] } },
});
const mocks = ((globalThis as Record<string, unknown>).__mocks = {} as Record<string, Record<string, (...args: never[]) => unknown>>);
mocks["@/components/WalletSession"] = { useWalletSession: () => ({ chainKey: "mainnet" }) };
mocks["@/components/home/hooks"] = { useDividendTokens: () => ({ tokens: new Set(), checked: true }) };
const { LeaderboardView } = (await import("../../components/leaderboard/LeaderboardView.tsx" as string)) as { LeaderboardView: (props: object) => unknown };
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

const row = (n: number, over: object = {}) => ({
  address: "0x" + n.toString(16).padStart(40, "0"), name: "Token " + n, symbol: "T" + n, creator: "0x" + "c1".repeat(20), metadataURI: "", createdAt: BigInt(n),
  marketCapUsd: 1000, volume24hUsd: 50, priceChange24hPct: 1, txns24h: { buys: 3, sells: 1 }, quote: "", quoteSymbol: "OKB", ...over,
});

/** Shows the page for these tokens and returns a way to read it. */
async function open(t: { after: (fn: () => void) => void }, state: { tokens: object[]; incomplete?: boolean }) {
  mocks["@/lib/snapshotClient"] = { fetchLaunchSnapshot: async () => ({ incomplete: false, ...state }) };
  const view = render(LeaderboardView, {});
  t.after(view.unmount);
  await settle();
  await settle();
  return view;
}
const byTestId = (tree: unknown, id: string) => elements(tree).filter((node) => node.props["data-testid"] === id);

test("a ranking without one set of contracts says so", async (t) => {
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  globalThis.fetch = (async () => Response.json({ trades: [] })) as typeof fetch;
  assert.equal(byTestId((await open(t, { tokens: [row(1)] })).tree, "board-incomplete").length, 0);
  const [note] = byTestId((await open(t, { tokens: [row(1)], incomplete: true })).tree, "board-incomplete");
  assert.match(text(note), /couldn't be read just now/);
});
