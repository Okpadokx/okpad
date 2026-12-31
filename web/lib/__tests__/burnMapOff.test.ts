/** A production build knows only the live Burn Map contracts, and the guard sends nothing to any other address. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { keccak256, type Address, type Hex } from "viem";

const LOCAL = "0x00000000000000000000000000000000000b0001";
Object.assign(process.env, { NODE_ENV: "production", NEXT_PUBLIC_BURN_MAP_DEV_ADDRESS: LOCAL, NEXT_PUBLIC_BURN_MAP_COMMAND_DEV_ADDRESS: LOCAL, NEXT_PUBLIC_BURN_MAP_EXAMPLE: "1" });
register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const config = await import("../burnMapConfig.ts");
const { checkCall, pinnedContracts, TxGuardError } = await import("../txGuard.ts");
const { warChestAbi } = await import("../warChest.ts");
const { burnMapAbi } = await import("../burnMap.ts");
const { CURRENT_SUITE } = await import("../suites.ts");
const { CHAINS } = await import("../chains.ts");
import type { GuardIntent, TxRequest } from "../txGuard.ts";

test("a production build uses the recorded contracts and ignores the development switches", () => {
  const { contracts } = JSON.parse(readFileSync(new URL("../../../deployments/xlayer-196-burn-map.json", import.meta.url), "utf8"));
  assert.deepEqual([config.BURN_MAP_ADDRESS, config.BURN_MAP_COMMAND_ADDRESS, config.BURN_MAP_EXAMPLE, config.BURN_MAP_ENABLED, config.WAR_CHESTS_ENABLED], [contracts.BurnMap, contracts.BurnMapCommand, false, true, true]);
  assert.deepEqual(pinnedContracts().filter((row) => row.name.startsWith("BurnMap")).map((row) => row.address), [contracts.BurnMap, contracts.BurnMapCommand]);
});

test("every Burn Map request to another address is refused", () => {
  const coin = LOCAL as Address;
  const me = "0x00000000000000000000000000000000000000c1" as Address;
  const key = `0x${"a1".repeat(1_952)}` as Hex;
  const keyHash = keccak256(key);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
  const facts = {
    launched: { suite: CURRENT_SUITE, info: { token: coin, symbol: "CAT", quote: CHAINS.mainnet.wokb as Address, extraTaxBps: 0, createdAt: 1n } },
    tilePrice: 5n, chest: { coin, opener: me, balance: 100n, maxPerTile: 100n, nonce: 0n, keyHash },
  };
  const signature = `0x${"c3".repeat(3_309)}` as Hex;
  const rows: [GuardIntent, readonly unknown[], string, readonly unknown[], bigint][] = [
    [{ kind: "take-tile", tile: 1, coin, maxPrice: 5n, minCoinsOut: 1n, value: 5n, quotedAt: Date.now() }, burnMapAbi, "take", [1, coin, 5n, 1n, deadline], 5n],
    [{ kind: "open-chest", coin, keyHash, maxPerTile: 1n, value: 0n }, warChestAbi, "open", [coin, key, 1n], 0n],
    [{ kind: "fund-chest", chest: 1n, coin, opener: me, value: 1n }, warChestAbi, "fund", [1n], 1n],
    [{ kind: "withdraw-chest", chest: 1n, amount: 1n }, warChestAbi, "withdraw", [1n, 1n], 0n],
    [{ kind: "set-commander", chest: 1n, keyHash, maxPerTile: 1n }, warChestAbi, "setCommander", [1n, key, 1n], 0n],
    [{ kind: "submit-order", chest: 1n, coin, tile: 1, spend: 5n, minCoinsOut: 1n, nonce: 0n, deadline, keyHash, signature }, warChestAbi, "execute", [1n, 1, 5n, 1n, deadline, key, signature], 0n],
  ];
  for (const [intent, abi, functionName, args, value] of rows) {
    for (const address of [LOCAL, "0x0000000000000000000000000000000000000000"] as Address[]) {
      const request: TxRequest = { account: me, chain: { id: 196 }, address, abi, functionName, args, value };
      assert.throws(() => checkCall(request, intent, facts), (error: unknown) => error instanceof TxGuardError && error.rule === "target", intent.kind);
    }
  }
});

test("every page, API and link of it asks the switch first", () => {
  const source = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
  for (const [path, gate] of [
    ["app/map/page.tsx", "if (!BURN_MAP_ENABLED) notFound()"], ["app/map/chests/page.tsx", "if (!WAR_CHESTS_ENABLED) notFound()"],
    ["app/api/map/route.ts", "if (!BURN_MAP_ENABLED) return"], ["app/api/map/chests/route.ts", "if (!WAR_CHESTS_ENABLED) return"],
    ["components/burn/BurnView.tsx", "BURN_MAP_ENABLED ?"], ["components/map/BurnMapView.tsx", "WAR_CHESTS_ENABLED ?"],
  ] as const) assert.ok(source(path).includes(gate), path);
});
