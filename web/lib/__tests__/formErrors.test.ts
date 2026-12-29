import assert from "node:assert/strict";
import test from "node:test";
import {
  countLaunchErrors,
  firstLaunchErrorField,
  plainActionError,
  validateLaunchForm,
  isRevertError,
  waitForWallet,
  withTimeout,
  type LaunchFormInput,
} from "../formErrors.ts";

const xbtc = { kind: "stock", symbol: "xBTC", decimals: 8 };
const okb = { kind: "okb", symbol: "OKB", decimals: 18 };

function form(patch: Partial<LaunchFormInput> = {}): LaunchFormInput {
  return {
    name: "hmm",
    symbol: "hmm",
    image: "",
    description: "hmmm",
    twitter: "",
    telegram: "",
    website: "",
    feeRecipient: "",
    holderDividends: false,
    devBuy: "",
    quote: xbtc,
    ...patch,
  };
}

test("Dev's filled form (name hmm, xBTC, no image) passes field validation", () => {
  assert.deepEqual(validateLaunchForm(form()), {});
});

test("missing name and ticker are reported on their own fields, topmost first", () => {
  const errors = validateLaunchForm(form({ name: "  ", symbol: "" }));
  assert.equal(errors.name, "Enter a token name.");
  assert.match(errors.symbol ?? "", /ticker/);
  assert.equal(firstLaunchErrorField(errors), "name");
  assert.equal(countLaunchErrors(errors), 2);
});

test("artwork is optional but must be https or ipfs when given", () => {
  assert.equal(validateLaunchForm(form({ image: "" })).image, undefined);
  assert.match(validateLaunchForm(form({ image: "cat.png" })).image ?? "", /https:\/\/ or ipfs:\/\//);
  assert.equal(validateLaunchForm(form({ image: "https://example.com/cat.png" })).image, undefined);
  assert.equal(validateLaunchForm(form({ image: "ipfs://bafy123" })).image, undefined);
});

test("bad fee recipient and bad initial buy are flagged", () => {
  assert.match(validateLaunchForm(form({ feeRecipient: "0x123" })).feeRecipient ?? "", /0x/);
  assert.equal(validateLaunchForm(form({ feeRecipient: "0x" + "1".repeat(40) })).feeRecipient, undefined);
  // With holder dividends on, the recipient field is hidden, so it is not validated.
  assert.equal(validateLaunchForm(form({ feeRecipient: "0x123", holderDividends: true })).feeRecipient, undefined);
  assert.match(validateLaunchForm(form({ devBuy: "abc" })).devBuy ?? "", /number/);
  assert.match(validateLaunchForm(form({ devBuy: "0.123456789" })).devBuy ?? "", /8 decimal/);
  assert.equal(validateLaunchForm(form({ devBuy: "0.5", quote: okb })).devBuy, undefined);
});

test("too-long name and ticker are flagged", () => {
  assert.match(validateLaunchForm(form({ name: "a".repeat(33) })).name ?? "", /32 characters/);
  assert.match(validateLaunchForm(form({ symbol: "a".repeat(13) })).symbol ?? "", /12 characters/);
});

test("NotActivated from the live V1.4 xBTC launch becomes a plain explanation", () => {
  const err = Object.assign(new Error("Transaction creation failed."), {
    shortMessage: "Transaction creation failed.",
    details: "EVM error: NotActivated",
  });
  const msg = plainActionError(err, "fallback", "xBTC");
  assert.match(msg, /paired with xBTC aren't available/);
  assert.match(msg, /Choose OKB/);
  const nested = new Error("Transaction creation failed.", { cause: { details: "EVM error: NotActivated" } });
  assert.match(plainActionError(nested, "fallback", "xBTC"), /xBTC/);
});

test("wallet rejection, funds, chain and timeouts are plain", () => {
  assert.match(plainActionError({ code: 4001, message: "User rejected the request." }, "f"), /cancelled/);
  assert.match(plainActionError(new Error("insufficient funds for gas * price + value"), "f"), /enough OKB/);
  assert.match(plainActionError(new Error("Switch the wallet to X Layer chain ID 196 before signing."), "f"), /X Layer/);
  assert.match(plainActionError(new Error("The network timed out"), "f"), /too long/);
  assert.match(plainActionError(new Error("HTTP request failed."), "f"), /reach the X Layer/);
  assert.equal(plainActionError(new Error("Insufficient OKB balance."), "f"), "Insufficient OKB balance.");
  assert.equal(plainActionError(new Error("x".repeat(300)), "Plain fallback."), "Plain fallback.");
  assert.equal(plainActionError(new Error(""), "Plain fallback."), "Plain fallback.");
});

test("withTimeout rejects stuck promises and passes through results", async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 20), /timed out/);
  assert.equal(await withTimeout(Promise.resolve(7), 1000), 7);
});

test("a receipt wait timeout says the transaction was sent and does not invite a retry", () => {
  const err = new Error('Timed out while waiting for transaction with hash "0xabc" to be confirmed.');
  err.name = "WaitForTransactionReceiptTimeoutError";
  const msg = plainActionError(err, "fallback");
  assert.match(msg, /was sent/);
  assert.match(msg, /twice/);
  assert.doesNotMatch(msg, /then try again/);
});

test("waitForWallet never rejects on slowness and reports the result", async () => {
  let slow = 0;
  const late = new Promise<string>((resolve) => setTimeout(() => resolve("0xhash"), 60));
  assert.equal(await waitForWallet(late, () => { slow += 1; }, 10), "0xhash");
  assert.equal(slow, 1);
  await assert.rejects(waitForWallet(Promise.reject(new Error("User rejected the request.")), () => {}, 10), /rejected/);
});

test("names and tickers the contract accepts are not rejected (script, byte length)", () => {
  assert.equal(validateLaunchForm(form({ name: "Manuscript", symbol: "SCRIPT" })).name, undefined);
  assert.equal(validateLaunchForm(form({ name: "Manuscript", symbol: "SCRIPT" })).symbol, undefined);
  assert.match(validateLaunchForm(form({ name: "<b>x" })).name ?? "", /aren't allowed/);
  // 17 x e-acute = 34 UTF-8 bytes, over the contract's 32-byte name limit.
  assert.match(validateLaunchForm(form({ name: "é".repeat(17) })).name ?? "", /32/);
  assert.equal(validateLaunchForm(form({ name: "é".repeat(16) })).name, undefined);
});

test("leading-dot OKB initial buy is accepted like other quotes", () => {
  assert.equal(validateLaunchForm(form({ devBuy: ".5", quote: okb })).devBuy, undefined);
});

test("isRevertError only matches a mined revert", () => {
  assert.equal(isRevertError(new Error("Transaction failed on X Layer (transaction reverted).")), true);
  assert.equal(isRevertError(new Error("Timed out")), false);
});

test("choosing another wallet for the fees needs an address", () => {
  assert.match(validateLaunchForm(form({ feeRecipientRequired: true })).feeRecipient ?? "", /My wallet/);
  assert.equal(validateLaunchForm(form({ feeRecipientRequired: true, feeRecipient: "0x" + "1".repeat(40) })).feeRecipient, undefined);
  assert.equal(validateLaunchForm(form({ feeRecipientRequired: true, holderDividends: true })).feeRecipient, undefined);
});

test("metadata over the contract's 2,048 bytes is caught before launch", () => {
  assert.equal(validateLaunchForm(form({ description: "a".repeat(500) })).description, undefined);
  // 500 characters is allowed, but these take 4 bytes each.
  const wide = "\u{1F680}".repeat(250);
  assert.equal(validateLaunchForm(form({ description: wide })).description, undefined);
  assert.match(validateLaunchForm(form({ description: wide, website: "https://example.com/" + "a".repeat(1100) })).description ?? "", /Shorten/);
});

test("a description blocked for containing 'script' says which letters are the problem", () => {
  assert.match(validateLaunchForm(form({ description: "A prescription for fun" })).description ?? "", /"script"/);
  assert.match(validateLaunchForm(form({ description: "<b>hi" })).description ?? "", /aren't allowed/);
});
