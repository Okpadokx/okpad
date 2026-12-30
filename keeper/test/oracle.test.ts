import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodeFunctionData, encodeFunctionResult, parseAbi, type Address, type Hex } from "viem";
import { RpcClient } from "../src/rpc.js";
import { loadConfig } from "../src/config.js";
import { dividendFactoryAbi, factoryAbi, lpLockerAbi } from "../src/abis.js";
import { dividendPoolAbi } from "../src/autoAdapter.js";
import {
  HIDDEN_TEST_TOKENS,
  clearParkedTokenFees,
  growPoolOracles,
  isHiddenTestToken,
  listLaunchPools,
  poolOracleAbi,
  twapAvailable,
  type LaunchPool,
} from "../src/oracle.js";
import type { PlannedCall } from "../src/adapters.js";
import type { TxOutcome } from "../src/tx.js";

const A = (n: number | string) => ("0x" + BigInt(n).toString(16).padStart(40, "0")) as Address;
const FACTORY = A(0xf1);
const DF = A(0xd1);
const LOCKER = A(0x10c);
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address;
const HIDDEN_DIV = "0x1c3bc7a3557321b1a1b154ac811610e21cb86be1" as Address;

interface Tok {
  token: Address;
  pool: Address;
  symbol: string;
  dividend: boolean;
  distributor: Address;
  next: number;
  cardinality: number;
  index: number;
  traded: boolean;
  pending: bigint;
  oldestTs: number;
}

const ABI = [...factoryAbi, ...dividendFactoryAbi, ...lpLockerAbi, ...poolOracleAbi, ...dividendPoolAbi] as const;

class Chain {
  now = 1_000_000;
  calls: { to: string; fn: string; args: readonly unknown[] }[] = [];
  constructor(public toks: Tok[]) {}
  tok(addr: string) {
    return this.toks.find((t) => t.token.toLowerCase() === addr.toLowerCase());
  }
  pool(addr: string) {
    return this.toks.find((t) => t.pool.toLowerCase() === addr.toLowerCase());
  }
  handle(method: string, params: any[]): unknown {
    if (method === "eth_getBlockByNumber") return { timestamp: "0x" + this.now.toString(16) };
    if (method !== "eth_call") throw new Error("unsupported " + method);
    const tx = params[0] as { to: string; data: Hex };
    const d = decodeFunctionData({ abi: ABI, data: tx.data });
    const args = (d.args ?? []) as readonly unknown[];
    const fn = d.functionName as string;
    this.calls.push({ to: tx.to.toLowerCase(), fn, args });
    const enc = (result: unknown) => {
      const item = ABI.find((x) => x.type === "function" && x.name === fn)!;
      return encodeFunctionResult({ abi: [item], functionName: fn, result } as never);
    };
    switch (fn) {
      case "tokenCount":
        return enc(BigInt(this.toks.length));
      case "tokenAt":
        return enc(this.toks[Number(args[0])]!.token);
      case "getTokenInfo": {
        const t = this.tok(String(args[0]))!;
        return enc({
          token: t.token, creator: A(0xc0), feeRecipient: t.dividend ? t.distributor : A(0xc0), name: t.symbol,
          symbol: t.symbol, metadataURI: "", createdAt: 0n, pool: t.pool, positionId: 1n, startingMcOkb: 0n,
          tokenIsToken0: true, quote: WOKB, startingMc: 0n, extraTaxBps: 0, quoteDecimals: 18,
        });
      }
      case "poolOf": {
        const t = this.tok(String(args[0]))!;
        return enc(t.dividend ? t.distributor : A(0));
      }
      case "predictPool":
        return enc(A(0));
      case "slot0": {
        const t = this.pool(tx.to)!;
        return enc([1n << 96n, 0, t.index, t.cardinality, t.next, 0, true]);
      }
      case "feeGrowthGlobal0X128":
        return enc(this.pool(tx.to)!.traded ? 5n : 0n);
      case "feeGrowthGlobal1X128":
        return enc(0n);
      case "pendingTokenFees":
        return enc(this.tok(String(args[0]))!.pending);
      case "observations": {
        const t = this.pool(tx.to)!;
        const i = Number(args[0]);
        const oldest = (t.index + 1) % t.cardinality;
        return enc([i === oldest ? t.oldestTs : t.oldestTs + 10, 0n, 0n, true]);
      }
      case "observe": {
        const t = this.pool(tx.to)!;
        const oldest = (t.index + 1) % t.cardinality;
        void oldest;
        if (this.now - t.oldestTs < Number((args[0] as number[])[0])) throw new Error("execution reverted: OLD");
        return enc([[0n, 0n], [0n, 0n]]);
      }
    }
    throw new Error("unknown " + fn);
  }
}

function rpcFor(chain: Chain): RpcClient {
  return new RpcClient({
    urls: ["https://fake.example"],
    sleep: async () => {},
    fetchFn: async (_u, init) => {
      const body = JSON.parse(String(init.body));
      try {
        return new Response(JSON.stringify({ result: chain.handle(body.method, body.params) }), { status: 200 });
      } catch (e) {
        return new Response(JSON.stringify({ error: { code: 3, message: (e as Error).message } }), { status: 200 });
      }
    },
  });
}

function cfg(env: Record<string, string> = {}) {
  return loadConfig({ KEEPER_FACTORY: FACTORY, KEEPER_DIVIDEND_FACTORY: DF, KEEPER_LP_LOCKER: LOCKER, ...env });
}

function recorder(status: TxOutcome["status"] = "simulated") {
  const calls: PlannedCall[] = [];
  const runCall = async (call: PlannedCall, outcomes: TxOutcome[]) => {
    calls.push(call);
    const o: TxOutcome = { label: call.label, to: call.to, status };
    outcomes.push(o);
    return o;
  };
  return { calls, runCall };
}

const base = (o: Partial<Tok> & Pick<Tok, "token" | "pool" | "symbol" | "dividend">): Tok => ({
  distributor: A(0),
  next: 32,
  cardinality: 32,
  index: 5,
  traded: false,
  pending: 0n,
  oldestTs: 999_990,
  ...o,
});

test("hidden test token list matches the website HIDDEN_EXPLORE_TOKENS list", () => {
  const web = readFileSync(new URL("../../../web/lib/config.ts", import.meta.url), "utf8");
  const block = web.slice(web.indexOf("HIDDEN_EXPLORE_TOKENS"), web.indexOf("]);", web.indexOf("HIDDEN_EXPLORE_TOKENS")));
  const addrs = [...block.matchAll(/0x[0-9a-fA-F]{40}/g)].map((m) => m[0].toLowerCase()).sort();
  assert.ok(addrs.length >= 11);
  assert.deepEqual([...HIDDEN_TEST_TOKENS].sort(), addrs);
  assert.equal(isHiddenTestToken(HIDDEN_DIV.toUpperCase().replace("0X", "0x")), true);
});

test("config defaults: target 300, one oracle growth per run, both phases on", () => {
  const c = cfg();
  assert.equal(c.oracleCardinalityTarget, 300);
  assert.equal(c.maxOracleGrowsPerRun, 1);
  assert.equal(c.growPoolOracles, true);
  assert.equal(c.clearParkedFees, true);
});

test("oracle growth: every launch pool below 300, dividend first, hidden skipped, cap 1 per run", async () => {
  const chain = new Chain([
    base({ token: A(0x5701), pool: A(0xaaa1), symbol: "STDTRADED", dividend: false, traded: true }),
    base({ token: A(0x5702), pool: A(0xaaa2), symbol: "STDIDLE", dividend: false }),
    base({ token: A(0xd701), pool: A(0xaaa3), symbol: "DIV", dividend: true, distributor: A(0xd0d0) }),
    base({ token: HIDDEN_DIV, pool: A(0xaaa4), symbol: "V15DIV", dividend: true, distributor: A(0xd0d1) }),
    base({ token: A(0xd702), pool: A(0xaaa5), symbol: "DIVDONE", dividend: true, distributor: A(0xd0d2), next: 300 }),
  ]);
  const rpc = rpcFor(chain);
  const config = cfg();
  const pools = await listLaunchPools(rpc, config, 100n);
  assert.equal(pools.length, 5);
  assert.equal(pools.filter((p) => p.dividend).length, 3);

  const rec = recorder();
  const out: TxOutcome[] = [];
  await growPoolOracles({ rpc, config, snapshot: 100n, pools, runCall: rec.runCall, outcomes: out, log: () => {} });
  assert.equal(rec.calls.length, 1, "per-run cap of 1");
  assert.equal(rec.calls[0]!.to.toLowerCase(), A(0xaaa3).toLowerCase(), "dividend pool grown first");
  const decoded = decodeFunctionData({ abi: poolOracleAbi, data: rec.calls[0]!.data });
  assert.equal(decoded.functionName, "increaseObservationCardinalityNext");
  assert.equal(Number((decoded.args as readonly unknown[])[0]), 300);

  const rec2 = recorder();
  await growPoolOracles({ rpc, config: cfg({ KEEPER_MAX_ORACLE_GROWS_PER_RUN: "5" }), snapshot: 100n, pools, runCall: rec2.runCall, outcomes: [], log: () => {} });
  const targets = rec2.calls.map((c) => c.to.toLowerCase()).sort();
  assert.deepEqual(targets, [A(0xaaa1).toLowerCase(), A(0xaaa2).toLowerCase(), A(0xaaa3).toLowerCase()].sort(), "DIV, traded standard and idle standard; hidden and already-300 skipped");
});

test("parked fees: cleared only when TWAP available, via syncRewards (dividend) or collectFeesForToken (standard), hidden skipped", async () => {
  const chain = new Chain([
    // oldest observation 70s ago -> TWAP available
    base({ token: A(0xd701), pool: A(0xaaa3), symbol: "DIV", dividend: true, distributor: A(0xd0d0), pending: 100n, oldestTs: 1_000_000 - 70 }),
    base({ token: A(0x5701), pool: A(0xaaa1), symbol: "STD", dividend: false, traded: true, pending: 100n, oldestTs: 1_000_000 - 70 }),
    // oldest observation 20s ago -> TWAP unavailable, leave parked
    base({ token: A(0x5703), pool: A(0xaaa6), symbol: "STDBUSY", dividend: false, traded: true, pending: 100n, oldestTs: 1_000_000 - 20 }),
    base({ token: HIDDEN_DIV, pool: A(0xaaa4), symbol: "V15DIV", dividend: true, distributor: A(0xd0d1), pending: 100n, oldestTs: 1_000_000 - 70 }),
    base({ token: A(0x5704), pool: A(0xaaa7), symbol: "STDNOPARK", dividend: false, traded: true, pending: 0n }),
  ]);
  const rpc = rpcFor(chain);
  (rpc as unknown as { blockNumber: () => Promise<bigint> }).blockNumber = async () => 100n;
  const config = cfg();
  const pools: LaunchPool[] = await listLaunchPools(rpc, config, 100n);
  assert.equal(await twapAvailable(rpc, A(0xaaa3), 100n), true);
  assert.equal(await twapAvailable(rpc, A(0xaaa6), 100n), false);
  const rec = recorder();
  const parkedWarnings: string[] = [];
  await clearParkedTokenFees({ rpc, config, pools, runCall: rec.runCall, outcomes: [], log: () => {}, warnings: parkedWarnings });
  assert.deepEqual(parkedWarnings.filter((w) => w.includes("STDBUSY")).length, 1, parkedWarnings.join(" | "));
  // A dry-run simulation does not change pendingTokenFees, and a successful simulation does not
  // prove the swap worked, so DIV and STD stay reported as parked (clearance unverified).
  assert.deepEqual(parkedWarnings.filter((w) => w.includes(" (0x000000000000000000000000000000000000d701)")).length, 1, parkedWarnings.join(" | "));
  assert.deepEqual(parkedWarnings.filter((w) => w.includes("STD (")).length, 1, parkedWarnings.join(" | "));
  assert.equal(parkedWarnings.length, 3, parkedWarnings.join(" | "));
  const recFail = recorder("reverted");
  const failWarnings: string[] = [];
  await clearParkedTokenFees({ rpc, config, pools, runCall: recFail.runCall, outcomes: [], log: () => {}, warnings: failWarnings });
  assert.equal(failWarnings.length, 3, failWarnings.join(" | "));
  const labels = rec.calls.map((c) => c.label);
  assert.equal(rec.calls.length, 2, labels.join(" | "));
  const div = rec.calls.find((c) => c.label.startsWith("syncRewards (clear parked"));
  assert.ok(div);
  assert.equal(div!.to.toLowerCase(), A(0xd0d0).toLowerCase());
  assert.ok((div!.minGasLimit ?? 0n) >= 2_000_000n);
  const std = rec.calls.find((c) => c.label.startsWith("collectFeesForToken (clear parked"));
  assert.ok(std);
  assert.equal(std!.to.toLowerCase(), LOCKER.toLowerCase());
  assert.ok(!labels.some((l) => l.includes("STDBUSY")));
  assert.ok(!rec.calls.some((c) => c.to.toLowerCase() === A(0xd0d1).toLowerCase()), "hidden dividend pool untouched");
});

test("parked fees: a simulated clear that leaves fees parked keeps the warning", async () => {
  const chain = new Chain([
    base({ token: A(0x5701), pool: A(0xaaa1), symbol: "STD", dividend: false, traded: true, pending: 100n, oldestTs: 1_000_000 - 70 }),
    base({ token: A(0xd701), pool: A(0xaaa3), symbol: "DIV", dividend: true, distributor: A(0xd0d0), pending: 250n, oldestTs: 1_000_000 - 70 }),
  ]);
  const rpc = rpcFor(chain);
  (rpc as unknown as { blockNumber: () => Promise<bigint> }).blockNumber = async () => 100n;
  const config = cfg();
  const pools: LaunchPool[] = await listLaunchPools(rpc, config, 100n);
  // The mock chain never changes pendingTokenFees, like a simulation whose swap failed and was caught.
  const rec = recorder("simulated");
  const warnings: string[] = [];
  await clearParkedTokenFees({ rpc, config, pools, runCall: rec.runCall, outcomes: [], log: () => {}, warnings });
  assert.equal(rec.calls.length, 2);
  assert.equal(warnings.length, 2, warnings.join(" | "));
  assert.ok(warnings.some((w) => w.includes("STD (") && w.includes("pending=100")), warnings.join(" | "));
  assert.ok(warnings.some((w) => w.includes("DIV (") && w.includes("pending=250")), warnings.join(" | "));
  assert.ok(warnings.every((w) => w.includes("still parked")), "CLI alert filter matches 'still parked'");
});

test("parked fees: a confirmed clear warns only while pending fees remain", async () => {
  const mk = () =>
    new Chain([
      base({ token: A(0x5701), pool: A(0xaaa1), symbol: "STD", dividend: false, traded: true, pending: 100n, oldestTs: 1_000_000 - 70 }),
    ]);
  // Confirmed, but the swap failed inside the locker and fees stayed parked.
  {
    const rpc = rpcFor(mk());
    (rpc as unknown as { blockNumber: () => Promise<bigint> }).blockNumber = async () => 100n;
    const pools = await listLaunchPools(rpc, cfg(), 100n);
    const warnings: string[] = [];
    await clearParkedTokenFees({ rpc, config: cfg(), pools, runCall: recorder("confirmed").runCall, outcomes: [], log: () => {}, warnings });
    assert.equal(warnings.length, 1, warnings.join(" | "));
  }
  // Confirmed and pending is now zero: no warning.
  {
    const chain = mk();
    const rpc = rpcFor(chain);
    (rpc as unknown as { blockNumber: () => Promise<bigint> }).blockNumber = async () => 100n;
    const pools = await listLaunchPools(rpc, cfg(), 100n);
    const inner = recorder("confirmed");
    const runCall = async (call: PlannedCall, outcomes: TxOutcome[]) => {
      const o = await inner.runCall(call, outcomes);
      for (const t of (chain as unknown as { toks?: Tok[] }).toks ?? []) t.pending = 0n;
      return o;
    };
    const warnings: string[] = [];
    await clearParkedTokenFees({ rpc, config: cfg(), pools, runCall, outcomes: [], log: () => {}, warnings });
    // Only meaningful if the mock exposes its tokens; otherwise skip the zero check.
    if ((chain as unknown as { toks?: Tok[] }).toks) assert.equal(warnings.length, 0, warnings.join(" | "));
  }
});

test("dry runs do not persist alert state", () => {
  const src = readFileSync(new URL("../../../keeper/src/cli.ts", import.meta.url), "utf8");
  const idx = src.indexOf("persisted.alerts = alerter.snapshot()");
  assert.ok(idx > 0);
  const before = src.slice(Math.max(0, idx - 400), idx);
  assert.match(before, /if \(!config\.dryRun\) \{/);
});
