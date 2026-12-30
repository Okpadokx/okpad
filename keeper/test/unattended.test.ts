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
  v3PoolOracleAbi,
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
  ...v3PoolOracleAbi,
] as const;

test("defaults leave maxKeeperBalanceWei unlimited and keep optional cap when configured", () => {
  const cfg = loadConfig({}, {});
  assert.equal(cfg.batchSize, 50);
  assert.equal(cfg.minKeeperBalanceWei, 500_000_000_000_000n); // 0.0005 OKB
  assert.equal(cfg.maxKeeperBalanceWei, null); // unlimited by default
  const zeroCap = loadConfig({ KEEPER_MAX_BALANCE_WEI: "0" }, {});
  assert.equal(zeroCap.maxKeeperBalanceWei, null);
  const capped = loadConfig({ KEEPER_MAX_BALANCE_WEI: "50000000000000000" }, {});
  assert.equal(capped.maxKeeperBalanceWei, 50_000_000_000_000_000n);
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

test("reclaims expired failed payouts (>90d), sweeps treasury fees, and enforces >=2M gas on syncRewards", async () => {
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
  assert.ok(BigInt(report.gasUsed) >= SYNC_REWARDS_MIN_GAS, "gasUsed should include >=2M syncRewards floor");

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

test("H1: HTTP 400 with -32602 block range error is parsed and halves chunk size", async () => {
  const { isRangeLimitError, RpcError } = await import("../src/rpc.js");
  const cfg = loadConfig({}, {});
  assert.equal(cfg.chunkSize, 100n, "default chunkSize must be 100 for X Layer");

  const spans: bigint[] = [];
  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    maxRetries: 2,
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      if (body.method === "eth_getBlockByNumber") {
        return new Response(JSON.stringify({ result: { hash: "0x" + "aa".repeat(32) } }), { status: 200 });
      }
      if (body.method === "eth_getCode") {
        return new Response(JSON.stringify({ result: "0x6080" }), { status: 200 });
      }
      const f = body.params[0];
      const span = BigInt(f.toBlock) - BigInt(f.fromBlock) + 1n;
      spans.push(span);
      if (span > 100n) {
        return new Response(
          JSON.stringify({ code: -32602, message: "block range greater than 100 max" }),
          { status: 400, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    },
  });

  // Verify HTTP 400 body parsing directly
  try {
    await rpc.getLogs({ fromBlock: 1n, toBlock: 200n, address: TOKEN, topics: [TRANSFER_TOPIC] });
    assert.fail("expected HTTP 400 range error");
  } catch (e) {
    assert.ok(e instanceof RpcError);
    assert.equal(e.code, -32602);
    assert.ok(isRangeLimitError(e), "must classify HTTP 400 -32602 as range limit");
  }

  // Verify scanHolders halves from 200 -> 100 and succeeds
  spans.length = 0;
  const r = await scanHolders({ rpc, token: TOKEN, startBlock: 1n, toBlock: 200n, chunkSize: 200n, state: emptyScanState() });
  assert.equal(r.complete, true);
  assert.deepEqual(spans, [200n, 100n, 100n]);
});

test("H1+H4: multi-address scan batches multiple tokens in one getLogs per chunk and checkpoints mid-scan", async () => {
  const { scanMultiAddressLogs, applyTransfers } = await import("../src/holders.js");
  const T1 = A(0x1111);
  const T2 = A(0x2222);
  let getLogsCalls = 0;
  let checkpoints = 0;

  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      if (body.method === "eth_getCode") return new Response(JSON.stringify({ result: "0x6080" }), { status: 200 });
      if (body.method === "eth_getBlockByNumber") {
        return new Response(JSON.stringify({ result: { hash: "0x" + "bb".repeat(32) } }), { status: 200 });
      }
      if (body.method === "eth_getLogs") {
        getLogsCalls++;
        assert.ok(Array.isArray(body.params[0].address), "expected multi-address array in eth_getLogs");
        assert.equal(body.params[0].address.length, 2);
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      throw new Error("unexpected " + body.method);
    },
  });

  const targets = [T1, T2].map((address) => ({
    address,
    state: emptyScanState(),
    resetState: () => emptyScanState(),
    applyLogs: (s: ReturnType<typeof emptyScanState>, logs: any[]) => applyTransfers(s.balances, logs, s.seen),
  }));

  const res = await scanMultiAddressLogs({
    rpc,
    targets,
    topic0: TRANSFER_TOPIC,
    startBlock: 1n,
    toBlock: 300n,
    chunkSize: 100n,
    checkpointEveryChunks: 2,
    onCheckpoint: () => {
      checkpoints++;
    },
  });

  assert.equal(getLogsCalls, 3, "300 blocks / 100 chunk = 3 multi-address getLogs calls total for 2 tokens");
  assert.ok(checkpoints >= 2, "expected mid-scan checkpoint + final checkpoint");
  assert.equal(res.complete.get(T1.toLowerCase()), true);
  assert.equal(res.complete.get(T2.toLowerCase()), true);
});

test("H2: SYNC_REWARDS_MIN_GAS is >= 2M and respects on-chain minRoundReward()", async () => {
  assert.ok(SYNC_REWARDS_MIN_GAS >= 2_000_000n, "gas floor must be at least 2M");

  const enc = (name: string, result: unknown) => {
    const item = ALL_ABI.find((x) => x.type === "function" && x.name === name)!;
    return encodeFunctionResult({ abi: [item], functionName: name, result } as never);
  };

  // Pool reports minRoundReward = 0.05 OKB, credited = 0.01 OKB (< minRoundReward), no LP fees
  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      if (body.method === "eth_getBlockByNumber") {
        return new Response(JSON.stringify({ result: { timestamp: "0x" + (3_000_000_000n).toString(16) } }), { status: 200 });
      }
      const d = decodeFunctionData({ abi: ALL_ABI, data: body.params[0].data });
      switch (d.functionName) {
        case "rewardAsset": return new Response(JSON.stringify({ result: enc("rewardAsset", A(0)) }), { status: 200 });
        case "creatorFees": return new Response(JSON.stringify({ result: enc("creatorFees", 10_000_000_000_000_000n) }), { status: 200 });
        case "currentRoundInfo": return new Response(JSON.stringify({ result: enc("currentRoundInfo", [1n, 0n, 0n, 1000n, 0n, 0n, 0n]) }), { status: 200 });
        case "streamInfo": return new Response(JSON.stringify({ result: enc("streamInfo", [A(0), 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 100n]) }), { status: 200 });
        case "minRoundReward": return new Response(JSON.stringify({ result: enc("minRoundReward", 50_000_000_000_000_000n) }), { status: 200 });
        case "MIN_COLLECT_GAS": return new Response(JSON.stringify({ result: enc("MIN_COLLECT_GAS", 1_500_000n) }), { status: 200 });
        default: return new Response(JSON.stringify({ error: { code: 3, message: "revert" } }), { status: 200 });
      }
    },
  });

  const cfg = loadConfig({ KEEPER_LIVE_PRICES: "false", KEEPER_ROUND_CLOSE_THRESHOLD: "native:1000000000000000" }, {});
  const adapter = new AutoDividendAdapter(cfg);
  const plan = await adapter.roundCalls(
    { rpc, config: cfg, block: 100n },
    { token: TOKEN, distributor: POOL, quote: WOKB, pool: V3, creator: ALICE, positionId: 1n, distributorDeployed: true, symbol: "T" },
  );
  assert.equal(plan.calls.length, 0, "must respect higher on-chain minRoundReward when no LP fees waiting");
  assert.ok(plan.note.includes("onchainMinRoundReward=50000000000000000"));
});

test("H3+M2: failing token is isolated so later tokens and treasury sweep still run, and reportHasFailure is true", async () => {
  const { reportHasFailure } = await import("../src/runner.js");
  const BAD_POOL = A(0xbad1);
  const enc = (name: string, result: unknown) => {
    const item = ALL_ABI.find((x) => x.type === "function" && x.name === name)!;
    return encodeFunctionResult({ abi: [item], functionName: name, result } as never);
  };

  let factoryDown = false;
  let sweptNative = false;
  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      const { method, params } = body;
      if (method === "eth_chainId") return new Response(JSON.stringify({ result: "0xc4" }), { status: 200 });
      if (method === "eth_blockNumber") return new Response(JSON.stringify({ result: "0x10" }), { status: 200 });
      if (method === "eth_gasPrice") return new Response(JSON.stringify({ result: "0x1312d01" }), { status: 200 });
      if (method === "eth_getBalance") return new Response(JSON.stringify({ result: "0x" + (1_000_000_000_000_000n).toString(16) }), { status: 200 });
      if (method === "eth_getCode") return new Response(JSON.stringify({ result: "0x6080" }), { status: 200 });
      if (method === "eth_getBlockByNumber") return new Response(JSON.stringify({ result: { hash: "0x" + "cc".repeat(32), timestamp: "0x100" } }), { status: 200 });
      if (method === "eth_getLogs") return new Response(JSON.stringify({ result: [] }), { status: 200 });
      if (method === "eth_estimateGas") return new Response(JSON.stringify({ result: "0x186a0" }), { status: 200 });
      if (method === "eth_call") {
        const tx = params[0] as { to: string; data: Hex };
        const d = decodeFunctionData({ abi: ALL_ABI, data: tx.data });
        if (factoryDown && d.functionName === "tokenCount") return new Response("down", { status: 503 });
        if (tx.to.toLowerCase() === BAD_POOL.toLowerCase() && d.functionName === "rewardAsset") {
          return new Response(JSON.stringify({ error: { code: 3, message: "execution reverted: broken pool" } }), { status: 200 });
        }
        switch (d.functionName) {
          case "poolCount": return new Response(JSON.stringify({ result: enc("poolCount", 1n) }), { status: 200 });
          case "poolAt": return new Response(JSON.stringify({ result: enc("poolAt", BAD_POOL) }), { status: 200 });
          case "launchToken": return new Response(JSON.stringify({ result: enc("launchToken", TOKEN) }), { status: 200 });
          case "v3Pool": return new Response(JSON.stringify({ result: enc("v3Pool", V3) }), { status: 200 });
          case "treasuryFees": return new Response(JSON.stringify({ result: enc("treasuryFees", 5_000_000_000_000_000n) }), { status: 200 });
          case "claimTreasuryFees": sweptNative = true; return new Response(JSON.stringify({ result: "0x" }), { status: 200 });
          case "tokenCount": return new Response(JSON.stringify({ result: enc("tokenCount", 0n) }), { status: 200 });
          case "allowedQuoteCount": return new Response(JSON.stringify({ result: enc("allowedQuoteCount", 0n) }), { status: 200 });
          default: return new Response(JSON.stringify({ error: { code: 3, message: "revert" } }), { status: 200 });
        }
      }
      throw new Error("unexpected " + method);
    },
  });

  const dir = mkdtempSync(join(tmpdir(), "keeper-h3-"));
  const cfg = loadConfig(
    {
      KEEPER_FACTORY: FACTORY,
      KEEPER_DIVIDEND_FACTORY: DF,
      KEEPER_LP_LOCKER: LOCKER,
      KEEPER_FEE_ROUTER: FEEROUTER,
      KEEPER_START_BLOCK: "1",
      KEEPER_STATE_PATH: join(dir, "state.json"),
      KEEPER_VERIFY_BALANCES: "false",
      KEEPER_LIVE_PRICES: "false",
    },
    { execute: false },
  );
  const adapter = new AutoDividendAdapter(cfg);
  const executor = new TxExecutor({
    rpc,
    chainId: 196,
    dryRun: true,
    simulationSender: A(0x4ee9e7),
    gasLimitBufferBps: cfg.gasLimitBufferBps,
    txTimeoutMs: 1000,
    maxAttempts: 1,
    sleep: async () => {},
  });

  const report = await runOnce({ rpc, config: cfg, adapter, executor, persistState: true });
  assert.equal(sweptNative, true, "treasury sweep must still run after a broken dividend pool");
  assert.equal(report.treasuryOutcomes.length, 1);
  assert.ok(report.tokens[0]!.error, "broken token error must be recorded");
  assert.equal(reportHasFailure(report), true, "reportHasFailure must be true when any token errored");

  // The node stops answering for the launch factory: known coins are still served, but the run is not healthy.
  factoryDown = true;
  const blind = await runOnce({ rpc, config: cfg, adapter, executor, persistState: true });
  assert.ok(blind.errors.some((e) => e.includes("launch pool listing failed")), "a run that can't list coins must say so as an error");
  assert.equal(reportHasFailure(blind), true);
});

test("M4: live price outside 3x of static snapshot is clamped back to snapshot and recorded", async () => {
  const table = loadThresholds();
  const cfg = loadConfig({}, {});
  // Mock absurdly manipulated QuoterV2 price: 0.001 OKB -> 1000 USDC ($1,000,000/OKB vs ~$85 snapshot)
  const manipulatedRpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async () => {
      const encoded = encodeFunctionResult({
        abi: quoterV2Abi,
        functionName: "quoteExactInputSingle",
        result: [1_000_000_000n, 0n, 0, 50_000n],
      });
      return new Response(JSON.stringify({ result: encoded }), { status: 200 });
    },
  });
  const cache = new Map();
  const threshold = await resolveThresholdFor(manipulatedRpc, 100n, table, cache, WOKB, "roundClose", cfg);
  assert.equal(threshold, BigInt(table.byAddress.get(WOKB.toLowerCase())!.roundCloseThreshold));
  assert.equal(cache.get(WOKB.toLowerCase())!.source, "static-clamped");
});

test("M1: pending tx halts all further sends for the rest of the run", async () => {
  const { reportHasFailure } = await import("../src/runner.js");
  const enc = (name: string, result: unknown) => {
    const item = ALL_ABI.find((x) => x.type === "function" && x.name === name)!;
    return encodeFunctionResult({ abi: [item], functionName: name, result } as never);
  };

  const uniqueRawTxs = new Set<string>();
  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      const { method, params } = body;
      if (method === "eth_chainId") return new Response(JSON.stringify({ result: "0xc4" }), { status: 200 });
      if (method === "eth_blockNumber") return new Response(JSON.stringify({ result: "0x10" }), { status: 200 });
      if (method === "eth_gasPrice") return new Response(JSON.stringify({ result: "0x1312d01" }), { status: 200 });
      if (method === "eth_getBalance") return new Response(JSON.stringify({ result: "0x" + (10_000_000_000_000_000n).toString(16) }), { status: 200 });
      if (method === "eth_getTransactionCount") return new Response(JSON.stringify({ result: "0x5" }), { status: 200 });
      if (method === "eth_sendRawTransaction") {
        uniqueRawTxs.add(String(params[0]));
        return new Response(JSON.stringify({ result: "0x" + "99".repeat(32) }), { status: 200 });
      }
      if (method === "eth_getTransactionReceipt") return new Response(JSON.stringify({ result: null }), { status: 200 });
      if (method === "eth_estimateGas") return new Response(JSON.stringify({ result: "0x186a0" }), { status: 200 });
      if (method === "eth_call") {
        const d = decodeFunctionData({ abi: ALL_ABI, data: params[0].data });
        switch (d.functionName) {
          case "poolCount": return new Response(JSON.stringify({ result: enc("poolCount", 0n) }), { status: 200 });
          case "treasuryFees": return new Response(JSON.stringify({ result: enc("treasuryFees", 5_000_000_000_000_000n) }), { status: 200 });
          case "claimTreasuryFees": return new Response(JSON.stringify({ result: "0x" }), { status: 200 });
          case "tokenCount": return new Response(JSON.stringify({ result: enc("tokenCount", 0n) }), { status: 200 });
          case "allowedQuoteCount": return new Response(JSON.stringify({ result: enc("allowedQuoteCount", 1n) }), { status: 200 });
          case "allowedQuotes": return new Response(JSON.stringify({ result: enc("allowedQuotes", USDC) }), { status: 200 });
          case "treasuryFeesQuote": return new Response(JSON.stringify({ result: enc("treasuryFeesQuote", 500_000n) }), { status: 200 });
          case "claimTreasuryFeesQuote": return new Response(JSON.stringify({ result: "0x" }), { status: 200 });
          default: return new Response(JSON.stringify({ error: { code: 3, message: "revert" } }), { status: 200 });
        }
      }
      throw new Error("unexpected " + method);
    },
  });

  const dir = mkdtempSync(join(tmpdir(), "keeper-m1-"));
  const cfg = loadConfig(
    {
      OKPAD_KEEPER_PRIVATE_KEY: "0x" + "01".repeat(32),
      KEEPER_FACTORY: FACTORY,
      KEEPER_DIVIDEND_FACTORY: DF,
      KEEPER_LP_LOCKER: LOCKER,
      KEEPER_FEE_ROUTER: FEEROUTER,
      KEEPER_START_BLOCK: "1",
      KEEPER_STATE_PATH: join(dir, "state.json"),
      KEEPER_LIVE_PRICES: "false",
      KEEPER_TX_TIMEOUT_MS: "10",
    },
    { execute: true },
  );
  const adapter = new AutoDividendAdapter(cfg);
  const account = privateKeyToAccount(cfg.privateKey!);
  const executor = new TxExecutor({
    rpc,
    chainId: 196,
    dryRun: false,
    account,
    gasLimitBufferBps: cfg.gasLimitBufferBps,
    txTimeoutMs: 10,
    maxAttempts: 1,
    sleep: async () => {},
  });

  const report = await runOnce({ rpc, config: cfg, adapter, executor, persistState: true });
  assert.equal(uniqueRawTxs.size, 1, "must NOT sign/send a second tx after the first timed out as pending");
  assert.equal(report.treasuryOutcomes.length, 1);
  assert.ok(report.deferred.some((d) => d.reason.includes("paused after pending tx")));
  assert.equal(reportHasFailure(report), false, "pending tx must NOT fail the job");
});

test("B1: one failing token out of two backs off and warns without failing the job", async () => {
  const { reportHasFailure } = await import("../src/runner.js");
  const BAD_POOL = A(0xbad1);
  const GOOD_POOL = A(0x600d);
  const T_BAD = A(0x7001);
  const T_GOOD = A(0x7002);
  const enc = (name: string, result: unknown) => {
    const item = ALL_ABI.find((x) => x.type === "function" && x.name === name)!;
    return encodeFunctionResult({ abi: [item], functionName: name, result } as never);
  };

  let badRewardCalls = 0;
  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      const { method, params } = body;
      if (method === "eth_chainId") return new Response(JSON.stringify({ result: "0xc4" }), { status: 200 });
      if (method === "eth_blockNumber") return new Response(JSON.stringify({ result: "0x10" }), { status: 200 });
      if (method === "eth_gasPrice") return new Response(JSON.stringify({ result: "0x1312d01" }), { status: 200 });
      if (method === "eth_getBalance") return new Response(JSON.stringify({ result: "0x" + (10_000_000_000_000_000n).toString(16) }), { status: 200 });
      if (method === "eth_getCode") return new Response(JSON.stringify({ result: "0x6080" }), { status: 200 });
      if (method === "eth_getBlockByNumber") return new Response(JSON.stringify({ result: { hash: "0x" + "dd".repeat(32), timestamp: "0x100" } }), { status: 200 });
      if (method === "eth_getLogs") return new Response(JSON.stringify({ result: [] }), { status: 200 });
      if (method === "eth_estimateGas") return new Response(JSON.stringify({ result: "0x186a0" }), { status: 200 });
      if (method === "eth_call") {
        const tx = params[0] as { to: string; data: Hex };
        const d = decodeFunctionData({ abi: ALL_ABI, data: tx.data });
        const to = tx.to.toLowerCase();
        if (to === BAD_POOL.toLowerCase() && d.functionName === "rewardAsset") {
          badRewardCalls++;
          return new Response(JSON.stringify({ error: { code: 3, message: "execution reverted: broken pool" } }), { status: 200 });
        }
        switch (d.functionName) {
          case "poolCount": return new Response(JSON.stringify({ result: enc("poolCount", 2n) }), { status: 200 });
          case "poolAt": return new Response(JSON.stringify({ result: enc("poolAt", BigInt(d.args![0] as bigint) === 0n ? BAD_POOL : GOOD_POOL) }), { status: 200 });
          case "launchToken": return new Response(JSON.stringify({ result: enc("launchToken", to === BAD_POOL.toLowerCase() ? T_BAD : T_GOOD) }), { status: 200 });
          case "v3Pool": return new Response(JSON.stringify({ result: enc("v3Pool", V3) }), { status: 200 });
          case "rewardAsset": return new Response(JSON.stringify({ result: enc("rewardAsset", A(0)) }), { status: 200 });
          case "creatorFees": return new Response(JSON.stringify({ result: enc("creatorFees", 0n) }), { status: 200 });
          case "currentRoundInfo": return new Response(JSON.stringify({ result: enc("currentRoundInfo", [1n, 0n, 0n, 1000n, 0n, 0n, 0n]) }), { status: 200 });
          case "streamInfo": return new Response(JSON.stringify({ result: enc("streamInfo", [A(0), 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 100n]) }), { status: 200 });
          case "batchPendingRewards": return new Response(JSON.stringify({ result: enc("batchPendingRewards", []) }), { status: 200 });
          case "mainToken": return new Response(JSON.stringify({ result: enc("mainToken", A(0)) }), { status: 200 });
          case "tokenCount": return new Response(JSON.stringify({ result: enc("tokenCount", 0n) }), { status: 200 });
          default: return new Response(JSON.stringify({ error: { code: 3, message: "revert" } }), { status: 200 });
        }
      }
      throw new Error("unexpected " + method);
    },
  });

  const dir = mkdtempSync(join(tmpdir(), "keeper-b1-"));
  const cfg = loadConfig(
    {
      KEEPER_FACTORY: FACTORY,
      KEEPER_DIVIDEND_FACTORY: DF,
      KEEPER_LP_LOCKER: LOCKER,
      KEEPER_FEE_ROUTER: FEEROUTER,
      KEEPER_START_BLOCK: "1",
      KEEPER_STATE_PATH: join(dir, "state.json"),
      KEEPER_VERIFY_BALANCES: "false",
      KEEPER_LIVE_PRICES: "false",
    },
    { execute: false },
  );
  const adapter = new AutoDividendAdapter(cfg);
  const executor = new TxExecutor({
    rpc,
    chainId: 196,
    dryRun: true,
    simulationSender: A(0x4ee9e7),
    gasLimitBufferBps: cfg.gasLimitBufferBps,
    txTimeoutMs: 1000,
    maxAttempts: 1,
    sleep: async () => {},
  });

  // Tick 1: T_BAD fails & is backed off; T_GOOD succeeds -> NOT a run-wide failure
  const r1 = await runOnce({ rpc, config: cfg, adapter, executor, persistState: true });
  assert.equal(reportHasFailure(r1), false, "one failing token out of two must NOT fail the job");
  assert.ok(r1.tokens[0]!.error);
  assert.equal(r1.tokens[1]!.error, undefined);
  assert.equal(badRewardCalls, 1);

  // Tick 2: T_BAD is skipped due to backoff (no RPC call to bad pool's rewardAsset)
  const r2 = await runOnce({ rpc, config: cfg, adapter, executor, persistState: true });
  assert.equal(reportHasFailure(r2), false);
  assert.equal(badRewardCalls, 1, "backed-off token must not be retried before nextRetryAt");
  assert.ok(r2.tokens[0]!.notes.some((n) => n.includes("backed off")));
});

test("multi-address getLogs splits address list automatically when RPC rejects too many addresses", async () => {
  const { scanMultiAddressLogs, applyTransfers } = await import("../src/holders.js");
  const addrs = [A(0x101), A(0x102), A(0x103), A(0x104)];
  const batchSizes: number[] = [];

  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    maxRetries: 2,
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      if (body.method === "eth_getCode") return new Response(JSON.stringify({ result: "0x6080" }), { status: 200 });
      if (body.method === "eth_getBlockByNumber") return new Response(JSON.stringify({ result: { hash: "0x" + "ee".repeat(32) } }), { status: 200 });
      if (body.method === "eth_getLogs") {
        const a = body.params[0].address;
        const len = Array.isArray(a) ? a.length : 1;
        batchSizes.push(len);
        if (len > 2) {
          return new Response(
            JSON.stringify({ code: -32602, message: "too many addresses in filter" }),
            { status: 400 },
          );
        }
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      throw new Error("unexpected " + body.method);
    },
  });

  const targets = addrs.map((address) => ({
    address,
    state: emptyScanState(),
    resetState: () => emptyScanState(),
    applyLogs: (s: ReturnType<typeof emptyScanState>, logs: any[]) => applyTransfers(s.balances, logs, s.seen),
  }));

  const res = await scanMultiAddressLogs({
    rpc,
    targets,
    topic0: TRANSFER_TOPIC,
    startBlock: 1n,
    toBlock: 50n,
    chunkSize: 100n,
  });
  assert.deepEqual(batchSizes, [4, 2, 2], "should try 4, split into 2 + 2");
  for (const a of addrs) assert.equal(res.complete.get(a.toLowerCase()), true);
});

test("buyback phase no-ops when mainToken is 0x0, and simulates pokeBuyback + convertQuoteToBuyback when locked", async () => {
  const MAIN = A(0x9999);
  const enc = (name: string, result: unknown) => {
    const item = ALL_ABI.find((x) => x.type === "function" && x.name === name)!;
    return encodeFunctionResult({ abi: [item], functionName: name, result } as never);
  };

  let lockedMain: Address = A(0);
  let pokeRevertsCooldown = false;

  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      const { method, params } = body;
      if (method === "eth_chainId") return new Response(JSON.stringify({ result: "0xc4" }), { status: 200 });
      if (method === "eth_blockNumber") return new Response(JSON.stringify({ result: "0x10" }), { status: 200 });
      if (method === "eth_gasPrice") return new Response(JSON.stringify({ result: "0x1312d01" }), { status: 200 });
      if (method === "eth_getBalance") return new Response(JSON.stringify({ result: "0x" + (10_000_000_000_000_000n).toString(16) }), { status: 200 });
      if (method === "eth_estimateGas") return new Response(JSON.stringify({ result: "0x186a0" }), { status: 200 });
      if (method === "eth_call") {
        const d = decodeFunctionData({ abi: ALL_ABI, data: params[0].data });
        switch (d.functionName) {
          case "poolCount": return new Response(JSON.stringify({ result: enc("poolCount", 0n) }), { status: 200 });
          case "mainToken": return new Response(JSON.stringify({ result: enc("mainToken", lockedMain) }), { status: 200 });
          case "tokenCount": return new Response(JSON.stringify({ result: enc("tokenCount", 0n) }), { status: 200 });
          case "allowedQuoteCount": return new Response(JSON.stringify({ result: enc("allowedQuoteCount", 1n) }), { status: 200 });
          case "allowedQuotes": return new Response(JSON.stringify({ result: enc("allowedQuotes", USDC) }), { status: 200 });
          case "pendingBuybackQuote": return new Response(JSON.stringify({ result: enc("pendingBuybackQuote", 2_000_000n) }), { status: 200 });
          case "quoteConversionRoutes": return new Response(JSON.stringify({ result: enc("quoteConversionRoutes", [A(0), 500, 0, 100, 0n, 1_000_000n, 100_000_000n]) }), { status: 200 });
          case "convertQuoteToBuyback": return new Response(JSON.stringify({ result: enc("convertQuoteToBuyback", [2_000_000n, 10n ** 16n, 0n]) }), { status: 200 });
          case "canPokeBuyback": return new Response(JSON.stringify({ result: enc("canPokeBuyback", [true, 5n * 10n ** 16n, 0n]) }), { status: 200 });
          case "pokeBuyback":
            if (pokeRevertsCooldown) {
              return new Response(JSON.stringify({ error: { code: 3, message: "execution reverted: CooldownNotElapsed()" } }), { status: 200 });
            }
            return new Response(JSON.stringify({ result: enc("pokeBuyback", [5n * 10n ** 16n, 1000n, 0n]) }), { status: 200 });
          default: return new Response(JSON.stringify({ error: { code: 3, message: "revert" } }), { status: 200 });
        }
      }
      throw new Error("unexpected " + method);
    },
  });

  const dir = mkdtempSync(join(tmpdir(), "keeper-bb-"));
  const cfg = loadConfig(
    {
      KEEPER_FACTORY: FACTORY,
      KEEPER_DIVIDEND_FACTORY: DF,
      KEEPER_LP_LOCKER: LOCKER,
      KEEPER_FEE_ROUTER: FEEROUTER,
      KEEPER_START_BLOCK: "1",
      KEEPER_STATE_PATH: join(dir, "state.json"),
      KEEPER_LIVE_PRICES: "false",
      KEEPER_SWEEP_TREASURY: "false",
      KEEPER_COLLECT_STANDARD_TOKENS: "false",
    },
    { execute: false },
  );
  const adapter = new AutoDividendAdapter(cfg);
  const executor = new TxExecutor({
    rpc,
    chainId: 196,
    dryRun: true,
    simulationSender: A(0x4ee9e7),
    gasLimitBufferBps: cfg.gasLimitBufferBps,
    txTimeoutMs: 1000,
    maxAttempts: 1,
    sleep: async () => {},
  });

  // 1. mainToken == 0x0 -> clean no-op
  const r0 = await runOnce({ rpc, config: cfg, adapter, executor, persistState: true });
  assert.equal(r0.buybackOutcomes.length, 0);

  // 2. mainToken locked -> simulates convertQuoteToBuyback + pokeBuyback
  lockedMain = MAIN;
  const r1 = await runOnce({ rpc, config: cfg, adapter, executor, persistState: true });
  assert.equal(r1.buybackOutcomes.length, 2);
  assert.equal(r1.buybackOutcomes[0]!.status, "simulated");
  assert.equal(r1.buybackOutcomes[1]!.status, "simulated");

  // 3. CooldownNotElapsed revert is treated as a benign skip
  pokeRevertsCooldown = true;
  const r2 = await runOnce({ rpc, config: cfg, adapter, executor, persistState: true });
  const poke = r2.buybackOutcomes.find((o) => o.label.startsWith("pokeBuyback"));
  assert.equal(poke!.status, "skipped");
});

test("bbc6559 buyback: grows oracle toward 2000 in 100-slot chunks, handles PartialFillTooSmall (raw selector) & unconfigured routes quietly with backoff", async () => {
  const MAIN = A(0x9999);
  const MAIN_POOL = A(0x3399);
  const WGOOGLX = "0xf8c5308F80E459bb53d9EbE689854d9cBb2Caa6f" as Address;
  const enc = (name: string, result: unknown) => {
    const item = ALL_ABI.find((x) => x.type === "function" && x.name === name)!;
    return encodeFunctionResult({ abi: [item], functionName: name, result } as never);
  };

  let growArg: number | null = null;
  let pokeSimCalls = 0;
  let googlRouteReads = 0;

  const rpc = new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      const { method, params } = body;
      if (method === "eth_chainId") return new Response(JSON.stringify({ result: "0xc4" }), { status: 200 });
      if (method === "eth_blockNumber") return new Response(JSON.stringify({ result: "0x10" }), { status: 200 });
      if (method === "eth_gasPrice") return new Response(JSON.stringify({ result: "0x1312d01" }), { status: 200 });
      if (method === "eth_getBalance") return new Response(JSON.stringify({ result: "0x" + (10_000_000_000_000_000n).toString(16) }), { status: 200 });
      if (method === "eth_estimateGas") return new Response(JSON.stringify({ result: "0x186a0" }), { status: 200 });
      if (method === "eth_call") {
        const d = decodeFunctionData({ abi: ALL_ABI, data: params[0].data });
        switch (d.functionName) {
          case "poolCount": return new Response(JSON.stringify({ result: enc("poolCount", 0n) }), { status: 200 });
          case "mainToken": return new Response(JSON.stringify({ result: enc("mainToken", MAIN) }), { status: 200 });
          case "TARGET_ORACLE_CARDINALITY": return new Response(JSON.stringify({ result: enc("TARGET_ORACLE_CARDINALITY", 2000) }), { status: 200 });
          case "getTokenInfo":
            return new Response(JSON.stringify({ result: enc("getTokenInfo", {
              token: MAIN, creator: ALICE, feeRecipient: ALICE, name: "Main", symbol: "OKP", metadataURI: "",
              createdAt: 0n, pool: MAIN_POOL, positionId: 1n, startingMcOkb: 0n, tokenIsToken0: true,
              quote: WOKB, startingMc: 0n, extraTaxBps: 0, quoteDecimals: 18,
            }) }), { status: 200 });
          case "slot0": return new Response(JSON.stringify({ result: enc("slot0", [1n << 96n, 0, 0, 600, 600, 0, true]) }), { status: 200 });
          case "growMainPoolOracle":
            growArg = Number(d.args![0]);
            return new Response(JSON.stringify({ result: "0x" }), { status: 200 });
          case "tokenCount": return new Response(JSON.stringify({ result: enc("tokenCount", 0n) }), { status: 200 });
          case "allowedQuoteCount": return new Response(JSON.stringify({ result: enc("allowedQuoteCount", 1n) }), { status: 200 });
          case "allowedQuotes": return new Response(JSON.stringify({ result: enc("allowedQuotes", WGOOGLX) }), { status: 200 });
          case "pendingBuybackQuote": return new Response(JSON.stringify({ result: enc("pendingBuybackQuote", 10n ** 18n) }), { status: 200 });
          case "quoteConversionRoutes":
            googlRouteReads++;
            // Unconfigured route (poolFee == 0)
            return new Response(JSON.stringify({ result: enc("quoteConversionRoutes", [A(0), 0, 0, 0, 0n, 0n, 0n]) }), { status: 200 });
          case "canPokeBuyback": return new Response(JSON.stringify({ result: enc("canPokeBuyback", [true, 5n * 10n ** 16n, 0n]) }), { status: 200 });
          case "pokeBuyback":
            pokeSimCalls++;
            // Raw 4-byte selector keccak256("PartialFillTooSmall()")[0..4] = 0x39909b79 (as returned by X Layer RPC / anvil)
            return new Response(JSON.stringify({ error: { code: 3, message: "execution reverted: custom error 0x39909b79", data: "0x39909b79" } }), { status: 200 });
          default: return new Response(JSON.stringify({ error: { code: 3, message: "revert" } }), { status: 200 });
        }
      }
      throw new Error("unexpected " + method);
    },
  });

  const dir = mkdtempSync(join(tmpdir(), "keeper-bb-final-"));
  const cfg = loadConfig(
    {
      KEEPER_FACTORY: FACTORY,
      KEEPER_DIVIDEND_FACTORY: DF,
      KEEPER_LP_LOCKER: LOCKER,
      KEEPER_FEE_ROUTER: FEEROUTER,
      KEEPER_START_BLOCK: "1",
      KEEPER_STATE_PATH: join(dir, "state.json"),
      KEEPER_LIVE_PRICES: "false",
      KEEPER_SWEEP_TREASURY: "false",
      KEEPER_COLLECT_STANDARD_TOKENS: "false",
    },
    { execute: false },
  );
  const adapter = new AutoDividendAdapter(cfg);
  const executor = new TxExecutor({
    rpc,
    chainId: 196,
    dryRun: true,
    simulationSender: A(0x4ee9e7),
    gasLimitBufferBps: cfg.gasLimitBufferBps,
    txTimeoutMs: 1000,
    maxAttempts: 1,
    sleep: async () => {},
  });

  // Tick 1: grows oracle 600 -> 800, skips unconfigured wGOOGLx quietly + backs off, skips PartialFillTooSmall + backs off
  const r1 = await runOnce({ rpc, config: cfg, adapter, executor, persistState: true });
  assert.equal(growArg, 700, "should grow oracle in 100-slot chunk (600 -> 700)");
  assert.equal(googlRouteReads, 1);
  assert.ok(pokeSimCalls >= 1);
  const pokeAfterTick1 = pokeSimCalls;
  const pokeOutcome = r1.buybackOutcomes.find((o) => o.label.startsWith("pokeBuyback"));
  assert.equal(pokeOutcome?.status, "skipped");
  assert.equal(r1.errors.length, 0);

  // Tick 2: both wGOOGLx and poke are quietly backed off (no repeated RPC spam)
  await runOnce({ rpc, config: cfg, adapter, executor, persistState: true });
  assert.equal(googlRouteReads, 1, "unconfigured wGOOGLx should be backed off on tick 2");
  assert.equal(pokeSimCalls, pokeAfterTick1, "PartialFillTooSmall poke should be backed off on tick 2");
});
