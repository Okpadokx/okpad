/** What the guard lets through to a wallet for Burn Map tiles and war chests. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { keccak256, type Address, type Hex } from "viem";
import type { ChainFacts, GuardIntent } from "../txGuard.ts";

const at = (n: string) => `0x${n.repeat(40)}` as Address;
const [MAP, COMMAND, COIN, ME, OTHER] = [at("1"), at("2"), at("3"), at("4"), at("5")];
process.env.NEXT_PUBLIC_BURN_MAP_DEV_ADDRESS = MAP;
process.env.NEXT_PUBLIC_BURN_MAP_COMMAND_DEV_ADDRESS = COMMAND;
(process.env as Record<string, string>).NODE_ENV = "test";
register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { checkCall, TxGuardError } = await import("../txGuard.ts");
const { burnMapAbi } = await import("../burnMap.ts");
const { warChestAbi } = await import("../warChest.ts");
const { CHAINS } = await import("../chains.ts");
const { CURRENT_SUITE } = await import("../suites.ts");

const WOKB = CHAINS.mainnet.wokb as Address;
const OKB = 10n ** 18n;
const key = `0x${"ab".repeat(1952)}` as Hex;
const otherKey = `0x${"cd".repeat(1952)}` as Hex;
const signature = `0x${"ef".repeat(3309)}` as Hex;
const keyHash = keccak256(key);
const soon = () => BigInt(Math.floor(Date.now() / 1000) + 600);
const deadline = soon();
const facts = (over: Partial<ChainFacts> = {}): ChainFacts => ({
  launched: { suite: CURRENT_SUITE, info: { token: COIN, symbol: "T", quote: WOKB, extraTaxBps: 0, createdAt: 1n } },
  tilePrice: OKB,
  chest: { coin: COIN, opener: ME, balance: 2n * OKB, maxPerTile: OKB, nonce: 0n, keyHash },
  ...over,
});

type Case = { intent: GuardIntent; abi: readonly unknown[]; to: Address; name: string; args: readonly unknown[]; value: bigint };
const cases: Record<string, Case> = {
  take: {
    intent: { kind: "take-tile", tile: 7, coin: COIN, symbol: "T", maxPrice: OKB, minCoinsOut: 5n, value: OKB, quotedAt: Date.now() },
    abi: burnMapAbi, to: MAP, name: "take", args: [7, COIN, OKB, 5n, deadline], value: OKB,
  },
  open: { intent: { kind: "open-chest", coin: COIN, symbol: "T", keyHash, maxPerTile: OKB, value: OKB }, abi: warChestAbi, to: COMMAND, name: "open", args: [COIN, key, OKB], value: OKB },
  fund: { intent: { kind: "fund-chest", chest: 1n, coin: COIN, opener: ME, value: OKB }, abi: warChestAbi, to: COMMAND, name: "fund", args: [1n], value: OKB },
  withdraw: { intent: { kind: "withdraw-chest", chest: 1n, amount: OKB }, abi: warChestAbi, to: COMMAND, name: "withdraw", args: [1n, OKB], value: 0n },
  commander: { intent: { kind: "set-commander", chest: 1n, keyHash, maxPerTile: OKB }, abi: warChestAbi, to: COMMAND, name: "setCommander", args: [1n, key, OKB], value: 0n },
  submit: {
    intent: { kind: "submit-order", chest: 1n, coin: COIN, tile: 7, spend: OKB, minCoinsOut: 5n, nonce: 0n, deadline, keyHash, signature },
    abi: warChestAbi, to: COMMAND, name: "execute", args: [1n, 7, OKB, 5n, deadline, key, signature], value: 0n,
  },
};

function check(c: Case, change: Partial<Case> = {}, known = facts()) {
  const { intent, abi, to, name, args, value } = { ...c, ...change };
  checkCall({ account: ME, chain: { id: 196 }, address: to, abi, functionName: name, args, value }, intent, known);
}
const swap = (args: readonly unknown[], i: number, value: unknown) => args.map((v, n) => (n === i ? value : v));

test("the exact transaction on the page passes", () => {
  for (const c of Object.values(cases)) check(c);
});

test("another contract, another amount of OKB or any changed argument is stopped", () => {
  const changed = (v: unknown) => (typeof v === "bigint" ? v - 1n : typeof v === "number" ? v + 1 : v === COIN ? OTHER : v === key ? otherKey : "0xef");
  for (const [name, c] of Object.entries(cases)) {
    assert.throws(() => check(c, { to: OTHER }), TxGuardError, `${name}: contract`);
    assert.throws(() => check(c, { value: c.value + 1n }), TxGuardError, `${name}: value`);
    c.args.forEach((v, i) => {
      if (name === "take" && i === 4) return; // the deadline has its own limits below
      assert.throws(() => check(c, { args: swap(c.args, i, changed(v)) }), TxGuardError, `${name}: argument ${i}`);
    });
  }
  const now = BigInt(Math.floor(Date.now() / 1000));
  for (const bad of [now - 1n, now + 3_600n]) assert.throws(() => check(cases.take!, { args: swap(cases.take!.args, 4, bad) }), TxGuardError);
});

test("what X Layer says decides, not the page", () => {
  const chest = facts().chest!;
  const launched = facts().launched!;
  assert.throws(() => check(cases.take!, {}, facts({ launched: undefined })), TxGuardError);
  assert.throws(() => check(cases.take!, {}, facts({ tilePrice: OKB + 1n })), TxGuardError);
  assert.throws(() => check(cases.take!, {}, facts({ tilePrice: OKB / 2n })), TxGuardError);
  for (const name of ["take", "open"]) {
    assert.throws(() => check(cases[name]!, {}, facts({ launched: { ...launched, info: { ...launched.info, symbol: "FAKE" } } })), TxGuardError);
    assert.throws(() => check(cases[name]!, {}, facts({ launched: { ...launched, info: { ...launched.info, quote: OTHER } } })), TxGuardError);
  }
  for (const name of ["fund", "withdraw", "commander"]) assert.throws(() => check(cases[name]!, {}, facts({ chest: { ...chest, opener: OTHER } })), TxGuardError, name);
  for (const name of ["fund", "submit"]) assert.throws(() => check(cases[name]!, {}, facts({ chest: { ...chest, coin: OTHER } })), TxGuardError, name);
  for (const name of ["withdraw", "submit"]) assert.throws(() => check(cases[name]!, {}, facts({ chest: { ...chest, balance: 1n } })), TxGuardError, name);
  assert.throws(() => check(cases.submit!, {}, facts({ chest: { ...chest, keyHash: keccak256(otherKey) } })), TxGuardError);
  assert.throws(() => check(cases.submit!, {}, facts({ chest: { ...chest, maxPerTile: 1n } })), TxGuardError);
});
