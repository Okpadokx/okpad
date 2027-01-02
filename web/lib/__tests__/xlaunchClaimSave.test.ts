/** A valid X launch claim signature is not success unless the wallet link is saved. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";

register("../../scripts/react-test-loader.mjs", import.meta.url);

const { xlaunchClaimMessage } = await import("../xlaunchClaim.ts");
const { createMemoryXlaunchClaimStore, setXlaunchClaimStoreForTests } = await import("../xlaunchClaimStore.ts");
const { POST } = await import("../../app/api/xlaunch/claim/route.ts");

const wallet = privateKeyToAccount(("0x" + "8".repeat(64)) as `0x${string}`);

async function claimRequest() {
  const issuedAt = Date.now();
  const message = xlaunchClaimMessage("42", wallet.address, issuedAt);
  return new Request("https://okpad.family/api/xlaunch/claim", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      xUserId: "42",
      wallet: wallet.address,
      issuedAt,
      signature: await wallet.signMessage({ message }),
    }),
  });
}

test("a valid claim signature is not success when storage is missing", async (t) => {
  const env = process.env as Record<string, string | undefined>;
  const before = {
    flag: env.NEXT_PUBLIC_XLAUNCH,
    node: env.NODE_ENV,
    kvUrl: env.KV_REST_API_URL,
    kvToken: env.KV_REST_API_TOKEN,
    upUrl: env.UPSTASH_REDIS_REST_URL,
    upToken: env.UPSTASH_REDIS_REST_TOKEN,
  };
  env.NEXT_PUBLIC_XLAUNCH = "on";
  env.NODE_ENV = "production";
  delete env.KV_REST_API_URL;
  delete env.KV_REST_API_TOKEN;
  delete env.UPSTASH_REDIS_REST_URL;
  delete env.UPSTASH_REDIS_REST_TOKEN;
  setXlaunchClaimStoreForTests(undefined);
  t.after(() => {
    env.NEXT_PUBLIC_XLAUNCH = before.flag;
    env.NODE_ENV = before.node;
    if (before.kvUrl === undefined) delete env.KV_REST_API_URL;
    else env.KV_REST_API_URL = before.kvUrl;
    if (before.kvToken === undefined) delete env.KV_REST_API_TOKEN;
    else env.KV_REST_API_TOKEN = before.kvToken;
    if (before.upUrl === undefined) delete env.UPSTASH_REDIS_REST_URL;
    else env.UPSTASH_REDIS_REST_URL = before.upUrl;
    if (before.upToken === undefined) delete env.UPSTASH_REDIS_REST_TOKEN;
    else env.UPSTASH_REDIS_REST_TOKEN = before.upToken;
    setXlaunchClaimStoreForTests(undefined);
  });

  const res = await POST(await claimRequest());
  const body = (await res.json()) as { ok?: boolean; reason?: string };
  assert.equal(res.status, 503);
  assert.equal(body.ok, false);
  assert.match(body.reason || "", /No wallet was linked/);
});

test("a valid claim signature is success only after the link is saved", async (t) => {
  const env = process.env as Record<string, string | undefined>;
  const before = env.NEXT_PUBLIC_XLAUNCH;
  env.NEXT_PUBLIC_XLAUNCH = "on";
  const store = createMemoryXlaunchClaimStore();
  setXlaunchClaimStoreForTests(store);
  t.after(() => {
    env.NEXT_PUBLIC_XLAUNCH = before;
    setXlaunchClaimStoreForTests(undefined);
  });

  const res = await POST(await claimRequest());
  const body = (await res.json()) as { ok?: boolean; wallet?: string };
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  const saved = await store.get("42");
  assert.equal(saved?.wallet.toLowerCase(), wallet.address.toLowerCase());
});

test("a claim save failure is not reported as a linked wallet", async (t) => {
  const env = process.env as Record<string, string | undefined>;
  const before = env.NEXT_PUBLIC_XLAUNCH;
  env.NEXT_PUBLIC_XLAUNCH = "on";
  setXlaunchClaimStoreForTests({
    async save() {
      throw new Error("disk full");
    },
    async get() {
      return null;
    },
  });
  t.after(() => {
    env.NEXT_PUBLIC_XLAUNCH = before;
    setXlaunchClaimStoreForTests(undefined);
  });

  const res = await POST(await claimRequest());
  const body = (await res.json()) as { ok?: boolean };
  assert.equal(res.status, 503);
  assert.equal(body.ok, false);
});

test("the claim page shows a linked wallet only after the API succeeds", () => {
  const page = readFileSync(new URL("../../app/xlaunch/page.tsx", import.meta.url), "utf8");
  assert.match(page, /res\.ok && body\.ok \? "Wallet linked/);
});
