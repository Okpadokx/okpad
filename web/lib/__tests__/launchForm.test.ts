import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbiParameters, encodeEventTopics } from "viem";
import { launchpadAbi } from "../abi.ts";
import { LAUNCHPAD_ADDRESS } from "../config.ts";
import { LAUNCH_FIELD_ORDER, validateLaunchForm } from "../formErrors.ts";
import {
  EMPTY_LAUNCH_FORM,
  LAUNCH_STEPS,
  clearLaunchDraft,
  errorsForStep,
  firstBuyShare,
  formatShare,
  launchCost,
  readLaunchDraft,
  readPendingLaunch,
  reviveLaunchForm,
  shareOnXUrl,
  stepIndex,
  stepOfField,
  toLaunchInput,
  writeLaunchDraft,
  writePendingLaunch,
  type LaunchForm,
} from "../launchForm.ts";
import { readLaunchedToken } from "../launchReceipt.ts";
import { pairGroups } from "../pairs.ts";
import { FIXED_QUOTE_ASSETS, QUOTE_ASSETS } from "../quotes.ts";

const OKB = QUOTE_ASSETS.find((item) => item.id === "OKB")!;
const USDC = QUOTE_ASSETS.find((item) => item.id === "USDC")!;
const filled: LaunchForm = { ...EMPTY_LAUNCH_FORM, name: "Night Market", symbol: "NIGHT", taxBps: 200 };

function memory(): Storage {
  const rows = new Map<string, string>();
  return {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => void rows.set(key, value),
    removeItem: (key: string) => void rows.delete(key),
  } as Storage;
}

const broken = {
  getItem: () => { throw new Error("blocked"); },
  setItem: () => { throw new Error("full"); },
  removeItem: () => { throw new Error("blocked"); },
};

test("every field belongs to a step, and errors open the earliest one", () => {
  let last = 0;
  for (const field of LAUNCH_FIELD_ORDER) {
    const at = stepIndex(stepOfField(field));
    assert.ok(at >= last, field + " is out of order");
    last = at;
  }
  const errors = validateLaunchForm(toLaunchInput({ ...filled, name: "", website: "nope" }));
  assert.deepEqual(Object.keys(errorsForStep(errors, "token")), ["name"]);
  assert.deepEqual(errorsForStep(errors, "market"), {});
  assert.deepEqual(Object.keys(errorsForStep(errors, "fees")), ["website"]);
});

test("fee choice maps to the same launch inputs as before", () => {
  const recipient = "0x" + "1".repeat(40);
  assert.equal(toLaunchInput({ ...filled, feeRecipient: recipient }).feeRecipient, "");
  assert.equal(toLaunchInput({ ...filled, feeTarget: "other", feeRecipient: recipient }).feeRecipient, recipient);
  const holders = toLaunchInput({ ...filled, feeTarget: "holders", feeRecipient: recipient });
  assert.equal(holders.holderDividends, true);
  assert.equal(holders.feeRecipient, "");
});

test("cost adds the first buy only when it is paid in OKB", () => {
  assert.equal(launchCost("", OKB, "0.01")?.totalOkb, 10n ** 16n);
  assert.equal(launchCost("0.5", OKB, "0.01")?.totalOkb, 51n * 10n ** 16n);
  const usdc = launchCost("50", USDC, "0.01");
  assert.equal(usdc?.totalOkb, 10n ** 16n);
  assert.equal(usdc?.buyAmount, 50_000_000n);
  assert.equal(launchCost("abc", OKB, "0.01"), null);
});

test("first buy share follows the single-sided launch pool", () => {
  assert.equal(firstBuyShare(0n, 32n), 0);
  // Spending the whole starting market cap (after the 1% fee) buys just under half.
  const share = firstBuyShare(32n * 10n ** 18n, 32n * 10n ** 18n);
  assert.ok(share > 0.49 && share < 0.5);
  assert.equal(formatShare(firstBuyShare(10n ** 17n, 32n * 10n ** 18n)), "about 0.31%");
  assert.equal(formatShare(0.1), "about 10%");
  assert.equal(formatShare(0.0000001), "less than 0.01%");
});

test("drafts survive a reload, expire, and never throw", () => {
  const storage = memory();
  writeLaunchDraft({ form: filled, step: "fees" }, storage, 1_000);
  assert.deepEqual(readLaunchDraft(storage, 2_000), { form: filled, step: "fees" });
  assert.equal(readLaunchDraft(storage, 1_000 + 15 * 24 * 3600 * 1000), null);
  clearLaunchDraft(storage);
  assert.equal(readLaunchDraft(storage, 2_000), null);
  writeLaunchDraft({ form: EMPTY_LAUNCH_FORM, step: "token" }, storage, 1_000);
  assert.equal(readLaunchDraft(storage, 1_000), null);
  storage.setItem("okpad.launch.draft.v1", "{not json");
  assert.equal(readLaunchDraft(storage), null);
  assert.equal(readLaunchDraft(broken), null);
  assert.doesNotThrow(() => writeLaunchDraft({ form: filled, step: "token" }, broken));
  assert.doesNotThrow(() => clearLaunchDraft(broken));
});

test("tampered or outdated drafts fall back to safe values", () => {
  const form = reviveLaunchForm({ name: 5, quoteId: "GONE", preset: 9, taxBps: 9000, feeTarget: "me", symbol: "OK" });
  assert.deepEqual(form, { ...EMPTY_LAUNCH_FORM, symbol: "OK" });
  assert.deepEqual(reviveLaunchForm(null), EMPTY_LAUNCH_FORM);
});

test("an unconfirmed launch is remembered for the wallet that sent it", () => {
  const storage = memory();
  const account = "0x" + "a".repeat(40);
  const pending = { hash: ("0x" + "1".repeat(64)) as `0x${string}`, account, sentAt: 5 };
  writePendingLaunch(pending, storage);
  assert.deepEqual(readPendingLaunch(account.toUpperCase().replace("0X", "0x"), storage), pending);
  assert.deepEqual(readPendingLaunch(null, storage), pending);
  assert.equal(readPendingLaunch("0x" + "b".repeat(40), storage), null);
  writePendingLaunch(null, storage);
  assert.equal(readPendingLaunch(account, storage), null);
  assert.equal(readPendingLaunch(account, broken), null);
});

test("pair groups cover every pair once and search finds company names", () => {
  assert.equal(pairGroups().flatMap((group) => group.items).length, FIXED_QUOTE_ASSETS.length);
  assert.deepEqual(pairGroups("nvidia").flatMap((group) => group.items.map((item) => item.id)), ["wNVDAx"]);
  assert.deepEqual(pairGroups("usdc").flatMap((group) => group.items.map((item) => item.id)), ["USDC"]);
  assert.deepEqual(pairGroups("zzz"), []);
  assert.equal(LAUNCH_STEPS.length, 4);
});

test("the launched token is read only from the launchpad's own event", () => {
  const token = "0x00000000000000000000000000000000000000A1";
  const zero = "0x0000000000000000000000000000000000000001";
  const log = (address: string) => ({
    address,
    topics: encodeEventTopics({ abi: launchpadAbi, eventName: "TokenLaunched", args: { token, creator: zero, feeRecipient: zero } }),
    data: encodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "string" }, { type: "string" }, { type: "string" }],
      [zero, 1n, 1n, "Night Market", "NIGHT", '{"image":"https://a.co/x.png"}'],
    ),
  });
  assert.deepEqual(readLaunchedToken({ logs: [log(zero), log(LAUNCHPAD_ADDRESS)] as never }), {
    address: token,
    name: "Night Market",
    symbol: "NIGHT",
    image: "https://a.co/x.png",
  });
  assert.equal(readLaunchedToken({ logs: [log(zero)] as never }), null);
  assert.equal(readLaunchedToken({ logs: [] }), null);
});

test("share text is prefilled with the name, ticker and token page", () => {
  const url = new URL(shareOnXUrl("Night & Day", "$NIGHT", "https://okpad.family/token/0x1"));
  assert.equal(url.host, "x.com");
  assert.match(url.searchParams.get("text") ?? "", /Night & Day \(\$NIGHT\)/);
  assert.equal(url.searchParams.get("url"), "https://okpad.family/token/0x1");
});
