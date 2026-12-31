/** Quick buy on the coin list, run on the real trade hook with a stand-in wallet and chain. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { elements, render, text } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", {
  parentURL: import.meta.url,
  data: {
    mocks: {
      "@/components/WalletSession": ["useWalletSession"],
      "@/components/useSiteControl": ["useSiteControl"],
      "@/components/ToastProvider": ["useToast"],
      "@/components/CopycatWarning": ["isPossibleCopycat"],
      "@/lib/rpc": ["getPublicClient"],
      "@/lib/wallet": ["ensureSelectedChain", "hasInjectedWallet", "readChainId"],
      "@/lib/trade": ["computePriceImpactBps", "executeTrade", "quoteTrade", "readHopSpotQuotePerOkb", "readPoolSpotPrice", "computeMinAmountOut", "parseSlippageBps", "MAX_SLIPPAGE_PCT", "MIN_SLIPPAGE_PCT"],
    },
  },
});

const store = new Map<string, string>();
const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
let logins = 0;
let toasts: string[] = [];
let sent: Record<string, unknown>[] = [];
let quotes = 0;
let copycat: () => Promise<boolean>;
let impact: number | null;
let control: object;
let wokb: bigint;
let account: string | null;
let holdTrade: Promise<never> | null;
function reset() {
  store.clear();
  [logins, quotes, toasts, sent] = [0, 0, [], []];
  copycat = async () => false;
  impact = 120;
  control = {};
  wokb = 10n ** 18n;
  account = "0xA";
  holdTrade = null;
}
reset();
Object.assign(globalThis, {
  window: { localStorage },
  document: { visibilityState: "visible", activeElement: null },
  __mocks: {
    "@/components/WalletSession": { useWalletSession: () => ({ account, provider: {}, walletClient: {}, authMode: "privy", detected: [], refreshBalance: async () => undefined, openLogin: () => void (logins += 1) }) },
    "@/components/useSiteControl": { useSiteControl: () => control },
    "@/components/ToastProvider": { useToast: () => ({ toast: (m: string) => void toasts.push(m) }) },
    "@/components/CopycatWarning": { isPossibleCopycat: () => copycat() },
    "@/lib/rpc": { getPublicClient: () => ({ readContract: async () => 0n, getBalance: async () => wokb }) },
    "@/lib/wallet": { readChainId: async () => 196 },
    "@/lib/trade": {
      computePriceImpactBps: () => impact,
      parseSlippageBps: (s: string) => Number(s) * 100,
      computeMinAmountOut: (out: bigint, bps: number) => (out * BigInt(10_000 - bps)) / 10_000n,
      quoteTrade: async () => ((quotes += 1), 1000n),
      readPoolSpotPrice: async () => null,
      readHopSpotQuotePerOkb: async () => null,
      executeTrade: async (opts: Record<string, unknown>) => (sent.push(opts), holdTrade ?? { hash: "0x1", receipt: { logs: [], transactionHash: "0x1" } }),
    },
  },
});
const { QUICK_BUY_OFF, needsTradeForm, quickBuyAmount, quickBuyNext, readQuickBuy, saveQuickBuy } = await import("../quickBuy.ts");
const { useQuickBuy } = await import("../../components/home/useQuickBuy.ts" as string);
const { QuickBuyRun } = await import("../../components/home/QuickBuyRun.tsx" as string);
const { QuickBuyButton } = await import("../../components/home/QuickBuyButton.tsx" as string);

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const settle = (ms = 330) => new Promise((resolve) => setTimeout(resolve, ms));
const token = { address: "0x01", pool: "0x02", quote: "0xe538905cf8410324e03A5A23C1c177a474D59b2b", quoteSymbol: "OKB", quoteDecimals: 18, extraTaxBps: 0, symbol: "CAT", name: "Cat", factory: undefined };

async function run(t: { after: (f: () => void) => void }, wait = 330) {
  const calls: string[] = [];
  const props = {
    request: { id: 1, token, okb: "0.5", slippage: "2" }, chainKey: "mainnet",
    onForm: (warned: boolean) => calls.push(warned ? "coin page" : "form"), onBusy: (busy: boolean) => calls.push(busy ? "busy" : "free"), onDone: () => calls.push("done"), onClose: () => calls.push("closed"),
  };
  const view = render(QuickBuyRun, props);
  t.after(view.unmount);
  await settle(wait);
  return { calls, view };
}

test("quick buy is off until someone turns it on, and the choice is kept", () => {
  reset();
  assert.equal(readQuickBuy().on, false);
  saveQuickBuy({ on: true, okb: "0.25", slippage: "2" });
  assert.deepEqual(readQuickBuy(), { on: true, okb: "0.25", slippage: "2" });
  for (const bad of ["{", "null", '{"on":"yes","okb":"-1","slippage":"49"}', '{"okb":5}']) {
    store.set("okpad.quick-buy.v1", bad);
    assert.deepEqual(readQuickBuy(), QUICK_BUY_OFF, bad);
  }
});

test("a custom amount is read the way the trade form reads it", () => {
  assert.equal(quickBuyAmount("0,25"), "0.25");
  assert.equal(quickBuyAmount(".5"), "0.5");
  for (const bad of ["", "0", "-1", "abc", "1,000", "1e3"]) assert.equal(quickBuyAmount(bad), null, bad);
});

test("a normal coin is bought through executeTrade with a fresh price and the saved slippage", async (t) => {
  reset();
  const { calls, view } = await run(t);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.side, "buy");
  assert.equal(sent[0]!.amountIn, 5n * 10n ** 17n);
  assert.equal(sent[0]!.slippageBps, 200);
  assert.equal(sent[0]!.minOut, 980n);
  assert.ok(quotes >= 2, "the price is read again right before the trade");
  assert.ok(calls.includes("done"));
  assert.equal(calls.at(-1), "free");
  view.update({ request: { id: 1, token, okb: "0.5", slippage: "2" }, chainKey: "mainnet", onForm() {}, onBusy() {}, onDone() {}, onClose() {} } as never);
  await settle();
  assert.equal(sent.length, 1, "it never buys twice");
});

test("warnings, a high price impact and an unknown price open the form instead of buying", async (t) => {
  const cases: [string, () => void, string][] = [
    ["copycat", () => (copycat = async () => true), "coin page"],
    ["check failed", () => (copycat = async () => { throw new Error("down"); }), "coin page"],
    ["impact", () => (impact = 501), "form"],
  ];
  for (const [name, change, where] of cases) {
    reset();
    change();
    const { calls } = await run(t);
    assert.equal(sent.length, 0, name);
    assert.equal(calls.at(-1), where, name);
  }
  assert.equal(quickBuyNext({ copycat: false, quoteOut: 1n, quoteFailed: false, priceImpactBps: null, late: false }), "wait");
  assert.equal(quickBuyNext({ copycat: false, quoteOut: 1n, quoteFailed: false, priceImpactBps: null, late: true }), "form");
  assert.equal(quickBuyNext({ copycat: null, quoteOut: 1n, quoteFailed: false, priceImpactBps: 1, late: false }), "wait");
});

test("a pause and an empty wallet stop a quick buy like any other", async (t) => {
  for (const [change, message] of [[() => (control = { pauseBuy: true }), /paused/], [() => (wokb = 0n), /no OKB/]] as const) {
    reset();
    change();
    const { view } = await run(t);
    assert.equal(sent.length, 0);
    const feedback = elements(view.tree).find((node) => node.props.feedback)!.props.feedback as { message: string };
    assert.match(feedback.message, message);
  }
});

test("leaving or cancelling during the check keeps the wallet closed", async (t) => {
  reset();
  holdTrade = new Promise<never>(() => undefined);
  const { view } = await run(t);
  const step = sent[0]!.onStep as (s: object) => void;
  view.unmount();
  assert.throws(() => step({ stage: "sign", message: "Confirm the buy in your wallet." }));
  reset();
  const early = await run(t, 20);
  early.view.unmount();
  await settle();
  assert.equal(sent.length, 0);
});

test("without a wallet the button asks to connect, and nothing is bought after that by itself", (t) => {
  reset();
  account = null;
  const forms: unknown[] = [];
  const view = render(() => useQuickBuy((row: unknown) => forms.push(row)), {});
  t.after(view.unmount);
  type Quick = { buy: (row: object) => void; request: unknown };
  (view.tree as Quick).buy(token);
  assert.equal(logins, 1);
  assert.equal(toasts.length, 1);
  account = "0xA";
  view.update({});
  assert.equal((view.tree as Quick).request, null);
  assert.equal(forms.length, 0);
});

test("a coin with a tax, a name warning or an unconfirmed trade goes to the form", (t) => {
  reset();
  const forms: unknown[] = [];
  const view = render(() => useQuickBuy((row: unknown) => forms.push(row)), {});
  t.after(view.unmount);
  const quick = () => view.tree as { buy: (row: object) => void; request: unknown };
  const taxed = { ...token, extraTaxBps: 100 };
  const warned = { ...token, brandWarning: { detail: "x" } };
  for (const row of [taxed, warned]) {
    assert.equal(needsTradeForm(row), true);
    assert.equal(text(render(QuickBuyButton, { token: row, action: { okb: "0.1", busy: false, onBuy() {} } }).tree), "Trade");
    quick().buy(row);
  }
  store.set("okpad.trade.pending.v1", JSON.stringify({ hash: "0x" + "1".repeat(64), account: "0xA", token: token.address, side: "buy", paid: "1 OKB", native: true, sentAt: Date.now() }));
  quick().buy(token);
  assert.equal(forms.length, 3);
  assert.equal(quick().request, null);
  assert.equal(text(render(QuickBuyButton, { token, action: { okb: "0.1", busy: false, onBuy() {} } }).tree), "Buy 0.1 OKB");
});

test("quick buy has no way to a wallet of its own, and warned coins open on their own page", () => {
  for (const file of ["components/home/QuickBuyRun.tsx", "components/home/useQuickBuy.ts", "lib/quickBuy.ts"]) {
    assert.doesNotMatch(read(file), /writeContract|sendTransaction|executeTrade\(|walletClient/, file);
  }
  const home = read("components/home/HomeView.tsx");
  assert.match(home, /warned = Boolean\(token\.brandWarning\)/);
  assert.match(home, /warned\s*\? router\.push\("\/token\/" \+ token\.address\)/);
});
