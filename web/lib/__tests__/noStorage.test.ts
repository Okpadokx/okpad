/** The live site has no storage connected yet. Whatever can't be kept must be refused or said out loud. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import { elements, render, text } from "./helpers/reactStub.ts";

for (const name of ["KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"]) delete process.env[name];
register("../../scripts/react-test-loader.mjs", {
  parentURL: import.meta.url,
  data: { mocks: { "@/components/WalletSession": ["useWalletSession"], "@/lib/txGuard": ["signOkpadMessage", "guarded"] } },
});
const { buildReferralCodeSignMessage } = await import("../referralCodes.ts");
const { UpstashRestCommentStore, commentsArePermanent, createInMemoryCommentStore } = await import("../comments.ts");
const { TokenComments } = await import("../../components/TokenComments.tsx" as string);
const { ReferralsPanel } = await import("../../components/ReferralsPanel.tsx" as string);
const { POST } = await import("../../app/api/referrals/codes/route.ts");

const wallet = privateKeyToAccount(("0x" + "7".repeat(64)) as `0x${string}`);
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const store = new Map<string, string>();
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), {
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
    location: { origin: "https://okpad.family", href: "https://okpad.family/referrals", search: "" },
  }),
  __mocks: {
    "@/components/WalletSession": { useWalletSession: () => ({ chainKey: "mainnet", account: wallet.address, walletClient: {}, openLogin() {} }) },
    "@/lib/txGuard": { signOkpadMessage: async (_: unknown, __: unknown, message: string) => wallet.signMessage({ message }) },
  },
});

test("a comment list says whether comments are kept for good", async (t) => {
  assert.equal(commentsArePermanent(createInMemoryCommentStore()), false);
  assert.equal(commentsArePermanent(new UpstashRestCommentStore("https://kv.test", "x")), true);
  globalThis.fetch = (async () => Response.json({ comments: [], permanent: false })) as typeof fetch;
  const view = render(TokenComments, { tokenAddress: wallet.address });
  t.after(view.unmount);
  await settle();
  assert.match(text(view.tree), /can disappear after a while/);
});

test("comments that can't be loaded are not shown as no comments", async (t) => {
  globalThis.fetch = (async () => new Response("{}", { status: 503 })) as typeof fetch;
  const view = render(TokenComments, { tokenAddress: wallet.address });
  t.after(view.unmount);
  await settle();
  assert.doesNotMatch(text(view.tree), /No comments yet/);
  assert.match(text(view.tree), /couldn't be loaded/);
});

test("a referral code that can't be stored is refused, and the page keeps the working link", async (t) => {
  const env = process.env as Record<string, string | undefined>;
  env.NODE_ENV = "production";
  t.after(() => delete env.NODE_ENV);
  const issuedAt = Date.now();
  const direct = await POST(
    new Request("https://okpad.family/api/referrals/codes", {
      method: "POST",
      body: JSON.stringify({ address: wallet.address, code: "mycode", issuedAt, signature: await wallet.signMessage({ message: buildReferralCodeSignMessage({ address: wallet.address, code: "mycode", issuedAt }) }) }),
    }) as never,
  );
  assert.equal(direct.status, 503);

  globalThis.fetch = (async (_: unknown, init?: RequestInit) => (init?.method === "POST" ? Response.json(await direct.clone().json(), { status: 503 }) : new Response("{}", { status: 404 }))) as typeof fetch;
  const view = render(ReferralsPanel, {});
  t.after(view.unmount);
  await settle();
  const click = (id: string) => (elements(view.tree).find((e) => e.props["data-testid"] === id)!.props.onClick as () => void)();
  click("change-code");
  await settle();
  const input = elements(view.tree).find((e) => e.props["data-testid"] === "custom-code-input")!;
  (input.props.onChange as (e: unknown) => void)({ target: { value: "mycode" } });
  await settle();
  const form = elements(view.tree).find((e) => e.type === "form" && elements(e).some((c) => c.props["data-testid"] === "save-code"))!;
  (form.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
  await settle();
  await settle();
  const shown = text(view.tree);
  assert.doesNotMatch(shown, /Saved\. Your referral code is now/);
  assert.match(shown, /Custom codes can't be saved yet/);
  assert.equal(text(elements(view.tree).find((e) => e.props["data-testid"] === "referral-code")), wallet.address);
});
