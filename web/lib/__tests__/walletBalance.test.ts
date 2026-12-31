/** The OKB balance in the header and on the launch form. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { render } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", { parentURL: import.meta.url, data: { mocks: { "@/lib/rpc": ["readOkbBalance"] } } });
const store = new Map<string, string>();
const local = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
Object.assign(globalThis, { window: Object.assign(new EventTarget(), { localStorage: local }) });
const { default: InjectedWalletSession } = await import("../../components/InjectedWalletSession.tsx" as string);

const A = "0x00000000000000000000000000000000000000A1";
const B = "0x00000000000000000000000000000000000000b2";
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test("a failed read keeps the balance, and a late answer for another account is ignored", async (t) => {
  const reads: { account: string; answer: (v: bigint) => void; fail: () => void }[] = [];
  (globalThis as Record<string, unknown>).__mocks = {
    "@/lib/rpc": { readOkbBalance: (_: string, account: string) => new Promise((answer, reject) => reads.push({ account, answer, fail: () => reject(new Error("down")) })) },
  };
  type Session = { balance: bigint; account: string | null; connect: (p: unknown) => Promise<void>; refreshBalance: () => Promise<void> };
  let session!: Session;
  const view = render(InjectedWalletSession, { onSession: (s: Session) => void (session = s), loginWanted: false, onLoginOpened() {} });
  t.after(view.unmount);
  const handlers: Record<string, (v: unknown) => void> = {};
  await session.connect({
    request: async ({ method }: { method: string }) => (method === "eth_chainId" ? "0xc4" : [A]),
    on: (name: string, fn: (v: unknown) => void) => void (handlers[name] = fn),
  });
  await settle();
  reads.at(-1)!.answer(5n);
  await settle();
  assert.equal(session.balance, 5n);

  void session.refreshBalance();
  reads.at(-1)!.fail();
  await settle();
  assert.equal(session.balance, 5n, "one failed read showed an empty wallet");

  void session.refreshBalance();
  const lateForA = reads.at(-1)!;
  handlers.accountsChanged!([B]);
  await settle();
  assert.equal(session.balance, 0n);
  reads.at(-1)!.answer(7n);
  await settle();
  lateForA.answer(999n);
  await settle();
  assert.equal(session.account, B);
  assert.equal(session.balance, 7n);

});
