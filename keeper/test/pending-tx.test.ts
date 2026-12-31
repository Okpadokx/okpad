/** Saved pendingTx must not stall the keeper after a drop, a replacement, or a crash before broadcast. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeFunctionData, encodeFunctionResult, keccak256, pad, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { AutoDividendAdapter, autoDividendFactoryAbi, dividendPoolAbi } from "../src/autoAdapter.js";
import { dividendFactoryAbi, erc20Abi, factoryAbi, feeRouterAbi, lpLockerAbi, TRANSFER_TOPIC } from "../src/abis.js";
import { loadConfig } from "../src/config.js";
import { RpcClient } from "../src/rpc.js";
import { reportHasFailure, runOnce } from "../src/runner.js";
import { loadState } from "../src/state.js";
import { TxExecutor } from "../src/tx.js";

const A = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as Address;
const [FACTORY, DF, LOCKER, ROUTER, TOKEN, POOL, V3, ALICE] = [0xf1, 0xd1, 0x10c, 0xfe, 0x7011, 0xd001, 0x3301, 0xa11ce].map(A) as [
  Address,
  Address,
  Address,
  Address,
  Address,
  Address,
  Address,
  Address,
];
const ABI = [...factoryAbi, ...dividendFactoryAbi, ...autoDividendFactoryAbi, ...dividendPoolAbi, ...erc20Abi, ...feeRouterAbi, ...lpLockerAbi] as const;
const KEY = ("0x" + "01".repeat(32)) as Hex;
const SAVED = ("0x" + "11".repeat(32)) as Hex;

class Chain {
  head = 100;
  mined = 5;
  pendingExtra = 0;
  treasury = 10n ** 16n;
  keeperBalance = 10n ** 16n;
  receipts = new Set<string>();
  broadcasts = 0;
  transfers = [
    { from: A(0), to: V3, value: 1000n, block: 10 },
    { from: V3, to: ALICE, value: 100n, block: 20 },
  ];

  async handle(method: string, params: any[]): Promise<unknown> {
    const hex = (n: number | bigint) => "0x" + n.toString(16);
    switch (method) {
      case "eth_chainId":
        return "0xc4";
      case "eth_blockNumber":
        return hex(this.head);
      case "eth_gasPrice":
        return "0x1312d01";
      case "eth_getBalance":
        return hex(this.keeperBalance);
      case "eth_getCode":
        return "0x01";
      case "eth_estimateGas":
        return hex(100_000);
      case "eth_getTransactionCount":
        return hex(params[1] === "pending" ? this.mined + this.pendingExtra : this.mined);
      case "eth_getBlockByNumber":
        return { hash: "0xhash" + params[0], timestamp: hex(3_000_000_000) };
      case "eth_getLogs": {
        const [from, to] = [Number(params[0].fromBlock), Number(params[0].toBlock)];
        if (params[0].topics[0].toLowerCase() !== TRANSFER_TOPIC) return [];
        return this.transfers
          .filter((t) => t.block >= from && t.block <= to)
          .map((t, i) => ({
            address: TOKEN,
            topics: [TRANSFER_TOPIC, pad(t.from), pad(t.to)],
            data: hex(t.value),
            blockNumber: hex(t.block),
            blockHash: "0x",
            transactionHash: "0x",
            transactionIndex: "0x0",
            logIndex: hex(i),
          }));
      }
      case "eth_sendRawTransaction": {
        this.broadcasts += 1;
        const hash = keccak256(params[0]);
        this.receipts.add(hash);
        this.mined += 1;
        return hash;
      }
      case "eth_getTransactionReceipt":
        return this.receipts.has(params[0]) ? { transactionHash: params[0], status: "0x1", blockNumber: "0x1", gasUsed: "0x1" } : null;
      case "eth_call":
        return this.call(params[0].data);
      default:
        throw new Error("unsupported " + method);
    }
  }

  call(data: Hex): string {
    const { functionName, args } = decodeFunctionData({ abi: ABI, data }) as unknown as { functionName: string; args?: any[] };
    const enc = (result: unknown) => encodeFunctionResult({ abi: [ABI.find((x) => x.type === "function" && x.name === functionName)!], functionName, result } as never);
    switch (functionName) {
      case "poolCount":
        return enc(1n);
      case "poolAt":
        return enc(POOL);
      case "launchToken":
        return enc(TOKEN);
      case "v3Pool":
        return enc(V3);
      case "rewardAsset":
        return enc(A(0));
      case "balanceOf":
        return enc(0n);
      case "batchPendingRewards":
        return enc((args![0] as Address[]).map(() => 0n));
      case "treasuryFees":
        return enc(this.treasury);
      case "creatorFees":
        return enc(0n);
      case "allowedQuoteCount":
        return enc(0n);
      case "tokenCount":
        return enc(0n);
      case "poolOf":
        return enc(A(0));
      case "pendingTokenFees":
        return enc(0n);
      case "currentRoundInfo":
        return enc([1n, 0n, 0n, 1000n, 0n, 0n, 0n]);
      case "claimTreasuryFees":
      case "batchClaimFor":
        return "0x";
      default:
        throw Object.assign(new Error("revert"), { code: 3 });
    }
  }
}

function setup(chain: Chain, env: Record<string, string> = {}) {
  const statePath = join(mkdtempSync(join(tmpdir(), "keeper-pending-")), "state.json");
  const config = loadConfig(
    {
      OKPAD_KEEPER_PRIVATE_KEY: KEY,
      KEEPER_FACTORY: FACTORY,
      KEEPER_DIVIDEND_FACTORY: DF,
      KEEPER_LP_LOCKER: LOCKER,
      KEEPER_FEE_ROUTER: ROUTER,
      KEEPER_START_BLOCK: "1",
      KEEPER_STATE_PATH: statePath,
      KEEPER_LIVE_PRICES: "false",
      KEEPER_MIN_PAYOUT: "native:1",
      KEEPER_RUN_BUYBACKS: "false",
      KEEPER_COLLECT_STANDARD_TOKENS: "false",
      KEEPER_GROW_POOL_ORACLES: "false",
      KEEPER_CLEAR_PARKED_FEES: "false",
      KEEPER_TX_TIMEOUT_MS: "20",
      KEEPER_VERIFY_BALANCES: "false",
      ...env,
    },
    { execute: true },
  );
  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    maxRetries: 1,
    fetchFn: async (_url, init) => {
      const { method, params } = JSON.parse(String(init.body));
      try {
        return Response.json({ result: await chain.handle(method, params) });
      } catch (e: any) {
        return Response.json({ error: { code: 3, message: "execution reverted" } });
      }
    },
  });
  const run = () =>
    runOnce({
      rpc,
      config,
      adapter: new AutoDividendAdapter(config),
      executor: new TxExecutor({
        rpc,
        chainId: 196,
        dryRun: false,
        account: privateKeyToAccount(KEY),
        gasLimitBufferBps: 12_000n,
        txTimeoutMs: 20,
        maxAttempts: 1,
        sleep: () => new Promise((r) => setTimeout(r, 2)),
      }),
    });
  return { config, statePath, run };
}

function savePending(statePath: string, nonce: string) {
  writeFileSync(
    statePath,
    JSON.stringify({
      version: 1,
      chainId: 196,
      factory: FACTORY,
      holders: {},
      failedPayouts: {},
      tokenBackoff: {},
      buybackBackoff: {},
      pendingTx: { hash: SAVED, nonce, label: "claimTreasuryFees" },
      lastRunAt: null,
      runs: 1,
    }),
  );
}

test("a saved hash that never landed is cleared when the nonce is still free", async () => {
  const chain = new Chain();
  const s = setup(chain);
  savePending(s.statePath, "5");
  const report = await s.run();
  assert.equal(reportHasFailure(report), false);
  assert.ok(chain.broadcasts >= 1, "keeper must send after a crash before broadcast");
  assert.equal(loadState(s.statePath, 196, FACTORY).pendingTx ?? null, null);
});

test("a replaced saved transaction does not stall later runs", async () => {
  const chain = new Chain();
  chain.mined = 6; // replacement with nonce 5 already mined; original hash has no receipt
  const s = setup(chain);
  savePending(s.statePath, "5");
  const report = await s.run();
  assert.equal(reportHasFailure(report), false);
  assert.ok(chain.broadcasts >= 1);
});

test("a saved hash still in the mempool blocks further sends", async () => {
  const chain = new Chain();
  chain.pendingExtra = 1;
  const s = setup(chain);
  savePending(s.statePath, "5");
  const report = await s.run();
  assert.equal(chain.broadcasts, 0);
  assert.ok(report.warnings.some((w) => /still pending/.test(w)) || report.errors.some((e) => /earlier transaction/.test(e)));
});

test("a high keeper balance warns and still broadcasts", async () => {
  const chain = new Chain();
  chain.keeperBalance = 10n ** 18n;
  const s = setup(chain, { KEEPER_MAX_BALANCE_WEI: "20000000000000000" });
  const report = await s.run();
  assert.equal(report.aborted, undefined);
  assert.ok(report.warnings.some((w) => /above the optional ceiling/.test(w)));
  assert.ok(chain.broadcasts >= 1, "high balance must not stop sends");
});
