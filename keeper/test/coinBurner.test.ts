import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeFunctionData, encodeErrorResult, encodeFunctionResult, type Address, type Hex } from "viem";
import { coinBurnerFactoryAbi, erc20Abi, factoryAbi, feeRouterAbi } from "../src/abis.js";
import type { PlannedCall } from "../src/adapters.js";
import { BURN_BENIGN_REVERTS, burnCoinFees } from "../src/coinBurner.js";
import { loadConfig, WOKB } from "../src/config.js";
import { planKeeperRuns } from "../src/deployments.js";
import { RpcError, type RpcClient } from "../src/rpc.js";
import { isBenign, revertReason } from "../src/tx.js";

const A = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as Address;
const [BURNERS, USD] = [A(0xb1), A(0xcc)];
const COINS = [
  { coin: A(1), burns: true, quote: WOKB as Address, credit: 100n, held: 0n },
  { coin: A(2), burns: false, quote: WOKB as Address, credit: 1_000n, held: 0n },
  { coin: A(3), burns: true, quote: USD, credit: 40n, held: 70n },
  { coin: A(4), burns: true, quote: WOKB as Address, credit: 99n, held: 0n },
  { coin: A(5), burns: true, quote: WOKB as Address, credit: 500n, held: 0n, broken: true },
  { coin: A(6), burns: true, quote: WOKB as Address, credit: 0n, held: 500n },
];
const burnerOf = (coin: Address) => A(Number(BigInt(coin)) + 0x100);
const abi = [...coinBurnerFactoryAbi, ...factoryAbi, ...feeRouterAbi, ...erc20Abi];

const rpc = {
  call: async ({ to, data }: { to: string; data: Hex }): Promise<Hex> => {
    const { functionName, args = [] } = decodeFunctionData({ abi, data }) as { functionName: string; args?: readonly unknown[] };
    const give = (result: unknown) => encodeFunctionResult({ abi, functionName, result } as never);
    const row = COINS.find((c) => c.coin === String(args[0]).toLowerCase() || burnerOf(c.coin) === String(args[0]).toLowerCase());
    switch (functionName) {
      case "tokenCount": return give(BigInt(COINS.length));
      case "tokenAt": return give(COINS[Number(args[0])]!.coin);
      case "usesBurner": assert.equal(to.toLowerCase(), BURNERS); return give(row!.burns);
      case "burnerFor": return give(burnerOf(row!.coin));
      case "quoteOf": return give(row!.quote);
      case "creatorFees": if (row!.broken) throw new Error("node down"); return give(row!.quote === WOKB ? row!.credit : 0n);
      case "creatorFeesQuote": return give(row!.credit);
      case "balanceOf": return give(row!.held);
      default: throw new Error(functionName);
    }
  },
} as unknown as RpcClient;

test("burns every coin with enough fees, once each, and one broken coin does not stop the rest", async () => {
  const calls: PlannedCall[] = [];
  const said: string[] = [];
  await burnCoinFees({ rpc, config: loadConfig({}), burners: BURNERS, block: 1n, worthwhile: async () => 100n, runCall: async (call) => calls.push(call), log: (m) => said.push(m) });
  assert.deepEqual(calls.map((call) => (decodeFunctionData({ abi: coinBurnerFactoryAbi, data: call.data }).args as readonly string[])[0]!.toLowerCase()), [A(1), A(3), A(6)]);
  assert.ok(calls.every((call) => call.to === BURNERS));
  assert.match(said.join(), /node down/);
});

test("the contract's reasons to wait are not failures, and any other revert is", () => {
  for (const errorName of BURN_BENIGN_REVERTS) {
    const data = encodeErrorResult({ abi: coinBurnerFactoryAbi, errorName } as never);
    assert.ok(isBenign(revertReason(new RpcError("execution reverted", 3, undefined, undefined, data)), BURN_BENIGN_REVERTS), errorName);
  }
  const other = encodeErrorResult({ abi: coinBurnerFactoryAbi, errorName: "NotABurnerCoin" });
  assert.ok(!isBenign(revertReason(new RpcError("execution reverted", 3, undefined, undefined, other)), BURN_BENIGN_REVERTS));
});

test("only the current deployment gets the burner factory, and none without a recorded address", () => {
  const contracts = (n: number) => ({ DirectLaunchFactory: A(n), LpLocker: A(n + 1), FeeRouter: A(n + 2), HolderDividendFactory: A(n + 3) });
  const file = join(mkdtempSync(join(tmpdir(), "burner-")), "manifest.json");
  const manifest = { version: "1.6", deploymentBlock: 2, contracts: contracts(20), previousV1_5: { version: "1.5", deploymentBlock: 1, contracts: contracts(10) } };
  const plan = (more: object) => {
    writeFileSync(file, JSON.stringify({ ...manifest, ...more }));
    return planKeeperRuns({ KEEPER_DEPLOYMENT_PATH: file }).map((run) => loadConfig(run.env).coinBurnerFactory);
  };
  assert.deepEqual(plan({}), [undefined, undefined]);
  assert.deepEqual(plan({ addons: { CoinBurnerFactory: BURNERS } }).map((a) => a?.toLowerCase()), [undefined, BURNERS]);
  assert.throws(() => plan({ addons: { CoinBurnerFactory: "0x12" } }), /CoinBurnerFactory/);
});
