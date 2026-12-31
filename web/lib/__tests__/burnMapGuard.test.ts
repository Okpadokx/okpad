/** Burn Map and war chest transactions: an honest one passes, and changing any single part of it is refused. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { decodeFunctionData, encodeAbiParameters, encodeFunctionData, encodeFunctionResult, keccak256, toFunctionSelector, toFunctionSignature, type Abi, type AbiFunction, type Address, type Hex } from "viem";
import type { ChestRow } from "../warChest.ts";
import type { ChainFacts, GuardIntent, TxRequest } from "../txGuard.ts";

const MAP = "0x00000000000000000000000000000000000b0001" as Address;
const COMMAND = "0x00000000000000000000000000000000000b0002" as Address;
Object.assign(process.env, { NODE_ENV: "test", NEXT_PUBLIC_BURN_MAP_DEV_ADDRESS: MAP, NEXT_PUBLIC_BURN_MAP_COMMAND_DEV_ADDRESS: COMMAND });
register("../../scripts/ts-ext-loader.mjs", import.meta.url);
(globalThis as { window?: unknown }).window = { location: { origin: "https://okpad.family" } };

const { checkCall, describeCall, guarded, pinnedContracts, TxGuardError } = await import("../txGuard.ts");
const { burnMapAbi } = await import("../burnMap.ts");
const { warChestAbi } = await import("../warChest.ts");
const { ALL_SUITES, CURRENT_SUITE } = await import("../suites.ts");
const { SITE_CONTRACTS_ID } = await import("../siteVersion.ts");
const { GuardChain, tokensOf, ME, THIEF, USDC, WOKB } = await import("./helpers/guardChain.ts");

const KEY = `0x${"a1".repeat(1_952)}` as Hex;
const OTHER_KEY = `0x${"b2".repeat(1_952)}` as Hex;
const SIGNATURE = `0x${"c3".repeat(3_309)}` as Hex;
const KEY_HASH = keccak256(KEY);
const OKB = 10n ** 18n;
const PRICE = OKB / 200n;
const COIN = "0x0000000000000000000000000000000000000501" as Address;
const soon = () => BigInt(Math.floor(Date.now() / 1000) + 600);
const chestRow = (over: Partial<ChestRow> = {}): ChestRow => ({ coin: COIN, opener: ME, balance: OKB, maxPerTile: OKB / 10n, nonce: 4n, keyHash: KEY_HASH, ...over });

type Made = { intent: GuardIntent; request: TxRequest; facts: ChainFacts };
const NAMES = ["take-tile", "open-chest", "fund-chest", "withdraw-chest", "set-commander", "submit-order"] as const;
type Name = (typeof NAMES)[number];

function make(name: Name, coin: Address = COIN, symbol = "CAT"): Made {
  const deadline = soon();
  const facts: ChainFacts = {
    launched: { suite: CURRENT_SUITE, info: { token: coin, symbol, quote: WOKB, extraTaxBps: 0, createdAt: 1n } },
    tilePrice: PRICE,
    chest: chestRow({ coin }),
  };
  const chest = (functionName: string, args: readonly unknown[], value = 0n): TxRequest => ({ account: ME, chain: { id: 196 }, address: COMMAND, abi: warChestAbi, functionName, args, value });
  switch (name) {
    case "take-tile":
      return {
        facts,
        intent: { kind: name, tile: 7, coin, symbol, maxPrice: PRICE, minCoinsOut: 900n, value: OKB / 100n, quotedAt: Date.now() },
        request: { account: ME, chain: { id: 196 }, address: MAP, abi: burnMapAbi, functionName: "take", args: [7, coin, PRICE, 900n, deadline], value: OKB / 100n },
      };
    case "open-chest":
      return { facts, intent: { kind: name, coin, symbol, keyHash: KEY_HASH, maxPerTile: OKB / 10n, value: OKB }, request: chest("open", [coin, KEY, OKB / 10n], OKB) };
    case "fund-chest":
      return { facts, intent: { kind: name, chest: 3n, coin, opener: ME, value: OKB }, request: chest("fund", [3n], OKB) };
    case "withdraw-chest":
      return { facts, intent: { kind: name, chest: 3n, amount: OKB }, request: chest("withdraw", [3n, OKB]) };
    case "set-commander":
      return { facts, intent: { kind: name, chest: 3n, keyHash: KEY_HASH, maxPerTile: OKB / 10n }, request: chest("setCommander", [3n, KEY, OKB / 10n]) };
    case "submit-order":
      return {
        facts,
        intent: { kind: name, chest: 3n, coin, tile: 7, spend: OKB / 100n, minCoinsOut: 900n, nonce: 4n, deadline, keyHash: KEY_HASH, signature: SIGNATURE },
        request: chest("execute", [3n, 7, OKB / 100n, 900n, deadline, KEY, SIGNATURE]),
      };
  }
}
const run = ({ intent, request, facts }: Made) => checkCall(request, intent, facts);
const refused = (...rules: string[]) => (error: unknown) => {
  assert.ok(error instanceof TxGuardError, String(error));
  assert.ok(rules.includes(error.rule), `${error.rule}: ${error.message}`);
  assert.match(error.message, /nothing was sent/i);
  assert.ok(error.message.length <= 160 && !/0x[0-9a-f]{16}/i.test(error.message));
  return true;
};
const withArg = (made: Made, i: number, value: unknown): Made => ({ ...made, request: { ...made.request, args: made.request.args!.map((arg, at) => (at === i ? value : arg)) } });
const withRequest = (made: Made, over: Partial<TxRequest>): Made => ({ ...made, request: { ...made.request, ...over } });
const withIntent = (made: Made, over: Record<string, unknown>): Made => ({ ...made, intent: { ...made.intent, ...over } as GuardIntent });
const withFacts = (made: Made, over: Partial<ChainFacts>): Made => ({ ...made, facts: { ...made.facts, ...over } });

test("honest requests pass, and the summary says what leaves", () => {
  const says: Record<Name, RegExp> = {
    "take-tile": /^You send 0\.01 OKB\. It buys at least .+ CAT and burns all of it\. No coins come back to you\. Contract: OKPad BurnMap, /,
    "open-chest": /^You put 1 OKB into a new war chest for CAT\. Its commander can spend up to 0\.1 OKB per order\. Only you can withdraw\. Contract: OKPad BurnMapCommand, /,
    "fund-chest": /^You add 1 OKB to war chest 3\. Only its opener, .+, can withdraw it, and could keep it\./,
    "withdraw-chest": /^1 OKB comes back to your wallet from war chest 3\./,
    "set-commander": /^War chest 3 gets a new commander key and a limit of 0\.1 OKB per order\. Only the network fee leaves your wallet\./,
    "submit-order": /^War chest 3 spends 0\.01 OKB of its own OKB and burns at least .+ coins\. Only the network fee leaves your wallet\./,
  };
  for (const name of NAMES) {
    const made = make(name);
    run(made);
    assert.match(describeCall(made.request, made.intent, made.facts), says[name]);
  }
});

/** Another value of the same type, so that only the meaning changes. */
function other(value: unknown): unknown {
  if (typeof value === "bigint") return value + 1n;
  if (typeof value === "number") return value + 1;
  const text = value as string;
  if (text.length === 42) return THIEF;
  return text.slice(0, -2) + (text.endsWith("00") ? "01" : "00");
}

for (const name of NAMES) {
  test(`${name}: every argument is checked`, () => {
    const made = make(name);
    made.request.args!.forEach((arg, i) => {
      // More coins than the least accepted, and a time limit a second later, are no worse for a tile taken by hand.
      if (name === "take-tile" && i === 3) return assert.throws(() => run(withArg(made, i, (arg as bigint) - 1n)), refused("min-out"));
      if (name === "take-tile" && i === 4) return assert.throws(() => run(withArg(made, i, (arg as bigint) + 3_600n)), refused("mismatch"));
      assert.throws(() => run(withArg(made, i, other(arg))), refused("mismatch"), `argument ${i}`);
    });
  });

  test(`${name}: every field on the screen has to match the request`, () => {
    const made = make(name);
    for (const [field, value] of Object.entries(made.intent)) {
      if (field === "kind" || field === "quotedAt") continue;
      const changed = field === "symbol" ? "DOG" : other(value);
      assert.throws(() => run(withIntent(made, { [field]: changed })), refused("mismatch", "value", "min-out", "stale-price"), field);
    }
  });

  test(`${name}: target, OKB attached, chain and function`, () => {
    const made = make(name);
    for (const address of [THIEF, name === "take-tile" ? COMMAND : MAP]) assert.throws(() => run(withRequest(made, { address })), refused("target"));
    const sent = made.request.value ?? 0n;
    for (const value of [sent + 1n, ...(sent > 0n ? [0n, sent - 1n] : [])]) assert.throws(() => run(withRequest(made, { value })), refused("value"));
    for (const chain of [{ id: 1 }, { id: 1_952 }, null, undefined]) assert.throws(() => run(withRequest(made, { chain })), refused("chain"));
    // Every other function of both contracts, with arguments that would encode.
    const wrong: [readonly unknown[], string, readonly unknown[]][] = [
      [burnMapAbi, "take", [7, COIN, PRICE, 900n, soon()]], [warChestAbi, "open", [COIN, KEY, 1n]], [warChestAbi, "fund", [3n]], [warChestAbi, "withdraw", [3n, OKB]], [warChestAbi, "setCommander", [3n, KEY, OKB / 10n]],
      [warChestAbi, "execute", [3n, 7, OKB / 100n, 900n, soon(), KEY, SIGNATURE]],
      [[{ type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [] }], "transfer", [THIEF, 5n]],
    ];
    for (const [abi, functionName, args] of wrong) {
      if (functionName !== made.request.functionName) assert.throws(() => run(withRequest(made, { abi, functionName, args })), refused("function", "mismatch"), functionName);
    }
  });

  test(`${name}: bytes after the call and another selector are refused`, () => {
    const made = make(name);
    const row = (made.request.abi as Abi).find((entry): entry is AbiFunction => entry.type === "function" && entry.name === made.request.functionName)!;
    const selector = toFunctionSelector(toFunctionSignature(row));
    // viem takes a bare selector in place of a name, so a hostile interface can append arguments to a known call.
    const suffixed = { ...row, inputs: [...row.inputs, { type: "uint256" }] };
    const longer = withRequest(made, { abi: [suffixed], functionName: selector, args: [...made.request.args!, 0n] });
    const honest = encodeFunctionData(made.request as never);
    assert.ok(encodeFunctionData(longer.request as never).length > honest.length);
    assert.throws(() => run(longer), refused("function"));
    run(withRequest(made, { abi: [row], functionName: selector }));
    const strange = selector.slice(0, -1) + (selector.endsWith("0") ? "1" : "0");
    assert.throws(() => run(withRequest(made, { abi: [row], functionName: strange })), refused("function"));
  });
}

test("take-tile: price, time limit, coin and tile", () => {
  const made = make("take-tile");
  assert.throws(() => run(withFacts(made, { tilePrice: PRICE + 1n })), refused("stale-price"));
  assert.throws(() => run(withFacts(made, { tilePrice: PRICE / 2n })), refused("mismatch"));
  assert.throws(() => run(withFacts(made, { tilePrice: undefined })), refused("unread"));
  assert.throws(() => run(withFacts(made, { launched: undefined })), refused("provenance"));
  const usdc = { ...made.facts.launched!, info: { ...made.facts.launched!.info, quote: USDC.address } };
  assert.throws(() => run(withFacts(made, { launched: usdc })), refused("mismatch"));
  assert.throws(() => run(withArg(made, 4, 1n)), refused("mismatch"));
  assert.throws(() => run(withArg(withIntent(made, { tile: 100 }), 0, 100)), refused("mismatch"));
  assert.throws(() => run(withArg(withIntent(made, { minCoinsOut: 0n }), 3, 0n)), refused("min-out"));
  assert.throws(() => run(withRequest(withIntent(made, { value: PRICE - 1n }), { value: PRICE - 1n })), refused("value"));
});

test("war chests: what X Layer says about the chest decides", () => {
  for (const name of ["fund-chest", "withdraw-chest", "set-commander", "submit-order"] as const) assert.throws(() => run(withFacts(make(name), { chest: undefined })), refused("unread"));
  const on = (name: Name, over: Partial<ChestRow>) => withFacts(make(name), { chest: chestRow(over) });
  for (const over of [{ coin: THIEF }, { opener: THIEF }]) assert.throws(() => run(on("fund-chest", over)), refused("mismatch"));
  for (const name of ["withdraw-chest", "set-commander"] as const) assert.throws(() => run(on(name, { opener: THIEF })), refused("account"));
  assert.throws(() => run(on("withdraw-chest", { balance: OKB - 1n })), refused("value"));
  for (const over of [{ coin: THIEF }, { keyHash: keccak256(OTHER_KEY) }, { nonce: 5n }, { nonce: 3n }]) assert.throws(() => run(on("submit-order", over)), refused("mismatch"));
  for (const over of [{ balance: 1n }, { maxPerTile: 1n }]) assert.throws(() => run(on("submit-order", over)), refused("value"));
  assert.throws(() => run(withFacts(make("submit-order"), { tilePrice: OKB })), refused("stale-price"));
  assert.throws(() => run(withFacts(make("submit-order"), { tilePrice: undefined })), refused("unread"));
  const opened = make("open-chest");
  assert.throws(() => run(withFacts(opened, { launched: undefined })), refused("provenance"));
  assert.throws(() => run(withFacts(opened, { launched: { ...opened.facts.launched!, info: { ...opened.facts.launched!.info, quote: USDC.address } } })), refused("mismatch"));
});

test("war chests: empty amounts, short keys and signatures, and an order past its time", () => {
  assert.throws(() => run(withRequest(withIntent(make("fund-chest"), { value: 0n }), { value: 0n })), refused("value"));
  assert.throws(() => run(withArg(withIntent(make("withdraw-chest"), { amount: 0n }), 1, 0n)), refused("mismatch"));
  for (const name of ["open-chest", "set-commander"] as const) {
    assert.throws(() => run(withArg(withIntent(make(name), { maxPerTile: 0n }), 2, 0n)), refused("mismatch"));
    const short = KEY.slice(0, -2) as Hex;
    assert.throws(() => run(withArg(withIntent(make(name), { keyHash: keccak256(short) }), 1, short)), refused("mismatch"));
  }
  const order = make("submit-order");
  assert.throws(() => run(withArg(withIntent(order, { signature: "0x" }), 6, "0x")), refused("mismatch"));
  assert.throws(() => run(withArg(withIntent(order, { deadline: 1n }), 4, 1n)), refused("mismatch"));
  assert.throws(() => run(withArg(withIntent(order, { minCoinsOut: 0n }), 3, 0n)), refused("mismatch"));
  assert.throws(() => run(withArg(withIntent(order, { tile: 100 }), 1, 100)), refused("mismatch"));
  // A chest can be opened empty and filled later.
  run(withRequest(withIntent(make("open-chest"), { value: 0n }), { value: 0n }));
});

// ---- the whole way to the wallet, on a stand-in X Layer

let lane = 0xb00;
function start(over: Partial<ChestRow> = {}) {
  const tokens = tokensOf(CURRENT_SUITE, (lane += 1));
  const { address: coin, symbol } = tokens.plain;
  const chain = new GuardChain(ALL_SUITES, Object.values(tokens));
  const state = { price: PRICE, chest: chestRow({ coin, ...over }) };
  chain.contractsId = SITE_CONTRACTS_ID;
  chain.code.set(MAP, "0x60b1").set(COMMAND, "0x60b2");
  chain.more = (to, data) => {
    if (to === MAP) return encodeAbiParameters([{ type: "uint256" }], [state.price]);
    if (to !== COMMAND) return null;
    const { args } = decodeFunctionData({ abi: warChestAbi, data });
    const found = (args as readonly unknown[])[0] === 3n ? state.chest : { coin: `0x${"0".repeat(40)}` as Address, opener: `0x${"0".repeat(40)}` as Address, balance: 0n, maxPerTile: 0n, nonce: 0n, keyHash: `0x${"0".repeat(64)}` as Hex };
    return encodeFunctionResult({ abi: warChestAbi, functionName: "chest", result: found });
  };
  globalThis.fetch = chain.fetch as typeof fetch;
  const pins = Object.fromEntries(pinnedContracts().map(({ address }) => [address.toLowerCase(), keccak256(chain.code.get(address.toLowerCase())!)]));
  const send = (made: Made, use: Record<string, string> = pins) => guarded({ walletClient: chain.wallet(), account: ME, pins: use }, made.intent).writeContract(made.request);
  return { chain, state, pins, send, make: (name: Name) => make(name, coin, symbol) };
}

for (const name of NAMES) {
  test(`${name}: reaches the wallet byte for byte, and not with other code, another network or an unread chain`, async () => {
    const world = start();
    const made = world.make(name);
    await world.send(made);
    const sent = world.chain.asked[0]!;
    assert.deepEqual([sent.to.toLowerCase(), sent.data, sent.value], [made.request.address.toLowerCase(), encodeFunctionData(made.request as never), made.request.value ?? 0n]);

    const target = made.request.address.toLowerCase();
    const { [target]: _gone, ...missing } = world.pins;
    await assert.rejects(world.send(made, missing), /isn't the one OKPad published/);
    world.chain.code.set(target, "0x60ff");
    await assert.rejects(world.send(made), /isn't the one OKPad published/);
    world.chain.code.delete(target);
    await assert.rejects(world.send(made), /isn't the one OKPad published/);

    const away = start();
    away.chain.chainId = 1;
    await assert.rejects(away.send(away.make(name)), refused("chain"));
    const dark = start();
    dark.chain.down = { nodes: true, site: true, wallet: true };
    await assert.rejects(dark.send(dark.make(name)), refused("unread"));
    assert.deepEqual([world.chain.asked.length, away.chain.asked.length, dark.chain.asked.length], [1, 0, 0]);
  });
}

test("a price older than a minute is not signed against", async () => {
  const world = start();
  for (const quotedAt of [Date.now() - 61_000, Date.now() + 60_000, Number.NaN]) await assert.rejects(world.send(withIntent(world.make("take-tile"), { quotedAt })), refused("stale-price"));
  assert.equal(world.chain.asked.length, 0);
});

test("X Layer's own answer about the tile and the chest is used, not the page's", async () => {
  const world = start();
  world.state.price = OKB;
  for (const name of ["take-tile", "submit-order"] as const) await assert.rejects(world.send(world.make(name)), refused("stale-price"));
  const theirs = start({ opener: THIEF });
  for (const name of ["withdraw-chest", "set-commander"] as const) await assert.rejects(theirs.send(theirs.make(name)), refused("account"));
  await assert.rejects(theirs.send(theirs.make("fund-chest")), refused("mismatch"));
  const gone = start();
  const made = gone.make("fund-chest");
  await assert.rejects(gone.send(withArg(withIntent(made, { chest: 4n }), 0, 4n)), /no such war chest/);
  assert.equal(world.chain.asked.length + theirs.chain.asked.length + gone.chain.asked.length, 0);
});
