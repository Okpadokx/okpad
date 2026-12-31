/** War chests: which orders can run, how long lists are read, and that what the page sends is what the guard expects. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { keccak256, type Address, type Hex } from "viem";
import type { ChestAction } from "../chestActions.ts";
import type { ChestRow } from "../warChest.ts";
import type { SignedOrder } from "../chestOrder.ts";

const MAP = "0x00000000000000000000000000000000000b0001" as Address;
const COMMAND = "0x00000000000000000000000000000000000b0002" as Address;
Object.assign(process.env, { NODE_ENV: "test", NEXT_PUBLIC_BURN_MAP_DEV_ADDRESS: MAP, NEXT_PUBLIC_BURN_MAP_COMMAND_DEV_ADDRESS: COMMAND });
register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { warChestAbi } = await import("../warChest.ts");
const { orderProblem, readPublicKey } = await import("../chestOrder.ts");
const { chestCall, chestErrorMessage } = await import("../chestActions.ts");
const { NEWEST, OLDEST, readRanges, sortChests } = await import("../warChestServer.ts");
const { checkCall, TxGuardError } = await import("../txGuard.ts");
const { CURRENT_SUITE } = await import("../suites.ts");
const { CHAINS } = await import("../chains.ts");

const OKB = 10n ** 18n;
const ME = "0x00000000000000000000000000000000000000c1" as Address;
const COIN = "0x0000000000000000000000000000000000000501" as Address;
const publicKey = `0x${"a1".repeat(1_952)}` as Hex;
const keyHash = keccak256(publicKey);
const seconds = Math.floor(Date.now() / 1000);
const chest: ChestRow = { coin: COIN, opener: ME, balance: OKB, maxPerTile: OKB / 10n, nonce: 4n, keyHash };
const order: SignedOrder = { contract: COMMAND, chest: 3n, tile: 44, spend: OKB / 100n, minCoinsOut: 900n, nonce: 4n, deadline: BigInt(seconds + 600), publicKey, signature: `0x${"c3".repeat(3_309)}` };
const live = { contract: COMMAND, chest, price: OKB / 200n, seconds };

test("an order that can run has no problem, and every reason it can't has its own words", () => {
  assert.equal(orderProblem(order, live), null);
  const cases: [RegExp, Partial<SignedOrder>, Partial<typeof live>][] = [
    [/another contract/, { contract: MAP }, {}],
    [/already used or cancelled/, { nonce: 3n }, {}],
    [/has to run before/, { nonce: 5n }, {}],
    [/has expired\. Nothing was spent/, { deadline: BigInt(seconds) }, {}],
    [/not this war chest's commander key/, {}, { chest: { ...chest, keyHash: `0x${"0".repeat(64)}` } }],
    [/allows 0\.001 OKB per order/, {}, { chest: { ...chest, maxPerTile: OKB / 1000n } }],
    [/holds 0\.001 OKB/, {}, { chest: { ...chest, balance: OKB / 1000n } }],
    [/Someone took E5 first/, {}, { price: OKB }],
  ];
  for (const [words, change, now] of cases) assert.match(orderProblem({ ...order, ...change }, { ...live, ...now }) ?? "", words);
});

test("long lists are read from both ends, so new empty war chests can't push out old ones", () => {
  assert.deepEqual(readRanges(0), [[0, 0]]);
  assert.deepEqual(readRanges(OLDEST + NEWEST), [[0, OLDEST + NEWEST]]);
  assert.deepEqual(readRanges(50_000), [[0, OLDEST], [50_000 - NEWEST, 50_000]]);
  assert.deepEqual(sortChests([{ id: 1, balance: 0n }, { id: 3, balance: 5n }, { id: 2, balance: 5n }, { id: 4, balance: OKB }]).map((row) => row.id), [4, 2, 3, 1]);
});

test("every war chest action the page builds passes the guard", () => {
  const facts = { launched: { suite: CURRENT_SUITE, info: { token: COIN, symbol: "CAT", quote: CHAINS.mainnet.wokb as Address, extraTaxBps: 0, createdAt: 1n } }, tilePrice: OKB / 200n, chest };
  const actions: ChestAction[] = [
    { kind: "open", coin: COIN, symbol: "CAT", publicKey, keyHash, maxPerTile: OKB / 10n, value: OKB },
    { kind: "fund", chest: 3n, coin: COIN, opener: ME, value: OKB },
    { kind: "withdraw", chest: 3n, amount: OKB },
    { kind: "commander", chest: 3n, publicKey, keyHash, maxPerTile: OKB / 10n },
    { kind: "submit", order, coin: COIN },
  ];
  for (const action of actions) {
    const { functionName, args, value, intent } = chestCall(action);
    checkCall({ account: ME, chain: { id: 196 }, address: COMMAND, abi: warChestAbi, functionName, args, value }, intent, facts);
  }
});

test("errors say what happened to the OKB, and never invite a second try for something already sent", () => {
  const say = (message: string, kind: ChestAction["kind"] = "submit", stage: "check" | "sign" | "sent" = "check") => chestErrorMessage(new Error(message), { kind, stage, symbol: "CAT" });
  assert.match(say("reverted with PriceMoved()"), /^The order did not run\. Someone took the tile first/);
  assert.match(say("reverted with OrderExpired()"), /ran out/);
  assert.match(say("reverted with TooFewCoins()"), /price of CAT moved/);
  assert.match(say("reverted with OnlyOpener()", "withdraw"), /^Nothing was withdrawn\. Only the wallet that opened/);
  assert.match(say("User rejected the request.", "open", "sign"), /^You cancelled in your wallet\. The war chest was not opened\.$/);
  assert.match(say("War chest transaction failed on X Layer (transaction reverted)."), /war chest spent nothing\. You only paid the network fee/);
  assert.match(say("Request timed out", "fund", "sent"), /may still go through/);
  const refusal = new TxGuardError("code", "Stopped: test. Nothing was sent.");
  assert.equal(chestErrorMessage(refusal, { kind: "fund", stage: "check" }), refusal.message);
});

test("a public key is taken only whole", () => {
  assert.equal(readPublicKey(` ${publicKey.slice(0, 500)}\n${publicKey.slice(500)}`), publicKey);
  for (const bad of ["", "0x12", publicKey + "00", publicKey.slice(0, -2)]) assert.equal(readPublicKey(bad), null);
});
