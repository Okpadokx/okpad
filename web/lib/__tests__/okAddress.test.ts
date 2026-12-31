/** Off-chain 0C0C mining, re-mine on nonce change, fallback, and user salt wins. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { getAddress, type Address, type Hex } from "viem";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);

const {
  cachedLaunchInitCodeHash,
  clearLaunchInitCodeHashCache,
  hasOkAddressEnding,
  predictTokenFromInputs,
  shouldShowOkAddressSign,
} = await import("../okAddress.ts");
const { mineOkAddress } = await import("../okAddressMine.ts");
const { resolveOkLaunchSalt, OK_ADDRESS_FALLBACK_MESSAGE, OK_ADDRESS_CUSTOM_NOTE } = await import("../okAddressLaunch.ts");
const { LAUNCHPAD_ADDRESS, LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS } = await import("../config.ts");

const creator = "0x1111111111111111111111111111111111111111" as Address;
const name = "Night Market";
const symbol = "NIGHT";

function inputs(nonce = 0n) {
  return {
    nonce,
    deployer: LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS as Address,
    initCodeHash: cachedLaunchInitCodeHash(name, symbol, LAUNCHPAD_ADDRESS as Address),
  };
}

function clientFor(nonce: { current: bigint }) {
  return {
    readContract: async ({ functionName, args }: { functionName: string; args?: unknown[] }) => {
      if (functionName === "creatorNonce") return nonce.current;
      if (functionName === "tokenDeployer") return LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS;
      if (functionName === "predictToken") {
        const salt = args![3] as Hex;
        return predictTokenFromInputs(creator, salt, inputs(nonce.current));
      }
      throw new Error(functionName);
    },
  };
}

test("token-page 0C0C notice stays hidden when the feature flag is off", async () => {
  const { readFileSync } = await import("node:fs");
  const ending = getAddress("0x0000000000000000000000000000000000000c0c");
  assert.equal(shouldShowOkAddressSign(ending, false), false);
  assert.equal(shouldShowOkAddressSign(ending, true), ending.endsWith("0C0C"));
  assert.equal(shouldShowOkAddressSign("0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe", true), false);
  const view = readFileSync(new URL("../../components/TokenView.tsx", import.meta.url), "utf8");
  assert.match(view, /shouldShowOkAddressSign\(token\.address, OK_ADDRESS_ENABLED\)/);
  assert.doesNotMatch(view, /\{hasOkAddressEnding\(token\.address\) \?/);
});

test("checksum helper accepts only the EIP-55 ending 0C0C", () => {
  const sample = getAddress("0x0000000000000000000000000000000000000c0c");
  assert.equal(hasOkAddressEnding(sample), sample.endsWith("0C0C"));
  assert.equal(hasOkAddressEnding("0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe"), false);
  assert.equal(hasOkAddressEnding("not-an-address"), false);
});

test("init code hash is cached per name and symbol", () => {
  clearLaunchInitCodeHashCache();
  const a = cachedLaunchInitCodeHash(name, symbol, LAUNCHPAD_ADDRESS as Address);
  const b = cachedLaunchInitCodeHash(name, symbol, LAUNCHPAD_ADDRESS as Address);
  const c = cachedLaunchInitCodeHash(name, "OTHR", LAUNCHPAD_ADDRESS as Address);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("the miner always returns an address ending in 0C0C", () => {
  const mined = mineOkAddress({
    creator,
    name,
    symbol,
    inputs: inputs(0n),
    timeoutMs: 60_000,
    maxIterations: 2_000_000,
  });
  assert.equal(mined.found, true, "miner should find a 0C0C address");
  assert.ok(mined.salt);
  assert.ok(mined.address);
  assert.equal(mined.address!.endsWith("0C0C"), true);
  assert.equal(hasOkAddressEnding(mined.address!), true);
  assert.equal(predictTokenFromInputs(creator, mined.salt!, inputs(0n)), mined.address);
});

test("re-mines when creatorNonce changed and the old salt no longer ends in 0C0C", async () => {
  const first = mineOkAddress({ creator, name, symbol, inputs: inputs(0n), timeoutMs: 60_000 });
  assert.equal(first.found, true);
  const nonce = { current: 1n };
  let mines = 0;
  const resolved = await resolveOkLaunchSalt({
    client: clientFor(nonce) as never,
    creator,
    name,
    symbol,
    enabled: true,
    currentSalt: first.salt!,
    userPicked: false,
    mine: async (options) => {
      mines += 1;
      return mineOkAddress({ ...options, timeoutMs: 60_000 });
    },
  });

  assert.equal(resolved.mined, true);
  assert.equal(resolved.remined, true);
  assert.equal(resolved.fallback, false);
  assert.ok(mines >= 1);
  assert.equal(resolved.address!.endsWith("0C0C"), true);
  assert.equal(predictTokenFromInputs(creator, resolved.salt, inputs(1n)), resolved.address);
});

test("falls back to a normal salt when mining fails, and does not throw", async () => {
  const nonce = { current: 0n };
  const resolved = await resolveOkLaunchSalt({
    client: clientFor(nonce) as never,
    creator,
    name,
    symbol,
    enabled: true,
    mine: async () => ({ found: false, salt: null, address: null, iterations: 10, elapsedMs: 5 }),
  });
  assert.equal(resolved.fallback, true);
  assert.equal(resolved.mined, false);
  assert.equal(resolved.message, OK_ADDRESS_FALLBACK_MESSAGE);
  assert.match(resolved.salt, /^0x[0-9a-f]{64}$/);
});

test("a user-picked custom salt wins, even when the address will not end in 0C0C", async () => {
  const nonce = { current: 0n };
  const custom = ("0x" + "22".repeat(32)) as Hex;
  const predicted = predictTokenFromInputs(creator, custom, inputs(0n));
  const resolved = await resolveOkLaunchSalt({
    client: clientFor(nonce) as never,
    creator,
    name,
    symbol,
    enabled: true,
    currentSalt: custom,
    userPicked: true,
    mine: async () => {
      throw new Error("miner should not run when the user picked a salt");
    },
  });
  assert.equal(resolved.salt, custom);
  assert.equal(resolved.userPicked, true);
  assert.equal(resolved.mined, false);
  if (!hasOkAddressEnding(predicted)) assert.equal(resolved.message, OK_ADDRESS_CUSTOM_NOTE);
});
