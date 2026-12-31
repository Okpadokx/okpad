/** The holder dividends box on a token page, run with stand-ins for the wallet and the chain. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { elements, render, text, type Node } from "./helpers/reactStub.ts";

const mocks = {
  "@/components/WalletSession": ["useWalletSession"],
  "@/lib/dividends": ["readDividendState", "syncDividendPoolRewards"],
  "@/lib/earningsReads": ["claimWalletDividends"],
  "@/lib/wallet": ["assertSelectedChain", "walletErrorMessage"],
};
register("../../scripts/react-test-loader.mjs", { parentURL: import.meta.url, data: { mocks } });
const { HolderDividendsPanel } = await import("../../components/HolderDividendsPanel.tsx" as string);

const ZERO = "0x0000000000000000000000000000000000000000";
const token = { address: "0x0000000000000000000000000000000000000901", symbol: "PAYS", quote: ZERO, quoteSymbol: "OKB" };
const state = (pending: bigint, yourBalance = 0n) => ({ enabled: true, deployed: true, pool: ZERO, rewardAsset: ZERO, yourBalance, eligibleBalance: 0n, excluded: false, pending, totalEligibleSupply: 1n, roundsPaid: 0n, round: null, roundWeight: null, failedPayout: null, parkedStream: null });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

let account = "0xA";
let read: (account: string) => Promise<unknown>;
let paid = 0;
(globalThis as Record<string, unknown>).__mocks = {
  "@/components/WalletSession": { useWalletSession: () => ({ chainKey: "mainnet", account, walletClient: {}, provider: {}, openLogin() {} }) },
  "@/lib/dividends": { readDividendState: (_: string, __: unknown, who: string) => read(who) },
  "@/lib/earningsReads": { claimWalletDividends: async () => void (paid += 1) },
  "@/lib/wallet": { assertSelectedChain: async () => undefined },
};
const noteOf = (tree: unknown) => elements(tree).find((e) => e.props.testId === "dividends-feedback")!.props.note as { tone: string; message: string };
const button = (tree: unknown, label: string) => elements(tree).find((e: Node) => e.type === "button" && text(e) === label)!;
const stats = (tree: unknown) => Object.fromEntries(elements(tree).filter((e) => e.props.label).map((e) => [e.props.label, e.props.value]));

test("a claim that went through is not called failed when the refresh after it fails", async (t) => {
  let reads = 0;
  read = async () => {
    reads += 1;
    if (reads > 1) throw new Error("HTTP request failed.");
    return state(10n ** 18n);
  };
  const view = render(HolderDividendsPanel, { token });
  t.after(view.unmount);
  await settle();
  (button(view.tree, "Claim now").props.onClick as () => void)();
  await settle();
  assert.equal(paid, 1);
  assert.equal(noteOf(view.tree).tone, "success", noteOf(view.tree).message);

});

test("a late answer for the previous wallet does not replace the current wallet's figures", async (t) => {
  const answers: Record<string, (value: unknown) => void> = {};
  read = (who) => new Promise((resolve) => (answers[who] = resolve));
  account = "0xA";
  const view = render(HolderDividendsPanel, { token });
  t.after(view.unmount);
  account = "0xB";
  view.update({ token });
  answers["0xB"]!(state(0n, 2n * 10n ** 18n));
  await settle();
  answers["0xA"]!(state(0n, 999n * 10n ** 18n));
  await settle();
  assert.equal(stats(view.tree)["Your balance"], "2 PAYS");

});
