/** Things that go wrong between two runs and must neither stop payouts for good nor stay silent. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeFunctionData, encodeFunctionResult, keccak256, pad, parseTransaction, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { AutoDividendAdapter, autoDividendFactoryAbi, dividendPoolAbi } from "../src/autoAdapter.js";
import { dividendFactoryAbi, erc20Abi, factoryAbi, feeRouterAbi, lpLockerAbi, TRANSFER_TOPIC } from "../src/abis.js";
import { loadConfig } from "../src/config.js";
import { RpcClient } from "../src/rpc.js";
import { reportHasFailure, runOnce } from "../src/runner.js";
import { loadState } from "../src/state.js";
import { TxExecutor } from "../src/tx.js";

const A = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as Address;
const [FACTORY, DF, LOCKER, ROUTER, TOKEN, POOL, V3, ALICE, BOB] = [0xf1, 0xd1, 0x10c, 0xfe, 0x7011, 0xd001, 0x3301, 0xa11ce, 0xb0b].map(A) as [Address, Address, Address, Address, Address, Address, Address, Address, Address];
const ABI = [...factoryAbi, ...dividendFactoryAbi, ...autoDividendFactoryAbi, ...dividendPoolAbi, ...erc20Abi, ...feeRouterAbi, ...lpLockerAbi] as const;
const KEY = ("0x" + "01".repeat(32)) as Hex;

/** A small chain with one dividend token, and switches for what a bad node or a slow chain does. */
class Chain {
  head = 100;
  /** What the node that answers has seen. Later blocks are unknown to it, and it finds no logs in them. */
  nodeHead = Infinity;
  mined = 5;
  mining = true;
  treasury = 0n;
  owed = 0n;
  launches = 0;
  delayMs = 0;
  nonceFailsLeft = 0;
  waiting: string[] = [];
  receipts = new Set<string>();
  firstScanned = Infinity;
  transfers: { from: Address; to: Address; value: bigint; block: number }[] = [
    { from: A(0), to: V3, value: 1000n, block: 10 },
    { from: V3, to: ALICE, value: 100n, block: 20 },
  ];

  balance(who: string): bigint {
    return this.transfers.reduce((sum, t) => sum + (t.to.toLowerCase() === who ? t.value : 0n) - (t.from.toLowerCase() === who ? t.value : 0n), 0n);
  }

  calls = 0;
  /** Calls in flight each time one started. */
  opened: number[] = [];
  private open = 0;

  async handle(method: string, params: any[]): Promise<unknown> {
    this.calls += 1;
    if (this.delayMs > 0) {
      this.open += 1;
      this.opened.push(this.open);
      await new Promise((r) => setTimeout(r, this.delayMs));
      this.open -= 1;
    }
    const hex = (n: number | bigint) => "0x" + n.toString(16);
    switch (method) {
      case "eth_chainId": return "0xc4";
      case "eth_blockNumber": return hex(Math.min(this.head, this.nodeHead));
      case "eth_gasPrice": return "0x1312d01";
      case "eth_getBalance": return hex(10n ** 16n);
      case "eth_getCode": return "0x01";
      case "eth_estimateGas": return hex(100_000);
      case "eth_getTransactionCount":
        if (this.nonceFailsLeft > 0) {
          this.nonceFailsLeft -= 1;
          throw new Error("nonce rpc down");
        }
        return hex(this.mined + (params[1] === "pending" ? this.waiting.length : 0));
      case "eth_getBlockByNumber": return Number(params[0]) > this.nodeHead ? null : { hash: "0xhash" + params[0], timestamp: hex(3_000_000_000) };
      case "eth_getLogs": {
        const [from, to] = [Number(params[0].fromBlock), Number(params[0].toBlock)];
        if (params[0].topics[0].toLowerCase() !== TRANSFER_TOPIC) return [];
        this.firstScanned = Math.min(this.firstScanned, from);
        return this.transfers.filter((t) => t.block >= from && t.block <= to && t.block <= this.nodeHead).map((t, i) => ({
          address: TOKEN, topics: [TRANSFER_TOPIC, pad(t.from), pad(t.to)], data: hex(t.value), blockNumber: hex(t.block), blockHash: "0x", transactionHash: "0x", transactionIndex: "0x0", logIndex: hex(i),
        }));
      }
      case "eth_sendRawTransaction": {
        const hash = keccak256(params[0]);
        if (this.receipts.has(hash) || this.waiting.includes(hash)) return hash; // the bot sends the same bytes again while it waits
        const nonce = parseTransaction(params[0]).nonce ?? 0;
        if (nonce < this.mined) throw new Error("nonce too low");
        if (this.mining) {
          this.mined += 1;
          this.receipts.add(hash);
        } else this.waiting.push(hash);
        return hash;
      }
      case "eth_getTransactionReceipt": return this.receipts.has(params[0]) ? { transactionHash: params[0], status: "0x1", blockNumber: "0x1", gasUsed: "0x1" } : null;
      case "eth_getTransactionByHash": return this.receipts.has(params[0]) || this.waiting.includes(params[0]) ? { hash: params[0] } : null;
      case "eth_call": return this.call(params[0].data);
      default: throw new Error("unsupported " + method);
    }
  }

  /** The waiting transactions land. */
  mineWaiting() {
    for (const hash of this.waiting) this.receipts.add(hash);
    this.mined += this.waiting.length;
    this.waiting = [];
    this.mining = true;
  }

  call(data: Hex): string {
    const { functionName, args } = decodeFunctionData({ abi: ABI, data }) as unknown as { functionName: string; args?: any[] };
    const enc = (result: unknown) => encodeFunctionResult({ abi: [ABI.find((x) => x.type === "function" && x.name === functionName)!], functionName, result } as never);
    switch (functionName) {
      case "poolCount": return enc(1n);
      case "poolAt": return enc(POOL);
      case "launchToken": return enc(TOKEN);
      case "v3Pool": return enc(V3);
      case "rewardAsset": return enc(A(0));
      case "balanceOf": return enc(this.balance(String(args![0]).toLowerCase()));
      case "batchPendingRewards": return enc((args![0] as Address[]).map(() => this.owed));
      case "treasuryFees": return enc(this.treasury);
      case "creatorFees": return enc(0n);
      case "allowedQuoteCount": return enc(0n);
      case "tokenCount": return enc(BigInt(this.launches));
      case "poolOf": return enc(A(0));
      case "pendingTokenFees": return enc(0n);
      case "getTokenInfo": return enc({ token: args![0], creator: ALICE, feeRecipient: ALICE, name: "T", symbol: "T", metadataURI: "", createdAt: 1n, pool: V3, positionId: 1n, startingMcOkb: 1n, tokenIsToken0: true, quote: "0xe538905cf8410324e03A5A23C1c177a474D59b2b", startingMc: 1n, extraTaxBps: 0, quoteDecimals: 18 });
      case "tokenAt": return enc(A(0x900000 + Number(args![0])));
      case "currentRoundInfo": return enc([1n, 0n, 0n, 1000n, 0n, 0n, 0n]);
      case "claimTreasuryFees": case "batchClaimFor": return "0x";
      default: throw Object.assign(new Error("revert"), { code: 3 });
    }
  }
}

function setup(chain: Chain, env: Record<string, string> = {}) {
  const statePath = join(mkdtempSync(join(tmpdir(), "keeper-rec-")), "state.json");
  const config = loadConfig(
    { OKPAD_KEEPER_PRIVATE_KEY: KEY, KEEPER_FACTORY: FACTORY, KEEPER_DIVIDEND_FACTORY: DF, KEEPER_LP_LOCKER: LOCKER, KEEPER_FEE_ROUTER: ROUTER, KEEPER_START_BLOCK: "1", KEEPER_STATE_PATH: statePath, KEEPER_LIVE_PRICES: "false", KEEPER_MIN_PAYOUT: "native:1", KEEPER_RUN_BUYBACKS: "false", KEEPER_TX_TIMEOUT_MS: "20", ...env },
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
        return Response.json({ error: { code: 3, message: e instanceof Error ? e.message : "execution reverted" } });
      }
    },
  });
  const newExecutor = () => new TxExecutor({ rpc, chainId: 196, dryRun: false, account: privateKeyToAccount(KEY), gasLimitBufferBps: 12_000n, txTimeoutMs: 20, maxAttempts: 1, sleep: () => new Promise((r) => setTimeout(r, 2)) });
  const run = (executor = newExecutor()) => runOnce({ rpc, config, adapter: new AutoDividendAdapter(config), executor });
  return { config, statePath, newExecutor, run };
}

test("a transaction stuck since the last run is reported, and nothing is queued behind it", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  chain.mining = false;
  const k = setup(chain);
  assert.equal(reportHasFailure(await k.run()), false, "one slow transaction is not a failure");
  assert.equal(chain.waiting.length, 1);
  const second = await k.run();
  assert.equal(chain.waiting.length, 1, "a second transaction was queued behind the stuck one");
  assert.equal(reportHasFailure(second), true, "a bot that can't send anything must not look healthy");
  assert.match(second.errors.join(), /earlier transaction/);
  chain.mineWaiting();
  assert.equal(reportHasFailure(await k.run()), false);
});

test("a daemon goes on after a transaction that was confirmed late", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  chain.mining = false;
  const k = setup(chain);
  const executor = k.newExecutor();
  assert.equal((await k.run(executor)).treasuryOutcomes[0]!.status, "pending");
  chain.mineWaiting();
  chain.treasury = 2n * 10n ** 16n;
  const nonces: number[] = [];
  const handle = chain.handle.bind(chain);
  chain.handle = async (method, params) => {
    if (method === "eth_sendRawTransaction") nonces.push(parseTransaction(params[0]).nonce!);
    return handle(method, params);
  };
  await k.run(executor);
  assert.deepEqual(nonces, [6]);
});

test("a node that is behind does not throw the holder history away", async () => {
  const chain = new Chain();
  const k = setup(chain);
  await k.run();
  chain.nodeHead = 60;
  chain.head = 200;
  const behind = await k.run();
  assert.equal(behind.tokens[0]!.rescanned, false);
  chain.nodeHead = Infinity;
  chain.firstScanned = Infinity;
  await k.run();
  assert.ok(chain.firstScanned > 90, `scanned again from block ${chain.firstScanned}`);
});

test("blocks a node has not seen yet are not marked as read", async () => {
  const chain = new Chain();
  const k = setup(chain);
  await k.run();
  chain.head = 200;
  chain.transfers.push({ from: V3, to: BOB, value: 5n, block: 150 });
  const { handle } = chain;
  // The block number comes from an up-to-date node, the logs from one that stopped at block 100.
  chain.handle = async function (method, params) {
    this.nodeHead = method === "eth_blockNumber" ? Infinity : 100;
    return handle.call(this, method, params);
  };
  await k.run();
  chain.handle = handle;
  chain.nodeHead = Infinity;
  chain.head = 210;
  await k.run();
  const seen = loadState(k.statePath, 196, FACTORY).holders[TOKEN.toLowerCase()]!.seen!;
  assert.ok(seen[BOB.toLowerCase()], "Bob bought and would never be paid");
});

test("wrong holder balances are read again from the chain instead of stopping payouts for good", async () => {
  const chain = new Chain();
  chain.owed = 10n ** 15n;
  const k = setup(chain);
  await k.run();
  const state = loadState(k.statePath, 196, FACTORY);
  state.holders[TOKEN.toLowerCase()]!.balances[ALICE.toLowerCase()] = "7";
  state.tokenBackoff = {};
  writeFileSync(k.statePath, JSON.stringify(state));
  chain.head = 120;
  const wrong = await k.run();
  assert.equal(wrong.tokens[0]!.balanceMismatches, 1);
  assert.equal(reportHasFailure(wrong), true);
  const paused = loadState(k.statePath, 196, FACTORY);
  paused.tokenBackoff = {};
  writeFileSync(k.statePath, JSON.stringify(paused));
  chain.head = 140;
  const healed = await k.run();
  assert.equal(healed.tokens[0]!.balanceMismatches, 0);
  assert.ok(healed.tokens[0]!.outcomes.some((o) => o.label.startsWith("batchClaimFor") && o.status === "confirmed"));
});

test("the signed transaction is saved before it is broadcast", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  const k = setup(chain);
  const handle = chain.handle.bind(chain);
  let sawBroadcast = false;
  chain.handle = async (method, params) => {
    if (method === "eth_sendRawTransaction") {
      sawBroadcast = true;
      const saved = loadState(k.statePath, 196, FACTORY).pendingTx;
      assert.ok(saved?.raw, "pendingTx must be saved before broadcast");
      assert.equal(saved!.raw, params[0]);
      assert.equal(saved!.hash, keccak256(params[0]));
    }
    return handle(method, params);
  };
  await k.run();
  assert.equal(sawBroadcast, true);
});

test("the workflow cleaner keeps a saved pending transaction", () => {
  const pendingTx = { hash: "0x" + "ab".repeat(32), nonce: "7", label: "batchClaimFor", raw: "0x02f86c" };
  const dir = mkdtempSync(join(tmpdir(), "keeper-clean-"));
  writeFileSync(join(dir, "state.json"), JSON.stringify({
    version: 1,
    chainId: 196,
    factory: FACTORY,
    holders: {},
    pendingTx,
    lastRunAt: null,
    runs: 1,
  }));
  const cleaner = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "scripts", "ci", "check-keeper-state.mjs");
  const run = spawnSync(process.execPath, [cleaner, dir], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  assert.deepEqual(loadState(join(dir, "state.json"), 196, FACTORY).pendingTx, pendingTx);
});

test("a saved hash that was never broadcast is rebroadcast as the same payment", async () => {
  const chain = new Chain();
  chain.owed = 10n ** 15n;
  const k = setup(chain);
  const account = privateKeyToAccount(KEY);
  const raw = await account.signTransaction({
    chainId: 196,
    type: "legacy",
    to: POOL,
    data: "0x",
    nonce: 5,
    gas: 100_000n,
    gasPrice: 20_000_000n,
    value: 0n,
  });
  const hash = keccak256(raw);
  writeFileSync(k.statePath, JSON.stringify({
    version: 1,
    chainId: 196,
    factory: FACTORY,
    holders: {},
    pendingTx: { hash, nonce: "5", label: "batchClaimFor", raw },
    lastRunAt: null,
    runs: 1,
  }));
  const sent: string[] = [];
  const handle = chain.handle.bind(chain);
  chain.handle = async (method, params) => {
    if (method === "eth_sendRawTransaction") sent.push(params[0]);
    return handle(method, params);
  };
  const report = await k.run();
  assert.equal(sent[0], raw, "the saved bytes must be sent again");
  assert.ok(sent.every((item) => item === raw || parseTransaction(item as Hex).nonce !== 5), "nonce 5 must not be signed again");
  assert.equal(loadState(k.statePath, 196, FACTORY).pendingTx ?? null, null);
  assert.equal(reportHasFailure(report), false);
});

test("a replacement is followed instead of waiting on the old saved hash", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  const k = setup(chain);
  const account = privateKeyToAccount(KEY);
  const raw = await account.signTransaction({
    chainId: 196,
    type: "legacy",
    to: POOL,
    data: "0x",
    nonce: 5,
    gas: 100_000n,
    gasPrice: 20_000_000n,
    value: 0n,
  });
  const hash = keccak256(raw);
  writeFileSync(k.statePath, JSON.stringify({
    version: 1,
    chainId: 196,
    factory: FACTORY,
    holders: {},
    pendingTx: { hash, nonce: "5", label: "claimTreasuryFees", raw },
    lastRunAt: null,
    runs: 1,
  }));
  chain.mined = 6; // the replacement already landed; the old hash has no receipt
  const sent: string[] = [];
  const handle = chain.handle.bind(chain);
  chain.handle = async (method, params) => {
    if (method === "eth_sendRawTransaction") sent.push(params[0]);
    return handle(method, params);
  };
  const report = await k.run();
  assert.ok(!sent.includes(raw), "must not rebroadcast the replaced bytes");
  assert.ok(sent.every((item) => parseTransaction(item as Hex).nonce !== 5), "must not sign nonce 5 again");
  assert.equal(loadState(k.statePath, 196, FACTORY).pendingTx ?? null, null);
  assert.ok(!report.warnings.some((w) => /still pending/.test(w)), report.warnings.join(" | "));
  assert.ok(chain.receipts.size >= 1, "later sends must resume after the replacement");
});

test("a failed nonce read sends nothing and keeps a saved pending hash", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  chain.mining = false;
  const k = setup(chain);
  await k.run();
  const saved = loadState(k.statePath, 196, FACTORY).pendingTx;
  assert.ok(saved?.hash);
  const before = chain.receipts.size + chain.waiting.length;
  chain.nonceFailsLeft = 8;
  const second = await k.run();
  assert.equal(chain.receipts.size + chain.waiting.length, before, "must not broadcast after a failed nonce read");
  assert.equal(loadState(k.statePath, 196, FACTORY).pendingTx?.hash, saved!.hash);
  assert.equal(reportHasFailure(second), true);
  assert.match(second.errors.join() + second.warnings.join(), /nonce|pending/);
});

test("a failed nonce read does not treat the mempool as clear", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  chain.mining = false;
  const k = setup(chain);
  await k.run();
  assert.equal(chain.waiting.length, 1);
  const state = loadState(k.statePath, 196, FACTORY);
  state.pendingTx = null;
  writeFileSync(k.statePath, JSON.stringify(state));
  const before = chain.waiting.length;
  chain.nonceFailsLeft = 8;
  const second = await k.run();
  assert.equal(chain.waiting.length, before, "must not queue another tx when the nonce read failed");
  assert.equal(reportHasFailure(second), true);
  assert.match(second.errors.join(), /nonce/);
});

test("a hash with no raw bytes that was never broadcast does not stall later sends", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  const k = setup(chain);
  writeFileSync(k.statePath, JSON.stringify({
    version: 1,
    chainId: 196,
    factory: FACTORY,
    holders: {},
    pendingTx: { hash: "0x" + "ab".repeat(32), nonce: "5", label: "claimTreasuryFees" },
    lastRunAt: null,
    runs: 1,
  }));
  const report = await k.run();
  assert.equal(report.aborted, undefined);
  assert.ok(!report.warnings.some((w) => /still pending/.test(w)), report.warnings.join(" | "));
  assert.ok(chain.receipts.size >= 1, "later sends must go out after the missing hash is cleared");
  assert.equal(loadState(k.statePath, 196, FACTORY).pendingTx ?? null, null);
});

test("a damaged state file is set aside and rebuilt from the chain", async () => {
  const chain = new Chain();
  const k = setup(chain);
  writeFileSync(k.statePath, '{"version":1,"chainId":196,"fact');
  const report = await k.run();
  assert.equal(reportHasFailure(report), false);
  assert.ok(existsSync(k.statePath));
  assert.ok(readdirSync(join(k.statePath, "..")).some((f) => f.includes("damaged")));
});

test("with 1,500 launches and 1,000 holders everyone is paid, and the run ends well before it is stopped", async () => {
  const chain = new Chain();
  chain.launches = 1_500;
  for (let i = 0; i < 1_000; i += 1) chain.transfers.push({ from: A(0), to: A(0x500000 + i), value: 1n, block: 30 });
  chain.owed = 10n ** 15n;
  chain.delayMs = 1;
  const k = setup(chain, { KEEPER_RUN_GAS_BUDGET: "100000000" });
  const report = await k.run();
  assert.ok(report.tokens[0]!.outcomes.some((o) => o.label.startsWith("batchClaimFor") && o.status === "confirmed"));
  // What counts is how many reads wait for each other: at 80 ms each the run has to end within its 8 minutes.
  const atOnce = chain.opened.reduce((sum, n) => sum + n, 0) / chain.opened.length;
  assert.ok((chain.calls * 0.08) / atOnce < 240, `${chain.calls} reads, ${atOnce.toFixed(1)} at once`);
});
