#!/usr/bin/env node
// OKPad V1.6 live-chain end-to-end test (X Layer, chain 196). Adapted from v15-live-e2e.mjs.
//
// Changes vs V1.5:
//   - revert reasons: revert data is recovered from the whole viem error cause chain and, if still
//     missing, from a raw eth_call. Custom errors are decoded by selector. This fixes the 8 V1.5
//     false failures ("Execution reverted for an unknown reason").
//   - gas: every transaction is sent with gas = max(explicit limit, estimate * 1.5 + 30000).
//   - V1.6 checks: 300 observation slots on new pools, two-step ownership on every ownable contract,
//     hard launch-fee maximum, creator chunked clearing of parked fees on dividend tokens.
//   - refuses to send transactions to a non-local RPC unless --allow-live is given.
//
// Usage:
//   node v16-live-e2e.mjs --deployment <deploy.json> --rpc <rpcUrl> [options]
//
// Keys are read ONLY from environment variables or key files and are never printed:
//   DEPLOYER_PRIVATE_KEY  deployer/owner key (funds the ordinary test wallet, receives the sweep)
//   USER_PRIVATE_KEY      ordinary non-owner test wallet (optional; if absent a fresh wallet is
//                         generated and saved to <out>/user-wallet.key with mode 0600)
//   USER_KEY_FILE         path to a file holding the ordinary wallet key (e.g. the earlier
//                         /tmp/okpad-live-e2e-keys/user.key)
//
// Options:
//   --out <dir>                 output dir for results (default ./results/<timestamp>)
//   --fund <okb>                OKB the deployer sends to the user wallet (default 0.045)
//   --max-net-okb <okb>         abort-threshold / assertion for net spend (default 0.05)
//   --round-margin <seconds>    extra seconds past the pool's MIN_ROUND_DURATION before syncRewards
//                               (default 5)
//   --div-topup <okb>           minimum direct OKB top-up to the dividend pool (default 0: top up only
//                               what is needed to reach minRoundReward, plus 2%)
//   --sync-gas <gas>            gas limit for syncRewards (default 3000000, must be >= 2000000)
//   KEEPER_PRIVATE_KEY / --keeper-key-file   optional third-party wallet that calls batchClaimFor and
//                               the treasury sweep (default: fresh wallet saved to <out>/keeper-wallet.key)
//   --allow-time-travel         permit evm_increaseTime on a local fork (never used on live)
//   --skip-sweep                do not sweep leftovers back to the deployer
//   --label <text>              token name prefix (default "V16 E2E")
//   --allow-live                permit sending transactions to a non-local RPC (live X Layer)
//   --require-v16               fail (instead of warn) when a V1.6 feature is missing on the target
//   --dry-run                   read-only: checks config, wiring, quotes and simulates the 29 launches
//                               without sending anything (no keys needed except optional user address)
import fs from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";
// viem is resolved from (in order): V16_VIEM_DIR, scripts/v16/node_modules, sdk/node_modules,
// web/node_modules of this repo, then the V1.5 e2e vendor folder. Nothing is vendored into the repo.
const HERE_EARLY = path.dirname(fileURLToPath(import.meta.url));
function findViem() {
  const cands = [
    process.env.V16_VIEM_DIR,
    path.join(HERE_EARLY, "node_modules", "viem"),
    path.join(HERE_EARLY, "..", "..", "sdk", "node_modules", "viem"),
    path.join(HERE_EARLY, "..", "..", "web", "node_modules", "viem"),
    "/workspace/okpad-v15-e2e/vendor/node_modules/viem",
  ].filter(Boolean);
  for (const c of cands) if (fs.existsSync(path.join(c, "package.json"))) return c;
  try { return path.dirname(createRequire(import.meta.url).resolve("viem/package.json")); } catch {}
  console.error("viem not found; set V16_VIEM_DIR to a viem package directory");
  process.exit(2);
}
const VIEM_DIR = findViem();
const {
  createPublicClient, createWalletClient, http, parseAbi, encodeFunctionData, decodeFunctionResult,
  decodeEventLog, formatEther, parseEther, keccak256, toHex, getAddress, decodeErrorResult, encodeAbiParameters,
  toFunctionSelector,
} = await import(pathToFileURL(path.join(VIEM_DIR, "_esm", "index.js")).href);
const { privateKeyToAccount, generatePrivateKey } = await import(pathToFileURL(path.join(VIEM_DIR, "_esm", "accounts", "index.js")).href);

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------- args ----------
const argv = process.argv.slice(2);
const opt = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith("--")) continue;
  const k = a.slice(2);
  const next = argv[i + 1];
  if (next === undefined || next.startsWith("--")) opt[k] = true;
  else { opt[k] = next; i++; }
}
if (opt.help || !opt.deployment || !opt.rpc) {
  console.log("usage: node v16-live-e2e.mjs --deployment <deploy.json> --rpc <rpcUrl> [--out dir] [--dry-run] ...");
  process.exit(opt.help ? 0 : 2);
}
const RPC = String(opt.rpc);
const DRY = !!opt["dry-run"];
const OUT = path.resolve(String(opt.out || path.join(HERE, "results", new Date().toISOString().replace(/[:.]/g, "-"))));
fs.mkdirSync(OUT, { recursive: true });
const RESULTS = path.join(OUT, "results.json");
const FUND = parseEther(String(opt.fund || "0.045"));
const MAX_NET = parseEther(String(opt["max-net-okb"] || "0.05"));
const ROUND_MARGIN = Number(opt["round-margin"] || 5);
const DIV_TOPUP_MIN = parseEther(String(opt["div-topup"] || "0"));
const SYNC_GAS = BigInt(String(opt["sync-gas"] || "3000000"));
if (SYNC_GAS < 2_000_000n) { console.error("--sync-gas must be at least 2000000"); process.exit(2); }
const ALLOW_TT = !!opt["allow-time-travel"];
const LABEL = String(opt.label || "V16 E2E");
const ALLOW_LIVE = !!opt["allow-live"];
const REQUIRE_V16 = !!opt["require-v16"];

// ---------- secret hygiene ----------
const SECRETS = [];
function redact(s) {
  let t = String(s ?? "");
  for (const k of SECRETS) if (k) t = t.split(k).join("[REDACTED]").split(k.replace(/^0x/, "")).join("[REDACTED]");
  return t;
}
const log = (...a) => console.log(redact(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v)))).join(" ")));

// ---------- constants (X Layer 196 canonical Uniswap V3) ----------
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";
const USDC = "0xB6CEceAB302E2E4948951eE7843FC24E92933061";
const SWAP_ROUTER = "0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA";
const NPM = "0x315e413A11AB0df498eF83873012430ca36638Ae";
const POOL_FEE = 10000;
const MAX_LAUNCHES = 3;

const abi = parseAbi([
  // factory
  "function launch(string,string,string,address,uint8,bytes32,uint256) payable returns (address,uint256,uint256)",
  "function launchQuoted(string,string,string,address,uint8,bytes32,uint256,address,uint16,uint256) payable returns (address,uint256,uint256)",
  "function predictToken(address,string,string,bytes32) view returns (address)",
  "function launchFeeOKB() view returns (uint256)",
  "function allowedQuoteCount() view returns (uint256)",
  "function allowedQuotes(uint256) view returns (address)",
  "function quoteOf(address) view returns (address)",
  "function feeRecipientOf(address) view returns (address)",
  "function extraTaxBpsOf(address) view returns (uint16)",
  "function creatorOf(address) view returns (address)",
  "function dividendFactory() view returns (address)",
  "function owner() view returns (address)",
  "function setLaunchFeeOKB(uint256)",
  "function setQuote(address,bool,uint8,uint256,uint256,uint256)",
  "function setDividendFactory(address)",
  "function transferOwnership(address)",
  "function tokenCount() view returns (uint256)",
  "function tokenDeployer() view returns (address)",
  "function creatorNonce(address) view returns (uint256)",
  "function predict(string,string,bytes32) view returns (address)",
  "function factory() view returns (address)",
  "event TokenLaunched(address indexed token, address indexed creator, address indexed feeRecipient, address pool, uint256 positionId, uint256 startingMcOkb, string name, string symbol, string metadataURI)",
  "event QuotedLaunch(address indexed token, address indexed quote, uint256 startingMc, uint16 extraTaxBps)",
  // locker
  "function positionOf(address) view returns (uint256)",
  "function pendingTokenFees(address) view returns (uint256)",
  "function collectFees(uint256) returns (uint256)",
  "function collectFeesForToken(address) returns (uint256)",
  "function swapPendingTokenFees(address,uint256,uint256) returns (uint256)",
  "function totalTokenFeesSwapped() view returns (uint256)",
  "event PendingTokenFeesSwapped(address indexed token, address indexed quote, uint256 amountIn, uint256 quoteOut)",
  "event TokenFeesPending(address indexed token, uint256 amount)",
  "function setFactory(address)",
  "function lockPosition(address,uint256)",
  "function factory() view returns (address)",
  // fee router
  "function creatorFees(address) view returns (uint256)",
  "function creatorFeesQuote(address,address) view returns (uint256)",
  "function treasuryFees() view returns (uint256)",
  "function treasuryFeesQuote(address) view returns (uint256)",
  "function pendingBuybackOKB() view returns (uint256)",
  "function pendingBuybackQuote(address) view returns (uint256)",
  "function claimCreatorFees()",
  "function claimCreatorFeesQuote(address)",
  "function claimTreasuryFees()",
  "function claimTreasuryFeesQuote(address)",
  "event TreasuryFeesClaimed(address indexed treasury, uint256 amount)",
  "event TreasuryQuoteFeesClaimed(address indexed treasury, address indexed quote, uint256 amount)",
  // automatic buyback (bbc6559): executor path removed
  "function BURN_ADDRESS() view returns (address)",
  "function mainToken() view returns (address)",
  "function mainTokenLocked() view returns (bool)",
  "function buybackCallerReward() view returns (uint256)",
  "function buybackCallerRewardMaxBps() view returns (uint16)",
  "function buybackCooldown() view returns (uint32)",
  "function buybackPacingWindow() view returns (uint32)",
  "function minBuybackOkb() view returns (uint256)",
  "function maxBuybackOkb() view returns (uint256)",
  "function buybackTwapWindow() view returns (uint32)",
  "function buybackMaxDeviationBps() view returns (uint16)",
  "function quoteConversionRoutes(address) view returns (address,uint24,uint24,uint16,uint64,uint256,uint256)",
  "function canPokeBuyback() view returns (bool,uint256,uint256)",
  "function pokeBuyback() returns (uint256,uint256,uint256)",
  "function convertQuoteToBuyback(address) returns (uint256,uint256,uint256)",
  "function setBuybackSchedule(uint32,uint32,uint256,uint256)",
  "function setBuybackCallerReward(uint256,uint16)",
  "function setBuybackPriceGuard(uint32,uint32,uint16)",
  "function setQuoteConversionRoute(address,uint24,address,uint24,uint16,uint256,uint256)",
  "function setAndLockMainToken(address)",
  "function routeFee(address,address) payable",
  "function platformTreasury() view returns (address)",
  "function CREATOR_BPS() view returns (uint256)",
  "function TREASURY_BPS() view returns (uint256)",
  "function BUYBACK_BPS() view returns (uint256)",
  "event FeeRouted(address indexed token, address indexed feeRecipient, uint256 totalFee, uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare)",
  "event QuoteFeeRouted(address indexed token, address indexed quote, address indexed feeRecipient, uint256 totalFee, uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare)",
  "event CreatorFeesClaimed(address indexed recipient, uint256 amount)",
  "event CreatorQuoteFeesClaimed(address indexed recipient, address indexed quote, uint256 amount)",
  // tax router
  "function buyWithOkb(address,uint256) payable returns (uint256)",
  "function buyWithQuote(address,uint256,uint256) returns (uint256)",
  "function sellForQuote(address,uint256,uint256) returns (uint256)",
  "event TaxedBuy(address indexed token, address indexed buyer, uint256 quoteIn, uint256 taxQuote, uint256 tokensOut)",
  "event TaxedSell(address indexed token, address indexed seller, uint256 tokensIn, uint256 taxQuote, uint256 quoteOut)",
  // dividend (automatic, no staking, backward-looking rounds)
  "function predictPool(address) view returns (address)",
  "function poolImplementation() view returns (address)",
  "function poolOf(address) view returns (address)",
  "function syncRewards() returns (uint256)",
  "function claim() returns (uint256)",
  "function batchClaimFor(address[]) returns (uint256,uint256)",
  "function pendingRewards(address) view returns (uint256)",
  "function eligibleBalance(address) view returns (uint256)",
  "function totalEligibleSupply() view returns (uint256)",
  "function isExcluded(address) view returns (bool)",
  "function minRoundReward() view returns (uint256)",
  "function undistributed() view returns (uint256)",
  "function currentRound() view returns (uint256)",
  "function currentRoundStart() view returns (uint64)",
  "function roundCount() view returns (uint256)",
  "function lastRoundDistributed() view returns (uint256)",
  "function rewardAsset() view returns (address)",
  "function MIN_ROUND_DURATION() view returns (uint256)",
  "function MIN_COLLECT_GAS() view returns (uint256)",
  "function STREAM_DURATION() view returns (uint256)",
  "function PARKED_STREAM_DURATION() view returns (uint256)",
  "function pendingParkedNotification() view returns (uint256)",
  "function streamedReserve() view returns (uint256)",
  "function streamEnd() view returns (uint64)",
  "function lastStreamUpdate() view returns (uint64)",
  "function notifyParkedRelease(uint256)",
  "event ParkedReleaseQueued(uint256 amount, uint256 streamedReserve, uint64 streamEnd)",
  "error OnlyLpLocker()",
  "event RewardsSynced(address indexed rewardAsset, uint256 newlyArrived, uint256 distributedNow, uint256 undistributed)",
  "event RewardsClaimed(address indexed user, address indexed rewardAsset, uint256 amount, address indexed caller)",
  "event PayoutFailed(address indexed user, address indexed rewardAsset, uint256 amount)",
  "error OnlyAuthorizedCollector()",
  "error InsufficientGasForCollection()",
  // erc20 / wokb / nft
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function deposit() payable",
  "function withdraw(uint256)",
  "function ownerOf(uint256) view returns (address)",
  "function getApproved(uint256) view returns (address)",
  "function isApprovedForAll(address,address) view returns (bool)",
  "function safeTransferFrom(address,address,uint256)",
  "function transferFrom(address,address,uint256)",
  "function decreaseLiquidity((uint256,uint128,uint256,uint256,uint256)) returns (uint256,uint256)",
  "function burn(uint256)",
  "function collect((uint256,address,uint128,uint128)) returns (uint256,uint256)",
  "function liquidity() view returns (uint128)",
  "function positions(uint256) view returns (uint96,address,address,address,uint24,int24,int24,uint128,uint256,uint256,uint128,uint128)",
  "function exactInputSingle((address,address,uint24,address,uint256,uint256,uint160)) payable returns (uint256)",
  "error OwnableUnauthorizedAccount(address)",
  "error OwnableInvalidOwner(address)",
  // standard revert strings
  "error Error(string)",
  "error Panic(uint256)",
  // locker errors
  "error NothingToCollect()",
  "error TwapUnavailable()",
  "error InvalidAmount()",
  "error ZeroMinOut()",
  "error Slippage()",
  "error UnknownToken()",
  // buyback
  "error MainTokenNotLocked()",
  // V1.6
  "function pendingOwner() view returns (address)",
  "function acceptOwnership()",
  "function renounceOwnership()",
  "function MAX_LAUNCH_FEE_OKB() view returns (uint256)",
  "function LAUNCH_OBSERVATION_CARDINALITY() view returns (uint16)",
  "error LaunchFeeTooHigh()",
  "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)",
  "function observations(uint256) view returns (uint32,int56,uint160,bool)",
]);

// Selectors of every custom error declared in the V1.5/V1.6 sources, so reverts decode even when the
// error is not in the ABI above.
const KNOWN_ERROR_SIGNATURES = [
  "OnlyAuthorizedCollector()", "InsufficientGasForCollection()", "MainTokenNotLocked()", "NothingToCollect()",
  "TwapUnavailable()", "InvalidAmount()", "ZeroMinOut()", "Slippage()", "UnknownToken()", "ZeroAddress()",
  "FactoryAlreadySet()", "OnlyFactory()", "UnexpectedNft()", "LaunchFeeTooLow()", "LaunchFeeTooHigh()",
  "TransferFailed()", "PoolMismatch()", "PoolPriceMismatch()", "NameTooLong()", "SymbolTooLong()",
  "MetadataTooLong()", "SaltUsed()", "QuoteNotAllowed()", "TaxTooHigh()", "UnexpectedValue()",
  "DividendFactoryAlreadySet()", "EmptyName()", "InvalidPreset()", "WiringAlreadyLocked()",
  "TaxRouterAlreadyLocked()", "MainTokenAlreadyLocked()", "QuoteRouteLocked()", "QuoteRoutesAlreadyLocked()",
  "ExclusionManagementDisabled()", "PayoutNotExpired()", "NativeNotAccepted()", "CollectionFailed()",
  "OwnableUnauthorizedAccount(address)", "OwnableInvalidOwner(address)", "ReentrancyGuardReentrantCall()",
  "EnforcedPause()", "PriceOutOfRange()", "QuoteMismatch()", "FactoryAlreadyLocked()",
];
const ERROR_BY_SELECTOR = new Map();
for (const sig of KNOWN_ERROR_SIGNATURES) ERROR_BY_SELECTOR.set(toFunctionSelector(sig).toLowerCase(), sig);

// ---------- results (written after every step) ----------
const R = {
  startedAt: new Date().toISOString(),
  rpc: RPC.replace(/\/\/[^@]*@/, "//[auth]@"),
  dryRun: DRY,
  deployment: null,
  chainId: null,
  wallets: {},
  launches: [],
  transactions: [],
  checks: [],
  quoteSimulations: [],
  dividend: {},
  predictions: [],
  treasurySweeps: [],
  balances: {},
  summary: {},
};
function save() {
  const tmp = RESULTS + ".tmp";
  fs.writeFileSync(tmp, redact(JSON.stringify(R, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2)));
  fs.renameSync(tmp, RESULTS);
}
let failures = 0;
function check(name, ok, detail = {}) {
  const c = { name, ok: !!ok, ...detail };
  R.checks.push(c);
  if (!ok) failures++;
  log((ok ? "PASS " : "FAIL ") + name + (Object.keys(detail).length ? "  " + JSON.stringify(detail, (_, v) => (typeof v === "bigint" ? v.toString() : v)) : ""));
  save();
  return ok;
}
function warn(name, detail = {}) {
  R.checks.push({ name, ok: null, warn: true, ...detail });
  log("WARN " + name + "  " + JSON.stringify(detail, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  save();
}

// ---------- chain ----------
const pub = createPublicClient({ transport: http(RPC, { timeout: 60_000, retryCount: 3 }), pollingInterval: Number(opt["poll-ms"] || 500) });
const dep = JSON.parse(fs.readFileSync(String(opt.deployment), "utf8"));
const C = {
  feeRouter: getAddress(dep.contracts.FeeRouter),
  locker: getAddress(dep.contracts.LpLocker),
  factory: getAddress(dep.contracts.DirectLaunchFactory),
  taxRouter: getAddress(dep.contracts.TaxRouter),
  divFactory: getAddress(dep.contracts.HolderDividendFactory),
  tokenDeployer: dep.contracts.LaunchpadTokenDeployer ? getAddress(dep.contracts.LaunchpadTokenDeployer) : null,
};
R.deployment = { file: path.resolve(String(opt.deployment)), version: dep.version, contracts: C, owner: dep.owner, deployer: dep.deployer, platformTreasury: dep.platformTreasury };

const read = (address, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const bal = (a) => pub.getBalance({ address: a });
const erc20 = (t, a) => read(t, "balanceOf", [a]);

let DEPLOYER = null, USER = null, KEEPER = null, deployerAcct = null, userAcct = null, keeperAcct = null;
let gasSpent = { deployer: 0n, user: 0n, keeper: 0n };
let isFork = false;

function loadKey(envName, file) {
  let k = process.env[envName];
  if (!k && file && fs.existsSync(file)) k = fs.readFileSync(file, "utf8").trim();
  if (!k) return null;
  if (!k.startsWith("0x")) k = "0x" + k;
  SECRETS.push(k);
  return k;
}

async function rpcRaw(method, params = []) {
  const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return res.json();
}

async function detectFork() {
  const v = await rpcRaw("web3_clientVersion");
  isFork = /anvil|hardhat/i.test(String(v.result || ""));
  return String(v.result || "");
}

async function fees() {
  // Pay the network's suggested price but never more than 2x base fee + 0.02 gwei priority,
  // so a node that suggests an inflated priority fee (anvil suggests 1 gwei) cannot eat the budget.
  const blk = await pub.getBlock();
  const base = blk.baseFeePerGas ?? (await pub.getGasPrice());
  const suggested = await pub.getGasPrice();
  const cap = base * 2n + 20_000_000n;
  const gp = suggested < cap ? suggested : cap;
  return { maxFeePerGas: gp, maxPriorityFeePerGas: gp > base ? gp - base : 0n };
}

// send a tx from an account; simulates first; records hash immediately
// Gas padding: estimate * 1.5 + 30000. X Layer nodes can return estimates that are slightly too low
// when state changes between estimation and inclusion (V1.5 buyback run: out-of-gas at 129676 while
// eth_estimateGas later returned 135645). Unused gas is refunded, so padding costs nothing extra.
const GAS_PAD_NUM = 3n, GAS_PAD_DEN = 2n, GAS_PAD_FLAT = 30000n;
function padGas(est) { return (est * GAS_PAD_NUM) / GAS_PAD_DEN + GAS_PAD_FLAT; }
function rpcIsLocal() {
  try { return ["127.0.0.1", "localhost", "::1", "[::1]"].includes(new URL(RPC).hostname); } catch { return false; }
}
function assertMaySend() {
  if (!rpcIsLocal() && !ALLOW_LIVE) throw new Error("refusing to send transactions to non-local RPC " + RPC + " without --allow-live");
}

async function send(who, label, address, functionName, args = [], value = 0n, gasLimit = null) {
  if (DRY) throw new Error("dry-run cannot send transactions");
  assertMaySend();
  const acct = who === "deployer" ? deployerAcct : who === "keeper" ? keeperAcct : userAcct;
  if (!acct) throw new Error("no key for sender " + who);
  const data = functionName ? encodeFunctionData({ abi, functionName, args }) : "0x";
  // simulate first so a revert costs nothing
  try {
    await pub.call({ account: acct.address, to: address, data, value });
  } catch (e) {
    throw new Error(redact("simulation reverted before sending [" + label + "]: " + shortErr(e)));
  }
  const wallet = createWalletClient({ account: acct, transport: http(RPC, { timeout: 60_000 }) });
  const fp = await fees();
  let estimated = null;
  try { estimated = await pub.estimateGas({ account: acct.address, to: address, data, value }); } catch (e) {
    throw new Error(redact("gas estimation reverted before sending [" + label + "]: " + shortErr(e)));
  }
  let gas = padGas(estimated);
  if (gasLimit && BigInt(gasLimit) > gas) gas = BigInt(gasLimit);
  const hash = await wallet.sendTransaction({ to: address, data, value, chain: null, ...fp, gas });
  const rec = { label, from: who, fromAddress: acct.address, to: address, function: functionName, hash, status: "pending", at: new Date().toISOString() };
  rec.gasEstimate = estimated.toString();
  rec.gasLimit = gas.toString();
  if (gasLimit) rec.gasLimitRequested = gasLimit.toString();
  R.transactions.push(rec);
  save();
  const rcpt = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  rec.status = rcpt.status;
  rec.blockNumber = rcpt.blockNumber.toString();
  rec.gasUsed = rcpt.gasUsed.toString();
  rec.feeWei = (rcpt.gasUsed * rcpt.effectiveGasPrice).toString();
  gasSpent[who] += rcpt.gasUsed * rcpt.effectiveGasPrice;
  save();
  if (rcpt.status !== "success") throw new Error("tx failed [" + label + "] " + hash);
  log("  tx " + label + ": " + hash + " (block " + rcpt.blockNumber + ", gas " + rcpt.gasUsed + ")");
  return rcpt;
}

function revertDataFromError(e) {
  // viem nests the RPC error: CallExecutionError -> ExecutionRevertedError -> RpcRequestError,
  // and the revert bytes sit on the RpcRequestError (cause.cause.data) or on the raw error object.
  const seen = new Set();
  const stack = [e];
  while (stack.length) {
    const c = stack.shift();
    if (!c || typeof c !== "object" || seen.has(c)) continue;
    seen.add(c);
    for (const d of [c.data, c.signature]) {
      const hex = typeof d === "string" ? d : d && typeof d.data === "string" ? d.data : null;
      if (hex && /^0x[0-9a-fA-F]*$/.test(hex) && hex.length >= 2) return hex;
    }
    if (c.cause) stack.push(c.cause);
    if (c.error) stack.push(c.error);
    if (c.walk) { try { const w = c.walk((x) => x && x.data !== undefined); if (w && w !== c) stack.push(w); } catch {} }
  }
  return null;
}

function decodeRevertData(hex) {
  if (!hex || hex === "0x") return { name: null, selector: null, detail: "no revert data" };
  const selector = hex.slice(0, 10).toLowerCase();
  try {
    const r = decodeErrorResult({ abi, data: hex });
    let detail = r.errorName;
    if (r.errorName === "Error" && r.args) detail = "Error(" + r.args[0] + ")";
    else if (r.errorName === "Panic" && r.args) detail = "Panic(0x" + BigInt(r.args[0]).toString(16) + ")";
    else if (r.args && r.args.length) detail = r.errorName + "(" + r.args.map(String).join(",") + ")";
    return { name: r.errorName, selector, detail };
  } catch {}
  if (ERROR_BY_SELECTOR.has(selector)) {
    const sig = ERROR_BY_SELECTOR.get(selector);
    return { name: sig.split("(")[0], selector, detail: sig };
  }
  return { name: null, selector, detail: "unknown selector " + selector };
}

function shortErr(e) {
  let m = e?.shortMessage || e?.details || e?.message || String(e);
  const causeMsg = e?.cause?.details || e?.cause?.shortMessage || e?.cause?.message;
  if (causeMsg && !String(m).includes(String(causeMsg))) m = String(m) + " | " + String(causeMsg).split("\n")[0];
  const data = revertDataFromError(e);
  let decoded = "";
  if (data) {
    const d = decodeRevertData(data);
    decoded = " [" + d.detail + " " + d.selector + "]";
  }
  return redact(String(m).split("\n")[0] + decoded);
}

// Raw JSON-RPC eth_call. Returns { reverted, data, message }. Used as the fallback when viem's error
// carries no revert bytes, and as the primary source of revert data for expected-revert checks.
async function rawEthCall(from, to, data, value = 0n, gas = undefined) {
  const tx = { from, to, data };
  if (value && BigInt(value) !== 0n) tx.value = "0x" + BigInt(value).toString(16);
  if (gas) tx.gas = "0x" + BigInt(gas).toString(16);
  const res = await rpcRaw("eth_call", [tx, "latest"]);
  if (!res.error) return { reverted: false, data: null, message: "call succeeded", result: res.result };
  const err = res.error;
  let d = err.data;
  if (d && typeof d === "object") d = d.data || d.originalError?.data || null;
  if (typeof d !== "string" || !/^0x[0-9a-fA-F]*$/.test(d)) {
    const m = /(0x[0-9a-fA-F]{8,})/.exec(String(err.message || ""));
    d = m ? m[1] : null;
  }
  return { reverted: true, data: d, message: String(err.message || "execution reverted"), code: err.code };
}

// eth_call that is expected to revert; returns {reverted, reason, errorName, selector, revertData}
async function expectRevertCall(from, address, functionName, args = [], value = 0n, gas = undefined) {
  const data = encodeFunctionData({ abi, functionName, args });
  return expectRevertData(from, address, data, value, gas);
}
async function expectRevertData(from, address, data, value = 0n, gas = undefined) {
  let reverted = false, rdata = null, message = "", source = "";
  try {
    await pub.call({ account: from, to: address, data, value, ...(gas ? { gas } : {}) });
  } catch (e) {
    reverted = true;
    message = e?.shortMessage || e?.message || String(e);
    rdata = revertDataFromError(e);
    source = rdata ? "viem" : "";
  }
  // Always confirm with a raw eth_call: it catches missing revert bytes and disagrees loudly if
  // viem reported success while the node reverted (or vice versa).
  let raw = null;
  try { raw = await rawEthCall(from, address, data, value, gas); } catch (e) { raw = { error: String(e?.message || e) }; }
  if (raw && raw.reverted !== undefined) {
    if (raw.reverted !== reverted) {
      return { reverted: raw.reverted, reason: "viem/raw mismatch: viem reverted=" + reverted + ", raw reverted=" + raw.reverted + " " + (raw.message || ""), errorName: null, selector: null, revertData: raw.data };
    }
    if (raw.reverted && !rdata && raw.data) { rdata = raw.data; source = "raw eth_call"; }
    if (raw.reverted && !message) message = raw.message;
  }
  if (!reverted) return { reverted: false, reason: "call succeeded", errorName: null, selector: null, revertData: null };
  const d = decodeRevertData(rdata);
  const reason = redact(String(message).split("\n")[0] + " | execution reverted" + (rdata ? " " + rdata : "") + " [" + d.detail + "]" + (source ? " (revert data via " + source + ")" : ""));
  return { reverted: true, reason, errorName: d.name, selector: d.selector, revertData: rdata };
}
function revertedWith(r, name) {
  if (!r.reverted) return false;
  if (r.errorName && r.errorName === name) return true;
  return new RegExp(name + "\\b").test(String(r.reason || ""));
}

function events(rcpt, eventName) {
  const out = [];
  for (const l of rcpt.logs) {
    try {
      const d = decodeEventLog({ abi, data: l.data, topics: l.topics });
      if (d.eventName === eventName) out.push({ ...d.args, address: l.address });
    } catch {}
  }
  return out;
}

// V1.6 (c77c1cc): swapPendingTokenFees passes a TWAP-derived sqrtPriceLimitX96, so a call may swap only
// part of amountIn and leaves the rest parked. pendingTokenFees must drop by exactly the amount the
// PendingTokenFeesSwapped event reports as spent, and 0 < spent <= amountIn.
async function checkPartialFillSwap(label, rcpt, token, before, amountIn) {
  const after = await read(C.locker, "pendingTokenFees", [token]);
  const evs = events(rcpt, "PendingTokenFeesSwapped").filter((e) => e.token.toLowerCase() === token.toLowerCase());
  const spent = evs.length === 1 ? evs[0].amountIn : null;
  const ok = spent !== null && spent > 0n && spent <= amountIn && after === before - spent;
  check(label + ": pendingTokenFees dropped by exactly the spent amount (0 < spent <= requested; partial fill allowed)", ok, {
    before, requested: amountIn, spent, after, expectedAfter: spent === null ? null : before - spent,
    partialFill: spent !== null && spent < amountIn, quoteOut: evs[0]?.quoteOut, events: evs.length, tx: rcpt.transactionHash,
  });
  return { after, spent };
}

// exact 70/10/20 assertion on FeeRouted / QuoteFeeRouted events in a receipt
function assertSplit(label, rcpt, token) {
  const evs = [...events(rcpt, "FeeRouted"), ...events(rcpt, "QuoteFeeRouted")].filter((e) => !token || e.token.toLowerCase() === token.toLowerCase());
  if (evs.length === 0) return check(label + ": fee split event present", false, { tx: rcpt.transactionHash });
  let allOk = true;
  const rows = [];
  for (const e of evs) {
    const total = e.totalFee;
    const t = (total * 1000n) / 10000n;
    const b = (total * 2000n) / 10000n;
    const c = total - t - b;
    const ok = e.treasuryShare === t && e.buybackShare === b && e.creatorShare === c && e.creatorShare + e.treasuryShare + e.buybackShare === total;
    allOk = allOk && ok;
    rows.push({ totalFee: total, creator: e.creatorShare, treasury: e.treasuryShare, buyback: e.buybackShare, recipient: e.feeRecipient, exact: ok });
  }
  return check(label + ": exact 70/10/20 split", allOk, { tx: rcpt.transactionHash, routes: rows });
}

async function assertLpLocked(label, token, positionId) {
  const owner = await read(NPM, "ownerOf", [positionId]);
  check(label + ": LP NFT owned by LpLocker", owner.toLowerCase() === C.locker.toLowerCase(), { positionId, owner });
  const pos = await read(NPM, "positions", [positionId]);
  check(label + ": LP position has liquidity", pos[7] > 0n, { liquidity: pos[7] });
  const tries = [
    ["safeTransferFrom", [C.locker, USER, positionId]],
    ["transferFrom", [C.locker, USER, positionId]],
    ["decreaseLiquidity", [[positionId, pos[7] > 0n ? 1n : 0n, 0n, 0n, BigInt(Math.floor(Date.now() / 1000) + 3600)]]],
    ["burn", [positionId]],
  ];
  for (const [fn, args] of tries) {
    const r = await expectRevertCall(USER, NPM, fn, args);
    check(label + ": user cannot " + fn + " LP NFT", r.reverted, { reason: r.reason });
  }
  const approved = await read(NPM, "getApproved", [positionId]).catch(() => null);
  const all = await read(NPM, "isApprovedForAll", [C.locker, USER]).catch(() => null);
  check(label + ": LP NFT not approved to user", (!approved || approved.toLowerCase() !== USER.toLowerCase()) && all !== true, { approved, approvedForAll: all });
  const lf = await expectRevertCall(USER, C.locker, "lockPosition", [token, positionId]);
  check(label + ": user cannot call LpLocker.lockPosition", lf.reverted, { reason: lf.reason });
}

async function mineOrWaitBlock() {
  if (isFork) { await rpcRaw("evm_mine"); return; }
  const b0 = await pub.getBlockNumber();
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if ((await pub.getBlockNumber()) > b0) return;
  }
}

async function advanceTime(seconds) {
  if (isFork && ALLOW_TT) {
    await rpcRaw("evm_increaseTime", [seconds]);
    await rpcRaw("evm_mine");
    return "fork evm_increaseTime " + seconds + "s";
  }
  await new Promise((r) => setTimeout(r, seconds * 1000));
  return "waited " + seconds + "s";
}

// Address prediction. Since the LaunchpadTokenDeployer extraction, tokens are CREATE2-deployed by
// the tokenDeployer (not the factory). factory.predictToken() still exists and delegates to it; this
// recomputes the same address independently through tokenDeployer.predict(name, symbol, deploySalt)
// with deploySalt = keccak256(abi.encode(creator, salt, creatorNonce[creator])).
async function predictLaunch(creator, name, symbol, s) {
  const out = { creator, salt: s };
  try { out.factoryPredict = getAddress(await read(C.factory, "predictToken", [creator, name, symbol, s])); }
  catch (e) { out.factoryPredictError = shortErr(e); }
  try {
    const td = getAddress(await read(C.factory, "tokenDeployer"));
    out.tokenDeployer = td;
    const nonce = await read(C.factory, "creatorNonce", [creator]);
    out.creatorNonce = nonce;
    const deploySalt = keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }, { type: "uint256" }], [creator, s, nonce]));
    out.deploySalt = deploySalt;
    out.tokenDeployerPredict = getAddress(await read(td, "predict", [name, symbol, deploySalt]));
  } catch (e) { out.tokenDeployerPredictError = shortErr(e); }
  out.predicted = out.factoryPredict || out.tokenDeployerPredict || null;
  return out;
}
function checkPrediction(label, pred, token) {
  const t = token.toLowerCase();
  if (pred.tokenDeployer) {
    check(label + ": tokenDeployer prediction matches launched token", !!pred.tokenDeployerPredict && pred.tokenDeployerPredict.toLowerCase() === t, { token, tokenDeployerPredict: pred.tokenDeployerPredict, tokenDeployer: pred.tokenDeployer, creatorNonce: pred.creatorNonce });
    if (C.tokenDeployer) check(label + ": factory.tokenDeployer matches deployment JSON", pred.tokenDeployer.toLowerCase() === C.tokenDeployer.toLowerCase(), { onchain: pred.tokenDeployer, json: C.tokenDeployer });
  } else {
    warn(label + ": factory has no tokenDeployer(); prediction checked via factory.predictToken only", { error: pred.tokenDeployerPredictError });
  }
  if (pred.factoryPredict) check(label + ": factory.predictToken matches launched token", pred.factoryPredict.toLowerCase() === t, { token, factoryPredict: pred.factoryPredict });
  if (pred.factoryPredict && pred.tokenDeployerPredict) check(label + ": factory.predictToken equals tokenDeployer prediction", pred.factoryPredict.toLowerCase() === pred.tokenDeployerPredict.toLowerCase());
  pred.launched = token;
  R.predictions = R.predictions || [];
  R.predictions.push({ label, ...pred });
  save();
}

function salt(tag) {
  return keccak256(toHex(tag + "-" + Date.now() + "-" + Math.random()));
}

let launchesDone = 0;
function recordLaunch(entry) {
  launchesDone++;
  if (launchesDone > MAX_LAUNCHES) throw new Error("launch cap exceeded");
  R.launches.push(entry);
  save();
}

// budget guard: stop before a new launch if projected net spend would exceed the cap
async function budgetGuard(stage) {
  const d = await bal(DEPLOYER), u = await bal(USER), k = KEEPER ? await bal(KEEPER) : 0n;
  const spent = (startTotal - (d + u + k));
  R.balances[stage] = { deployer: d, user: u, keeper: k, netSpentSoFar: spent };
  save();
  if (spent > MAX_NET) throw new Error("net spend " + formatEther(spent) + " OKB already exceeds cap " + formatEther(MAX_NET));
}
let startTotal = 0n;
let TREASURY = null, treasuryStart = 0n;

async function runV16Checks() {
  // ---------- V1.6 behaviour ----------
  log("--- V1.6 checks ---");
  R.v16 = {};
  const v16check = (name, ok, detail = {}) => {
    if (!ok && !REQUIRE_V16) { warn(name + " (V1.6 feature not present on target; rerun with --require-v16 to fail)", detail); return false; }
    return check(name, ok, detail);
  };
  const tryRead = async (addr, fn, args = []) => { try { return { ok: true, value: await read(addr, fn, args) }; } catch (e) { return { ok: false, reason: shortErr(e) }; } };

  // 1. Observation slots: factory constant and every launched pool
  {
    const card = await tryRead(C.factory, "LAUNCH_OBSERVATION_CARDINALITY");
    R.v16.launchObservationCardinality = card.ok ? card.value : null;
    v16check("v1.6: factory LAUNCH_OBSERVATION_CARDINALITY is 300", card.ok && Number(card.value) === 300, card.ok ? { value: card.value } : { reason: card.reason });
    for (const L of R.launches) {
      if (!L.pool) { check("v1.6: " + L.symbol + " pool address recorded", false, { symbol: L.symbol }); continue; }
      const s0 = await tryRead(getAddress(L.pool), "slot0");
      if (!s0.ok) { check("v1.6: " + L.symbol + " pool slot0 readable", false, { pool: L.pool, reason: s0.reason }); continue; }
      const observationCardinality = Number(s0.value[3]), next = Number(s0.value[4]);
      L.observationCardinality = observationCardinality;
      L.observationCardinalityNext = next;
      v16check("v1.6: " + L.symbol + " pool observation cardinality next >= 300", next >= 300, { pool: L.pool, observationCardinality, observationCardinalityNext: next });
    }
    save();
  }

  // 2. Two-step ownership on every ownable contract
  {
    const ownables = [
      ["DirectLaunchFactory", C.factory],
      ["FeeRouter", C.feeRouter],
      ["LpLocker", C.locker],
      ["LaunchpadTokenDeployer", C.tokenDeployer || C.tokenDeployerOnchain],
      ["HolderDividendFactory", C.divFactory],
    ];
    R.v16.ownership = [];
    const ZERO = "0x0000000000000000000000000000000000000000";
    for (const [name, addr] of ownables) {
      if (!addr) { v16check("v1.6: " + name + " address known", false); continue; }
      const owner = await read(addr, "owner");
      const pend = await tryRead(addr, "pendingOwner");
      const row = { contract: name, address: addr, owner, pendingOwner: pend.ok ? pend.value : null, twoStep: pend.ok };
      // acceptOwnership from an address that is not the pending owner must revert
      const acc = await expectRevertCall(USER, addr, "acceptOwnership");
      row.acceptByNonPending = { reverted: acc.reverted, errorName: acc.errorName };
      // Distinguisher (eth_call from the owner, never sent): one-step Ownable.transferOwnership(0)
      // reverts OwnableInvalidOwner, while Ownable2Step.transferOwnership(0) succeeds (it cancels a
      // pending transfer). eth_call cannot show the pending owner afterwards because state is not kept.
      const z = await rawEthCall(owner, addr, encodeFunctionData({ abi, functionName: "transferOwnership", args: [ZERO] }));
      const sim = { zeroTransferReverted: z.reverted, message: z.message, revertData: z.data };
      row.zeroTransferSimulation = sim;
      // non-owner cannot start a transfer

      R.v16.ownership.push(row);
      v16check("v1.6: " + name + " uses two-step ownership (pendingOwner readable)", pend.ok, pend.ok ? { owner, pendingOwner: pend.value } : { reason: pend.reason });
      if (pend.ok) {
        check("v1.6: " + name + " acceptOwnership by a non-pending wallet reverts", acc.reverted && revertedWith(acc, "OwnableUnauthorizedAccount"), { reason: acc.reason });
      }
      v16check("v1.6: " + name + " owner transferOwnership(0) succeeds in simulation (two-step semantics)", !z.reverted, sim);
      const outsider = "0x000000000000000000000000000000000000dEaD";
      const t2 = await expectRevertCall(outsider, addr, "transferOwnership", [outsider]);
      row.transferByNonOwner = { from: outsider, reverted: t2.reverted, errorName: t2.errorName };
      check("v1.6: " + name + " transferOwnership by non-owner reverts OwnableUnauthorizedAccount", revertedWith(t2, "OwnableUnauthorizedAccount"), { reason: t2.reason });
    }
    save();
  }

  // 3. Hard maximum on the launch fee
  {
    const maxFee = await tryRead(C.factory, "MAX_LAUNCH_FEE_OKB");
    const cur = await read(C.factory, "launchFeeOKB");
    const owner = await read(C.factory, "owner");
    R.v16.maxLaunchFeeOKB = maxFee.ok ? maxFee.value : null;
    v16check("v1.6: factory exposes MAX_LAUNCH_FEE_OKB", maxFee.ok, maxFee.ok ? { maxLaunchFeeOKB: formatEther(maxFee.value) } : { reason: maxFee.reason });
    if (maxFee.ok) {
      check("v1.6: current launch fee is within MAX_LAUNCH_FEE_OKB", cur <= maxFee.value, { launchFeeOKB: formatEther(cur), maxLaunchFeeOKB: formatEther(maxFee.value) });
      const over = await expectRevertCall(owner, C.factory, "setLaunchFeeOKB", [maxFee.value + 1n]);
      check("v1.6: owner setLaunchFeeOKB(MAX_LAUNCH_FEE_OKB + 1) reverts LaunchFeeTooHigh", revertedWith(over, "LaunchFeeTooHigh"), { reason: over.reason });
      const huge = await expectRevertCall(owner, C.factory, "setLaunchFeeOKB", [2n ** 255n]);
      check("v1.6: owner setLaunchFeeOKB(huge) reverts LaunchFeeTooHigh", revertedWith(huge, "LaunchFeeTooHigh"), { reason: huge.reason });
      const atMax = await rawEthCall(owner, C.factory, encodeFunctionData({ abi, functionName: "setLaunchFeeOKB", args: [maxFee.value] }));
      check("v1.6: owner setLaunchFeeOKB(MAX_LAUNCH_FEE_OKB) is accepted (simulated)", !atMax.reverted, { reverted: atMax.reverted, message: atMax.message });
      const nonOwner = await expectRevertCall(USER, C.factory, "setLaunchFeeOKB", [maxFee.value + 1n]);
      check("v1.6: ordinary wallet setLaunchFeeOKB above the cap reverts", nonOwner.reverted, { reason: nonOwner.reason });
    }
    save();
  }

  // 4. Creator chunked clearing of parked fees on dividend tokens
  {
    const L = R.launches.find((l) => l.mode === "holder_dividend_auto_okb");
    if (!L) warn("v1.6: no dividend launch recorded; creator parked-fee checks skipped");
    else {
      const token = L.token;
      const pending = await read(C.locker, "pendingTokenFees", [token]);
      const creator = await read(C.factory, "creatorOf", [token]);
      R.v16.parked = { token, pendingTokenFees: pending, creator };
      log("  dividend token " + token + " pendingTokenFees=" + pending + " creator=" + creator);
      // Authorization probe: amountIn = 0 reverts InvalidAmount only after the caller passes the
      // authorized-collector check, so it tells us who may clear parked fees without needing any.
      const probe = async (who, addr) => {
        const r = await expectRevertCall(addr, C.locker, "swapPendingTokenFees", [token, 0n, 1n]);
        return { who, addr, reverted: r.reverted, errorName: r.errorName, reason: r.reason };
      };
      const pc = await probe("creator", creator);
      const pt = await probe("third party", KEEPER || "0x000000000000000000000000000000000000dEaD");
      const po = await probe("owner", DEPLOYER);
      R.v16.parked.probes = [pc, pt, po];
      const authorizedShape = (p) => p.reverted && ["InvalidAmount", "NothingToCollect", "TwapUnavailable", "ZeroMinOut"].includes(p.errorName);
      v16check("v1.6: dividend token creator is an authorized caller of LpLocker.swapPendingTokenFees", authorizedShape(pc) && !revertedWith({ reverted: pc.reverted, errorName: pc.errorName, reason: pc.reason }, "OnlyAuthorizedCollector"), pc);
      check("v1.6: third party cannot clear parked fees on the dividend token (OnlyAuthorizedCollector)", revertedWith({ reverted: pt.reverted, errorName: pt.errorName, reason: pt.reason }, "OnlyAuthorizedCollector"), pt);
      check("v1.6: owner remains an authorized caller of LpLocker.swapPendingTokenFees", authorizedShape(po), po);
      if (pending > 0n && !DRY) {
        // Real chunked clear by the creator: half of the parked amount, minQuoteOut = 1 (TWAP floor still applies)
        const chunk = pending / 2n > 0n ? pending / 2n : pending;
        const before = pending;
        const pool = L.dividendPool;
        const poolBefore = pool ? await bal(pool) : null;
        const who = creator.toLowerCase() === USER.toLowerCase() ? "user" : creator.toLowerCase() === DEPLOYER.toLowerCase() ? "deployer" : null;
        if (!who) warn("v1.6: creator is not a wallet this script controls; real chunked clear skipped", { creator });
        else {
          try {
            const rc = await send(who, "creator swapPendingTokenFees chunk " + chunk, C.locker, "swapPendingTokenFees", [token, chunk, 1n]);
            const after = await read(C.locker, "pendingTokenFees", [token]);
            await checkPartialFillSwap("v1.6: creator chunked clear", rc, token, before, chunk);
            assertSplit("v1.6 creator chunked clear", rc, token);
          } catch (e) {
            const msg = String(e?.message || e);
            if (/TwapUnavailable/.test(msg)) warn("v1.6: creator chunked clear reverted TwapUnavailable (TWAP not available yet); floor kept", { reason: msg });
            else check("v1.6: creator chunked clear of parked fees succeeds when TWAP is available", false, { reason: msg });
          }
        }
      } else {
        warn("v1.6: no parked token-side fees on the dividend token, so only the authorization probes ran", { pendingTokenFees: pending });
      }
    }
    save();
  }

}

// ---------- main ----------
async function main() {
  const client = await detectFork();
  if (!DRY && !rpcIsLocal() && !ALLOW_LIVE) {
    console.error("refusing to send transactions to non-local RPC " + RPC + " without --allow-live (use --dry-run for read-only checks)");
    process.exit(2);
  }
  const chainId = await pub.getChainId();
  R.chainId = chainId;
  R.client = client;
  R.isLocalFork = isFork;
  log("RPC client: " + client + " chainId " + chainId + (isFork ? " (local fork/dev node)" : ""));
  check("chain id is 196", chainId === 196, { chainId });

  // keys
  const dKey = loadKey("DEPLOYER_PRIVATE_KEY");
  if (dKey) deployerAcct = privateKeyToAccount(dKey);
  let uKey = loadKey("USER_PRIVATE_KEY", opt["user-key-file"] ? String(opt["user-key-file"]) : null);
  if (!uKey && !DRY) {
    uKey = generatePrivateKey();
    SECRETS.push(uKey);
    const p = path.join(OUT, "user-wallet.key");
    fs.writeFileSync(p, uKey + "\n", { mode: 0o600 });
    log("Generated a fresh ordinary test wallet; key saved to " + p + " (mode 0600, not printed)");
  }
  if (uKey) userAcct = privateKeyToAccount(uKey);
  if (!userAcct && opt["user-address"]) USER = getAddress(String(opt["user-address"]));
  if (userAcct) USER = userAcct.address;
  let kKey = loadKey("KEEPER_PRIVATE_KEY", opt["keeper-key-file"] ? String(opt["keeper-key-file"]) : null);
  if (!kKey && !DRY) {
    kKey = generatePrivateKey();
    SECRETS.push(kKey);
    const p = path.join(OUT, "keeper-wallet.key");
    fs.writeFileSync(p, kKey + "\n", { mode: 0o600 });
    log("Generated a fresh third-party (keeper) wallet; key saved to " + p + " (mode 0600, not printed)");
  }
  if (kKey) { keeperAcct = privateKeyToAccount(kKey); KEEPER = keeperAcct.address; }
  if (deployerAcct) DEPLOYER = deployerAcct.address;
  else if (dep.deployer) DEPLOYER = getAddress(dep.deployer);

  const owner = await read(C.factory, "owner");
  R.wallets = { deployer: DEPLOYER, user: USER, keeper: KEEPER, factoryOwner: owner };
  save();
  if (deployerAcct) check("deployer key matches factory owner", owner.toLowerCase() === DEPLOYER.toLowerCase(), { owner, deployer: DEPLOYER });
  if (USER) check("user wallet is not the owner", USER.toLowerCase() !== owner.toLowerCase(), { user: USER, owner });
  if (KEEPER) check("third-party wallet is distinct from owner and user", KEEPER.toLowerCase() !== owner.toLowerCase() && (!USER || KEEPER.toLowerCase() !== USER.toLowerCase()), { keeper: KEEPER });

  // wiring
  const fee = await read(C.factory, "launchFeeOKB");
  const [cb, tb, bb] = await Promise.all([read(C.feeRouter, "CREATOR_BPS"), read(C.feeRouter, "TREASURY_BPS"), read(C.feeRouter, "BUYBACK_BPS")]);
  check("launch fee is 0.01 OKB", fee === parseEther("0.01"), { launchFeeOKB: formatEther(fee) });
  check("FeeRouter split constants are 7000/1000/2000", cb === 7000n && tb === 1000n && bb === 2000n, { cb, tb, bb });
  const n = Number(await read(C.factory, "allowedQuoteCount"));
  const onchainQuotes = [];
  for (let i = 0; i < n; i++) onchainQuotes.push(getAddress(await read(C.factory, "allowedQuotes", [BigInt(i)])));
  const known = JSON.parse(fs.readFileSync(path.join(HERE, "quotes.json"), "utf8")).quotes;
  const sym = (a) => known.find((q) => q.address.toLowerCase() === a.toLowerCase())?.symbol || "?";
  check("factory has 29 allowed quotes", n === 29, { allowedQuoteCount: n });
  const missing = known.filter((q) => !onchainQuotes.some((a) => a.toLowerCase() === q.address.toLowerCase())).map((q) => q.symbol);
  check("on-chain quotes match the 29-quote list", missing.length === 0 && onchainQuotes.length === known.length, { missing });

  if (!USER) {
    if (DRY) { log("dry-run: no user wallet given; simulating launches from the deployer address instead"); USER = DEPLOYER; }
    else throw new Error("no user wallet");
  }

  // ---------- funding ----------
  TREASURY = dep.platformTreasury ? getAddress(dep.platformTreasury) : getAddress(await read(C.feeRouter, "platformTreasury"));
  treasuryStart = await bal(TREASURY);
  const depStart = await bal(DEPLOYER);
  const userStart = await bal(USER);
  const keeperStart = KEEPER ? await bal(KEEPER) : 0n;
  startTotal = depStart + userStart + keeperStart;
  R.balances.start = { deployer: depStart, user: userStart, keeper: keeperStart, total: startTotal };
  save();
  log("Start balances: deployer " + formatEther(depStart) + " OKB, user " + formatEther(userStart) + " OKB");

  if (!DRY) {
    if (!deployerAcct) throw new Error("DEPLOYER_PRIVATE_KEY is required to fund the test wallet");
    if (!userAcct) throw new Error("a user key is required (USER_PRIVATE_KEY or USER_KEY_FILE)");
    if (userStart < FUND) {
      const need = FUND - userStart;
      if (depStart < need + parseEther("0.001")) throw new Error("deployer balance too low to fund user");
      await send("deployer", "fund ordinary user wallet with " + formatEther(need) + " OKB", USER, null, [], need);
    } else {
      log("User wallet already holds " + formatEther(userStart) + " OKB; no funding needed");
    }
    R.balances.afterFunding = { deployer: await bal(DEPLOYER), user: await bal(USER) };
    save();
  }
  const KEEPER_FUND = parseEther("0.0003");
  if (!DRY && keeperAcct) {
    const kb = await bal(KEEPER);
    if (kb < KEEPER_FUND) await send("deployer", "fund third-party wallet with " + formatEther(KEEPER_FUND - kb) + " OKB", KEEPER, null, [], KEEPER_FUND - kb);
  }

  // ---------- 29 quote launch simulations (eth_call, no state change) ----------
  log("--- Simulating a launch for each of the " + onchainQuotes.length + " quotes (eth_call) ---");
  const simRows = await Promise.all(onchainQuotes.map(async (q) => {
    const s = salt("sim-" + q);
    const isOkb = q.toLowerCase() === WOKB.toLowerCase();
    const name = "Sim " + sym(q);
    const symbol = "SIM";
    let data;
    if (isOkb) data = encodeFunctionData({ abi, functionName: "launch", args: [name, symbol, "", USER, 0, s, 0n] });
    else data = encodeFunctionData({ abi, functionName: "launchQuoted", args: [name, symbol, "", USER, 0, s, 0n, q, 0, 0n] });
    const row = { quote: q, symbol: sym(q) };
    try {
      const r = await pub.call({ account: USER, to: C.factory, data, value: fee, stateOverride: [{ address: USER, balance: parseEther("1") }] });
      const [token, positionId] = decodeFunctionResult({ abi, functionName: isOkb ? "launch" : "launchQuoted", data: r.data });
      row.ok = true; row.simulatedToken = token; row.simulatedPositionId = positionId;
    } catch (e) {
      row.ok = false; row.reason = shortErr(e);
    }
    return row;
  }));
  for (const row of simRows) {
    R.quoteSimulations.push(row);
    log((row.ok ? "  PASS " : "  FAIL ") + "simulate launch quoted in " + row.symbol + " " + row.quote + (row.ok ? " -> " + row.simulatedToken : " : " + row.reason));
  }
  save();
  const simOk = R.quoteSimulations.filter((r) => r.ok).length;
  check("launch simulation succeeds for all 29 quotes", simOk === 29 && R.quoteSimulations.length === 29, { passed: simOk, total: R.quoteSimulations.length });
  // tokenDeployer wiring (new in the automatic-dividend deployment)
  try {
    const td = getAddress(await read(C.factory, "tokenDeployer"));
    C.tokenDeployerOnchain = td;
    const tdFactory = getAddress(await read(td, "factory"));
    check("tokenDeployer is wired back to the factory", tdFactory.toLowerCase() === C.factory.toLowerCase(), { tokenDeployer: td, factory: tdFactory });
    if (C.tokenDeployer) check("tokenDeployer matches deployment JSON", td.toLowerCase() === C.tokenDeployer.toLowerCase(), { onchain: td, json: C.tokenDeployer });
    R.deployment.contracts.tokenDeployerOnchain = td;
  } catch (e) {
    warn("factory.tokenDeployer() not readable (older factory without LaunchpadTokenDeployer)", { reason: shortErr(e) });
  }
  const cntAfter = await read(C.factory, "tokenCount");
  R.tokenCountBeforeLaunches = cntAfter;

  if (DRY) {
    await runV16Checks();
    R.summary = { dryRun: true, failures, quoteSimulationsPassed: simOk };
    R.finishedAt = new Date().toISOString();
    save();
    log("Dry run finished with " + failures + " failed checks. Results: " + RESULTS);
    process.exit(failures ? 1 : 0);
  }

  const stamp = Date.now().toString(36).toUpperCase().slice(-5);

  // ---------- 1. USDC-quoted launch ----------
  log("--- [1/3] ERC20 (USDC) quoted launch ---");
  await budgetGuard("beforeUsdcLaunch");
  {
    const swapIn = parseEther("0.003");
    await send("user", "wrap OKB -> WOKB", WOKB, "deposit", [], swapIn);
    await send("user", "approve WOKB to SwapRouter", WOKB, "approve", [SWAP_ROUTER, swapIn]);
    await send("user", "swap WOKB -> USDC", SWAP_ROUTER, "exactInputSingle", [[WOKB, USDC, 500, USER, swapIn, 1n, 0n]]);
    const usdcBal = await erc20(USDC, USER);
    log("  USDC acquired: " + usdcBal + " (6 decimals)");
    const quoteBuy = usdcBal / 2n;
    await send("user", "approve USDC to factory", USDC, "approve", [C.factory, usdcBal]);
    const name = LABEL + " USDC", symbol = "V16USD";
    const s = salt("usd");
    const pred = await predictLaunch(USER, name, symbol, s);
    const predicted = pred.predicted;
    const rc = await send("user", "launchQuoted USDC " + symbol, C.factory, "launchQuoted", [name, symbol, "", USER, 0, s, 1n, USDC, 0, quoteBuy], fee);
    const ev = events(rc, "TokenLaunched")[0];
    const token = getAddress(ev?.token || predicted);
    const positionId = await read(C.locker, "positionOf", [token]);
    const L = { mode: "erc20_usdc_quote", name, symbol, token, pool: ev?.pool, positionId, quote: USDC, extraTaxBps: 0, dividendPool: "", launchTx: rc.transactionHash, steps: {} };
    recordLaunch(L);
    check("USDC launch: token quote is USDC", (await read(C.factory, "quoteOf", [token])).toLowerCase() === USDC.toLowerCase());
    check("USDC launch: creator is the ordinary wallet", (await read(C.factory, "creatorOf", [token])).toLowerCase() === USER.toLowerCase());
    checkPrediction("USDC launch", pred, token);

    const buyIn = (await erc20(USDC, USER)) / 2n;
    await send("user", "approve USDC to TaxRouter", USDC, "approve", [C.taxRouter, buyIn]);
    const rb = await send("user", "buy " + symbol + " with USDC", C.taxRouter, "buyWithQuote", [token, buyIn, 1n]);
    L.steps.buyTx = rb.transactionHash;
    const tokBal = await erc20(token, USER);
    L.steps.tokensBought = tokBal;
    await send("user", "approve " + symbol + " to TaxRouter", token, "approve", [C.taxRouter, tokBal]);
    const half = tokBal / 2n;
    const rs = await send("user", "sell half " + symbol + " for USDC", C.taxRouter, "sellForQuote", [token, half, 1n]);
    L.steps.sellTx = rs.transactionHash;
    save();

    const cBefore = await read(C.feeRouter, "creatorFeesQuote", [USER, USDC]);
    const rcol = await send("user", "collectFees " + symbol, C.locker, "collectFees", [positionId]);
    L.steps.collectTx = rcol.transactionHash;
    assertSplit("USDC collect", rcol, token);
    const cAfter = await read(C.feeRouter, "creatorFeesQuote", [USER, USDC]);
    L.steps.pendingTokenFeesAfterCollect = await read(C.locker, "pendingTokenFees", [token]);
    check("USDC collect: creator USDC fees accrued", cAfter > cBefore, { before: cBefore, after: cAfter, parkedTokenFees: L.steps.pendingTokenFeesAfterCollect });
    const uBefore = await erc20(USDC, USER);
    const rcl = await send("user", "claimCreatorFeesQuote USDC", C.feeRouter, "claimCreatorFeesQuote", [USDC]);
    L.steps.claimTx = rcl.transactionHash;
    const claimed = (await erc20(USDC, USER)) - uBefore;
    check("USDC claim: creator received accrued USDC fees", claimed === cAfter && (await read(C.feeRouter, "creatorFeesQuote", [USER, USDC])) === 0n, { claimed, expected: cAfter });
    await assertLpLocked("USDC launch", token, positionId);
    save();
  }

  // ---------- 2. Automatic holder-dividend launch (no staking) ----------
  log("--- [2/3] Automatic holder-dividend launch (OKB quoted, rounds, no staking) ---");
  await budgetGuard("beforeDividendLaunch");
  {
    const name = LABEL + " DIV", symbol = "V16DIV";
    const s = salt("div");
    const pred = await predictLaunch(USER, name, symbol, s);
    const initBuy = parseEther("0.002");
    const rc = await send("user", "launch dividend " + symbol, C.factory, "launch", [name, symbol, "", C.divFactory, 0, s, 1n], fee + initBuy);
    const ev = events(rc, "TokenLaunched")[0];
    const token = getAddress(ev?.token || pred.predicted);
    const positionId = await read(C.locker, "positionOf", [token]);
    const pool = getAddress(await read(C.factory, "feeRecipientOf", [token]));
    const L = { mode: "holder_dividend_auto_okb", name, symbol, token, pool: ev?.pool, positionId, quote: WOKB, extraTaxBps: 0, dividendPool: pool, launchTx: rc.transactionHash, steps: {} };
    recordLaunch(L);
    checkPrediction("dividend launch", pred, token);
    const predictedPool = await read(C.divFactory, "predictPool", [token]).catch(() => null);
    check("dividend launch: fee recipient is the token's dividend pool", !!predictedPool && predictedPool.toLowerCase() === pool.toLowerCase(), { pool, predictedPool });

    const rewardAsset = await read(pool, "rewardAsset");
    const minRound = await read(pool, "minRoundReward");
    const minDur = await read(pool, "MIN_ROUND_DURATION");
    const minCollectGas = await read(pool, "MIN_COLLECT_GAS").catch(() => null);
    R.dividend = { pool, token, rewardAsset, minRoundReward: minRound, minRoundDuration: minDur, minCollectGas, steps: {} };
    save();
    check("dividend: pool pays native OKB", rewardAsset === "0x0000000000000000000000000000000000000000", { rewardAsset });
    check("dividend: MIN_ROUND_DURATION is 300 s", minDur === 300n, { MIN_ROUND_DURATION: minDur });
    check("dividend: minRoundReward is 0.008 OKB", minRound === parseEther("0.008"), { minRoundRewardOkb: formatEther(minRound) });
    const held = await erc20(token, USER);
    const elig = await read(pool, "eligibleBalance", [USER]);
    check("dividend: holder is tracked automatically without staking (eligibleBalance = wallet balance > 0)", held > 0n && elig === held, { walletBalance: held, eligibleBalance: elig });
    check("dividend: holder is not excluded", (await read(pool, "isExcluded", [USER])) === false);

    // a little real trading so LP fee collection is exercised by syncRewards
    const rb = await send("user", "buy " + symbol + " 0.001 OKB", C.taxRouter, "buyWithOkb", [token, 1n], parseEther("0.001"));
    L.steps.buyTx = rb.transactionHash;
    const balNow = await erc20(token, USER);
    const part = balNow / 4n; // partial sell keeps the holder's weight
    await send("user", "approve " + symbol + " to TaxRouter", token, "approve", [C.taxRouter, part]);
    const rs = await send("user", "sell a quarter of " + symbol, C.taxRouter, "sellForQuote", [token, part, 1n]);
    L.steps.sellTx = rs.transactionHash;
    const heldAfter = await erc20(token, USER);
    check("dividend: holder still holds after partial sell", heldAfter > 0n && (await read(pool, "eligibleBalance", [USER])) === heldAfter, { held: heldAfter });

    // direct LpLocker collection on a dividend token must be rejected (only its dividend pool may collect)
    for (const [fn, args] of [["collectFees", [positionId]], ["collectFeesForToken", [token]]]) {
      for (const [who, addr] of [["ordinary wallet", USER], ["owner/deployer", DEPLOYER], ["third party", KEEPER]]) {
        if (!addr) continue;
        const r = await expectRevertCall(addr, C.locker, fn, args);
        check("dividend: direct LpLocker." + fn + " by " + who + " is rejected", revertedWith(r, "OnlyAuthorizedCollector"), { reason: r.reason, errorName: r.errorName, selector: r.selector });
      }
    }

    // cheapest way to reach minRoundReward: direct OKB top-up to the pool (counted by syncRewards via balance delta)
    const poolBal0 = await bal(pool);
    const frPending0 = await read(C.feeRouter, "creatorFees", [pool]);
    const target = (minRound * 102n) / 100n;
    let topUp = target > poolBal0 + frPending0 ? target - poolBal0 - frPending0 : 0n;
    if (topUp < DIV_TOPUP_MIN) topUp = DIV_TOPUP_MIN;
    R.dividend.topUp = { poolBalanceBefore: poolBal0, feeRouterPendingBefore: frPending0, target, topUpWei: topUp };
    if (topUp > 0n) {
      const rt = await send("user", "direct OKB top-up " + formatEther(topUp) + " to dividend pool", pool, null, [], topUp);
      L.steps.topUpTx = rt.transactionHash;
    }
    const poolBal1 = await bal(pool);
    check("dividend: direct top-up reached the pool", poolBal1 === poolBal0 + topUp, { before: poolBal0, after: poolBal1, topUp });

    // syncRewards with too little gas must be rejected (anti OOG-griefing)
    if (minCollectGas) {
      const low = await expectRevertCall(KEEPER || USER, pool, "syncRewards", [], 0n, 1_000_000n);
      check("dividend: syncRewards with 1,000,000 gas is rejected", revertedWith(low, "InsufficientGasForCollection"), { reason: low.reason, errorName: low.errorName, selector: low.selector });
    }

    // wait the minimum round length (measured from the pool's currentRoundStart, chain time)
    const roundStart = BigInt(await read(pool, "currentRoundStart"));
    const roundsBefore = await read(pool, "roundCount");
    let nowTs = (await pub.getBlock()).timestamp;
    const need = Number(roundStart + minDur + BigInt(ROUND_MARGIN) - nowTs);
    if (need > 0) {
      let how = await advanceTime(need);
      // live: block timestamps can trail wall clock, so keep waiting until the chain itself is past the minimum
      for (let i = 0; !(isFork && ALLOW_TT) && i < 60 && (await pub.getBlock()).timestamp < roundStart + minDur + BigInt(ROUND_MARGIN); i++) {
        await new Promise((r) => setTimeout(r, 2000));
        how += " + 2s";
      }
      log("  minimum round wait: " + how);
      R.dividend.wait = how;
    } else {
      R.dividend.wait = "already past minimum round length";
    }
    nowTs = (await pub.getBlock()).timestamp;
    check("dividend: minimum round length elapsed before syncRewards", nowTs >= roundStart + minDur, { roundStart, now: nowTs, elapsed: nowTs - roundStart, MIN_ROUND_DURATION: minDur });

    // close the round: syncRewards from the third party with >= 2M gas
    const syncFrom = keeperAcct ? "keeper" : "user";
    const poolFeesBefore = await read(C.feeRouter, "creatorFees", [pool]);
    const rsync = await send(syncFrom, "syncRewards " + symbol + " (gas limit " + SYNC_GAS + ")", pool, "syncRewards", [], 0n, SYNC_GAS);
    L.steps.syncTx = rsync.transactionHash;
    const syncTx = await pub.getTransaction({ hash: rsync.transactionHash });
    check("dividend: syncRewards sent with at least 2,000,000 gas", syncTx.gas >= 2_000_000n, { gasLimit: syncTx.gas, gasUsed: rsync.gasUsed, from: syncTx.from });
    const synced = events(rsync, "RewardsSynced")[0];
    const roundsAfter = await read(pool, "roundCount");
    const routes = events(rsync, "FeeRouted").filter((e) => e.token.toLowerCase() === token.toLowerCase());
    R.dividend.sync = { tx: rsync.transactionHash, caller: syncTx.from, gasLimit: syncTx.gas, gasUsed: rsync.gasUsed, newlyArrived: synced?.newlyArrived, distributedNow: synced?.distributedNow, undistributed: synced?.undistributed, roundsBefore, roundsAfter, lpFeeRoutes: routes.length, poolFeesBeforeSync: poolFeesBefore };
    save();
    check("dividend: syncRewards collected LP fees (collection exercised)", routes.length > 0, { routes: routes.map((e) => ({ totalFee: e.totalFee, creator: e.creatorShare, recipient: e.feeRecipient })) });
    if (routes.length > 0) assertSplit("dividend syncRewards LP collection", rsync, token);
    check("dividend: LP fees routed to the dividend pool", routes.length > 0 && routes.every((e) => e.feeRecipient.toLowerCase() === pool.toLowerCase()));
    check("dividend: syncRewards picked up the top-up and collected fees", !!synced && synced.newlyArrived >= topUp && synced.newlyArrived > 0n, { newlyArrived: synced?.newlyArrived, topUp });
    check("dividend: round closed by syncRewards", roundsAfter === roundsBefore + 1n && !!synced && synced.distributedNow >= minRound, { roundsBefore, roundsAfter, distributedNow: synced?.distributedNow, minRoundReward: minRound });
    const pend = await read(pool, "pendingRewards", [USER]);
    R.dividend.pendingBeforeBatch = pend;
    check("dividend: holder has pending rewards after the round closed", pend > 0n, { pending: pend });

    // permissionless push payout from a third party
    const batchFrom = keeperAcct ? "keeper" : "deployer";
    const h0 = await bal(USER);
    const k0 = keeperAcct ? await bal(KEEPER) : null;
    const rbc = await send(batchFrom, "batchClaimFor [holder] from third party", pool, "batchClaimFor", [[USER]]);
    L.steps.batchClaimTx = rbc.transactionHash;
    const h1 = await bal(USER);
    const paidEv = events(rbc, "RewardsClaimed").find((e) => e.user.toLowerCase() === USER.toLowerCase());
    const failedEv = events(rbc, "PayoutFailed").find((e) => e.user.toLowerCase() === USER.toLowerCase());
    const gained = h1 - h0;
    R.dividend.batch = { tx: rbc.transactionHash, caller: (await pub.getTransaction({ hash: rbc.transactionHash })).from, holderBalanceBefore: h0, holderBalanceAfter: h1, holderGain: gained, claimedEvent: paidEv ? { amount: paidEv.amount, caller: paidEv.caller } : null, payoutFailed: !!failedEv, pendingAfter: await read(pool, "pendingRewards", [USER]) };
    save();
    check("dividend: batchClaimFor from third party paid the holder", gained > 0n && !!paidEv && paidEv.amount === gained && !failedEv, { holderGainWei: gained, eventAmount: paidEv?.amount, eventCaller: paidEv?.caller, pending: pend });
    check("dividend: holder payout equals pending rewards", gained === pend, { paid: gained, pending: pend });
    check("dividend: nothing left pending for the holder", R.dividend.pendingAfterBatch === undefined ? R.dividend.batch.pendingAfter === 0n : true, { pendingAfter: R.dividend.batch.pendingAfter });
    if (k0 !== null && batchFrom === "keeper") {
      const k1 = await bal(KEEPER);
      check("dividend: third-party caller did not receive the payout", k1 <= k0, { keeperBefore: k0, keeperAfter: k1 });
    }

    // sell remaining holdings to recover OKB
    const back = await erc20(token, USER);
    if (back > 0n) {
      await send("user", "approve remaining " + symbol + " to TaxRouter", token, "approve", [C.taxRouter, back]);
      const rs2 = await send("user", "sell remaining " + symbol, C.taxRouter, "sellForQuote", [token, back, 1n]);
      L.steps.sellRemainingTx = rs2.transactionHash;
    }
    await assertLpLocked("dividend launch", token, positionId);
    save();
  }
  // ---------- 3. Taxed launch ----------
  log("--- [3/3] Taxed launch (OKB quoted, 2% extra tax) ---");
  await budgetGuard("beforeTaxedLaunch");
  {
    const name = LABEL + " TAX", symbol = "V16TAX";
    const s = salt("tax");
    const pred = await predictLaunch(USER, name, symbol, s);
    const predicted = pred.predicted;
    const taxBps = 200;
    const initBuy = parseEther("0.002");
    const rc = await send("user", "launchQuoted taxed " + symbol, C.factory, "launchQuoted", [name, symbol, "", USER, 0, s, 1n, WOKB, taxBps, 0n], fee + initBuy);
    const ev = events(rc, "TokenLaunched")[0];
    const token = getAddress(ev?.token || predicted);
    const positionId = await read(C.locker, "positionOf", [token]);
    const L = { mode: "taxed_okb", name, symbol, token, pool: ev?.pool, positionId, quote: WOKB, extraTaxBps: taxBps, dividendPool: "", launchTx: rc.transactionHash, steps: {} };
    recordLaunch(L);
    check("taxed launch: extraTaxBps stored", Number(await read(C.factory, "extraTaxBpsOf", [token])) === taxBps);
    checkPrediction("taxed launch", pred, token);

    const buyVal = parseEther("0.002");
    const rb = await send("user", "taxed buy " + symbol, C.taxRouter, "buyWithOkb", [token, 1n], buyVal);
    L.steps.buyTx = rb.transactionHash;
    const tb = events(rb, "TaxedBuy")[0];
    check("taxed buy: tax is exactly 2% of OKB in", tb && tb.taxQuote === (buyVal * BigInt(taxBps)) / 10000n, { tax: tb?.taxQuote });
    assertSplit("taxed buy tax", rb, token);

    const tokBal = await erc20(token, USER);
    await send("user", "approve " + symbol + " to TaxRouter", token, "approve", [C.taxRouter, tokBal]);
    const rs = await send("user", "taxed sell " + symbol, C.taxRouter, "sellForQuote", [token, tokBal, 1n]);
    L.steps.sellTx = rs.transactionHash;
    const ts = events(rs, "TaxedSell")[0];
    const sellRoutes = events(rs, "FeeRouted").filter((e) => e.token.toLowerCase() === token.toLowerCase());
    check("taxed sell: tax routed equals TaxedSell tax", ts && sellRoutes.length === 1 && sellRoutes[0].totalFee === ts.taxQuote, { tax: ts?.taxQuote, routed: sellRoutes[0]?.totalFee });
    assertSplit("taxed sell tax", rs, token);

    const cBefore = await read(C.feeRouter, "creatorFees", [USER]);
    const rcol = await send("user", "collectFees " + symbol, C.locker, "collectFees", [positionId]);
    L.steps.collectTx = rcol.transactionHash;
    assertSplit("taxed collect", rcol, token);
    const cAfter = await read(C.feeRouter, "creatorFees", [USER]);
    check("taxed collect: creator OKB fees accrued", cAfter > cBefore, { before: cBefore, after: cAfter });
    if (cAfter > 0n) {
      const u0 = await bal(USER);
      const rcl = await send("user", "claimCreatorFees", C.feeRouter, "claimCreatorFees");
      L.steps.claimTx = rcl.transactionHash;
      const ev2 = events(rcl, "CreatorFeesClaimed")[0];
      check("taxed claim: creator fees claimed", ev2 && ev2.amount === cAfter && (await read(C.feeRouter, "creatorFees", [USER])) === 0n, { claimed: ev2?.amount, expected: cAfter, balanceDeltaInclGas: (await bal(USER)) - u0 });
    }
    await assertLpLocked("taxed launch", token, positionId);
    save();
  }

  check("at most 3 launches", R.launches.length <= MAX_LAUNCHES, { launches: R.launches.length });

  // ---------- permissionless treasury sweep pays only the treasury ----------
  log("--- Permissionless treasury sweep (called by the third-party wallet) ---");
  {
    const caller = keeperAcct ? "keeper" : "user";
    const callerAddr = keeperAcct ? KEEPER : USER;
    const tf = await read(C.feeRouter, "treasuryFees");
    const t0 = await bal(TREASURY), c0 = await bal(callerAddr), d0 = await bal(DEPLOYER), u0 = await bal(USER);
    if (tf === 0n) {
      check("treasury sweep: native treasury fees accrued to sweep", false, { treasuryFees: tf });
    } else {
      const r = await send(caller, "claimTreasuryFees from third party", C.feeRouter, "claimTreasuryFees");
      const t1 = await bal(TREASURY), c1 = await bal(callerAddr);
      const ev = events(r, "TreasuryFeesClaimed")[0];
      const gas = r.gasUsed * r.effectiveGasPrice;
      const row = { asset: "OKB", tx: r.transactionHash, caller: callerAddr, amount: tf, treasuryBefore: t0, treasuryAfter: t1, callerBefore: c0, callerAfter: c1, event: ev ? { treasury: ev.treasury, amount: ev.amount } : null };
      R.treasurySweeps.push(row); save();
      check("treasury sweep: native claimTreasuryFees callable by a third party", true, { tx: r.transactionHash, caller: callerAddr });
      check("treasury sweep: native sweep paid exactly the accrued amount to platformTreasury", t1 - t0 === tf && !!ev && ev.treasury.toLowerCase() === TREASURY.toLowerCase() && ev.amount === tf, { accrued: tf, treasuryGain: t1 - t0, event: row.event, treasury: TREASURY });
      check("treasury sweep: native treasuryFees is zero afterwards", (await read(C.feeRouter, "treasuryFees")) === 0n);
      const callerIsTreasury = callerAddr.toLowerCase() === TREASURY.toLowerCase();
      check("treasury sweep: caller received nothing", callerIsTreasury ? c1 - c0 === tf - gas : c0 - c1 === gas, { callerDelta: c1 - c0, gasPaid: gas, callerIsTreasury });
      for (const [nm, a, before] of [["deployer", DEPLOYER, d0], ["user", USER, u0]]) {
        if (a.toLowerCase() === TREASURY.toLowerCase() || a.toLowerCase() === callerAddr.toLowerCase()) continue;
        const after = await bal(a);
        check("treasury sweep: " + nm + " balance unchanged by native sweep", after === before, { before, after });
      }
    }
    // ERC-20 quote treasury fees (USDC from launch 1)
    const tq = await read(C.feeRouter, "treasuryFeesQuote", [USDC]);
    if (tq === 0n) {
      warn("treasury sweep: no USDC treasury fees accrued; quote sweep not exercised", { treasuryFeesQuoteUSDC: tq });
    } else {
      const q0 = await erc20(USDC, TREASURY), qc0 = await erc20(USDC, callerAddr), qd0 = await erc20(USDC, DEPLOYER), qu0 = await erc20(USDC, USER);
      const r = await send(caller, "claimTreasuryFeesQuote USDC from third party", C.feeRouter, "claimTreasuryFeesQuote", [USDC]);
      const q1 = await erc20(USDC, TREASURY), qc1 = await erc20(USDC, callerAddr);
      const ev = events(r, "TreasuryQuoteFeesClaimed")[0];
      R.treasurySweeps.push({ asset: "USDC", tx: r.transactionHash, caller: callerAddr, amount: tq, treasuryBefore: q0, treasuryAfter: q1, callerBefore: qc0, callerAfter: qc1 }); save();
      check("treasury sweep: USDC claimTreasuryFeesQuote callable by a third party", true, { tx: r.transactionHash });
      check("treasury sweep: USDC sweep paid exactly the accrued amount to platformTreasury", q1 - q0 === tq && !!ev && ev.treasury.toLowerCase() === TREASURY.toLowerCase() && ev.amount === tq, { accrued: tq, treasuryGain: q1 - q0, eventTreasury: ev?.treasury });
      check("treasury sweep: caller USDC unchanged", callerAddr.toLowerCase() === TREASURY.toLowerCase() || qc1 === qc0, { before: qc0, after: qc1 });
      for (const [nm, a, before] of [["deployer", DEPLOYER, qd0], ["user", USER, qu0]]) {
        if (a.toLowerCase() === TREASURY.toLowerCase() || a.toLowerCase() === callerAddr.toLowerCase()) continue;
        const after = await erc20(USDC, a);
        check("treasury sweep: " + nm + " USDC unchanged", after === before, { before, after });
      }
      check("treasury sweep: USDC treasuryFeesQuote is zero afterwards", (await read(C.feeRouter, "treasuryFeesQuote", [USDC])) === 0n);
    }
  }

  // ---------- automatic buyback: cheap read-only checks ----------
  log("--- Automatic buyback read-only checks ---");
  {
    const DEAD = "0x000000000000000000000000000000000000dEaD";
    const USDG = "0x4ae46a509F6b1D9056937BA4500cb143933D2dc8";
    const USDT0 = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736";
    const ZERO = "0x0000000000000000000000000000000000000000";
    const e18 = (x) => parseEther(String(x));
    // [symbol, address, intermediate, poolFee, secondPoolFee, maxDeviationBps, minQuoteAmount, maxQuoteAmount]
    const expected = [
      ["USDC", USDC, ZERO, 500, 0, 50, 5_000_000n, 2_500_000_000n],
      ["USDG", USDG, ZERO, 500, 0, 50, 5_000_000n, 2_500_000_000n],
      ["USDT0", USDT0, ZERO, 500, 0, 75, 5_000_000n, 1_500_000_000n],
      ["xBTC", "0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f", USDG, 500, 500, 100, 10_000n, 3_000_000n],
      ["xETH", "0xE7B000003A45145decf8a28FC755aD5eC5EA025A", USDG, 500, 500, 100, e18("0.003"), e18("1")],
      ["xSOL", "0x505000008DE8748DBd4422ff4687a4FC9bEba15b", USDG, 500, 500, 100, 80_000_000n, 25_000_000_000n],
      ["wNVDAx", "0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5", USDG, 500, 500, 150, e18("0.035"), e18("10")],
      ["wSPCXx", "0x8e2eeD8b8B5E13Ea7BF38e50d7821d2C57309072", USDG, 500, 500, 150, e18("0.03"), e18("10")],
      ["wSPYx", "0xE7E553Cd128F0011777323A0b44a7b96EA1CB540", USDG, 500, 500, 150, e18("0.007"), e18("2")],
      ["wMETAx", "0xe840946FfEBCd66B7C4E95095effaFaDfa0D0e56", USDG, 500, 500, 150, e18("0.007"), e18("2")],
      ["wMSFTx", "0x166Fbe68274b6a47e025F4ba17388c539f1fa1d0", USDG, 500, 500, 150, e18("0.01"), e18("3")],
      ["wTCENTx", "0x41333Df9E7639188BBfca5522dC4844398Af9f9E", USDG, 500, 500, 150, e18("0.1"), e18("20")],
      ["wBRK.Bx", "0xC3A8D2e18D33e0800F84cb4ca6529D18fAd225df", USDG, 500, 500, 150, e18("0.008"), e18("2")],
      ["wKOx", "0xE4784B45415AAc58b289f9373314261c788C91e8", USDG, 500, 500, 150, e18("0.05"), e18("10")],
      ["wANTx", "0xabec6AeAb037b77c09a2a99264F9C81a35B02649", USDG, 500, 500, 150, e18("0.03"), e18("5")],
      ["wMCDx", "0xc6639026a3a862cd4fcbae3f67cB2D25A2959d37", USDG, 500, 500, 150, e18("0.017"), e18("3")],
      ["wMEITx", "0xad1b65C8556957cf23d1B5e9accdc449b415fA97", USDG, 500, 500, 150, e18("0.5"), e18("30")],
      ["wTTWOx", "0xC30A91A854cFff001656cEA8F76005009bf62546", USDG, 500, 500, 150, e18("0.025"), e18("2")],
      ["wBABAx", "0x74dbAec9d7e382F7f761AB4fAd49cE1eBb2bad7b", USDG, 500, 500, 150, e18("0.06"), e18("2")],
      ["wTSLAx", "0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171", USDC, 500, 500, 150, e18("0.012"), e18("4")],
      ["wAAPLx", "0x943BF64D566c32A2Bcd41AC92FB63C111cC9De8f", USDC, 500, 500, 150, e18("0.015"), e18("4")],
      ["wQQQx", "0x4C1AE29c159838fC1b224636E28E086EB69101f7", USDC, 500, 500, 150, e18("0.007"), e18("2")],
      ["wPOPMTx", "0x4Ebf5Fd25B02022AfaD96E2fA25dA54A246FDEd0", USDC, 500, 500, 150, e18("0.25"), e18("80")],
      ["wXIAOx", "0x076CF393E701839FC7a5832D2c68AaFA235682AE", USDC, 500, 500, 150, e18("1.5"), e18("450")],
      ["wGMEx", "0x459D3ae62B86cC6125e06260DddFd3AFED24A877", USDC, 500, 500, 150, e18("0.2"), e18("60")],
    ];
    const unconfigured = [
      ["wGOOGLx", "0xf8c5308F80E459bb53d9EbE689854d9cBb2Caa6f"],
      ["wMSTRx", "0x30987adF0B11dc698438a99BA04ec3a1AB2c7EaB"],
      ["wCRCLx", "0xb11134F14d5B94DB60d4599DfdC3bF1bbA2150e8"],
    ];
    R.buyback = { routes: [], unconfigured: [] };
    const burn = await read(C.feeRouter, "BURN_ADDRESS").catch((e) => "unreadable: " + shortErr(e));
    check("buyback: BURN_ADDRESS is 0x...dEaD", typeof burn === "string" && burn.toLowerCase() === DEAD.toLowerCase(), { BURN_ADDRESS: burn });
    const rows = await Promise.all(expected.map(async ([sym, addr, inter, f1, f2, dev, mn, mx]) => {
      const r = await read(C.feeRouter, "quoteConversionRoutes", [addr]);
      const ok = r[0].toLowerCase() === inter.toLowerCase() && Number(r[1]) === f1 && Number(r[2]) === f2 && Number(r[3]) === dev && r[5] === mn && r[6] === mx;
      return { symbol: sym, quote: addr, ok, intermediate: r[0], poolFee: r[1], secondPoolFee: r[2], maxDeviationBps: r[3], minQuoteAmount: r[5], maxQuoteAmount: r[6], expected: { intermediate: inter, poolFee: f1, secondPoolFee: f2, maxDeviationBps: dev, minQuoteAmount: mn, maxQuoteAmount: mx } };
    }));
    R.buyback.routes = rows;
    const bad = rows.filter((r) => !r.ok);
    check("buyback: all 25 configured quote conversion routes match the deployment script", rows.length === 25 && bad.length === 0, { matched: rows.length - bad.length, mismatched: bad.map((b) => b.symbol) });
    for (const b of bad) log("  FAIL route " + b.symbol + " " + JSON.stringify(b, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
    const urows = await Promise.all(unconfigured.map(async ([sym, addr]) => {
      const r = await read(C.feeRouter, "quoteConversionRoutes", [addr]);
      return { symbol: sym, quote: addr, ok: Number(r[1]) === 0 && r[0].toLowerCase() === ZERO, poolFee: r[1], intermediate: r[0] };
    }));
    R.buyback.unconfigured = urows;
    check("buyback: wGOOGLx, wMSTRx, wCRCLx are left unconfigured", urows.every((r) => r.ok), { rows: urows.map((r) => ({ symbol: r.symbol, poolFee: r.poolFee })) });
    // every allowed ERC-20 quote is either configured or one of the 3 known unconfigured ones
    const knownSet = new Set([...expected.map((e) => e[1].toLowerCase()), ...unconfigured.map((e) => e[1].toLowerCase()), WOKB.toLowerCase()]);
    const unknown = onchainQuotes.filter((a) => !knownSet.has(a.toLowerCase()));
    check("buyback: route table covers all allowed quotes (25 configured + 3 unconfigured + OKB)", unknown.length === 0 && expected.length + unconfigured.length === 28, { unknown });

    const [reward, rewardBps, cooldown, pacing, minBb, maxBb, twap, dev, mainLocked, mainTok] = await Promise.all([
      read(C.feeRouter, "buybackCallerReward"), read(C.feeRouter, "buybackCallerRewardMaxBps"), read(C.feeRouter, "buybackCooldown"),
      read(C.feeRouter, "buybackPacingWindow"), read(C.feeRouter, "minBuybackOkb"), read(C.feeRouter, "maxBuybackOkb"),
      read(C.feeRouter, "buybackTwapWindow"), read(C.feeRouter, "buybackMaxDeviationBps"), read(C.feeRouter, "mainTokenLocked"), read(C.feeRouter, "mainToken"),
    ]);
    R.buyback.params = { buybackCallerReward: reward, buybackCallerRewardMaxBps: rewardBps, buybackCooldown: cooldown, buybackPacingWindow: pacing, minBuybackOkb: minBb, maxBuybackOkb: maxBb, buybackTwapWindow: twap, buybackMaxDeviationBps: dev, mainTokenLocked: mainLocked, mainToken: mainTok };
    check("buyback: caller reward is 0.00005 OKB capped at 0.50% (50 bps)", reward === parseEther("0.00005") && Number(rewardBps) === 50, { buybackCallerReward: formatEther(reward), buybackCallerRewardMaxBps: rewardBps });
    check("buyback: schedule defaults 15 min cooldown, 5 day pacing, 0.05..25 OKB", Number(cooldown) === 900 && Number(pacing) === 432000 && minBb === parseEther("0.05") && maxBb === parseEther("25"), { cooldown, pacing, minBuybackOkb: formatEther(minBb), maxBuybackOkb: formatEther(maxBb) });
    check("buyback: price guard defaults 30 min TWAP, 3% max deviation", Number(twap) === 1800 && Number(dev) === 300, { twap, dev });
    // executor path removed
    for (const sig of ["buybackExecutor()", "setBuybackExecutor(address)", "executeBuybackAndBurn(uint256,uint256)"]) {
      const sel = keccak256(toHex(sig)).slice(0, 10);
      let reverted = false, reason = "";
      try { await pub.call({ to: C.feeRouter, data: sel }); } catch (e) { reverted = true; reason = shortErr(e); }
      check("buyback: removed executor function " + sig + " no longer exists", reverted, { selector: sel, reason });
    }
    // main token: never lock it from this script; only observe
    if (!mainLocked) {
      check("buyback: main token is not locked (left untouched)", mainLocked === false, { mainToken: mainTok });
      const pk = await expectRevertCall(KEEPER || USER, C.feeRouter, "pokeBuyback");
      check("buyback: pokeBuyback reverts while no main token is locked", revertedWith(pk, "MainTokenNotLocked"), { reason: pk.reason, errorName: pk.errorName, selector: pk.selector });
      const cq = await expectRevertCall(KEEPER || USER, C.feeRouter, "convertQuoteToBuyback", [USDC]);
      check("buyback: convertQuoteToBuyback reverts while no main token is locked", cq.reverted, { reason: cq.reason });
      const cp = await read(C.feeRouter, "canPokeBuyback");
      check("buyback: canPokeBuyback reports not ready while no main token is locked", cp[0] === false, { ready: cp[0] });
    } else {
      warn("buyback: a main token is already locked on this deployment; buyback state only observed", { mainToken: mainTok });
    }
    save();
  }

  // ---------- admin calls from the ordinary wallet must revert ----------
  log("--- Admin-call revert checks (eth_call from ordinary wallet) ---");
  const someToken = R.launches[0]?.token;
  const admin = [
    [C.factory, "setLaunchFeeOKB", [0n]],
    [C.factory, "setQuote", [USDC, false, 6, 1n, 1n, 1n]],
    [C.factory, "setDividendFactory", [USER]],
    [C.factory, "transferOwnership", [USER]],
    [C.locker, "setFactory", [USER]],
    [C.feeRouter, "setAndLockMainToken", [someToken]],
    [C.feeRouter, "routeFee", [someToken, USER]],
    [C.feeRouter, "setBuybackSchedule", [900, 432000, parseEther("0.05"), parseEther("25")]],
    [C.feeRouter, "setBuybackCallerReward", [0n, 0]],
    [C.feeRouter, "setBuybackPriceGuard", [1800, 300, 300]],
    [C.feeRouter, "setQuoteConversionRoute", [USDC, 500, "0x0000000000000000000000000000000000000000", 0, 50, 1n, 1n]],
  ];
  for (const [to, fn, args] of admin) {
    const r = await expectRevertCall(USER, to, fn, args, fn === "routeFee" ? 1n : 0n);
    check("admin: " + fn + " reverts for ordinary wallet", r.reverted, { reason: r.reason });
  }

  await runV16Checks();

  // 5. Fork-only: park token-side fees on a fresh dividend token, then creator clears them in chunks.
  // A fresh pool has < 60 s of oracle history, so syncRewards parks the token-side fees. After the
  // history passes 60 s the creator clears half, then the rest. Local fork with --allow-time-travel only.
  if (isFork && ALLOW_TT && !DRY) {
    log("--- V1.6 parked-fee scenario (local fork) ---");
    try {
      const ub = await bal(USER);
      const want = parseEther("0.02");
      if (ub < want) await send("deployer", "fund user wallet for parked-fee scenario", USER, null, [], want - ub);
      const name = LABEL + " PARK", symbol = "V16PARK";
      const s = salt("park");
      const rc = await send("user", "launch dividend " + symbol + " for parked-fee scenario", C.factory, "launchQuoted", [name, symbol, "", C.divFactory, 0, s, 0n, WOKB, 0, 0n], fee);
      const ev = events(rc, "TokenLaunched")[0];
      const token = getAddress(ev.token);
      const pool = getAddress(await read(C.divFactory, "poolOf", [token]));
      await send("user", "buy " + symbol + " 0.003 OKB", C.taxRouter, "buyWithOkb", [token, 1n], parseEther("0.003"));
      const tb = await erc20(token, USER);
      await send("user", "approve " + symbol + " to TaxRouter", token, "approve", [C.taxRouter, tb]);
      await send("user", "sell half " + symbol, C.taxRouter, "sellForQuote", [token, tb / 2n, 1n]);
      const rsync = await send("user", "syncRewards " + symbol + " while TWAP history < 60 s", pool, "syncRewards", [], 0n, SYNC_GAS);
      const parked = await read(C.locker, "pendingTokenFees", [token]);
      R.v16.parkedScenario = { token, pool, launchTx: rc.transactionHash, syncTx: rsync.transactionHash, parkedAfterSync: parked };
      check("v1.6 parked scenario: token-side fees are parked while TWAP history is under 60 s", parked > 0n, { pendingTokenFees: parked });
      if (parked > 0n) {
        const early = await expectRevertCall(USER, C.locker, "swapPendingTokenFees", [token, parked / 2n, 1n]);
        check("v1.6 parked scenario: creator chunked clear reverts TwapUnavailable while TWAP is unavailable (floor kept)", revertedWith(early, "TwapUnavailable"), { reason: early.reason });
        await advanceTime(120);
        const chunk = parked / 2n;
        const note0 = await read(pool, "pendingParkedNotification");
        const reserve0 = await read(pool, "streamedReserve");
        const r1 = await send("user", "creator swapPendingTokenFees first chunk", C.locker, "swapPendingTokenFees", [token, chunk, 1n]);
        const s1 = await checkPartialFillSwap("v1.6 parked scenario first chunk", r1, token, parked, chunk);
        const after1 = s1.after;
        check("v1.6 parked scenario: first chunk made progress (spent > 0)", s1.spent !== null && s1.spent > 0n && after1 < parked, { parked, chunk, spent: s1.spent, after: after1 });
        assertSplit("v1.6 parked scenario first chunk", r1, token);
        const routes1 = events(r1, "FeeRouted").filter((e) => e.token.toLowerCase() === token.toLowerCase());
        check("v1.6 parked scenario: creator share of the chunk is routed to the dividend pool", routes1.length > 0 && routes1.every((e) => e.feeRecipient.toLowerCase() === pool.toLowerCase()), { recipients: routes1.map((e) => e.feeRecipient) });
        const third = await expectRevertCall(KEEPER || "0x000000000000000000000000000000000000dEaD", C.locker, "swapPendingTokenFees", [token, after1, 1n]);
        check("v1.6 parked scenario: third party still cannot clear parked fees", revertedWith(third, "OnlyAuthorizedCollector"), { reason: third.reason });
        const tooMuch = await expectRevertCall(USER, C.locker, "swapPendingTokenFees", [token, after1 + 1n, 1n]);
        check("v1.6 parked scenario: chunk larger than parked amount reverts InvalidAmount", revertedWith(tooMuch, "InvalidAmount"), { reason: tooMuch.reason });
        // Clear the rest. With partial fills one call may leave a remainder parked, so repeat (bounded)
        // until nothing is parked. Every call must make progress and keep the exact accounting.
        let remaining = after1;
        const clearTxs = [];
        const clearReceipts = [r1];
        for (let i = 0; remaining > 0n && i < 12; i++) {
          const label = i === 0 ? "creator swapPendingTokenFees remaining chunk" : "creator swapPendingTokenFees remaining chunk (repeat " + i + ")";
          const rr = await send("user", label, C.locker, "swapPendingTokenFees", [token, remaining, 1n]);
          const sr = await checkPartialFillSwap("v1.6 parked scenario remaining chunk call " + (i + 1), rr, token, remaining, remaining);
          check("v1.6 parked scenario: remaining-chunk call " + (i + 1) + " made progress", sr.spent !== null && sr.spent > 0n && sr.after < remaining, { before: remaining, spent: sr.spent, after: sr.after });
          assertSplit("v1.6 parked scenario remaining chunk call " + (i + 1), rr, token);
          clearTxs.push(rr.transactionHash);
          clearReceipts.push(rr);
          remaining = sr.after;
        }
        const after2 = remaining;
        check("v1.6 parked scenario: creator cleared the remaining parked fees", after2 === 0n, { before: after1, after: after2, calls: clearTxs.length, txs: clearTxs });

        // ---- 24h streaming of released parked dividend fees ----
        let dur;
        try { dur = { ok: true, value: await read(pool, "PARKED_STREAM_DURATION") }; } catch (e) { dur = { ok: false, reason: shortErr(e) }; }
        check("v1.6 streaming: HolderDividendPool PARKED_STREAM_DURATION is 24 h", dur.ok && dur.value === 86400n, dur.ok ? { seconds: dur.value } : { reason: dur.reason });
        let creatorReleased = 0n, routedReleased = 0n;
        for (const rc of clearReceipts) {
          for (const e of events(rc, "FeeRouted").filter((e) => e.token.toLowerCase() === token.toLowerCase())) {
            creatorReleased += e.creatorShare;
            routedReleased += e.totalFee;
          }
        }
        const noteAfter = await read(pool, "pendingParkedNotification");
        const reserveAfterClear = await read(pool, "streamedReserve");
        const accrued = await read(C.feeRouter, "creatorFees", [pool]);
        R.v16.streaming = { token, pool, creatorReleased, routedReleased, pendingParkedNotificationBefore: note0, pendingParkedNotificationAfterClear: noteAfter, streamedReserveBefore: reserve0, streamedReserveAfterClear: reserveAfterClear, creatorFeesAccruedInFeeRouter: accrued };
        check("v1.6 streaming: released parked fees tagged the dividend pool with exactly the 70% creator share", creatorReleased > 0n && noteAfter - note0 === creatorReleased, { creatorReleased, routedReleased, notificationBefore: note0, notificationAfter: noteAfter, delta: noteAfter - note0 });
        check("v1.6 streaming: tagged amount is not yet in the stream before the pool pulls it (queued on next sync)", reserveAfterClear === reserve0, { before: reserve0, afterClear: reserveAfterClear });
        check("v1.6 streaming: tagged creator share is held in FeeRouter until the pool syncs", accrued >= creatorReleased, { accrued, creatorReleased });
        const outsider = await expectRevertCall(KEEPER || USER, pool, "notifyParkedRelease", [1n]);
        check("v1.6 streaming: notifyParkedRelease from a non-LpLocker caller reverts OnlyLpLocker", revertedWith(outsider, "OnlyLpLocker"), { reason: outsider.reason });

        const undBefore = await read(pool, "undistributed");
        const sync1 = await send("user", "syncRewards " + symbol + " to queue released parked fees", pool, "syncRewards", [], 0n, SYNC_GAS);
        const q = events(sync1, "ParkedReleaseQueued").filter((e) => e.address.toLowerCase() === pool.toLowerCase());
        const reserve1 = await read(pool, "streamedReserve");
        const note1 = await read(pool, "pendingParkedNotification");
        const end1 = await read(pool, "streamEnd");
        const und1 = await read(pool, "undistributed");
        const blk1 = await pub.getBlock({ blockNumber: sync1.blockNumber });
        const synced1 = events(sync1, "RewardsSynced").pop();
        Object.assign(R.v16.streaming, { queueSyncTx: sync1.transactionHash, queued: q, streamedReserveAfterQueue: reserve1, streamEnd: end1, undistributedBeforeQueue: undBefore, undistributedAfterQueue: und1, newlyArrivedAtQueue: synced1?.newlyArrived });
        check("v1.6 streaming: syncRewards queued the released parked fees into the stream (ParkedReleaseQueued)", q.length === 1 && q[0].amount === creatorReleased, { events: q.map((e) => ({ amount: e.amount, streamedReserve: e.streamedReserve, streamEnd: e.streamEnd })), creatorReleased });
        check("v1.6 streaming: streamedReserve holds the full released creator share right after queueing", reserve1 === reserve0 + creatorReleased, { reserve0, reserve1, creatorReleased });
        check("v1.6 streaming: pendingParkedNotification cleared after queueing", note1 === 0n, { pendingParkedNotification: note1 });
        check("v1.6 streaming: stream ends 24 h after queueing", BigInt(end1) === blk1.timestamp + 86400n, { streamEnd: end1, queueTimestamp: blk1.timestamp, expected: blk1.timestamp + 86400n });
        const newly1 = synced1 ? synced1.newlyArrived : null;
        check("v1.6 streaming: released parked fees did not enter undistributed at queue time (no instant snipe)", newly1 !== null && newly1 >= creatorReleased && und1 <= undBefore + (newly1 - creatorReleased), { undistributedBefore: undBefore, undistributedAfter: und1, newlyArrived: newly1, creatorReleased });

        // halfway: about half should have dripped
        await advanceTime(12 * 3600);
        const sync2 = await send("user", "syncRewards " + symbol + " after 12 h of streaming", pool, "syncRewards", [], 0n, SYNC_GAS);
        const reserve2 = await read(pool, "streamedReserve");
        const blk2 = await pub.getBlock({ blockNumber: sync2.blockNumber });
        const elapsed2 = blk2.timestamp - blk1.timestamp;
        const expect2 = reserve1 - (reserve1 * elapsed2) / 86400n;
        const tol = reserve1 / 1000n + 2n;
        const diff2 = reserve2 > expect2 ? reserve2 - expect2 : expect2 - reserve2;
        Object.assign(R.v16.streaming, { halfSyncTx: sync2.transactionHash, streamedReserveAt12h: reserve2, expectedAt12h: expect2, elapsedAt12h: elapsed2 });
        check("v1.6 streaming: after 12 h about half of the reserve has streamed (linear)", reserve2 > 0n && reserve2 < reserve1 && diff2 <= tol, { reserveAtQueue: reserve1, reserveAt12h: reserve2, expected: expect2, tolerance: tol, elapsedSeconds: elapsed2 });

        // past the end: everything streamed, no dust
        await advanceTime(12 * 3600 + 60);
        const sync3 = await send("user", "syncRewards " + symbol + " after 24 h of streaming", pool, "syncRewards", [], 0n, SYNC_GAS);
        const reserve3 = await read(pool, "streamedReserve");
        const blk3 = await pub.getBlock({ blockNumber: sync3.blockNumber });
        Object.assign(R.v16.streaming, { endSyncTx: sync3.transactionHash, streamedReserveAfter24h: reserve3, elapsedAtEnd: blk3.timestamp - blk1.timestamp });
        check("v1.6 streaming: after 24 h the streamed reserve is fully released (0 left)", blk3.timestamp >= BigInt(end1) && reserve3 === 0n, { streamedReserve: reserve3, elapsedSeconds: blk3.timestamp - blk1.timestamp, streamEnd: end1 });
        Object.assign(R.v16.parkedScenario, { firstChunkTx: r1.transactionHash, firstChunkSpent: s1.spent, remainingChunkTxs: clearTxs, pendingAfter: after2 });
      }
    } catch (e) {
      check("v1.6 parked scenario completed", false, { reason: redact(e?.message || String(e)) });
    }
    save();
  } else {
    R.v16.parkedScenario = { skipped: true, reason: "runs only on a local fork with --allow-time-travel" };
  }


  // 6. Fork-only: force a real partial fill of parked token-side fees through the TWAP sqrtPriceLimitX96.
  // Build a larger parked backlog, move spot a few % below the TWAP but inside the 5% band, then have the
  // creator clear everything in one call. The swap must stop at the limit, spend only part, and leave the
  // rest parked. Runs inside an anvil snapshot that is reverted afterwards, so later steps and the
  // net-spend check see the same state as before.
  if (isFork && ALLOW_TT && !DRY) {
    log("--- V1.6 partial-fill scenario (local fork, snapshot/revert) ---");
    const snapRes = await rpcRaw("evm_snapshot");
    const snapId = snapRes.result;
    R.v16.partialFillScenario = { snapshot: snapId };
    try {
      await rpcRaw("anvil_setBalance", [USER, "0x" + parseEther("100").toString(16)]);
      const name = LABEL + " PART", symbol = "V16PART";
      const rc = await send("user", "launch dividend " + symbol + " for partial-fill scenario", C.factory, "launchQuoted", [name, symbol, "", C.divFactory, 0, salt("part"), 0n, WOKB, 0, 0n], fee);
      const ev = events(rc, "TokenLaunched")[0];
      const token = getAddress(ev.token);
      const pool = getAddress(await read(C.divFactory, "poolOf", [token]));
      for (let i = 0; i < 6; i++) {
        await send("user", "partial-fill: buy " + symbol + " 10 OKB (round " + (i + 1) + ")", C.taxRouter, "buyWithOkb", [token, 1n], parseEther("10"));
        const tb = await erc20(token, USER);
        if (i === 0) await send("user", "partial-fill: approve " + symbol + " to TaxRouter", token, "approve", [C.taxRouter, (1n << 255n)]);
        await send("user", "partial-fill: sell all " + symbol + " (round " + (i + 1) + ")", C.taxRouter, "sellForQuote", [token, tb, 1n]);
      }
      await send("user", "syncRewards " + symbol + " while TWAP history < 60 s", pool, "syncRewards", [], 0n, SYNC_GAS);
      const parked = await read(C.locker, "pendingTokenFees", [token]);
      check("v1.6 partial-fill scenario: a larger token-side fee backlog is parked while TWAP history is under 60 s", parked > 10n ** 24n, { pendingTokenFees: parked });
      await advanceTime(120);
      await send("user", "partial-fill: buy " + symbol + " 2 OKB to lift the price", C.taxRouter, "buyWithOkb", [token, 1n], parseEther("2"));
      await advanceTime(900);
      const held = await erc20(token, USER);
      await send("user", "partial-fill: sell a quarter of holdings to push spot below TWAP", C.taxRouter, "sellForQuote", [token, held / 4n, 1n]);
      const before = await read(C.locker, "pendingTokenFees", [token]);
      const note0 = await read(pool, "pendingParkedNotification");
      const rp = await send("user", "creator swapPendingTokenFees full parked amount (expect partial fill)", C.locker, "swapPendingTokenFees", [token, before, 1n]);
      const sp = await checkPartialFillSwap("v1.6 partial-fill scenario", rp, token, before, before);
      check("v1.6 partial-fill scenario: TWAP price limit stopped the swap early (0 < spent < requested) and the rest stayed parked", sp.spent !== null && sp.spent > 0n && sp.spent < before && sp.after === before - sp.spent && sp.after > 0n, { requested: before, spent: sp.spent, stillParked: sp.after, filledPct: sp.spent !== null ? Number((sp.spent * 10000n) / before) / 100 : null, tx: rp.transactionHash });
      assertSplit("v1.6 partial-fill scenario", rp, token);
      const routes = events(rp, "FeeRouted").filter((e) => e.token.toLowerCase() === token.toLowerCase());
      const creatorShare = routes.reduce((a, e) => a + e.creatorShare, 0n);
      const note1 = await read(pool, "pendingParkedNotification");
      check("v1.6 partial-fill scenario: only the creator share of the filled part is tagged for streaming", routes.length > 0 && routes.every((e) => e.feeRecipient.toLowerCase() === pool.toLowerCase()) && note1 - note0 === creatorShare, { creatorShare, notificationDelta: note1 - note0, recipients: routes.map((e) => e.feeRecipient) });
      Object.assign(R.v16.partialFillScenario, { token, pool, launchTx: rc.transactionHash, parkedAfterSync: parked, pendingBefore: before, spent: sp.spent, stillParked: sp.after, swapTx: rp.transactionHash });
    } catch (e) {
      check("v1.6 partial-fill scenario completed", false, { reason: redact(e?.message || String(e)) });
    } finally {
      const rv = await rpcRaw("evm_revert", [snapId]);
      check("v1.6 partial-fill scenario: fork snapshot reverted afterwards", rv.result === true, { snapshot: snapId, reverted: rv.result });
    }
    save();
  } else {
    R.v16.partialFillScenario = { skipped: true, reason: "runs only on a local fork with --allow-time-travel" };
  }

  // ---------- sweep leftovers back ----------
  // A sweep revert must not skip the final net-spend assertion. Record the failure,
  // finish accounting from the balances that remain, and fail the run.
  let sweepError = null;
  if (!opt["skip-sweep"]) {
    log("--- Sweeping leftovers back to deployer ---");
    R.sweep = { steps: [] };
    try {
    // sell any launched tokens still held
    for (const L of R.launches) {
      const b = await erc20(L.token, USER);
      if (b > 0n) {
        await send("user", "sweep: approve " + L.symbol, L.token, "approve", [C.taxRouter, b]);
        const r = await send("user", "sweep: sell " + L.symbol, C.taxRouter, "sellForQuote", [L.token, b, 1n]);
        R.sweep.steps.push({ step: "sell " + L.symbol, amount: b, tx: r.transactionHash });
      }
    }
    const cf = await read(C.feeRouter, "creatorFees", [USER]);
    if (cf > 0n) { const r = await send("user", "sweep: claimCreatorFees", C.feeRouter, "claimCreatorFees"); R.sweep.steps.push({ step: "claimCreatorFees", amount: cf, tx: r.transactionHash }); }
    const cfq = await read(C.feeRouter, "creatorFeesQuote", [USER, USDC]);
    if (cfq > 0n) { const r = await send("user", "sweep: claimCreatorFeesQuote USDC", C.feeRouter, "claimCreatorFeesQuote", [USDC]); R.sweep.steps.push({ step: "claimCreatorFeesQuote", amount: cfq, tx: r.transactionHash }); }
    const usdc = await erc20(USDC, USER);
    if (usdc > 0n) {
      await send("user", "sweep: approve USDC to SwapRouter", USDC, "approve", [SWAP_ROUTER, usdc]);
      const r = await send("user", "sweep: swap USDC -> WOKB", SWAP_ROUTER, "exactInputSingle", [[USDC, WOKB, 500, USER, usdc, 1n, 0n]]);
      R.sweep.steps.push({ step: "swap USDC->WOKB", amount: usdc, tx: r.transactionHash });
    }
    const wokb = await erc20(WOKB, USER);
    if (wokb > 0n) { const r = await send("user", "sweep: unwrap WOKB", WOKB, "withdraw", [wokb]); R.sweep.steps.push({ step: "unwrap WOKB", amount: wokb, tx: r.transactionHash }); }
    // send remaining OKB minus gas for this transfer
    const fp = await fees();
    const gp = fp.maxFeePerGas ?? fp.gasPrice;
    const reserve = 21000n * gp * 2n; // 2x margin for gas price moves
    const ub = await bal(USER);
    if (ub > reserve) {
      const amount = ub - reserve;
      const wallet = createWalletClient({ account: userAcct, transport: http(RPC) });
      const hash = await wallet.sendTransaction({ to: DEPLOYER, value: amount, chain: null, ...fp });
      const rec = { label: "sweep: return leftover OKB to deployer", from: "user", to: DEPLOYER, hash, status: "pending", valueWei: amount.toString() };
      R.transactions.push(rec); save();
      const rcpt = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
      rec.status = rcpt.status; rec.blockNumber = rcpt.blockNumber.toString(); rec.gasUsed = rcpt.gasUsed.toString();
      rec.feeWei = (rcpt.gasUsed * rcpt.effectiveGasPrice).toString();
      gasSpent.user += rcpt.gasUsed * rcpt.effectiveGasPrice;
      R.sweep.steps.push({ step: "return OKB to deployer", amount, tx: hash });
      R.sweep.returnedWei = amount;
      save();
      log("  swept " + formatEther(amount) + " OKB back to deployer: " + hash);
    }
    if (keeperAcct) {
      const kb = await bal(KEEPER);
      const kreserve = 21000n * gp * 2n;
      if (kb > kreserve) {
        const amount = kb - kreserve;
        const wallet = createWalletClient({ account: keeperAcct, transport: http(RPC) });
        const hash = await wallet.sendTransaction({ to: DEPLOYER, value: amount, chain: null, ...fp });
        const rec = { label: "sweep: return third-party leftover OKB to deployer", from: "keeper", to: DEPLOYER, hash, status: "pending", valueWei: amount.toString() };
        R.transactions.push(rec); save();
        const rcpt = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
        rec.status = rcpt.status; rec.gasUsed = rcpt.gasUsed.toString();
        rec.feeWei = (rcpt.gasUsed * rcpt.effectiveGasPrice).toString();
        gasSpent.keeper += rcpt.gasUsed * rcpt.effectiveGasPrice;
        R.sweep.steps.push({ step: "return third-party OKB to deployer", amount, tx: hash });
        save();
      }
    }
    } catch (e) {
      sweepError = e;
      R.sweep = R.sweep || { steps: [] };
      R.sweep.error = redact(e?.message || String(e));
      check("leftover sweep completed", false, { reason: R.sweep.error });
      save();
    }
  }

  // ---------- final accounting ----------
  const depEnd = await bal(DEPLOYER), userEnd = await bal(USER), keeperEnd = KEEPER ? await bal(KEEPER) : 0n;
  const walletNet = startTotal - (depEnd + userEnd + keeperEnd);
  // Launch fees (0.01 OKB each) go to platformTreasury. If the treasury is the deployer or the
  // test wallet they are already inside walletNet; otherwise add them so the figure is the true cost.
  const treasuryExternal = ![DEPLOYER.toLowerCase(), USER.toLowerCase(), (KEEPER || "").toLowerCase()].includes(TREASURY.toLowerCase());
  const treasuryEnd = await bal(TREASURY);
  const treasuryGain = treasuryEnd - treasuryStart;
  // External treasury: the launch fees already left the two wallets, so walletNet includes them.
  // Treasury == deployer/user: the launch fees came back, so add them to report the gross cost.
  const launchFees = fee * BigInt(R.launches.length);
  const net = treasuryExternal ? walletNet : walletNet + launchFees;
  R.balances.end = { deployer: depEnd, user: userEnd, keeper: keeperEnd, total: depEnd + userEnd + keeperEnd, treasury: treasuryEnd };
  R.balances.treasury = TREASURY;
  R.balances.treasuryIsExternal = treasuryExternal;
  R.balances.treasuryGainWei = treasuryGain;
  R.balances.walletNetSpentWei = walletNet;
  R.balances.netSpentWei = net;
  R.balances.netSpentOkb = formatEther(net);
  R.balances.gasSpentWei = { deployer: gasSpent.deployer, user: gasSpent.user, keeper: gasSpent.keeper };
  check("net OKB spent is under " + formatEther(MAX_NET), net < MAX_NET, { netSpentOkb: formatEther(net), walletNetOkb: formatEther(walletNet), treasuryGainOkb: formatEther(treasuryGain), treasuryExternal, launchFeesOkb: formatEther(launchFees) });
  const treasury = dep.platformTreasury ? getAddress(dep.platformTreasury) : await read(C.feeRouter, "platformTreasury");
  R.summary = {
    failures,
    checks: R.checks.length,
    passed: R.checks.filter((c) => c.ok === true).length,
    warnings: R.checks.filter((c) => c.warn).length,
    launches: R.launches.map((l) => ({ mode: l.mode, symbol: l.symbol, token: l.token, positionId: l.positionId, launchTx: l.launchTx })),
    quoteSimulationsPassed: simOk,
    netSpentOkb: formatEther(net),
    treasury,
    result: failures === 0 ? "PASS" : "FAIL",
  };
  R.spendCheck = {
    method: "wallet balance delta after leftover sweep",
    netSpentWei: net.toString(),
    netSpentOkb: formatEther(net),
    budgetOkb: formatEther(MAX_NET),
    underBudget: net < MAX_NET,
    sweepCompleted: !sweepError,
    result: failures === 0 && net < MAX_NET ? "PASS" : "FAIL",
  };
  R.finishedAt = new Date().toISOString();
  save();
  log("=== Result: " + R.summary.result + " (" + R.summary.passed + " passed, " + failures + " failed, " + R.summary.warnings + " warnings). Net spent " + formatEther(net) + " OKB. Results: " + RESULTS);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  R.error = redact(e?.stack || e?.message || String(e));
  R.summary = { ...(R.summary || {}), result: "ERROR", failures };
  R.finishedAt = new Date().toISOString();
  save();
  console.error("ERROR: " + redact(e?.message || String(e)));
  process.exit(1);
});
