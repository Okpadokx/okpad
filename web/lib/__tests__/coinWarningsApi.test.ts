/** The warnings route stays off unless NEXT_PUBLIC_COIN_WARNINGS is exactly on. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("../../scripts/react-test-loader.mjs", {
  parentURL: import.meta.url,
  data: {
    mocks: {
      "@/lib/coinWarningReads": ["readCoinFacts"],
      "@/lib/rpc": ["getPublicClient"],
    },
  },
});

const mocks = ((globalThis as Record<string, unknown>).__mocks = {} as Record<string, Record<string, (...args: never[]) => unknown>>);
const ADDR = "0x1111111111111111111111111111111111110c0c";
let reads = 0;

mocks["@/lib/rpc"] = { getPublicClient: () => ({}) };
mocks["@/lib/coinWarningReads"] = {
  readCoinFacts: async () => {
    reads += 1;
    return {
      address: ADDR,
      name: "River Stone",
      symbol: "RIVR",
      buyTaxBps: 600,
      sellTaxBps: 0,
      totalSupply: 1_000_000n,
      maxWallet: 1_000_000n,
      maxTx: 1_000_000n,
      creatorBalance: 10_000n,
      liquidityLocked: false,
      liquidityUnlockAt: 0,
    };
  },
};

const { GET } = (await import("../../app/api/token/[address]/warnings/route.ts")) as unknown as {
  GET: (request: unknown, context: { params: Promise<{ address: string }> }) => Promise<Response>;
};
const { NextRequest } = (await import("next/server.js")) as unknown as {
  NextRequest: new (url: string) => unknown;
};

async function call(flag: string | undefined) {
  if (flag === undefined) delete process.env.NEXT_PUBLIC_COIN_WARNINGS;
  else process.env.NEXT_PUBLIC_COIN_WARNINGS = flag;
  reads = 0;
  const request = new NextRequest("https://okpad.family/api/token/" + ADDR + "/warnings");
  return GET(request, { params: Promise.resolve({ address: ADDR }) });
}

test("the warnings route stays off unless the flag is exactly on", async () => {
  for (const flag of [undefined, "", "off", "ON", "true", "1"]) {
    const res = await call(flag);
    assert.equal(res.status, 404, String(flag));
    assert.equal(reads, 0, "flag " + String(flag) + " must not compute warnings");
    assert.equal(await res.text(), "Not found");
  }
});

test("the warnings route computes warnings only when the flag is on", async () => {
  const res = await call("on");
  assert.equal(res.status, 200);
  assert.equal(reads, 1);
  const body = (await res.json()) as { warnings: { kind: string }[]; okpadNote: string | null };
  assert.equal(body.warnings.some((warning) => warning.kind === "tax"), true);
  assert.match(body.okpadNote ?? "", /not proof/);
});
