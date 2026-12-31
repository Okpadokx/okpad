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

test("a partial chain list does not establish that a token is missing", async () => {
  let catchingUp = true;
  setMocks("@/lib/rpc", {
    readLaunchpadState: async () => ({ tokens: [], deployed: true, catchingUp }),
  });
  setMocks("@/lib/prices", { attachUsdPrices: async (_chain: unknown, rows: unknown) => rows });
  const { readTokenFromChain } = await load("../../components/token/chainFallback.ts");
  await assert.rejects(readTokenFromChain("mainnet", address), /incomplete/);
  catchingUp = false;
  assert.equal((await readTokenFromChain("mainnet", address)).found, null);
});

test("creator holdings are not read when token lookup fails or is unsure", async () => {
  let holdingsReads = 0;
  setMocks("@/lib/rpc", { getPublicClient: () => ({}) });
  setMocks("@/lib/creatorHoldings", { getCreatorHoldings: async () => { holdingsReads++; return {}; } });
  let fail = true;
  setMocks("@/lib/snapshotCache", { findToken: async () => {
    if (fail) throw new Error("offline");
    return { snapshot: { token: null }, check: "unsure" };
  } });
  const { GET } = await load("../../app/api/token/[address]/creator/route.ts");
  const { NextRequest } = await load("next/server.js");
  const request = new NextRequest("https://okpad.family/api/token/" + address + "/creator");
  const context = { params: Promise.resolve({ address }) };
  assert.equal((await GET(request, context)).status, 503);
  fail = false;
  assert.equal((await GET(request, context)).status, 503);
  assert.equal(holdingsReads, 0);
});
