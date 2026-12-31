import { test } from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, parseAbiParameters, type Abi, type Address, type Hex } from "viem";
import { Alerter, loadAlertConfig } from "../src/alerts.js";
import { WOKB } from "../src/config.js";
import { RpcClient } from "../src/rpc.js";
import { compareKeeper, deliver, emptyWatchState, loadWatchConfig, loadWatchState, saveWatchState, watchOnce, type WatchState } from "../src/watch.js";
import { adminEventAbi, loadSuites, watchAbi, ZERO, type WatchSuite } from "../src/watchChain.js";

type Seven = [Address, Address, Address, Address, Address, Address, Address];
const A = (n: number) => getAddress("0x" + n.toString(16).padStart(40, "0"));
const [FACTORY, ROUTER, LOCKER, DEPLOYER, DIVS, TAX, TREASURY] = [1, 2, 3, 4, 5, 6, 7].map((n) => A(n + 0xf000)) as unknown as Seven;
const [OWNER, NEW_OWNER, USD, NPM, KEEPER] = [1, 2, 3, 4, 5].map((n) => A(n + 0xe000)) as unknown as Seven;
const [PLAIN, DIV, POOL, CREATOR] = [1, 2, 3, 4].map((n) => A(n + 0xd000)) as unknown as Seven;

const suite: WatchSuite = {
  label: "V1.6",
  treasury: TREASURY,
  contracts: { DirectLaunchFactory: FACTORY, FeeRouter: ROUTER, LpLocker: LOCKER, LaunchpadTokenDeployer: DEPLOYER, HolderDividendFactory: DIVS, TaxRouter: TAX },
};

interface Log { address: Address; name: string; args: Record<string, unknown>; data?: Hex; block: number }

/** A small fake chain that answers the reads the watcher makes. */
class Chain {
  head = 1_000;
  twoStep = true;
  owner: Record<string, Address> = Object.fromEntries([FACTORY, ROUTER, LOCKER, DEPLOYER, DIVS].map((a) => [a, OWNER]));
  pending: Record<string, Address> = {};
  values: Record<string, unknown> = {
    launchFeeOKB: 10n ** 16n, dividendFactory: DIVS, dividendFactoryLocked: true, platformTreasury: TREASURY, locker: LOCKER, taxRouter: TAX,
    wiringLocked: true, taxRouterLocked: true, quoteRoutesLocked: true, mainToken: ZERO, mainTokenLocked: false, buybackCooldown: 900,
    buybackPacingWindow: 432_000, minBuybackOkb: 5n * 10n ** 16n, maxBuybackOkb: 25n * 10n ** 18n, buybackCallerReward: 1n, buybackCallerRewardMaxBps: 50,
    buybackTwapWindow: 1_800, buybackMinTwapWindow: 300, buybackMaxDeviationBps: 300, factory: FACTORY, factoryLocked: true, positionManager: NPM,
    treasuryFees: 10n, pendingBuybackOKB: 20n, treasuryFeesQuote: 5n, pendingBuybackQuote: 6n, rewardAsset: USD, totalReceived: 100n, totalClaimed: 40n,
  };
  quotes: Record<string, [boolean, number, bigint, bigint, bigint]> = { [WOKB]: [true, 18, 3000n, 9000n, 18000n], [USD]: [true, 6, 3000n, 9000n, 18000n] };
  paused = false;
  tokens = [
    { token: PLAIN, feeRecipient: CREATOR, quote: WOKB, positionId: 11n, pool: ZERO },
    { token: DIV, feeRecipient: POOL, quote: USD, positionId: 12n, pool: POOL },
  ];
  native: Record<string, bigint> = { [ROUTER]: 1_030n, [KEEPER]: 10n ** 17n };
  erc20: Record<string, bigint> = { [USD + ROUTER]: 711n, [USD + POOL]: 60n, [PLAIN + LOCKER]: 9n };
  nftOwner: Record<string, Address> = { "11": LOCKER, "12": LOCKER };
  code = "0x6001";
  logs: Log[] = [];
  down = false;
  callBlocks = new Set<string>();

  call(to: Address, fn: string, args: readonly unknown[]): unknown {
    const a0 = args[0] as Address;
    switch (fn) {
      case "owner": return this.owner[to];
      case "pendingOwner":
        if (!this.twoStep) throw new Error("execution reverted");
        return this.pending[to] ?? ZERO;
      case "allowedQuoteCount": return BigInt(Object.keys(this.quotes).length);
      case "allowedQuotes": return Object.keys(this.quotes)[Number(args[0])];
      case "quoteConfig": return this.quotes[a0];
      case "quoteConversionRoutes": return [ZERO, 500, 0, 100, 777n, 1n, 2n];
      case "quoteRoutePaused": return this.paused;
      case "tokenCount": return BigInt(this.tokens.length);
      case "tokenAt": return this.tokens[Number(args[0])]!.token;
      case "getTokenInfo": {
        const t = this.tokens.find((x) => x.token === a0)!;
        return { ...t, creator: CREATOR, name: "@everyone", symbol: "X", metadataURI: "", createdAt: 0n, startingMcOkb: 0n, tokenIsToken0: false, startingMc: 0n, extraTaxBps: 0, quoteDecimals: 18 };
      }
      case "poolOf": return this.tokens.find((x) => x.token === a0)!.pool;
      case "creatorFees": return a0 === CREATOR ? 1_000n : 0n;
      case "creatorFeesQuote": return a0 === POOL ? 700n : 0n;
      case "pendingTokenFees": return a0 === PLAIN ? 9n : 0n;
      case "balanceOf": return this.erc20[to + a0] ?? 0n;
      case "ownerOf": return this.nftOwner[String(args[0])];
      default: return this.values[fn];
    }
  }

  rpc(): RpcClient {
    return new RpcClient({
      urls: ["http://fake"],
      maxRetries: 1,
      fetchFn: async (_url, init) => {
        if (this.down) throw new Error("network down");
        const { method, params } = JSON.parse(String(init.body));
        const ok = (result: unknown) => new Response(JSON.stringify({ result }));
        if (method === "eth_chainId") return ok("0xc4");
        if (method === "eth_blockNumber") return ok("0x" + this.head.toString(16));
        if (method === "eth_getCode") return ok(this.code);
        if (method === "eth_getBalance") return ok("0x" + (this.native[getAddress(params[0])] ?? 0n).toString(16));
        if (method === "eth_getLogs") {
          const f = params[0];
          if (Number(f.toBlock) - Number(f.fromBlock) >= 100) throw new Error("range too wide");
          return ok(this.logs.filter((l) => l.block >= Number(f.fromBlock) && l.block <= Number(f.toBlock)).map((l) => ({
            address: l.address, data: l.data ?? "0x", blockNumber: "0x" + l.block.toString(16), transactionHash: "0xabc" + l.block,
            topics: encodeEventTopics({ abi: adminEventAbi as Abi, eventName: l.name, args: l.args } as never),
          })));
        }
        assert.equal(method, "eth_call", "the watcher must never send a transaction");
        this.callBlocks.add(params[1]);
        const { functionName, args } = decodeFunctionData({ abi: watchAbi as Abi, data: params[0].data });
        try {
          const result = this.call(getAddress(params[0].to), functionName, args ?? []);
          return ok(encodeFunctionResult({ abi: watchAbi as Abi, functionName, result } as never));
        } catch (e) {
          return new Response(JSON.stringify({ error: { code: 3, message: (e as Error).message } }));
        }
      },
    });
  }
}

const limits = { keeper: null, lowWei: 10n ** 15n, maxSpendPerHour: 10n ** 16n };

async function baseline(chain = new Chain()) {
  const first = await watchOnce(chain.rpc(), [suite], emptyWatchState(), limits);
  chain.head += 300;
  return { chain, first, next: () => watchOnce(chain.rpc(), [suite], first.state, limits) };
}

test("first run records a baseline and tells you who the owner is; a quiet second run finds nothing", async () => {
  const { chain, first, next } = await baseline();
  assert.deepEqual(first.findings.map((f) => f.kind), ["watch_started"]);
  assert.match(first.findings[0]!.message, new RegExp(OWNER));
  assert.deepEqual((await next()).findings, []);
  assert.equal(chain.callBlocks.size, 2, "every read of a run uses one block");
});

test("ownership: started, finished, and one-step contracts without pendingOwner", async () => {
  const { chain, next } = await baseline();
  chain.pending[ROUTER] = NEW_OWNER;
  let f = (await next()).findings;
  assert.deepEqual(f.map((x) => [x.kind, x.serious]), [["ownership", true]]);
  assert.match(f[0]!.message, /FeeRouter: ownership transfer STARTED/);

  delete chain.pending[ROUTER];
  chain.owner[ROUTER] = NEW_OWNER;
  f = (await next()).findings;
  assert.match(f[0]!.message, /FeeRouter: owner CHANGED/);

  const v15 = new Chain();
  v15.twoStep = false;
  const old = await baseline(v15);
  assert.equal(old.first.state.suites[FACTORY.toLowerCase()]!.settings["FeeRouter.pendingOwner"], undefined);
  assert.deepEqual((await old.next()).findings, []);
});

test("settings, quote switches, routes and the main token are all reported", async () => {
  const { chain, next } = await baseline();
  chain.values.launchFeeOKB = 5n;
  chain.values.buybackMaxDeviationBps = 1_000;
  chain.values.mainToken = PLAIN;
  chain.values.mainTokenLocked = true;
  chain.paused = true;
  chain.quotes[USD]![2] = 1n;
  chain.quotes[WOKB]![0] = false;
  const by = (await next()).findings.reduce<Record<string, string>>((o, f) => ({ ...o, [f.kind]: (o[f.kind] ?? "") + f.message + "\n" }), {});
  assert.match(by.admin_setting!, /launchFeeOKB: 10000000000000000 -> 5/);
  assert.match(by.admin_setting!, /buybackMaxDeviationBps: 300 -> 1000/);
  assert.match(by.admin_setting!, /route .* paused: false -> true/);
  assert.match(by.admin_setting!, /sizes/);
  assert.match(by.main_token!, /mainTokenLocked: false -> true/);
  assert.match(by.launches!, /against OKB are now OFF/);
});

test("all launches off and on again", async () => {
  const { chain, first, next } = await baseline();
  for (const q of Object.values(chain.quotes)) q[0] = false;
  const off = await next();
  assert.ok(off.findings.some((f) => f.kind === "launches" && /ALL new launches are now OFF/.test(f.message)));
  for (const q of Object.values(chain.quotes)) q[0] = true;
  const on = await watchOnce(chain.rpc(), [suite], off.state, limits);
  assert.ok(on.findings.some((f) => /ON again/.test(f.message)));
  assert.ok(first.state.suites);
});

test("a change that was undone between runs is still seen through its event", async () => {
  const { chain, next } = await baseline();
  chain.logs.push({ address: FACTORY, name: "LaunchFeeUpdated", args: {}, data: encodeAbiParameters(parseAbiParameters("uint256"), [7n]), block: 1_100 });
  chain.logs.push({ address: FACTORY, name: "OwnershipTransferStarted", args: { previousOwner: OWNER, newOwner: NEW_OWNER }, block: 1_290 });
  const f = (await next()).findings;
  assert.deepEqual(f.map((x) => x.kind), ["admin_setting", "ownership"]);
  assert.match(f[0]!.message, /launchFeeOKB=7.*tx 0xabc1100/);
});

test("shortfalls: FeeRouter per asset, parked fees, LP position and dividend pool", async () => {
  const { chain, next } = await baseline();
  chain.native[ROUTER] = 1_029n;
  chain.erc20[USD + ROUTER] = 710n;
  chain.erc20[PLAIN + LOCKER] = 8n;
  chain.erc20[USD + POOL] = 59n;
  chain.nftOwner["12"] = CREATOR;
  const f = (await next()).findings;
  assert.deepEqual(new Set(f.map((x) => x.kind)), new Set(["shortfall"]));
  assert.equal(f.length, 5);
  assert.ok(f.every((x) => x.serious && x.lasting));
  assert.match(f.map((x) => x.message).join("\n"), /FeeRouter OKB holds 1029 but owes 1030/);
});

test("treasury, wiring and bytecode are fixed facts and keep alerting until they are right", async () => {
  const { chain, first, next } = await baseline();
  chain.values.platformTreasury = CREATOR;
  chain.code = "0x6002";
  const second = await next();
  assert.ok(second.findings.some((f) => f.kind === "treasury_or_keeper" && f.lasting));
  assert.equal(second.findings.filter((f) => f.kind === "bytecode").length, 6);
  const third = await watchOnce(chain.rpc(), [suite], second.state, limits);
  assert.equal(third.findings.filter((f) => f.kind === "bytecode").length, 6, "the first hash stays the reference");
  assert.ok(first.state.suites);
});

test("large fee movements are noted, ordinary ones are not", async () => {
  const { chain, next } = await baseline();
  chain.native[ROUTER] = 1_900n; // +870, below the floor of 1000
  assert.deepEqual((await next()).findings, []);
  chain.native[ROUTER] = 3_000n;
  const f = (await next()).findings;
  assert.deepEqual(f.map((x) => [x.kind, x.serious]), [["fee_movement", false]]);
});

test("keeper wallet: low, fast spending, refill, changed address", () => {
  const hour = 3_600_000;
  const before = { address: KEEPER, balance: (10n ** 17n).toString(), at: 0 };
  const check = (balance: bigint, at = hour, address = KEEPER) => compareKeeper(before, address, balance, at, 10n ** 15n, 10n ** 16n).map((f) => f.kind);
  assert.deepEqual(check(10n ** 17n - 10n ** 16n), []);
  assert.deepEqual(check(10n ** 17n - 2n * 10n ** 16n), ["keeper_spend"]);
  assert.deepEqual(check(10n ** 17n - 2n * 10n ** 16n, 2 * hour), []);
  assert.deepEqual(check(5n * 10n ** 17n), []);
  assert.deepEqual(check(1n), ["low_balance", "keeper_spend"]);
  assert.deepEqual(check(10n ** 17n, hour, NEW_OWNER), ["ownership"]);
});

test("a failed or lagging RPC is an error, never a false change", async () => {
  const { chain, next } = await baseline();
  chain.head = 900;
  await assert.rejects(next(), /behind the last run/);
  chain.head = 1_300;
  chain.down = true;
  await assert.rejects(next(), /All RPC endpoints failed/);
});

test("a long gap is reported and new launches are picked up", async () => {
  const { chain, next } = await baseline();
  chain.head += 30_000;
  chain.tokens.push({ token: A(0xc001), feeRecipient: CREATOR, quote: WOKB, positionId: 13n, pool: ZERO });
  chain.nftOwner["13"] = LOCKER;
  const r = await next();
  assert.deepEqual(r.findings.map((f) => f.kind), ["watch_gap"]);
  assert.equal(Object.keys(r.state.suites[FACTORY.toLowerCase()]!.tokens).length, 3);
});

test("alerts: one-off changes always go out, lasting ones follow the cooldown and clear; token names never reach the webhook", async () => {
  const dir = mkdtempSync(join(tmpdir(), "watch-"));
  const posts: string[] = [];
  let clock = 1_000;
  const make = (snapshot?: WatchState["alerts"]) =>
    new Alerter(loadAlertConfig({ KEEPER_ALERT_WEBHOOK_URL: "https://hook" }, join(dir, "s.json")), () => {}, async (_u, i) => {
      posts.push(String(i.body));
      return new Response("ok");
    }, () => clock, snapshot);
  const { chain, next } = await baseline();
  chain.values.launchFeeOKB = 5n;
  chain.nftOwner["11"] = CREATOR;
  const r = await next();
  const alerter = make();
  await deliver(r.findings, alerter, make());
  assert.equal(posts.length, 2);
  clock += 60_000;
  const later = make(alerter.snapshot());
  await deliver(r.findings, later, make());
  assert.equal(posts.length, 3, "the setting change is sent again, the shortfall waits for the cooldown");
  await deliver([], later, make());
  assert.match(posts.at(-1)!, /shortfall cleared/);
  assert.ok(posts.every((p) => !p.includes("@everyone")));
});

test("a burst of changes still fits in one Discord message", async () => {
  const bodies: { content: string }[] = [];
  const dir = mkdtempSync(join(tmpdir(), "watch-"));
  const alerter = new Alerter(loadAlertConfig({ KEEPER_ALERT_WEBHOOK_URL: "https://hook" }, join(dir, "s.json")), () => {}, async (_u, i) => {
    bodies.push(JSON.parse(String(i.body)));
    return new Response("ok");
  });
  const many = Array.from({ length: 40 }, (_, i) => ({ kind: "ownership" as const, message: `change ${i} ${"x".repeat(200)}`, serious: true }));
  await deliver(many, alerter, alerter);
  assert.equal(bodies.length, 1);
  assert.ok(bodies[0]!.content.length < 2_000);
  assert.match(bodies[0]!.content, /change 0 /);
  assert.match(bodies[0]!.content, /and 32 more, see the run log/);
});

test("state round-trips and suites come from the manifests: current, previousV1_5, and V1.6 before the switch", () => {
  const dir = mkdtempSync(join(tmpdir(), "watch-"));
  const path = join(dir, "sub", "state.json");
  assert.deepEqual(loadWatchState(path), emptyWatchState());
  saveWatchState(path, { ...emptyWatchState(), keeper: { address: KEEPER, balance: "1", at: 2 } });
  assert.equal(loadWatchState(path).keeper!.balance, "1");

  const record = (version: string, factory: Address) => ({ version, platformTreasury: TREASURY, contracts: { ...suite.contracts, DirectLaunchFactory: factory } });
  const old = join(dir, "old.json");
  const pre = join(dir, "v16.json");
  const switched = join(dir, "switched.json");
  writeFileSync(old, JSON.stringify(record("1.5", A(1))));
  writeFileSync(pre, JSON.stringify(record("1.6", A(2))));
  writeFileSync(switched, JSON.stringify({ ...record("1.6", A(2)), previousV1_5: { ...record("1.5", A(1)), platformTreasury: undefined } }));
  assert.deepEqual(loadSuites([old, join(dir, "missing.json")]).map((s) => s.label), ["V1.5"]);
  assert.deepEqual(loadSuites([old, pre]).map((s) => s.label), ["V1.5", "V1.6"]);
  assert.deepEqual(loadSuites([switched, pre]).map((s) => [s.label, s.treasury]), [["V1.6", TREASURY], ["V1.5", TREASURY]]);
  assert.throws(() => loadSuites([join(dir, "missing.json")]), /No deployment manifest/);
});

test("config: defaults read the repository manifest, and a bad keeper address is refused", () => {
  assert.equal(loadWatchConfig({}).keeper, null);
  assert.equal(loadWatchConfig({ KEEPER_WATCH_KEEPER_ADDRESS: KEEPER.toLowerCase() }).keeper, KEEPER);
  assert.throws(() => loadWatchConfig({ KEEPER_WATCH_KEEPER_ADDRESS: "nope" }), /not an address/);
  const manifest = fileURLToPath(new URL("../../../deployments/xlayer-196.json", import.meta.url));
  assert.equal(loadSuites([manifest])[0]!.label, "V" + JSON.parse(readFileSync(manifest, "utf8")).version);
});
