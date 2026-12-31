import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("../../scripts/react-test-loader.mjs", {
  parentURL: import.meta.url,
  data: {
    mocks: {
      "@/components/WalletSession": ["useWalletSession"],
      "@/lib/rpc": ["getPublicClient", "readLaunchpadState", "readHolders", "readTradeTape", "readSwapHistory", "price18FromSwap"],
      "@/lib/prices": ["attachUsdPrices"],
      "@/lib/snapshotCache": ["findToken"],
      "@/lib/creatorHoldings": ["getCreatorHoldings"],
    },
  },
});

const mocks = ((globalThis as Record<string, unknown>).__mocks = {} as Record<string, Record<string, (...args: never[]) => unknown>>);
const setMocks = (name: string, value: object) => { mocks[name] = value as Record<string, (...args: never[]) => unknown>; };
const load = (path: string) => import(path);
const address = "0x1111111111111111111111111111111111111111";
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

import { render, text } from "./helpers/reactStub.ts";
test("comments from a previous token cannot replace the current token's comments", async (t) => {
  setMocks("@/components/WalletSession", { useWalletSession: () => ({ account: null, openLogin() {} }) });
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const pending: { resolve: (value: Response) => void; signal: AbortSignal }[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => new Promise<Response>((resolve) => {
    pending.push({ resolve, signal: init.signal! });
  })) as typeof fetch;
  const { TokenComments } = await load("../../components/TokenComments.tsx");
  const view = render(TokenComments, { tokenAddress: address });
  t.after(view.unmount);
  view.update({ tokenAddress: "0x2222222222222222222222222222222222222222" });
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve(Response.json({ comments: [{ id: "new", author: address, body: "new comment", timestamp: Date.now() }] }));
  await settle();
  pending[0].resolve(Response.json({ comments: [{ id: "old", author: address, body: "old comment", timestamp: Date.now() }] }));
  await settle();
  assert.match(text(view.tree), /new comment/);
  assert.doesNotMatch(text(view.tree), /old comment/);
});
