/** Buy back and burn as a creator fee choice: what the launch sends, what the guard lets through, and that it is off without an address. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { decodeFunctionData, encodeFunctionResult, type Address, type Hex } from "viem";
import type { GuardIntent, LaunchIntent, TxRequest } from "../txGuard.ts";

const at = (n: string) => `0x${n.repeat(40)}` as Address;
const [BURNERS, COIN, BURNER, THIEF] = [at("b"), at("c"), at("d"), at("e")];
Object.assign(process.env, { NODE_ENV: "test", NEXT_PUBLIC_COIN_BURNER_DEV_FACTORY: BURNERS });
register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { guarded, checkCall, pinnedContracts, TxGuardError } = await import("../txGuard.ts");
const { GuardChain, ME } = await import("./helpers/guardChain.ts");
(await import("./helpers/standInCode.ts")).pinStandInCode((address) => `0x60${address.slice(2).toLowerCase()}` as Hex);
const { ALL_SUITES, CURRENT_SUITE } = await import("../suites.ts");
const { CHAINS } = await import("../chains.ts");
const { launchpadAbi } = await import("../abi.ts");
const { burnRefusal, coinBurnerFactoryAbi, coinBurnerAbi, readBurnerState } = await import("../coinBurner.ts");
const { EMPTY_LAUNCH_FORM, reviveLaunchForm, toLaunchInput } = await import("../launchForm.ts");

const WOKB = CHAINS.mainnet.wokb as Address;
const SALT = `0x${"1".repeat(64)}` as Hex;
const blocked = (rule: string) => (error: unknown) => error instanceof TxGuardError && error.rule === rule;

function world(predicted: Address = COIN) {
  const chain = new GuardChain(ALL_SUITES, []);
  chain.code.set(BURNERS, `0x60${BURNERS.slice(2)}`);
  const asked: unknown[] = [];
  chain.more = (to, data) => {
    if (to === CURRENT_SUITE.factory.toLowerCase()) {
      const call = decodeFunctionData({ abi: launchpadAbi, data });
      if (call.functionName !== "predictToken") return null;
      asked.push(call.args);
      return encodeFunctionResult({ abi: launchpadAbi, functionName: "predictToken", result: predicted } as never);
    }
    if (to !== BURNERS) return null;
    const { functionName, args } = decodeFunctionData({ abi: coinBurnerFactoryAbi, data });
    if (functionName === "burnerFor") return encodeFunctionResult({ abi: coinBurnerFactoryAbi, functionName, result: args[0].toLowerCase() === COIN ? BURNER : at("9") });
    return encodeFunctionResult({ abi: coinBurnerFactoryAbi, functionName: "usesBurner", result: args![0]!.toLowerCase() === COIN });
  };
  globalThis.fetch = chain.fetch as typeof fetch;
  return { chain, asked, walletClient: chain.wallet() };
}
const launch = (recipient: Address, over: Partial<LaunchIntent> = {}) => {
  const intent: LaunchIntent = { kind: "launch", name: "Moth", symbol: "MOTH", quote: WOKB, buyAmount: 0n, feeRecipient: recipient, extraTaxBps: 0, burnsCoin: true, ...over };
  const request: TxRequest = {
    account: ME, chain: { id: 196 }, address: CURRENT_SUITE.factory, abi: launchpadAbi, functionName: "launchQuoted",
    args: ["Moth", "MOTH", "{}", recipient, 0, SALT, 0n, WOKB, 0, 0n], value: 10n ** 16n,
  };
  return { intent, request };
};

test("a launch that burns itself names the burner of exactly the coin it creates", async () => {
  const { chain, asked, walletClient } = world();
  const { intent, request } = launch(BURNER);
  await guarded({ walletClient, account: ME }, intent).writeContract(request);
  assert.equal(chain.asked.length, 1);
  assert.deepEqual(asked[0], [ME, "Moth", "MOTH", SALT]);
});

test("another recipient, or a coin address that moved since the page read it, is stopped", async () => {
  for (const [recipient, predicted] of [[THIEF, COIN], [ME, COIN], [BURNER, at("7")]] as const) {
    const { chain, walletClient } = world(predicted);
    const { intent, request } = launch(recipient);
    await assert.rejects(guarded({ walletClient, account: ME }, intent).writeContract(request), blocked("recipient"));
    assert.equal(chain.asked.length, 0);
  }
  const { intent, request } = launch(BURNER);
  assert.throws(() => checkCall(request, intent, {}), blocked("recipient"), "without an answer from X Layer");
});

test("an ordinary launch asks nothing about burners", async () => {
  const { chain, asked, walletClient } = world();
  const { intent, request } = launch(at("0"));
  delete intent.burnsCoin;
  await guarded({ walletClient, account: ME }, intent).writeContract(request);
  assert.equal(chain.asked.length, 1);
  assert.equal(asked.length, 0);
});

test("burn now sends only burn(coin) to the burner factory, without OKB", () => {
  const intent: GuardIntent = { kind: "burn-coin", coin: COIN };
  const good: TxRequest = { account: ME, chain: { id: 196 }, address: BURNERS, abi: coinBurnerFactoryAbi, functionName: "burn", args: [COIN] };
  checkCall(good, intent, {});
  assert.throws(() => checkCall({ ...good, address: THIEF }, intent, {}), blocked("target"));
  assert.throws(() => checkCall({ ...good, args: [THIEF] }, intent, {}), TxGuardError);
  assert.throws(() => checkCall({ ...good, value: 1n }, intent, {}), TxGuardError);
  assert.throws(() => checkCall({ ...good, functionName: "burnerFor" }, intent, {}), TxGuardError);
  assert.ok(pinnedContracts().some((row) => row.address === BURNERS));
});

test("the coin page reads the burner, and FeeRouter before the first burn", async () => {
  const asked: string[] = [];
  const reader = (code: string) => ({
    getCode: async () => code,
    readContract: async ({ functionName, args = [] }: { functionName: string; args?: unknown[] }) => {
      asked.push(functionName);
      return ({ usesBurner: args[0] === COIN, burnerFor: BURNER, creatorFees: 5n, creatorFeesQuote: 6n, pending: 7n, totalSpent: 8n, totalBurned: 9n, lastBurnAt: 10n } as Record<string, unknown>)[functionName];
    },
  });
  assert.equal(await readBurnerState(reader("0x") as never, THIEF, WOKB), null);
  assert.deepEqual(await readBurnerState(reader("0x") as never, COIN, WOKB), { burner: BURNER, pending: 5n, spent: 0n, burned: 0n, lastBurnAt: 0 });
  assert.equal((await readBurnerState(reader("0x") as never, COIN, at("5")))!.pending, 6n);
  assert.deepEqual(await readBurnerState(reader("0x60") as never, COIN, WOKB), { burner: BURNER, pending: 7n, spent: 8n, burned: 9n, lastBurnAt: 10 });
  for (const item of coinBurnerAbi) assert.ok(item.type === "function");
});

test("every refusal of the contract has plain words", () => {
  for (const item of coinBurnerFactoryAbi) {
    if (item.type !== "error" || item.name === "NotABurnerCoin") continue;
    assert.ok(burnRefusal(new Error(`reverted with ${item.name}()`)), item.name);
  }
  assert.equal(burnRefusal(new Error("User rejected the request")), null);
});

test("the form keeps the choice and asks for no wallet address", () => {
  const form = reviveLaunchForm({ ...EMPTY_LAUNCH_FORM, name: "Moth", feeTarget: "burn", feeRecipient: THIEF });
  assert.equal(form.feeTarget, "burn");
  assert.deepEqual([toLaunchInput(form).feeRecipient, toLaunchInput(form).feeRecipientRequired, toLaunchInput(form).holderDividends], ["", false, false]);
});

test("a production build offers it only with a recorded address", () => {
  const script = `import { register } from "node:module"; register("./scripts/ts-ext-loader.mjs", "file://" + process.cwd() + "/");
    const b = await import("./lib/coinBurner.ts"); const f = await import("./lib/launchForm.ts");
    console.log(JSON.stringify([b.COIN_BURNER_FACTORY, b.COIN_BURNER_ENABLED, f.reviveLaunchForm({ feeTarget: "burn" }).feeTarget]));`;
  const cwd = new URL("../../", import.meta.url);
  const out = JSON.parse(execFileSync("node", ["--input-type=module", "-e", script], { cwd, env: { ...process.env, NODE_ENV: "production" }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  const live = /const LIVE_FACTORY: string = "([^"]*)"/.exec(readFileSync(new URL("lib/coinBurner.ts", cwd), "utf8"))![1];
  assert.deepEqual(out, live ? [live, true, "burn"] : [null, false, "self"]);
  for (const [path, gate] of [["components/TokenView.tsx", "COIN_BURNER_ENABLED ?"], ["components/launch/StepFees.tsx", 'item.id !== "burn" || COIN_BURNER_ENABLED']] as const) {
    assert.ok(readFileSync(new URL(path, cwd), "utf8").includes(gate), path);
  }
});
