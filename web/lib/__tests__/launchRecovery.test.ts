import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { render, text } from "./helpers/reactStub.ts";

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
const address = "0x1111111111111111111111111111111111111111";
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

test("a failed wallet search leaves the public snapshot available", async (t) => {
  const { fetchWalletSnapshot } = await import("../snapshotClient.ts");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (url: string) => {
    if (String(url).startsWith("/api/search")) throw new Error("offline");
    return Response.json({
      deployed: true, launchFee: "0", blockNumber: null, chainId: 196, feeRouter: null,
      tokens: [], quoteUsdPrices: {}, tokenCount: 5,
    });
  }) as typeof fetch;
  const snapshot = await fetchWalletSnapshot("mainnet", address);
  assert.equal(snapshot.deployed, true);
  assert.equal(snapshot.tokenCount, 5);
  assert.deepEqual(snapshot.tokens, []);
});

test("a partial chain list does not say that a token is missing", async () => {
  let catchingUp = true;
  setMocks("@/lib/rpc", {
    readLaunchpadState: async () => ({ tokens: [], deployed: true, catchingUp }),
  });
  setMocks("@/lib/prices", { attachUsdPrices: async (_chain: unknown, rows: unknown) => rows });
  const { readTokenFromChain } = await import("../../components/token/chainFallback.ts");
  await assert.rejects(readTokenFromChain("mainnet", address), /incomplete/);
  catchingUp = false;
  assert.equal((await readTokenFromChain("mainnet", address)).found, null);
});

test("creator holdings are not read when the token lookup fails or is unsure", async () => {
  let holdingsReads = 0;
  setMocks("@/lib/rpc", { getPublicClient: () => ({}) });
  setMocks("@/lib/creatorHoldings", { getCreatorHoldings: async () => { holdingsReads++; return {}; } });
  let fail = true;
  setMocks("@/lib/snapshotCache", {
    findToken: async () => {
      if (fail) throw new Error("offline");
      return { snapshot: { token: null }, check: "unsure" };
    },
  });
  const { GET } = await import("../../app/api/token/[address]/creator/route.ts");
  const { NextRequest } = await import("next/server.js");
  const request = new NextRequest("https://okpad.family/api/token/" + address + "/creator");
  const context = { params: Promise.resolve({ address }) };
  assert.equal((await GET(request, context)).status, 503);
  fail = false;
  assert.equal((await GET(request, context)).status, 503);
  assert.equal(holdingsReads, 0);
});

test("comments from a previous token cannot replace the current token", async (t) => {
  setMocks("@/components/WalletSession", { useWalletSession: () => ({ account: null, openLogin() {} }) });
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const pending: { resolve: (value: Response) => void; signal: AbortSignal }[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => new Promise<Response>((resolve) => {
    pending.push({ resolve, signal: init.signal! });
  })) as typeof fetch;
  const { TokenComments } = await import("../../components/TokenComments.tsx");
  const view = render(TokenComments, { tokenAddress: address });
  t.after(view.unmount);
  view.update({ tokenAddress: "0x2222222222222222222222222222222222222222" });
  assert.equal(pending[0]?.signal.aborted, true);
  pending[1]!.resolve(Response.json({ comments: [{ id: "new", author: address, body: "new comment", timestamp: Date.now() }] }));
  await settle();
  pending[0]!.resolve(Response.json({ comments: [{ id: "old", author: address, body: "old comment", timestamp: Date.now() }] }));
  await settle();
  assert.match(text(view.tree), /new comment/);
  assert.doesNotMatch(text(view.tree), /old comment/);
});
