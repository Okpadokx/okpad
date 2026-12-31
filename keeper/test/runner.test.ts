import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeFunctionData,
  encodeFunctionResult,
  pad,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { RpcClient } from "../src/rpc.js";
import { loadConfig } from "../src/config.js";
import { runOnce } from "../src/runner.js";
import { TxExecutor } from "../src/tx.js";
import { AutoDividendAdapter, dividendPoolAbi, autoDividendFactoryAbi } from "../src/autoAdapter.js";
import { dividendFactoryAbi, erc20Abi, factoryAbi, feeRouterAbi, lpLockerAbi, TRANSFER_TOPIC } from "../src/abis.js";

const A = (n: number | string) => ("0x" + BigInt(n).toString(16).padStart(40, "0")) as Address;

const FACTORY = A(0xf1);
const DF = A(0xd1);
const LOCKER = A(0x10c);
const FEEROUTER = A(0xfe);
const TOKEN = A(0x7011);
const POOL = A(0xd001);
const V3 = A(0x3301);
const V3B = A(0x3302);
const V3FACTORY = A(0x3fac);
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address;
const ALICE = A(0xa11ce);
const BOB = A(0xb0b);
const CAROL = A(0xca401);

const ALL_ABI = [
  ...factoryAbi,
  ...dividendFactoryAbi,
  ...autoDividendFactoryAbi,
  ...dividendPoolAbi,
  ...erc20Abi,
  ...feeRouterAbi,
  ...lpLockerAbi,
  ...parseAbi(["function allowedQuotes(uint256 index) view returns (address)"]),
] as const;

interface Sent {
  to: string;
  data: Hex;
  from?: string;
}

/** In-memory chain implementing the JSON-RPC methods the keeper uses. */
class FakeChain {
  sent: Sent[] = [];
  broadcasts = 0;
  pending = new Map<string, bigint>([
    [ALICE.toLowerCase(), 10n ** 15n], // 0.001 OKB
    [BOB.toLowerCase(), 5n * 10n ** 13n], // 0.00005 OKB, below 0.0001 threshold
    [CAROL.toLowerCase(), 2n * 10n ** 14n], // seller with 0 balance, 0.0002 OKB
  ]);
  credited = 10n ** 16n;
  syncReverts = false;
  nothingToCollect = false;
  earliestClose = 0n;
  keeperBalance = 10n ** 16n; // 0.01 OKB

  logs() {
    const mk = (from: Address, to: Address, v: bigint, block: number, i: number) => ({
      address: TOKEN,
      topics: [TRANSFER_TOPIC, pad(from), pad(to)],
      data: "0x" + v.toString(16),
      blockNumber: "0x" + block.toString(16),
      blockHash: "0xb" + block,
      transactionHash: "0x" + "22".repeat(32),
      transactionIndex: "0x0",
      logIndex: "0x" + i.toString(16),
    });
    return [
      mk(A(0), V3, 10n ** 27n, 10, 0),
      mk(V3, ALICE, 100n, 11, 1),
      mk(V3, BOB, 100n, 12, 2),
      mk(V3, CAROL, 100n, 13, 3),
      mk(CAROL, V3, 100n, 14, 4), // Carol sold all but still has accrued rewards
      mk(V3, V3B, 50n, 15, 5), // secondary pool holds tokens
    ];
  }

  handle(method: string, params: any[]): unknown {
    switch (method) {
      case "eth_chainId":
        return "0xc4";
      case "eth_blockNumber":
        return "0x1000";
      case "eth_gasPrice":
        return "0x1312d01";
      case "eth_getBalance":
        if (params[0].toLowerCase() === POOL.toLowerCase()) return "0x" + (10n ** 17n).toString(16);
        return "0x" + this.keeperBalance.toString(16);
      case "eth_getBlockByNumber":
        return { hash: "0xhash" + params[0], number: params[0], timestamp: "0x" + (3_000_000_000).toString(16) };
      case "eth_getLogs": {
        const f = params[0];
        const topic0 = f.topics?.[0]?.toLowerCase();
        return this.logs().filter((l) => BigInt(l.blockNumber) >= BigInt(f.fromBlock) && BigInt(l.blockNumber) <= BigInt(f.toBlock) && (!topic0 || l.topics[0]?.toLowerCase() === topic0));
      }
      case "eth_call":
      case "eth_estimateGas": {
        const tx = params[0] as Sent;
        this.sent.push({ to: tx.to.toLowerCase(), data: tx.data, from: tx.from });
        const result = this.call(tx);
        if (method === "eth_estimateGas") return "0x" + (100_000n).toString(16);
        return result;
      }
      case "eth_sendRawTransaction":
        this.broadcasts++;
        return "0x" + "33".repeat(32);
      default:
        throw new Error("unsupported " + method);
    }
  }

  call(tx: Sent): string {
    const d = decodeFunctionData({ abi: ALL_ABI, data: tx.data });
    const args = ((d.args ?? []) as unknown) as any[];
    const to = tx.to.toLowerCase();
    const enc = (name: string, result: unknown) => {
      const item = ALL_ABI.find((x) => x.type === "function" && x.name === name)!;
      return encodeFunctionResult({ abi: [item], functionName: name, result } as never);
    };
    switch (d.functionName as string) {
      case "poolCount":
        return enc("poolCount", 1n);
      case "poolAt":
        return enc("poolAt", POOL);
      case "launchToken":
        return enc("launchToken", TOKEN);
      case "v3Pool":
        return enc("v3Pool", V3);
      case "rewardAsset":
        return enc("rewardAsset", A(0));
      case "v3Factory":
        return enc("v3Factory", V3FACTORY);
      case "allowedQuoteCount":
        return enc("allowedQuoteCount", 1n);
      case "allowedQuotes":
        return enc("allowedQuotes", WOKB);
      case "getPool": {
        const fee = Number(args[2]);
        return enc("getPool", fee === 10000 ? V3 : fee === 3000 ? V3B : A(0));
      }
      case "balanceOf":
        return enc("balanceOf", String(args[0]).toLowerCase() === V3B.toLowerCase() ? 50n : 0n);
      case "isExcluded":
        return enc("isExcluded", false);
      case "creatorFees":
        return enc("creatorFees", this.credited);
      case "currentRoundInfo":
        return enc("currentRoundInfo", [1n, 0n, this.earliestClose, 1000n, 0n, 0n, 0n]);
      case "streamInfo":
        return enc("streamInfo", [A(0), 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 200n]);
      case "collectFeesForToken":
        if (this.nothingToCollect) throw Object.assign(new Error("revert"), { rpc: true });
        return "0x";
      case "syncRewards":
        if (this.syncReverts) throw new Error("revert");
      case "excludeV3Pool":
        return "0x";
      case "batchPendingRewards":
        return enc("batchPendingRewards", (args[0] as Address[]).map((a) => this.pending.get(a.toLowerCase()) ?? 0n));
      case "batchClaimFor":
        return enc("batchClaimFor", [BigInt((args[0] as Address[]).length), 0n]);
      case "__never__":
        break;
    }
    void to;
    throw Object.assign(new Error("execution reverted: unknown call " + d.functionName), { code: 3 });
  }
}

function client(chain: FakeChain): RpcClient {
  return new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      try {
        const result = chain.handle(body.method, body.params);
        return new Response(JSON.stringify({ result }), { status: 200 });
      } catch (e: any) {
        return new Response(JSON.stringify({ error: { code: 3, message: "execution reverted: " + ((e as Error).message === "revert" ? "InsufficientGasForCollection()" : "NothingToCollect()") } }), { status: 200 });
      }
    },
  });
}

function setup(chain: FakeChain, env: Record<string, string> = {}, execute = false) {
  const dir = mkdtempSync(join(tmpdir(), "keeper-"));
  const config = loadConfig(
    {
      KEEPER_FACTORY: FACTORY,
      KEEPER_DIVIDEND_FACTORY: DF,
      KEEPER_LP_LOCKER: LOCKER,
      KEEPER_FEE_ROUTER: FEEROUTER,
      KEEPER_START_BLOCK: "1",
      KEEPER_STATE_PATH: join(dir, "state.json"),
      KEEPER_VERIFY_BALANCES: "false",
      KEEPER_ROUND_CLOSE_THRESHOLD: "native:1000000000000000",
      KEEPER_MIN_PAYOUT: "native:100000000000000",
      ...env,
    },
    { execute },
  );
  const rpc = client(chain);
  const adapter = new AutoDividendAdapter(config);
  const account = config.privateKey ? privateKeyToAccount(config.privateKey) : undefined;
  const executor = new TxExecutor({
    rpc,
    chainId: 196,
    dryRun: config.dryRun,
    account,
    simulationSender: account?.address ?? A(0x4ee9e7),
    gasLimitBufferBps: config.gasLimitBufferBps,
    txTimeoutMs: 1000,
    maxAttempts: 2,
    sleep: async () => {},
  });
  return { config, rpc, adapter, executor };
}

test("dry-run closes the round, collects and pays holders above the payout threshold", async () => {
  const chain = new FakeChain();
  const s = setup(chain);
  const report = await runOnce({ ...s, persistState: true });
  assert.equal(report.dryRun, true);
  assert.equal(report.dividendTokens, 1); console.log(JSON.stringify(report.tokens[0]!.notes));
  const tr = report.tokens[0]!;
  const labels = tr.outcomes.map((o) => o.label);
  assert.ok(!labels.some((l) => l.startsWith("excludeV3Pool")), "excludeV3Pool must never be called");
    assert.ok(labels.some((l) => l.startsWith("syncRewards")), labels.join(" | "));
  assert.ok(!labels.some((l) => l.startsWith("collectFeesForToken")), "syncRewards collects LP fees itself");
  const payout = tr.outcomes.find((o) => o.label.startsWith("batchClaimFor"));
  assert.ok(payout, labels.join(" | "));
  assert.equal(payout!.status, "simulated");
  const call = chain.sent.find((c) => c.data.startsWith(payoutDataSelector()));
  const decoded = decodeFunctionData({ abi: dividendPoolAbi, data: call!.data });
  const users = (decoded.args![0] as Address[]).map((a) => a.toLowerCase()).sort();
  assert.deepEqual(users, [ALICE.toLowerCase(), CAROL.toLowerCase()].sort(), "Bob is below threshold; Carol (seller) included");
  assert.equal(tr.holders, 3); // Alice, Bob, and the secondary pool V3B (contracts count as holders)
  assert.equal(tr.candidates, 4); // + Carol ever-held
  assert.ok(tr.outcomes.every((o) => o.status !== "confirmed"));
  assert.equal(chain.broadcasts, 0);
});

function payoutDataSelector(): string {
  return "0x03107da7";
}

test("dry-run skips syncRewards when nothing is credited", async () => {
  const chain = new FakeChain();
  chain.credited = 0n;
  const s = setup(chain);
  const report = await runOnce({ ...s });
  const labels = report.tokens[0]!.outcomes.map((o) => o.label);
  assert.ok(!labels.some((l) => l.startsWith("syncRewards")));
});

test("syncRewards revert (InsufficientGasForCollection) is reported as a failure, not skipped", async () => {
  const chain = new FakeChain();
  chain.syncReverts = true;
  const s = setup(chain);
  const report = await runOnce({ ...s });
  const sync = report.tokens[0]!.outcomes.find((o) => o.label.startsWith("syncRewards"));
  assert.equal(sync!.status, "failed");
});

test("round is not closed before the on-chain earliest close time", async () => {
  const chain = new FakeChain();
  chain.earliestClose = 4_000_000_000n;
  const s = setup(chain);
  const report = await runOnce({ ...s });
  const labels = report.tokens[0]!.outcomes.map((o) => o.label);
  assert.ok(!labels.some((l) => l.startsWith("syncRewards")), labels.join(" | "));
  assert.ok(report.tokens[0]!.notes.some((n) => n.includes("minimum round length")));
});

test("live mode warns on a keeper balance above an explicit ceiling and still runs", async () => {
  const chain = new FakeChain();
  chain.keeperBalance = 10n ** 18n; // 1 OKB
  const s = setup(
    chain,
    { OKPAD_KEEPER_PRIVATE_KEY: "0x" + "01".repeat(32), KEEPER_MAX_BALANCE_WEI: "20000000000000000" },
    true,
  );
  const report = await runOnce({ ...s });
  assert.equal(report.aborted, undefined);
  assert.ok(report.warnings.some((w) => /above the optional ceiling/.test(w)));
});

test("live mode allows large keeper balances by default when KEEPER_MAX_BALANCE_WEI is unset", async () => {
  const chain = new FakeChain();
  chain.keeperBalance = 10n ** 18n; // 1 OKB
  const s = setup(chain, { OKPAD_KEEPER_PRIVATE_KEY: "0x" + "01".repeat(32) }, true);
  const report = await runOnce({ ...s });
  assert.equal(report.aborted, undefined);
});

test("live mode without a key fails before doing anything", async () => {
  const chain = new FakeChain();
  const s = setup(chain, {}, true);
  await assert.rejects(runOnce({ ...s }), /OKPAD_KEEPER_PRIVATE_KEY/);
  assert.equal(chain.broadcasts, 0);
});

test("gas budget defers transactions beyond the run budget", async () => {
  const chain = new FakeChain();
  const s = setup(chain, { KEEPER_RUN_GAS_BUDGET: "150000" });
  const report = await runOnce({ ...s });
  assert.ok(report.deferred.length >= 1, JSON.stringify(report.deferred));
});

test("a failed initial simulation cannot send outside the gas budget", async () => {
  const chain = new FakeChain();
  const s = setup(chain);
  let executions = 0;
  s.executor.simulate = async () => { throw new Error("temporary RPC failure"); };
  s.executor.execute = async (request) => {
    executions++;
    return { label: request.label, to: request.to, status: "confirmed" };
  };
  const report = await runOnce({ ...s });
  assert.equal(executions, 0);
  assert.ok(report.tokens.some((row) => row.outcomes.some((outcome) =>
    outcome.status === "failed" && outcome.reason?.includes("temporary RPC failure"))));
  assert.equal(chain.broadcasts, 0);
});

test("threshold table covers all 29 quotes with ~$1.50 round close and ~$0.15 payout", async () => {
  const { loadThresholds } = await import("../src/thresholds.js");
  const t = loadThresholds();
  assert.equal(t.quotes.length, 29);
  for (const q of t.quotes) {
    assert.ok(BigInt(q.roundCloseThreshold) > 0n, q.symbol);
    assert.ok(BigInt(q.holderPayoutThreshold) > 0n, q.symbol);
    const ratio = Number(BigInt(q.roundCloseThreshold)) / Number(BigInt(q.holderPayoutThreshold));
    assert.ok(Math.abs(ratio - 10) < 0.1, q.symbol + " ratio " + ratio);
  }
});

test("threshold overrides and scaling", async () => {
  const { loadThresholds, thresholdFor } = await import("../src/thresholds.js");
  const { loadConfig, WOKB } = await import("../src/config.js");
  const t = loadThresholds();
  const usdc = "0xB6CEceAB302E2E4948951eE7843FC24E92933061" as Address;
  const base = loadConfig({}, {});
  assert.equal(thresholdFor(t, usdc, "roundClose", base), 1_500_000n);
  assert.equal(thresholdFor(t, usdc, "holderPayout", base), 150_000n);
  assert.equal(thresholdFor(t, WOKB, "holderPayout", base), 1_755_720_723_356_938n);
  const scaled = loadConfig({ KEEPER_THRESHOLD_SCALE_BPS: "20000" }, {});
  assert.equal(thresholdFor(t, usdc, "roundClose", scaled), 3_000_000n);
  const ovr = loadConfig({ KEEPER_ROUND_CLOSE_THRESHOLD: usdc + ":42", KEEPER_MIN_PAYOUT: "native:7" }, {});
  assert.equal(thresholdFor(t, usdc, "roundClose", ovr), 42n);
  assert.equal(thresholdFor(t, WOKB, "holderPayout", ovr), 7n);
});

test("below the round-close threshold nothing is collected or closed", async () => {
  const chain = new FakeChain();
  chain.credited = 10n ** 14n; // 0.0001 OKB
  const s = setup(chain);
  const report = await runOnce({ ...s });
  const labels = report.tokens[0]!.outcomes.map((o) => o.label);
  assert.ok(!labels.some((l) => l.startsWith("collectFeesForToken")), labels.join(" | "));
  assert.ok(!labels.some((l) => l.startsWith("syncRewards")), labels.join(" | "));
  assert.ok(report.tokens[0]!.notes.some((n) => n.includes("below threshold")));
});
