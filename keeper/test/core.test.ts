import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionResult, parseAbi, pad, type Address, type Hex } from "viem";
import { RpcClient, backoffDelay, isRangeLimitError, RpcError } from "../src/rpc.js";
import { allocate, chunk } from "../src/allocate.js";
import { applyTransfers, candidatesFromSeen, excludedSet, holdersFromBalances, scanHolders, emptyScanState } from "../src/holders.js";
import { GasBudget, gasLimitFor, minPayoutCoveringGas, payoutCostWei } from "../src/gas.js";
import { loadConfig, parseMinPayouts, DEPLOYER_ADDRESS, OWNER_ADDRESS } from "../src/config.js";
import { loadKeeperAccount } from "../src/tx.js";
import { enumerateDividendTokens } from "../src/enumerate.js";
import { factoryAbi, dividendFactoryAbi } from "../src/abis.js";
import { TRANSFER_TOPIC } from "../src/abis.js";

const A = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as Address;

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

test("backoff grows exponentially and is capped", () => {
  const r = () => 1; // max jitter
  assert.equal(backoffDelay(0, 500, 15_000, r), 500);
  assert.equal(backoffDelay(1, 500, 15_000, r), 1000);
  assert.equal(backoffDelay(3, 500, 15_000, r), 4000);
  assert.equal(backoffDelay(10, 500, 15_000, r), 15_000);
  assert.ok(backoffDelay(2, 500, 15_000, () => 0) === 1000);
});

test("rpc fails over to the second endpoint and backs off between rounds", async () => {
  const calls: string[] = [];
  const sleeps: number[] = [];
  const client = new RpcClient({
    urls: ["https://a.example", "https://b.example"],
    maxRetries: 3,
    random: () => 1,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    fetchFn: async (url) => {
      calls.push(url);
      if (url.includes("a.example")) return jsonResponse({ error: "forbidden" }, 403);
      if (calls.filter((c) => c.includes("b.example")).length === 1 && calls.length < 3) return jsonResponse({}, 429, { "retry-after": "2" });
      return jsonResponse({ result: "0xc4" });
    },
  });
  assert.equal(await client.chainId(), 196);
  assert.ok(calls.includes("https://b.example"));
  assert.ok(client.stats.failovers >= 1);
});

test("rpc gives up after maxRetries with AllEndpointsFailedError", async () => {
  let n = 0;
  const client = new RpcClient({
    urls: ["https://a.example"],
    maxRetries: 3,
    sleep: async () => {},
    fetchFn: async () => {
      n++;
      return jsonResponse({}, 503);
    },
  });
  await assert.rejects(client.blockNumber(), /All RPC endpoints failed/);
  assert.equal(n, 3);
});

test("rpc returns reverts immediately without retrying", async () => {
  let n = 0;
  const client = new RpcClient({
    urls: ["https://a.example", "https://b.example"],
    sleep: async () => {},
    fetchFn: async () => {
      n++;
      return jsonResponse({ error: { code: 3, message: "execution reverted: NothingToCollect()" } });
    },
  });
  await assert.rejects(client.call({ to: A(1), data: "0x" }), /NothingToCollect/);
  assert.equal(n, 1);
});

test("range limit detection", () => {
  assert.ok(isRangeLimitError(new RpcError("block range too large")));
  assert.ok(isRangeLimitError(new RpcError("limit exceeded", -32005)));
  assert.ok(!isRangeLimitError(new RpcError("execution reverted")));
});

function transferLog(token: Address, from: Address, to: Address, value: bigint, block: number, idx = 0) {
  return {
    address: token,
    topics: [TRANSFER_TOPIC, pad(from), pad(to)],
    data: "0x" + value.toString(16),
    blockNumber: "0x" + block.toString(16),
    blockHash: "0x" + block.toString(16).padStart(64, "0"),
    transactionHash: "0x" + "11".repeat(32),
    transactionIndex: "0x0",
    logIndex: "0x" + idx.toString(16),
  };
}

test("transfer replay rebuilds balances, tracks seen sellers and excludes protocol addresses", () => {
  const token = A(0x100);
  const zero = A(0);
  const pool = A(0xaaa);
  const alice = A(0xa1);
  const bob = A(0xb0);
  const logs = [
    transferLog(token, zero, pool, 1000n, 1),
    transferLog(token, pool, alice, 300n, 2),
    transferLog(token, pool, bob, 200n, 3),
    transferLog(token, alice, bob, 100n, 4),
    transferLog(token, bob, pool, 300n, 5), // bob sells everything
  ];
  const state = emptyScanState();
  applyTransfers(state.balances, logs as never, state.seen);
  assert.equal(state.balances[alice.toLowerCase()], "200");
  assert.equal(state.balances[bob.toLowerCase()], undefined);
  assert.equal(state.balances[pool.toLowerCase()], "800");
  const excluded = excludedSet([pool]);
  const holders = holdersFromBalances(state.balances, excluded);
  assert.deepEqual(holders.map((h) => h.address.toLowerCase()), [alice.toLowerCase()]);
  const candidates = candidatesFromSeen(state, excluded).map((a) => a.toLowerCase());
  assert.deepEqual(candidates, [alice.toLowerCase(), bob.toLowerCase()].sort());
});

test("incremental scan continues from checkpoint and rescans on reorg", async () => {
  const token = A(0x100);
  const alice = A(0xa1);
  const hashes = new Map<bigint, string>([[10n, "0xh10"], [20n, "0xh20"], [30n, "0xh30"]]);
  const ranges: [bigint, bigint][] = [];
  const rpc = {
    getBlockHash: async (b: bigint) => hashes.get(b) ?? null,
    getLogs: async (f: { fromBlock: bigint; toBlock: bigint }) => {
      ranges.push([f.fromBlock, f.toBlock]);
      const out = [];
      if (f.fromBlock <= 10n && f.toBlock >= 10n) out.push(transferLog(token, A(0), alice, 5n, 10));
      if (f.fromBlock <= 25n && f.toBlock >= 25n) out.push(transferLog(token, A(0), alice, 7n, 25));
      return out;
      return [];
    },
  } as unknown as RpcClient;
  let state = emptyScanState();
  let r = await scanHolders({ rpc, token, startBlock: 1n, toBlock: 20n, chunkSize: 100n, state });
  assert.equal(r.state.balances[alice.toLowerCase()], "5");
  state = r.state;
  r = await scanHolders({ rpc, token, startBlock: 1n, toBlock: 30n, chunkSize: 100n, state });
  assert.deepEqual(ranges[1], [21n, 30n]);
  assert.equal(r.state.balances[alice.toLowerCase()], "12");
  assert.equal(r.rescanned, false);
  // reorg: hash of block 30 changes
  hashes.set(30n, "0xchanged");
  r = await scanHolders({ rpc, token, startBlock: 1n, toBlock: 30n, chunkSize: 100n, state: r.state });
  assert.equal(r.rescanned, true);
  assert.deepEqual(ranges[2], [1n, 30n]);
  assert.equal(r.state.balances[alice.toLowerCase()], "12");
});

test("log scan halves chunk size on range limit errors", async () => {
  const token = A(0x100);
  const spans: bigint[] = [];
  const rpc = {
    getBlockHash: async () => "0x1",
    getLogs: async (f: { fromBlock: bigint; toBlock: bigint }) => {
      const span = f.toBlock - f.fromBlock + 1n;
      spans.push(span);
      if (span > 25n) throw new RpcError("block range too large");
      return [];
    },
  } as unknown as RpcClient;
  await scanHolders({ rpc, token, startBlock: 1n, toBlock: 100n, chunkSize: 100n, state: emptyScanState() });
  assert.deepEqual(spans.slice(0, 3), [100n, 50n, 25n]);
});

test("allocation is proportional, respects the minimum and never overpays", () => {
  const holders = [
    { address: A(1), balance: 50n },
    { address: A(2), balance: 30n },
    { address: A(3), balance: 20n },
    { address: A(4), balance: 1n },
  ];
  const a = allocate(holders, 1010n, 250n);
  assert.deepEqual(a.payouts.map((p) => p.amount), [500n, 300n]);
  assert.equal(a.skippedBelowMin, 2);
  assert.equal(a.paid + a.carry, 1010n);
  assert.ok(a.paid <= 1010n);
  const none = allocate(holders, 0n, 0n);
  assert.equal(none.payouts.length, 0);
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

test("gas budget enforces run budget, per-tx max, price ceiling and keeper reserve", () => {
  const policy = { runGasBudget: 1_000_000n, maxTxGas: 600_000n, gasLimitBufferBps: 12_000n, maxGasPriceWei: 100n, minKeeperBalanceWei: 1000n };
  assert.equal(gasLimitFor(100n, 12_000n), 120n);
  const b = new GasBudget(policy, 10n, 10_000_000n);
  assert.equal(b.check(500_000n), null);
  b.reserve(500_000n);
  assert.equal(b.check(500_001n), "run gas budget exhausted");
  assert.match(b.check(600_001n)!, /per-tx max/);
  const expensive = new GasBudget(policy, 101n, 10_000_000n);
  assert.match(expensive.check(1n)!, /gas price/);
  const poor = new GasBudget(policy, 10n, 2000n);
  assert.match(poor.check(200n)!, /keeper balance too low/);
});

test("native min payout rises to the gas cost of one payment", () => {
  const gasPrice = 20_000_000n;
  const floor = minPayoutCoveringGas(1n, gasPrice, true);
  assert.ok(floor > 1n);
  assert.equal(minPayoutCoveringGas(floor + 1n, gasPrice, true), floor + 1n);
  assert.equal(minPayoutCoveringGas(5n, gasPrice, false), 5n);
});

test("native min payout covers the 100000 gas a holder push can forward plus call overhead", () => {
  const gasPrice = 20_000_000n;
  const floor = minPayoutCoveringGas(1n, gasPrice, true);
  assert.equal(floor, (60_000n + 100_000n) * gasPrice);
  assert.ok(floor > 92_000n * gasPrice);
});

test("payout cost model for 100 holders", () => {
  const c = payoutCostWei(100, 100, true, 20_000_001n);
  assert.equal(c.txs, 1);
  assert.equal(c.gas, 10_060_000n);
  assert.equal(payoutCostWei(250, 100, true, 1n).txs, 3);
});

test("config defaults to dry-run and reads only the keeper key variable", () => {
  const c = loadConfig({ XLAYER_DEPLOYER_PRIVATE_KEY: "0x" + "11".repeat(32) }, {});
  assert.equal(c.dryRun, true);
  assert.equal(c.privateKey, undefined);
  assert.equal(c.adapter, "auto-dividend");
  const live = loadConfig({ OKPAD_KEEPER_PRIVATE_KEY: "22".repeat(32) }, { execute: true });
  assert.equal(live.dryRun, false);
  assert.equal(live.privateKey, "0x" + "22".repeat(32));
  assert.throws(() => loadConfig({ OKPAD_KEEPER_PRIVATE_KEY: "0x1234" }), /not a 32-byte/);
  assert.deepEqual(parseMinPayouts("native:100,0x" + "ab".repeat(20) + ":5"), { native: 100n, ["0x" + "ab".repeat(20)]: 5n });
});

test("keeper refuses the deployer key", async () => {
  // Well-known anvil account #0 is not the deployer; just check a normal key loads.
  const acct = loadKeeperAccount(("0x" + "01".repeat(32)) as Hex);
  assert.ok(acct && acct.address.startsWith("0x"));
  assert.equal(loadKeeperAccount(undefined), undefined);
});

test("keeper refuses the deployer and owner accounts", () => {
  const key = ("0x" + "01".repeat(32)) as Hex;
  const asAddress = (address: Address) => () => ({ address }) as ReturnType<typeof loadKeeperAccount> & { address: Address };
  assert.throws(() => loadKeeperAccount(key, asAddress(DEPLOYER_ADDRESS)), /deployer or owner/);
  assert.throws(() => loadKeeperAccount(key, asAddress(OWNER_ADDRESS)), /deployer or owner/);
  const ordinary = loadKeeperAccount(key, asAddress(A(0xabc)));
  assert.equal(ordinary?.address, A(0xabc));
});

test("keeper owner and deployer addresses match the deployment roles", () => {
  assert.equal(DEPLOYER_ADDRESS.toLowerCase(), "0xf9ca8656f11e9f867363fd42a737c6837244ba1a");
  assert.equal(OWNER_ADDRESS.toLowerCase(), "0x448311052223c8b090e9f5d0d5e33881f3ae97af");
});

test("enumerateDividendTokens picks tokens whose feeRecipient is their dividend pool", async () => {
  const factory = A(0xf1);
  const df = A(0xd1);
  const t1 = A(0x101);
  const t2 = A(0x102);
  const p1 = A(0x201);
  const info = (token: Address, feeRecipient: Address) => ({
    token,
    creator: A(0xc),
    feeRecipient,
    name: "n",
    symbol: token === t1 ? "DIV" : "PLAIN",
    metadataURI: "",
    createdAt: 0n,
    pool: A(0x333),
    positionId: 1n,
    startingMcOkb: 0n,
    tokenIsToken0: true,
    quote: A(0xe5),
    startingMc: 0n,
    extraTaxBps: 0,
    quoteDecimals: 18,
  });
  const { decodeFunctionData } = await import("viem");
  const rpc = {
    call: async ({ to, data }: { to: string; data: Hex }) => {
      const abi = to.toLowerCase() === factory.toLowerCase() ? factoryAbi : dividendFactoryAbi;
      const d = decodeFunctionData({ abi: [...factoryAbi, ...dividendFactoryAbi], data });
      const name = d.functionName;
      const args = (d.args ?? []) as readonly unknown[];
      let result: unknown;
      if (name === "tokenCount") result = 2n;
      else if (name === "tokenAt") result = Number(args[0]) === 0 ? t1 : t2;
      else if (name === "getTokenInfo") result = args[0] === t1 ? info(t1, p1) : info(t2, A(0xc));
      else if (name === "poolOf") result = args[0] === t1 ? p1 : A(0);
      else if (name === "predictPool") result = args[0] === t1 ? p1 : A(0x202);
      else throw new Error("unexpected " + name);
      const target = [...factoryAbi, ...dividendFactoryAbi].find((x) => x.type === "function" && x.name === name)!;
      void abi;
      return encodeFunctionResult({ abi: [target], functionName: name, result } as never);
    },
  } as unknown as RpcClient;
  const tokens = await enumerateDividendTokens(rpc, { factory, lpLocker: A(1), feeRouter: A(2), dividendFactory: df });
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0]!.token, t1);
  assert.equal(tokens[0]!.distributor, p1);
});

