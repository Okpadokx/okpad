import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeFunctionData,
  encodeFunctionResult,
  pad,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { RpcClient } from "../src/rpc.js";
import { loadConfig, WOKB } from "../src/config.js";
import { runOnce } from "../src/runner.js";
import { TxExecutor } from "../src/tx.js";
import {
  AutoDividendAdapter,
  dividendPoolAbi,
  autoDividendFactoryAbi,
  SYNC_REWARDS_MIN_GAS,
} from "../src/autoAdapter.js";
import {
  dividendFactoryAbi,
  erc20Abi,
  factoryAbi,
  feeRouterAbi,
  lpLockerAbi,
  TRANSFER_TOPIC,
} from "../src/abis.js";
import {
  findDeploymentBlock,
  PAYOUT_FAILED_TOPIC,
  scanHolders,
  emptyScanState,
} from "../src/holders.js";
import {
  loadThresholds,
  parsePriceRoute,
  quoterV2Abi,
  resolveThresholdFor,
  usdToSmallestUnit,
} from "../src/thresholds.js";

const A = (n: number | string) => ("0x" + BigInt(n).toString(16).padStart(40, "0")) as Address;
const FACTORY = A(0xf1);
const DF = A(0xd1);
const LOCKER = A(0x10c);
const FEEROUTER = A(0xfe);
const TOKEN = A(0x7011);
const STD_TOKEN = A(0x7022);
const POOL = A(0xd001);
const V3 = A(0x3301);
const STD_V3 = A(0x3309);
const ALICE = A(0xa11ce);
const BOB = A(0xb0b);
const USDC = "0xB6CEceAB302E2E4948951eE7843FC24E92933061" as Address;

const ALL_ABI = [
  ...factoryAbi,
  ...dividendFactoryAbi,
  ...autoDividendFactoryAbi,
  ...dividendPoolAbi,
  ...erc20Abi,
  ...feeRouterAbi,
  ...lpLockerAbi,
  ...quoterV2Abi,
] as const;

test("defaults support a 0.01 OKB hot keeper wallet and batch size of 50", () => {
  const cfg = loadConfig({}, {});
  assert.equal(cfg.batchSize, 50);
  assert.equal(cfg.minKeeperBalanceWei, 500_000_000_000_000n); // 0.0005 OKB
  assert.equal(cfg.maxKeeperBalanceWei, 20_000_000_000_000_000n); // 0.02 OKB
  const bal = 10_000_000_000_000_000n; // 0.01 OKB
  assert.ok(bal >= cfg.minKeeperBalanceWei && bal <= cfg.maxKeeperBalanceWei);
  // 0.05 OKB exceeds the lowered default low-balance cap
  assert.ok(50_000_000_000_000_000n > cfg.maxKeeperBalanceWei);
});

test("config loads addresses and startBlock from KEEPER_DEPLOYMENT_PATH with env overrides", () => {
  const dir = mkdtempSync(join(tmpdir(), "keeper-dep-"));
  const depPath = join(dir, "xlayer-196.json");
  writeFileSync(
    depPath,
    JSON.stringify({
      deploymentBlock: 80_123_456,
      contracts: {
        DirectLaunchFactory: FACTORY,
        LpLocker: LOCKER,
        FeeRouter: FEEROUTER,
        HolderDividendFactory: DF,
      },
    }),
  );
  const cfg = loadConfig({ KEEPER_DEPLOYMENT_PATH: depPath }, {});
  assert.equal(cfg.startBlock, 80_123_456n);
  assert.equal(cfg.addresses.factory.toLowerCase(), FACTORY.toLowerCase());
  assert.equal(cfg.addresses.lpLocker.toLowerCase(), LOCKER.toLowerCase());
  assert.equal(cfg.addresses.feeRouter.toLowerCase(), FEEROUTER.toLowerCase());
  assert.equal(cfg.addresses.dividendFactory.toLowerCase(), DF.toLowerCase());

  const overridden = loadConfig(
    { KEEPER_DEPLOYMENT_PATH: depPath, KEEPER_FACTORY: ALICE, KEEPER_START_BLOCK: "99" },
    {},
  );
  assert.equal(overridden.addresses.factory.toLowerCase(), ALICE.toLowerCase());
  assert.equal(overridden.startBlock, 99n);
});

test("cold-start findDeploymentBlock binary searches eth_getCode and scanHolders respects maxBlocksPerRun", async () => {
  const token = TOKEN;
  let codeCalls = 0;
  const deployedAt = 500n;
  const rpc = {
    getCode: async (_addr: string, block: bigint) => {
      codeCalls++;
      return block >= deployedAt ? "0x6080" : "0x";
    },
    getBlockHash: async (b: bigint) => "0x" + b.toString(16).padStart(64, "0"),
    getLogs: async () => [],
  } as unknown as RpcClient;

  const found = await findDeploymentBlock(rpc, token, 1n, 1000n);
  assert.equal(found, deployedAt);
  assert.ok(codeCalls <= 15, "binary search took too many calls: " + codeCalls);

  // Bounded cold start scans [500, 599] first (complete=false), then [600, 650] (complete=true)
  const r1 = await scanHolders({
    rpc,
    token,
    startBlock: 1n,
    toBlock: 650n,
    chunkSize: 50n,
    maxBlocksPerRun: 100n,
    state: emptyScanState(),
  });
  assert.equal(r1.complete, false);
  assert.equal(r1.state.lastBlock, "599");

  const r2 = await scanHolders({
    rpc,
    token,
    startBlock: 1n,
    toBlock: 650n,
    chunkSize: 50n,
    maxBlocksPerRun: 100n,
    state: r1.state,
  });
  assert.equal(r2.complete, true);
  assert.equal(r2.state.lastBlock, "650");
});

test("live price refresh updates thresholds via QuoterV2 and falls back to static file on error", async () => {
  assert.deepEqual(parsePriceRoute("OKB/USDC fee 500"), {
    stableAddress: USDC,
    stableDecimals: 6,
    fee: 500,
  });
  assert.equal(parsePriceRoute("stablecoin, assumed $1"), null);
  assert.equal(usdToSmallestUnit(1.5, 100, 18), 15_000_000_000_000_000n);

  const table = loadThresholds();
  const cfg = loadConfig({}, {});

  // Live quote: 0.001 OKB -> 0.10 USDC ($100/OKB) => $1.50 = 0.015 OKB
  const liveRpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async () => {
      const encoded = encodeFunctionResult({
        abi: quoterV2Abi,
        functionName: "quoteExactInputSingle",
        result: [100_000n, 0n, 0, 50_000n],
      });
      return new Response(JSON.stringify({ result: encoded }), { status: 200 });
    },
  });
  const cache = new Map();
  const liveClose = await resolveThresholdFor(liveRpc, 100n, table, cache, WOKB, "roundClose", cfg);
  assert.equal(liveClose, 15_000_000_000_000_000n);

  // Failing RPC falls back to static thresholds.json value
  const failingRpc = new RpcClient({
    urls: ["https://fake.example"],
    maxRetries: 1,
    sleep: async () => {},
    fetchFn: async () =>
      new Response(JSON.stringify({ error: { code: 3, message: "execution reverted" } }), { status: 200 }),
  });
  const fallbackClose = await resolveThresholdFor(failingRpc, 100n, table, new Map(), WOKB, "roundClose", cfg);
  assert.equal(fallbackClose, BigInt(table.byAddress.get(WOKB.toLowerCase())!.roundCloseThreshold));
});

test("reclaims expired failed payouts (>90d), sweeps treasury fees, and enforces >=1M gas on syncRewards", async () => {
  const nowSec = 3_000_000_000n;
  const expiredAt = nowSec - 91n * 24n * 3600n;
  const recentAt = nowSec - 10n * 24n * 3600n;
  const callsSeen: { to: string; fn: string; args: unknown[] }[] = [];

  const enc = (name: string, result: unknown) => {
    const item = ALL_ABI.find((x) => x.type === "function" && x.name === name)!;
    return encodeFunctionResult({ abi: [item], functionName: name, result } as never);
  };

  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      const { method, params } = body;
      let result: unknown;
      switch (method) {
        case "eth_chainId":
          result = "0xc4";
          break;
        case "eth_blockNumber":
          result = "0x100";
          break;
        case "eth_gasPrice":
          result = "0x1312d01";
          break;
        case "eth_getBalance":
          result = "0x" + (10_000_000_000_000_000n).toString(16); // 0.01 OKB
          break;
        case "eth_getCode":
          result = "0x6080";
          break;
        case "eth_getBlockByNumber":
          result = { hash: "0xhash" + params[0], number: params[0], timestamp: "0x" + nowSec.toString(16) };
          break;
        case "eth_getLogs": {
          const f = params[0];
          const topic0 = f.topics?.[0]?.toLowerCase();
          if (topic0 === PAYOUT_FAILED_TOPIC.toLowerCase()) {
            result = [
              {
                address: POOL,
                topics: [PAYOUT_FAILED_TOPIC, pad(ALICE), pad(A(0))],
                data: "0x" + (5n * 10n ** 15n).toString(16),
                blockNumber: "0x10",
                blockHash: "0xb10",
                transactionHash: "0x" + "11".repeat(32),
                transactionIndex: "0x0",
                logIndex: "0x0",
              },
              {
                address: POOL,
                topics: [PAYOUT_FAILED_TOPIC, pad(BOB), pad(A(0))],
                data: "0x" + (5n * 10n ** 15n).toString(16),
                blockNumber: "0x11",
                blockHash: "0xb11",
                transactionHash: "0x" + "12".repeat(32),
                transactionIndex: "0x0",
                logIndex: "0x0",
              },
            ];
          } else if (topic0 === TRANSFER_TOPIC) {
            result = [
              {
                address: TOKEN,
                topics: [TRANSFER_TOPIC, pad(A(0)), pad(ALICE)],
                data: "0x64",
                blockNumber: "0x10",
                blockHash: "0xb10",
                transactionHash: "0x" + "13".repeat(32),
                transactionIndex: "0x0",
                logIndex: "0x0",
              },
            ];
          } else {
            result = [];
          }
          break;
        }
        case "eth_estimateGas":
          result = "0x" + (100_000n).toString(16);
          break;
        case "eth_call": {
          const tx = params[0] as { to: string; data: Hex };
          const d = decodeFunctionData({ abi: ALL_ABI, data: tx.data });
          const args = ((d.args ?? []) as unknown) as any[];
          callsSeen.push({ to: tx.to.toLowerCase(), fn: d.functionName, args });
          switch (d.functionName) {
            case "poolCount":
              result = enc("poolCount", 1n);
              break;
            case "poolAt":
              result = enc("poolAt", POOL);
              break;
            case "launchToken":
              result = enc("launchToken", TOKEN);
              break;
            case "v3Pool":
              result = enc("v3Pool", V3);
              break;
            case "rewardAsset":
              result = enc("rewardAsset", A(0));
              break;
            case "creatorFees":
              result = enc("creatorFees", 10n ** 16n);
              break;
            case "currentRoundInfo":
              result = enc("currentRoundInfo", [1n, 0n, 0n, 1000n, 0n, 0n, 0n]);
              break;
            case "streamInfo":
              result = enc("streamInfo", [A(0), 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 100n]);
              break;
            case "syncRewards":
              result = enc("syncRewards", 10n ** 16n);
              break;
            case "EXPIRY_DURATION":
              result = enc("EXPIRY_DURATION", 90n * 24n * 3600n);
              break;
            case "failedPayoutOf": {
              const u = String(args[0]).toLowerCase();
              if (u === ALICE.toLowerCase()) result = enc("failedPayoutOf", [5n * 10n ** 15n, expiredAt]);
              else result = enc("failedPayoutOf", [5n * 10n ** 15n, recentAt]);
              break;
            }
            case "batchReclaimExpired":
              result = enc("batchReclaimExpired", [1n, 5n * 10n ** 15n]);
              break;
            case "batchPendingRewards":
              result = enc("batchPendingRewards", [0n]);
              break;
            case "treasuryFees":
              result = enc("treasuryFees", 5n * 10n ** 15n); // 0.005 OKB
              break;
            case "claimTreasuryFees":
              result = "0x";
              break;
            case "allowedQuoteCount":
              result = enc("allowedQuoteCount", 2n);
              break;
            case "allowedQuotes":
              result = enc("allowedQuotes", BigInt(args[0]) === 0n ? WOKB : USDC);
              break;
            case "treasuryFeesQuote":
              result = enc("treasuryFeesQuote", 500_000n); // $0.50 USDC
              break;
            case "claimTreasuryFeesQuote":
              result = "0x";
              break;
            case "tokenCount":
              result = enc("tokenCount", 2n);
              break;
            case "tokenAt":
              result = enc("tokenAt", BigInt(args[0]) === 0n ? TOKEN : STD_TOKEN);
              break;
            case "getTokenInfo":
              result = enc("getTokenInfo", {
                token: STD_TOKEN,
                creator: ALICE,
                feeRecipient: ALICE,
                name: "Standard",
                symbol: "STD",
                metadataURI: "",
                createdAt: 0n,
                pool: STD_V3,
                positionId: 1n,
                startingMcOkb: 0n,
                tokenIsToken0: true,
                quote: USDC,
                startingMc: 0n,
                extraTaxBps: 0,
                quoteDecimals: 6,
              });
              break;
            default:
              return new Response(
                JSON.stringify({ error: { code: 3, message: "execution reverted: " + d.functionName } }),
                { status: 200 },
              );
          }
          break;
        }
        default:
          throw new Error("unsupported " + method);
      }
      return new Response(JSON.stringify({ result }), { status: 200 });
    },
  });

  const dir = mkdtempSync(join(tmpdir(), "keeper-unattended-"));
  const config = loadConfig(
    {
      KEEPER_FACTORY: FACTORY,
      KEEPER_DIVIDEND_FACTORY: DF,
      KEEPER_LP_LOCKER: LOCKER,
      KEEPER_FEE_ROUTER: FEEROUTER,
      KEEPER_START_BLOCK: "1",
      KEEPER_STATE_PATH: join(dir, "state.json"),
      KEEPER_VERIFY_BALANCES: "false",
      KEEPER_LIVE_PRICES: "false",
      KEEPER_ROUND_CLOSE_THRESHOLD: "native:1000000000000000",
      KEEPER_MIN_PAYOUT: "native:100000000000000",
    },
    { execute: false },
  );
  const adapter = new AutoDividendAdapter(config);
  const executor = new TxExecutor({
    rpc,
    chainId: 196,
    dryRun: true,
    simulationSender: A(0x4ee9e7),
    gasLimitBufferBps: config.gasLimitBufferBps,
    txTimeoutMs: 1000,
    maxAttempts: 1,
    sleep: async () => {},
  });

  const report = await runOnce({ rpc, config, adapter, executor, persistState: true });
  // 1. syncRewards reserved >= 1M gas
  assert.ok(BigInt(report.gasUsed) >= SYNC_REWARDS_MIN_GAS, "gasUsed should include >=1M syncRewards floor");

  // 2. Expired failed payout reclaimed for ALICE only (BOB is only 10d old)
  const reclaimCall = callsSeen.find((c) => c.fn === "batchReclaimExpired");
  assert.ok(reclaimCall, "expected batchReclaimExpired call");
  assert.deepEqual(
    (reclaimCall!.args[0] as Address[]).map((a) => a.toLowerCase()),
    [ALICE.toLowerCase()],
  );

  // 3. Treasury fees swept for both native OKB and USDC quote
  assert.ok(callsSeen.some((c) => c.fn === "claimTreasuryFees"), "expected claimTreasuryFees");
  assert.ok(
    callsSeen.some(
      (c) => c.fn === "claimTreasuryFeesQuote" && String(c.args[0]).toLowerCase() === USDC.toLowerCase(),
    ),
    "expected claimTreasuryFeesQuote(USDC)",
  );
  assert.equal(report.treasuryOutcomes.length, 2);
});
