/** Untested keeper failure paths: reserve, RPC, stuck/replaced txs, nonce gaps, mid-round restarts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
const KEEPER = privateKeyToAccount(KEY).address;

class Chain {
  head = 100;
  mined = 5;
  mining = true;
  treasury = 0n;
  owed = 0n;
  keeperBalance = 10n ** 16n;
  chainId = "0xc4";
  failAll = false;
  failNonceReads = 0;
  primaryDown = false;
  logDelayMs = 0;
  waiting: { hash: string; nonce: number; raw: string }[] = [];
  receipts = new Map<string, { status: string }>();
  broadcasts: { hash: string; nonce: number }[] = [];
  firstScanned = Infinity;
  transfers: { from: Address; to: Address; value: bigint; block: number }[] = [
    { from: A(0), to: V3, value: 1000n, block: 10 },
    { from: V3, to: ALICE, value: 100n, block: 20 },
  ];

  balance(who: string): bigint {
    return this.transfers.reduce((sum, t) => sum + (t.to.toLowerCase() === who ? t.value : 0n) - (t.from.toLowerCase() === who ? t.value : 0n), 0n);
  }

  pendingCount(): number {
    return this.mined + this.waiting.length;
  }

  async handle(method: string, params: any[], url = ""): Promise<unknown> {
    if (this.failAll) throw new Error("rpc down");
    if (this.primaryDown && url.includes("primary")) throw new Error("primary down");
    const hex = (n: number | bigint) => "0x" + n.toString(16);
    switch (method) {
      case "eth_chainId":
        return this.chainId;
      case "eth_blockNumber":
        return hex(this.head);
      case "eth_gasPrice":
        return "0x1312d01";
      case "eth_getBalance":
        if (String(params[0]).toLowerCase() === KEEPER.toLowerCase()) return hex(this.keeperBalance);
        return hex(10n ** 16n);
      case "eth_getCode":
        return "0x01";
      case "eth_estimateGas":
        return hex(100_000);
      case "eth_getTransactionCount": {
        if (this.failNonceReads > 0) {
          this.failNonceReads -= 1;
          throw new Error("nonce rpc down");
        }
        const pending = params[1] === "pending" ? this.pendingCount() : this.mined;
        return hex(pending);
      }
      case "eth_getBlockByNumber":
        return { hash: "0xhash" + params[0], timestamp: hex(3_000_000_000) };
      case "eth_getLogs": {
        if (this.logDelayMs > 0) await new Promise((r) => setTimeout(r, this.logDelayMs));
        const [from, to] = [Number(params[0].fromBlock), Number(params[0].toBlock)];
        if (params[0].topics[0].toLowerCase() !== TRANSFER_TOPIC) return [];
        this.firstScanned = Math.min(this.firstScanned, from);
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
        const raw = String(params[0]);
        const hash = keccak256(raw as Hex);
        const nonce = parseTransaction(raw as Hex).nonce ?? 0;
        this.broadcasts.push({ hash, nonce });
        if (this.receipts.has(hash) || this.waiting.some((w) => w.hash === hash)) return hash;
        if (this.waiting.some((w) => w.nonce === nonce)) {
          throw Object.assign(new Error("replacement transaction underpriced"), { code: -32000 });
        }
        if (nonce < this.mined) {
          throw Object.assign(new Error("nonce too low"), { code: -32000 });
        }
        if (this.mining) {
          this.mined = Math.max(this.mined, nonce + 1);
          this.receipts.set(hash, { status: "0x1" });
        } else {
          this.waiting.push({ hash, nonce, raw });
        }
        return hash;
      }
      case "eth_getTransactionReceipt": {
        const rec = this.receipts.get(params[0]);
        return rec ? { transactionHash: params[0], status: rec.status, blockNumber: "0x1", gasUsed: "0x1" } : null;
      }
      case "eth_call":
        return this.call(params[0].data);
      default:
        throw new Error("unsupported " + method);
    }
  }

  /** Drop a stuck tx and mine a replacement with the same nonce. */
  replaceAndMine(nonce: number) {
    const stuck = this.waiting.find((w) => w.nonce === nonce);
    if (!stuck) throw new Error("no stuck tx at nonce " + nonce);
    this.waiting = this.waiting.filter((w) => w.nonce !== nonce);
    const replacement = "0x" + "ab".repeat(32);
    this.receipts.set(replacement, { status: "0x1" });
    this.mined = Math.max(this.mined, nonce + 1);
    this.mining = true;
  }

  mineWaiting() {
    for (const tx of this.waiting) {
      this.receipts.set(tx.hash, { status: "0x1" });
      this.mined = Math.max(this.mined, tx.nonce + 1);
    }
    this.waiting = [];
    this.mining = true;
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
        return enc(this.balance(String(args![0]).toLowerCase()));
      case "batchPendingRewards":
        return enc((args![0] as Address[]).map(() => this.owed));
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
      case "getTokenInfo":
        return enc({
          token: args![0],
          creator: ALICE,
          feeRecipient: ALICE,
          name: "T",
          symbol: "T",
          metadataURI: "",
          createdAt: 1n,
          pool: V3,
          positionId: 1n,
          startingMcOkb: 1n,
          tokenIsToken0: true,
          quote: "0xe538905cf8410324e03A5A23C1c177a474D59b2b",
          startingMc: 1n,
          extraTaxBps: 0,
          quoteDecimals: 18,
        });
      case "tokenAt":
        return enc(A(0x900000 + Number(args![0])));
      case "currentRoundInfo":
        return enc([1n, 0n, 0n, 1000n, 0n, 0n, 0n]);
      case "claimTreasuryFees":
      case "batchClaimFor":
      case "syncRewards":
        return "0x";
      default:
        throw Object.assign(new Error("revert"), { code: 3 });
    }
  }
}

function setup(chain: Chain, env: Record<string, string> = {}, execute = true) {
  const statePath = join(mkdtempSync(join(tmpdir(), "keeper-fail-")), "state.json");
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
    { execute },
  );
  const urls = chain.primaryDown ? ["https://primary.example", "https://backup.example"] : ["https://fake.example"];
  const rpc = new RpcClient({
    urls,
    sleep: async () => {},
    maxRetries: 2,
    fetchFn: async (url, init) => {
      const { method, params } = JSON.parse(String(init.body));
      try {
        return Response.json({ result: await chain.handle(method, params, url) });
      } catch (e: any) {
        const message = e instanceof Error ? e.message : String(e);
        const code = typeof e?.code === "number" ? e.code : -32000;
        return Response.json({ error: { code, message } });
      }
    },
  });
  const newExecutor = () =>
    new TxExecutor({
      rpc,
      chainId: 196,
      dryRun: !execute,
      account: execute ? privateKeyToAccount(KEY) : undefined,
      simulationSender: privateKeyToAccount(KEY).address,
      gasLimitBufferBps: 12_000n,
      txTimeoutMs: 20,
      maxAttempts: 1,
      sleep: () => new Promise((r) => setTimeout(r, 2)),
    });
  const run = (executor = newExecutor()) => runOnce({ rpc, config, adapter: new AutoDividendAdapter(config), executor });
  return { config, statePath, rpc, newExecutor, run };
}

test("live mode aborts below the reserve and never broadcasts", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  chain.keeperBalance = 1n; // below default 0.0005 OKB reserve
  const s = setup(chain, { KEEPER_MIN_BALANCE_WEI: "500000000000000" });
  const report = await s.run();
  assert.match(report.aborted ?? "", /below reserve/);
  assert.equal(chain.broadcasts.length, 0);
  assert.equal(reportHasFailure(report), true);
});

test("live mode warns below the refill threshold and still sends", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  chain.keeperBalance = 10n ** 15n; // 0.001 OKB: above 0.0005 reserve, below 0.002 refill warn
  const s = setup(chain);
  const report = await s.run();
  assert.equal(report.aborted, undefined);
  assert.ok(report.warnings.some((w) => /below refill threshold/.test(w)));
  assert.ok(chain.broadcasts.length >= 1);
});

test("dry-run does not abort when the keeper balance is below the reserve", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  chain.keeperBalance = 1n;
  const s = setup(chain, {}, false);
  const report = await s.run();
  assert.equal(report.aborted, undefined);
  assert.equal(chain.broadcasts.length, 0);
});

test("a nonce gap of two pending transactions stops further sends", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  chain.mining = false;
  chain.waiting.push({ hash: "0x" + "11".repeat(32), nonce: 5, raw: "0x" });
  chain.waiting.push({ hash: "0x" + "22".repeat(32), nonce: 6, raw: "0x" });
  const s = setup(chain);
  const report = await s.run();
  assert.equal(chain.broadcasts.length, 0, "must not send while a nonce gap is open");
  assert.equal(reportHasFailure(report), true);
  assert.match(report.errors.join(), /earlier transaction \(nonce 5\)/);
});

test("after a stuck transaction is replaced and mined, the next run sends again", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  chain.mining = false;
  const s = setup(chain);
  const first = await s.run();
  assert.equal(first.treasuryOutcomes[0]!.status, "pending");
  assert.equal(chain.waiting.length, 1);
  const stuckNonce = chain.waiting[0]!.nonce;
  chain.replaceAndMine(stuckNonce);
  chain.treasury = 2n * 10n ** 16n;
  const second = await s.run();
  assert.equal(reportHasFailure(second), false);
  assert.ok(chain.broadcasts.some((b) => b.nonce === stuckNonce + 1), "next nonce after the replacement");
});

test("a time-budget stop mid-scan checkpoints and the next run resumes", async () => {
  const chain = new Chain();
  chain.head = 800;
  chain.logDelayMs = 15;
  const s = setup(chain, { KEEPER_RUN_TIME_BUDGET_MS: "40", KEEPER_CONFIRMATIONS: "0", KEEPER_CHUNK_SIZE: "100" }, false);
  const first = await s.run();
  assert.ok(first.warnings.some((w) => /scan paused/.test(w)), first.warnings.join(" | "));
  const mid = loadState(s.statePath, 196, FACTORY).holders[TOKEN.toLowerCase()]!;
  assert.ok(mid.lastBlock, "checkpoint saved");
  const scannedTo = Number(mid.lastBlock);
  assert.ok(scannedTo < 800, "did not finish the scan");
  chain.logDelayMs = 0;
  chain.firstScanned = Infinity;
  const s2 = setup(chain, { KEEPER_STATE_PATH: s.statePath, KEEPER_CONFIRMATIONS: "0" }, false);
  await s2.run();
  assert.ok(chain.firstScanned > scannedTo, `resumed after ${scannedTo}, first scanned ${chain.firstScanned}`);
});

test("a run that stops mid-scan checkpoints and the next run resumes from that block", async () => {
  const chain = new Chain();
  chain.head = 400;
  const s = setup(chain, { KEEPER_MAX_SCAN_BLOCKS: "100", KEEPER_CONFIRMATIONS: "0" }, false);
  const first = await s.run();
  assert.ok(first.warnings.some((w) => /holder Transfer log scan paused/.test(w)));
  assert.ok(first.tokens[0]!.notes.some((n) => /holder scan in progress/.test(n)));
  const mid = loadState(s.statePath, 196, FACTORY).holders[TOKEN.toLowerCase()]!;
  assert.ok(mid.lastBlock, "checkpoint saved");
  const scannedTo = Number(mid.lastBlock);
  assert.ok(scannedTo < 400, "did not finish the scan");
  chain.firstScanned = Infinity;
  chain.head = 420;
  const second = await s.run();
  assert.ok(chain.firstScanned > scannedTo, `resumed after ${scannedTo}, first scanned ${chain.firstScanned}`);
  const after = loadState(s.statePath, 196, FACTORY).holders[TOKEN.toLowerCase()]!;
  assert.ok(Number(after.lastBlock) > scannedTo);
  assert.ok(second.tokens[0]!.notes.some((n) => /holder scan in progress/.test(n)) || Number(after.lastBlock) >= 420);
});

test("RPC failover lets a run finish when the primary endpoint is down", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  chain.primaryDown = true;
  const s = setup(chain);
  const report = await s.run();
  assert.equal(report.aborted, undefined);
  assert.equal(reportHasFailure(report), false);
  assert.ok(s.rpc.stats.failovers >= 1);
  assert.ok(chain.broadcasts.length >= 1);
});

test("all RPC endpoints failing at the start of a run throws", async () => {
  const chain = new Chain();
  chain.failAll = true;
  const s = setup(chain);
  await assert.rejects(s.run(), /All RPC endpoints failed/);
  assert.equal(chain.broadcasts.length, 0);
});

test("a wrong chain id stops the run before any send", async () => {
  const chain = new Chain();
  chain.treasury = 10n ** 16n;
  chain.chainId = "0x1";
  const s = setup(chain);
  await assert.rejects(s.run(), /chain id 1, expected 196/);
  assert.equal(chain.broadcasts.length, 0);
});
