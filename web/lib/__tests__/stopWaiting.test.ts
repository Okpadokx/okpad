/** "Stop waiting" on the trade panel, run on the real hook with a stand-in wallet and chain. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { render } from "./helpers/reactStub.ts";

const mocks = {
  "@/components/WalletSession": ["useWalletSession"],
  "@/components/useSiteControl": ["useSiteControl"],
  "@/lib/rpc": ["getPublicClient"],
  "@/lib/wallet": ["ensureSelectedChain", "hasInjectedWallet", "readChainId"],
};
register("../../scripts/react-test-loader.mjs", { parentURL: import.meta.url, data: { mocks: { ...mocks, "@/lib/trade": ["computePriceImpactBps", "executeTrade", "quoteTrade", "readHopSpotQuotePerOkb", "readPoolSpotPrice", "computeMinAmountOut", "parseSlippageBps", "MAX_SLIPPAGE_PCT", "MIN_SLIPPAGE_PCT"] } } });

type Step = { stage: string; message: string; txHash?: string };
let onStep!: (step: Step) => void;
let finish!: (error: Error) => void;
const session = { account: "0xA", provider: {}, walletClient: {}, authMode: "privy", detected: [], refreshBalance: async () => undefined, openLogin() {} };
Object.assign(globalThis, {
  document: { visibilityState: "visible" },
  __mocks: {
    "@/components/WalletSession": { useWalletSession: () => session },
    "@/components/useSiteControl": { useSiteControl: () => ({}) },
    "@/lib/rpc": { getPublicClient: () => ({ readContract: async () => 10n ** 24n, getBalance: async () => 10n ** 18n }) },
    "@/lib/wallet": { readChainId: async () => 196 },
    "@/lib/trade": {
      computePriceImpactBps: () => null,
      parseSlippageBps: () => 100,
      computeMinAmountOut: () => 1n,
      quoteTrade: async () => 100n,
      readPoolSpotPrice: async () => null,
      readHopSpotQuotePerOkb: async () => null,
      executeTrade: (opts: { onStep: (step: Step) => void }) => new Promise((_, reject) => ([onStep, finish] = [opts.onStep, reject])),
    },
  },
});
const { useTrade } = await import("../../components/token/useTrade.ts" as string);
const settle = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
const token = { address: "0x01", pool: "0x02", quote: "0xe538905cf8410324e03A5A23C1c177a474D59b2b", quoteSymbol: "OKB", quoteDecimals: 18, extraTaxBps: 0, symbol: "CAT", factory: undefined };

test("a trade someone stopped waiting for does not open the wallet later", async (t) => {
  const view = render(() => useTrade({ token, chainKey: "mainnet", side: "buy" }), {});
  t.after(view.unmount);
  await settle(300);
  type Trade = { submit: () => Promise<void>; stopWaiting: () => void; stage: string | null; feedback: { message: string } | null };
  void (view.tree as Trade).submit();
  await settle();
  onStep({ stage: "approving", message: "Approval sent.", txHash: "0x1" });
  await settle();
  assert.equal((view.tree as Trade).stage, "approving");
  (view.tree as Trade).stopWaiting();
  await settle();
  // lib/trade.ts reports each step before it asks the wallet, so an error here is what keeps the wallet closed.
  assert.throws(() => onStep({ stage: "sign", message: "Confirm the buy in your wallet." }));
  finish(new Error("stopped"));
  await settle();
  assert.match((view.tree as Trade).feedback!.message, /^Stopped waiting/);
  // Once it is out there is nothing left to stop.
  assert.doesNotThrow(() => onStep({ stage: "sent", message: "Sent.", txHash: "0x2" }));
});
