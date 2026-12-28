import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { decodeFunctionData, toFunctionSelector } from "viem";
import {
  ANTI_SNIPE_MODE_NAMES,
  AntiSnipeMode,
  OKPAD_V2_REQUIRED_HOOK_FLAGS,
  V2_MAX_EXEMPT_WALLETS,
  V2_MAX_TAX_BPS,
  V4_DYNAMIC_FEE_FLAG,
  XLAYER_MAINNET_UNISWAP_V4_ADDRESSES,
  ZERO_ADDRESS,
  antiMevWindow,
  antiSnipeDuration,
  buildRegisterAndInitializePoolTx,
  buildV2PoolKey,
  computeAntiSnipeFee,
  computeAntiSnipeFeeBps,
  computeV4PoolId,
  decodeRegisterAndInitializePool,
  decodeV2ModuleFlags,
  encodeRegisterAndInitializePool,
  encodeV2ModuleFlags,
  encodeV2UpdateMetadataURI,
  hasValidV2HookPermissions,
  okpadV2FactoryAbi,
  okpadV2HookAbi,
  parseAntiSnipeMode,
  predictV2HookAddress,
  validateV2LaunchConfig,
} from "../dist/index.js";

const TOKEN = "0x1111111111111111111111111111111111111111";
const QUOTE = "0x2222222222222222222222222222222222222222";
const CREATOR = "0x3333333333333333333333333333333333333333";
const PARTNER = "0x4444444444444444444444444444444444444444";
const FACTORY = "0x5555555555555555555555555555555555555555";
const SQRT_1_1 = 79228162514264337593543950336n;

const baseConfig = () => ({
  launchToken: TOKEN,
  quoteToken: QUOTE,
  feeRecipient: CREATOR,
  buyTaxBps: 100,
  sellTaxBps: 200,
  baseFeePips: 10_000,
  launchFeePips: 300_000,
  tickSpacing: 60,
  sqrtPriceX96: SQRT_1_1,
  antiSnipeMode: "Medium20s",
  modules: { antiMev: true, autoBurn: true, deepenLp: false, autoBurnBps: 500, deepenLpBps: 0, antiMevMaxSwapBps: 100 },
  holderDividendsEnabled: false,
  editableProfile: true,
  metadataURI: "ipfs://okpad-v2",
  exemptWallets: [CREATOR],
});

const repoRoot = path.resolve(import.meta.dirname, "../..");

test("Uniswap V4 X Layer 196 addresses match the verified deployment", () => {
  assert.equal(XLAYER_MAINNET_UNISWAP_V4_ADDRESSES.chainId, 196);
  assert.equal(XLAYER_MAINNET_UNISWAP_V4_ADDRESSES.PoolManager, "0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32");
  assert.equal(XLAYER_MAINNET_UNISWAP_V4_ADDRESSES.PositionManager, "0xcF1EAFC6928dC385A342E7C6491d371d2871458b");
  assert.equal(XLAYER_MAINNET_UNISWAP_V4_ADDRESSES.V4Quoter, "0x8928074ca1b241d8ec02815881c1af11e8bc5219");
  assert.equal(XLAYER_MAINNET_UNISWAP_V4_ADDRESSES.StateView, "0x76fd297e2d437cd7f76d50f01afe6160f86e9990");
  assert.equal(XLAYER_MAINNET_UNISWAP_V4_ADDRESSES.UniversalRouter, "0xda00ae15d3a71466517129255255db7c0c0956d3");
});

test("AntiSnipeMode enum and durations mirror IOKPadV2Hook", () => {
  assert.equal(AntiSnipeMode.Off, 0);
  assert.equal(AntiSnipeMode.Fast3s, 1);
  assert.equal(AntiSnipeMode.Medium20s, 2);
  assert.equal(AntiSnipeMode.Slow60s, 3);
  assert.deepEqual([...ANTI_SNIPE_MODE_NAMES], ["Off", "Fast3s", "Medium20s", "Slow60s"]);
  assert.deepEqual([0, 1, 2, 3].map(antiSnipeDuration), [0, 3, 20, 60]);
  assert.deepEqual([0, 1, 2, 3].map(antiMevWindow), [60, 3, 20, 60]);
  assert.equal(parseAntiSnipeMode("slow60s"), 3);
  assert.equal(parseAntiSnipeMode("2"), 2);
  assert.throws(() => parseAntiSnipeMode(4), RangeError);
  assert.throws(() => parseAntiSnipeMode("Fast"), RangeError);

  const src = fs.readFileSync(path.join(repoRoot, "contracts/src/v2/interfaces/IOKPadV2Hook.sol"), "utf8");
  const body = /enum AntiSnipeMode \{([^}]*)\}/.exec(src)[1];
  const names = body.split(",").map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(names, ["Off", "Fast3s", "Medium20s", "Slow60s"]);
});

test("V2 constants mirror OKPadV2Hook.sol", () => {
  const src = fs.readFileSync(path.join(repoRoot, "contracts/src/v2/OKPadV2Hook.sol"), "utf8");
  const konst = (name) => {
    const m = new RegExp(`constant ${name} = ([^;]+);`).exec(src);
    assert.ok(m, `missing constant ${name}`);
    return m[1].replace(/_/g, "").trim();
  };
  assert.equal(konst("MAX_EXEMPT_WALLETS"), String(V2_MAX_EXEMPT_WALLETS));
  assert.equal(konst("MAX_TAX_BPS"), String(V2_MAX_TAX_BPS));
  assert.equal(konst("MAX_PARTNER_FEE_BPS"), "500");
  assert.equal(konst("MAX_MODULE_ALLOCATION_BPS"), "5000");
  assert.equal(konst("MAX_LAUNCH_FEE_PIPS"), "500000");
  assert.equal(konst("MAX_BASE_FEE_PIPS"), "100000");
  assert.equal(konst("ANTI_SNIPE_FAST_DURATION"), "3");
  assert.equal(konst("ANTI_SNIPE_MEDIUM_DURATION"), "20");
  assert.equal(konst("ANTI_SNIPE_SLOW_DURATION"), "60");
  assert.equal(konst("ANTI_MEV_DEFAULT_WINDOW"), "60");
});

test("ABIs expose the V2 hook and factory entry points with exact tuple layouts", () => {
  const hookFns = okpadV2HookAbi.filter((e) => e.type === "function").map((e) => e.name);
  for (const n of ["registerPool", "getPoolConfig", "quoteEffectiveFeePips", "antiSnipeDuration", "isSnipeExempt", "exemptWalletCount", "encodeModuleFlags"]) {
    assert.ok(hookFns.includes(n), `hook ABI missing ${n}`);
  }
  const reg = okpadV2FactoryAbi.find((e) => e.type === "function" && e.name === "registerAndInitializePool");
  assert.deepEqual(
    reg.inputs[0].components.map((c) => `${c.type} ${c.name}`),
    [
      "address launchToken",
      "address quoteToken",
      "address feeRecipient",
      "address partnerFeeRecipient",
      "uint16 partnerFeeBps",
      "uint16 buyTaxBps",
      "uint16 sellTaxBps",
      "uint24 baseFeePips",
      "uint24 launchFeePips",
      "int24 tickSpacing",
      "uint160 sqrtPriceX96",
      "uint8 antiSnipeMode",
      "tuple modules",
      "bool holderDividendsEnabled",
      "bool editableProfile",
      "string metadataURI",
      "address[] exemptWallets",
    ],
  );
  assert.deepEqual(
    reg.inputs[0].components[12].components.map((c) => `${c.type} ${c.name}`),
    ["bool antiMev", "bool autoBurn", "bool deepenLp", "uint16 autoBurnBps", "uint16 deepenLpBps", "uint16 antiMevMaxSwapBps"],
  );
  assert.equal(
    toFunctionSelector("registerAndInitializePool((address,address,address,address,uint16,uint16,uint16,uint24,uint24,int24,uint160,uint8,(bool,bool,bool,uint16,uint16,uint16),bool,bool,string,address[]))"),
    encodeRegisterAndInitializePool(baseConfig()).slice(0, 10),
  );
});

test("anti-snipe decay matches the Foundry OKPadV2Hook test vectors", () => {
  // Off
  assert.equal(computeAntiSnipeFeeBps("Off", 10_000, 300_000, 0), 10_000);
  assert.equal(computeAntiSnipeFeeBps("Off", 10_000, 300_000, 1), 10_000);
  // Fast3s: 100_000 -> 10_000
  assert.deepEqual([0, 1, 2, 3, 10].map((t) => computeAntiSnipeFeeBps("Fast3s", 10_000, 100_000, t)), [100_000, 70_000, 40_000, 10_000, 10_000]);
  // Medium20s: 210_000 -> 10_000
  assert.deepEqual([0, 10, 20].map((t) => computeAntiSnipeFeeBps("Medium20s", 10_000, 210_000, t)), [210_000, 110_000, 10_000]);
  // Slow60s: 310_000 -> 10_000
  assert.deepEqual([0, 30, 60].map((t) => computeAntiSnipeFeeBps("Slow60s", 10_000, 310_000, t)), [310_000, 160_000, 10_000]);
  // Exempt wallet pays base fee immediately
  assert.equal(computeAntiSnipeFeeBps("Slow60s", 10_000, 310_000, 0, true), 10_000);
});

test("anti-snipe decay truncates like Solidity integer division and handles edge cases", () => {
  // delta 7 over 3s: remaining 2 -> 7*2/3 = 4 (truncated)
  assert.equal(computeAntiSnipeFeeBps(1, 0, 7, 1), 4);
  // remaining 1 -> 7/3 = 2
  assert.equal(computeAntiSnipeFeeBps(1, 0, 7, 2), 2);
  // timestamp before launch -> launch fee
  assert.equal(computeAntiSnipeFee({ antiSnipeMode: 2, baseFeePips: 10_000, launchFeePips: 210_000, launchTimestamp: 1000n, timestamp: 990n }).effectiveFeePips, 210_000);
  // absolute timestamps
  assert.equal(computeAntiSnipeFee({ antiSnipeMode: 2, baseFeePips: 10_000, launchFeePips: 210_000, launchTimestamp: 1000n, timestamp: 1010n }).effectiveFeePips, 110_000);
  // uninitialized pool -> base fee
  assert.equal(computeAntiSnipeFee({ antiSnipeMode: 3, baseFeePips: 10_000, launchFeePips: 310_000, initialized: false }).effectiveFeePips, 10_000);
  // Off stores launchFeePips = baseFeePips
  const off = computeAntiSnipeFee({ antiSnipeMode: "Off", baseFeePips: 10_000, launchFeePips: 300_000 });
  assert.equal(off.launchFeePips, 10_000);
  assert.equal(off.decayActive, false);
  const mid = computeAntiSnipeFee({ antiSnipeMode: "Slow60s", baseFeePips: 10_000, launchFeePips: 310_000, elapsedSeconds: 30 });
  assert.equal(mid.effectiveFeeBps, 1600);
  assert.equal(mid.effectiveFeePercent, 16);
  assert.equal(mid.durationSeconds, 60);
  assert.equal(mid.decayActive, true);
  // monotonic non-increasing across the window
  let prev = Infinity;
  for (let t = 0; t <= 65; t++) {
    const f = computeAntiSnipeFeeBps("Slow60s", 10_000, 310_000, t);
    assert.ok(f <= prev);
    assert.ok(f >= 10_000 && f <= 310_000);
    prev = f;
  }
  assert.throws(() => computeAntiSnipeFeeBps("Fast3s", 20_000, 10_000, 0), RangeError);
  assert.throws(() => computeAntiSnipeFeeBps("Fast3s", 200_000, 300_000, 0), RangeError);
});

test("module flag encoding mirrors OKPadV2Hook.encodeModuleFlags", () => {
  assert.equal(encodeV2ModuleFlags({ antiMev: false, autoBurn: false, deepenLp: false }), 0);
  assert.equal(encodeV2ModuleFlags({ antiMev: true, autoBurn: false, deepenLp: false }), 1);
  assert.equal(encodeV2ModuleFlags({ antiMev: false, autoBurn: true, deepenLp: false }), 2);
  assert.equal(encodeV2ModuleFlags({ antiMev: false, autoBurn: false, deepenLp: true }), 4);
  assert.equal(encodeV2ModuleFlags({ antiMev: true, autoBurn: true, deepenLp: true }), 7);
  assert.deepEqual(decodeV2ModuleFlags(5), { antiMev: true, autoBurn: false, deepenLp: true });
});

test("validateV2LaunchConfig accepts a valid config and resolves defaults", () => {
  const v = validateV2LaunchConfig(baseConfig());
  assert.equal(v.ok, true, v.errors.join("; "));
  assert.equal(v.params.antiSnipeMode, AntiSnipeMode.Medium20s);
  assert.equal(v.params.sqrtPriceX96, SQRT_1_1);
  assert.equal(v.moduleFlags, 3);
  assert.equal(v.distinctExemptWallets, 1);

  const minimal = validateV2LaunchConfig({ launchToken: TOKEN, quoteToken: QUOTE, tickSpacing: 60, sqrtPriceX96: "1", antiSnipeMode: 0 });
  assert.equal(minimal.ok, true, minimal.errors.join("; "));
  assert.equal(minimal.params.feeRecipient, ZERO_ADDRESS);
  assert.equal(minimal.params.buyTaxBps, 0);
  assert.deepEqual(minimal.params.exemptWallets, []);
});

test("validateV2LaunchConfig enforces tax caps at 500 bps", () => {
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), buyTaxBps: 500, sellTaxBps: 500 }).ok, true);
  const buy = validateV2LaunchConfig({ ...baseConfig(), buyTaxBps: 501 });
  assert.equal(buy.ok, false);
  assert.match(buy.errors.join(" "), /buyTaxBps 501 exceeds/);
  const sell = validateV2LaunchConfig({ ...baseConfig(), sellTaxBps: 501 });
  assert.equal(sell.ok, false);
  assert.match(sell.errors.join(" "), /sellTaxBps 501 exceeds/);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), buyTaxBps: -1 }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), sellTaxBps: 1.5 }).ok, false);
});

test("validateV2LaunchConfig enforces the 32-wallet exempt list cap", () => {
  const wallets = (n) => Array.from({ length: n }, (_, i) => `0x${(0x1000 + i).toString(16).padStart(40, "0")}`);
  const ok32 = validateV2LaunchConfig({ ...baseConfig(), exemptWallets: wallets(32) });
  assert.equal(ok32.ok, true, ok32.errors.join("; "));
  assert.equal(ok32.distinctExemptWallets, 32);
  const bad33 = validateV2LaunchConfig({ ...baseConfig(), exemptWallets: wallets(33) });
  assert.equal(bad33.ok, false);
  assert.match(bad33.errors.join(" "), /TooManyExemptWallets/);
  const zero = validateV2LaunchConfig({ ...baseConfig(), exemptWallets: [ZERO_ADDRESS] });
  assert.equal(zero.ok, false);
  const dup = validateV2LaunchConfig({ ...baseConfig(), exemptWallets: [CREATOR, CREATOR.toUpperCase().replace("0X", "0x")] });
  assert.equal(dup.ok, true);
  assert.equal(dup.distinctExemptWallets, 1);
});

test("validateV2LaunchConfig enforces the binary Holder Dividends rule (no 50/50)", () => {
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), holderDividendsEnabled: true }).ok, true);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), holderDividendsEnabled: true, holderDividendShareBps: 10_000 }).ok, true);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), holderDividendsEnabled: false, holderDividendShareBps: 0 }).ok, true);
  const half = validateV2LaunchConfig({ ...baseConfig(), holderDividendsEnabled: true, holderDividendShareBps: 5_000 });
  assert.equal(half.ok, false);
  assert.match(half.errors.join(" "), /partial split/);
  const conflict = validateV2LaunchConfig({ ...baseConfig(), holderDividendsEnabled: false, holderDividendShareBps: 10_000 });
  assert.equal(conflict.ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), holderDividendsEnabled: "yes" }).ok, false);
});

test("validateV2LaunchConfig mirrors fee, partner, module, and factory bounds", () => {
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), baseFeePips: 100_001 }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), launchFeePips: 500_001 }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), launchFeePips: 5_000 }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), antiSnipeMode: "Off", launchFeePips: 5_000 }).ok, true);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), partnerFeeBps: 501, partnerFeeRecipient: PARTNER }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), partnerFeeBps: 100 }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), partnerFeeBps: 100, partnerFeeRecipient: PARTNER }).ok, true);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), modules: { autoBurn: true, deepenLp: true, autoBurnBps: 2_500, deepenLpBps: 2_500 } }).ok, true);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), modules: { autoBurn: true, deepenLp: true, autoBurnBps: 2_501, deepenLpBps: 2_500 } }).ok, false);
  // disabled module bps are ignored, as registerPool zeroes them
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), modules: { autoBurn: false, deepenLp: true, autoBurnBps: 9_000, deepenLpBps: 5_000 } }).ok, true);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), modules: { antiMev: true, antiMevMaxSwapBps: 0 } }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), modules: { antiMev: true, antiMevMaxSwapBps: 10_001 } }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), quoteToken: TOKEN }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), launchToken: ZERO_ADDRESS }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), tickSpacing: 0 }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), sqrtPriceX96: 0n }).ok, false);
  assert.equal(validateV2LaunchConfig({ ...baseConfig(), antiSnipeMode: 9 }).ok, false);
});

test("registerAndInitializePool calldata roundtrips through the factory ABI", () => {
  const data = encodeRegisterAndInitializePool(baseConfig());
  const decoded = decodeFunctionData({ abi: okpadV2FactoryAbi, data });
  assert.equal(decoded.functionName, "registerAndInitializePool");
  const p = decodeRegisterAndInitializePool(data);
  assert.equal(p.launchToken.toLowerCase(), TOKEN);
  assert.equal(p.quoteToken.toLowerCase(), QUOTE);
  assert.equal(p.feeRecipient.toLowerCase(), CREATOR);
  assert.equal(p.buyTaxBps, 100);
  assert.equal(p.sellTaxBps, 200);
  assert.equal(p.launchFeePips, 300_000);
  assert.equal(p.tickSpacing, 60);
  assert.equal(p.sqrtPriceX96, SQRT_1_1);
  assert.equal(p.antiSnipeMode, 2);
  assert.deepEqual(p.modules, { antiMev: true, autoBurn: true, deepenLp: false, autoBurnBps: 500, deepenLpBps: 0, antiMevMaxSwapBps: 100 });
  assert.equal(p.editableProfile, true);
  assert.equal(p.metadataURI, "ipfs://okpad-v2");
  assert.equal(p.exemptWallets.length, 1);

  const tx = buildRegisterAndInitializePoolTx(FACTORY, baseConfig());
  assert.equal(tx.to.toLowerCase(), FACTORY);
  assert.equal(tx.value, 0n);
  assert.equal(tx.chainId, 196);
  assert.equal(tx.data, data);

  assert.throws(() => encodeRegisterAndInitializePool({ ...baseConfig(), buyTaxBps: 501 }), /buyTaxBps/);

  const meta = encodeV2UpdateMetadataURI(`0x${"ab".repeat(32)}`, "ipfs://new");
  const dm = decodeFunctionData({ abi: okpadV2FactoryAbi, data: meta });
  assert.equal(dm.functionName, "updateMetadataURI");
  assert.equal(dm.args[1], "ipfs://new");
  assert.throws(() => encodeV2UpdateMetadataURI("0x1234", "x"));
});

test("V4 pool key, pool id, hook permission, and CREATE2 helpers", () => {
  const hook = "0x00000000000000000000000000000000000022C0";
  const key = buildV2PoolKey(QUOTE, TOKEN, 60, hook);
  assert.equal(key.currency0.toLowerCase(), TOKEN);
  assert.equal(key.currency1.toLowerCase(), QUOTE);
  assert.equal(key.fee, V4_DYNAMIC_FEE_FLAG);
  assert.deepEqual(buildV2PoolKey(TOKEN, QUOTE, 60, hook), key);
  assert.match(computeV4PoolId(key), /^0x[0-9a-f]{64}$/);
  assert.equal(OKPAD_V2_REQUIRED_HOOK_FLAGS, 0x22c0);
  assert.equal(hasValidV2HookPermissions(hook), true);
  assert.equal(hasValidV2HookPermissions("0x00000000000000000000000000000000000022C1"), false);
  const predicted = predictV2HookAddress(CREATOR, `0x${"00".repeat(32)}`, `0x${"11".repeat(32)}`);
  assert.match(predicted, /^0x[0-9a-fA-F]{40}$/);
});
