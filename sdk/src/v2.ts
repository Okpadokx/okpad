import {
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  isAddress,
  keccak256,
  encodeAbiParameters,
  type Hex,
} from "viem";
import { XLAYER_MAINNET_CHAIN_ID, ZERO_ADDRESS, type Address } from "./addresses.js";

/**
 * OKPad V2 — native Uniswap V4 hook launchpad bindings.
 *
 * Every enum value, constant, struct layout, and formula below mirrors:
 *   - contracts/src/v2/interfaces/IOKPadV2Hook.sol
 *   - contracts/src/v2/interfaces/IOKPadV2Factory.sol
 *   - contracts/src/v2/OKPadV2Hook.sol
 *   - contracts/src/v2/OKPadV2Factory.sol
 *   - contracts/src/v2/interfaces/IV4PoolManagerMinimal.sol
 */

/**
 * Verified Uniswap V4 deployment on X Layer Mainnet (chain 196).
 * Each address was confirmed to hold contract bytecode via eth_getCode on https://rpc.xlayer.tech.
 */
export const XLAYER_MAINNET_UNISWAP_V4_ADDRESSES = {
  chainId: XLAYER_MAINNET_CHAIN_ID,
  PoolManager: "0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32" as Address,
  PositionManager: "0xcF1EAFC6928dC385A342E7C6491d371d2871458b" as Address,
  V4Quoter: "0x8928074ca1b241d8ec02815881c1af11e8bc5219" as Address,
  StateView: "0x76fd297e2d437cd7f76d50f01afe6160f86e9990" as Address,
  UniversalRouter: "0xda00ae15d3a71466517129255255db7c0c0956d3" as Address,
} as const;

// ---------------------------------------------------------------------------
// Constants (OKPadV2Hook.sol)
// ---------------------------------------------------------------------------

export const V2_DEAD_ADDRESS: Address = "0x000000000000000000000000000000000000dEaD";

export const V2_MAX_EXEMPT_WALLETS = 32;
/** 5.00% cap on each of buyTaxBps and sellTaxBps. */
export const V2_MAX_TAX_BPS = 500;
/** Up to 5.00% of distributable fees, carved from the 10% treasury share. */
export const V2_MAX_PARTNER_FEE_BPS = 500;
/** autoBurnBps + deepenLpBps <= 50%. */
export const V2_MAX_MODULE_ALLOCATION_BPS = 5_000;
/** 50.00% in Uniswap V4 pips (1e-6). */
export const V2_MAX_LAUNCH_FEE_PIPS = 500_000;
/** 10.00% in Uniswap V4 pips (1e-6). */
export const V2_MAX_BASE_FEE_PIPS = 100_000;

export const V2_BPS_DENOMINATOR = 10_000;
export const V2_PIPS_DENOMINATOR = 1_000_000;
export const V2_CREATOR_BPS = 7_000;
export const V2_TREASURY_BPS = 1_000;
export const V2_BUYBACK_BPS = 2_000;

export const V2_ANTI_SNIPE_FAST_DURATION = 3;
export const V2_ANTI_SNIPE_MEDIUM_DURATION = 20;
export const V2_ANTI_SNIPE_SLOW_DURATION = 60;
export const V2_ANTI_MEV_DEFAULT_WINDOW = 60;
export const V2_ANTI_MEV_FALLBACK_REFERENCE = 1_000_000n * 10n ** 18n;

export const V2_MODULE_ANTI_MEV = 1 << 0;
export const V2_MODULE_AUTO_BURN = 1 << 1;
export const V2_MODULE_DEEPEN_LP = 1 << 2;

// Uniswap V4 hook permission flags (IV4PoolManagerMinimal.sol V4HookFlags)
export const V4_BEFORE_INITIALIZE_FLAG = 1 << 13;
export const V4_BEFORE_REMOVE_LIQUIDITY_FLAG = 1 << 9;
export const V4_BEFORE_SWAP_FLAG = 1 << 7;
export const V4_AFTER_SWAP_FLAG = 1 << 6;
export const V4_ALL_HOOK_MASK = (1 << 14) - 1;
/** BEFORE_INITIALIZE | BEFORE_REMOVE_LIQUIDITY | BEFORE_SWAP | AFTER_SWAP = 0x22C0. */
export const OKPAD_V2_REQUIRED_HOOK_FLAGS =
  V4_BEFORE_INITIALIZE_FLAG | V4_BEFORE_REMOVE_LIQUIDITY_FLAG | V4_BEFORE_SWAP_FLAG | V4_AFTER_SWAP_FLAG;
/** Uniswap V4 LPFeeLibrary dynamic fee pool flag (bit 23). */
export const V4_DYNAMIC_FEE_FLAG = 0x800000;
/** Uniswap V4 LPFeeLibrary dynamic fee override flag returned from beforeSwap (bit 22). */
export const V4_OVERRIDE_FEE_FLAG = 0x400000;

// ---------------------------------------------------------------------------
// Enums & structs
// ---------------------------------------------------------------------------

/** Mirrors IOKPadV2Hook.AntiSnipeMode (uint8). */
export enum AntiSnipeMode {
  Off = 0,
  Fast3s = 1,
  Medium20s = 2,
  Slow60s = 3,
}

export type AntiSnipeModeName = keyof typeof AntiSnipeMode;
export const ANTI_SNIPE_MODE_NAMES: readonly AntiSnipeModeName[] = ["Off", "Fast3s", "Medium20s", "Slow60s"];

/** Accepts the numeric enum, a decimal string ("0".."3"), or the mode name (case-insensitive). */
export type AntiSnipeModeInput = AntiSnipeMode | AntiSnipeModeName | number | string;

export function parseAntiSnipeMode(value: AntiSnipeModeInput): AntiSnipeMode {
  if (typeof value === "number" || typeof value === "bigint") {
    const n = Number(value);
    if (Number.isInteger(n) && n >= 0 && n <= 3) return n as AntiSnipeMode;
    throw new RangeError(`antiSnipeMode must be 0 (Off), 1 (Fast3s), 2 (Medium20s), or 3 (Slow60s); got ${String(value)}`);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^[0-3]$/.test(trimmed)) return Number(trimmed) as AntiSnipeMode;
    const match = ANTI_SNIPE_MODE_NAMES.find((n) => n.toLowerCase() === trimmed.toLowerCase());
    if (match) return AntiSnipeMode[match];
  }
  throw new RangeError(`antiSnipeMode must be Off, Fast3s, Medium20s, or Slow60s; got ${String(value)}`);
}

export function antiSnipeModeName(mode: AntiSnipeMode): AntiSnipeModeName {
  return ANTI_SNIPE_MODE_NAMES[mode] as AntiSnipeModeName;
}

/** Mirrors OKPadV2Hook.antiSnipeDuration(AntiSnipeMode). */
export function antiSnipeDuration(mode: AntiSnipeModeInput): number {
  const m = parseAntiSnipeMode(mode);
  if (m === AntiSnipeMode.Fast3s) return V2_ANTI_SNIPE_FAST_DURATION;
  if (m === AntiSnipeMode.Medium20s) return V2_ANTI_SNIPE_MEDIUM_DURATION;
  if (m === AntiSnipeMode.Slow60s) return V2_ANTI_SNIPE_SLOW_DURATION;
  return 0;
}

/** Mirrors OKPadV2Hook.antiMevWindow(AntiSnipeMode). */
export function antiMevWindow(mode: AntiSnipeModeInput): number {
  const d = antiSnipeDuration(mode);
  return d > 0 ? d : V2_ANTI_MEV_DEFAULT_WINDOW;
}

/** Mirrors IOKPadV2Hook.HookModules. */
export interface V2HookModules {
  antiMev: boolean;
  autoBurn: boolean;
  deepenLp: boolean;
  autoBurnBps: number;
  deepenLpBps: number;
  antiMevMaxSwapBps: number;
}

export const V2_DEFAULT_MODULES: V2HookModules = {
  antiMev: false,
  autoBurn: false,
  deepenLp: false,
  autoBurnBps: 0,
  deepenLpBps: 0,
  antiMevMaxSwapBps: 0,
};

/** Mirrors OKPadV2Hook.encodeModuleFlags(HookModules). */
export function encodeV2ModuleFlags(modules: Pick<V2HookModules, "antiMev" | "autoBurn" | "deepenLp">): number {
  let flags = 0;
  if (modules.antiMev) flags |= V2_MODULE_ANTI_MEV;
  if (modules.autoBurn) flags |= V2_MODULE_AUTO_BURN;
  if (modules.deepenLp) flags |= V2_MODULE_DEEPEN_LP;
  return flags;
}

export function decodeV2ModuleFlags(flags: number): { antiMev: boolean; autoBurn: boolean; deepenLp: boolean } {
  return {
    antiMev: (flags & V2_MODULE_ANTI_MEV) !== 0,
    autoBurn: (flags & V2_MODULE_AUTO_BURN) !== 0,
    deepenLp: (flags & V2_MODULE_DEEPEN_LP) !== 0,
  };
}

/**
 * Launch configuration for OKPadV2Factory.registerAndInitializePool.
 * Mirrors IOKPadV2Factory.LaunchV2Params. Optional fields default exactly as a
 * zero-initialized Solidity struct would, except antiSnipeMode which also accepts names.
 */
export interface V2LaunchConfig {
  launchToken: Address;
  quoteToken: Address;
  /** Used only when holderDividendsEnabled is false; address(0) resolves to msg.sender on-chain. */
  feeRecipient?: Address;
  partnerFeeRecipient?: Address;
  partnerFeeBps?: number;
  buyTaxBps?: number;
  sellTaxBps?: number;
  baseFeePips?: number;
  launchFeePips?: number;
  tickSpacing: number;
  sqrtPriceX96: bigint | number | string;
  antiSnipeMode: AntiSnipeModeInput;
  modules?: Partial<V2HookModules>;
  /** Binary toggle: true routes 100% of the 70% creator share to the token's HolderDividendPool. */
  holderDividendsEnabled?: boolean;
  editableProfile?: boolean;
  metadataURI?: string;
  exemptWallets?: readonly Address[];
  /**
   * Optional explicit share of the creator fee routed to holders, in bps of the creator share.
   * Only 0 (off) or 10000 (100% to holders) are valid — partial splits such as 5000 (50/50) are rejected.
   */
  holderDividendShareBps?: number;
}

/** Fully resolved LaunchV2Params tuple, ready for ABI encoding. */
export interface ResolvedV2LaunchParams {
  launchToken: Address;
  quoteToken: Address;
  feeRecipient: Address;
  partnerFeeRecipient: Address;
  partnerFeeBps: number;
  buyTaxBps: number;
  sellTaxBps: number;
  baseFeePips: number;
  launchFeePips: number;
  tickSpacing: number;
  sqrtPriceX96: bigint;
  antiSnipeMode: AntiSnipeMode;
  modules: V2HookModules;
  holderDividendsEnabled: boolean;
  editableProfile: boolean;
  metadataURI: string;
  exemptWallets: Address[];
}

export interface V2ValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  /** Resolved params (present only when ok). */
  readonly params?: ResolvedV2LaunchParams;
  /** Module flags byte the hook stores (encodeModuleFlags). */
  readonly moduleFlags?: number;
  /** Distinct non-zero exempt wallets, matching exemptWalletCount after registration. */
  readonly distinctExemptWallets?: number;
}

// ---------------------------------------------------------------------------
// ABIs (compiled from contracts/src/v2 with forge inspect)
// ---------------------------------------------------------------------------

/** Full ABI of OKPadV2Hook (contracts/src/v2/OKPadV2Hook.sol). */
export const okpadV2HookAbi = [
  {"type":"constructor","stateMutability":"nonpayable","inputs":[{"name":"poolManager_","type":"address"},{"name":"treasury_","type":"address"},{"name":"buybackVault_","type":"address"},{"name":"factory_","type":"address"}]},
  {"type":"function","name":"ANTI_MEV_DEFAULT_WINDOW","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint64"}]},
  {"type":"function","name":"ANTI_MEV_FALLBACK_REFERENCE","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"ANTI_SNIPE_FAST_DURATION","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint64"}]},
  {"type":"function","name":"ANTI_SNIPE_MEDIUM_DURATION","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint64"}]},
  {"type":"function","name":"ANTI_SNIPE_SLOW_DURATION","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint64"}]},
  {"type":"function","name":"BPS_DENOMINATOR","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"BUYBACK_BPS","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"CREATOR_BPS","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"DEAD_ADDRESS","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"address"}]},
  {"type":"function","name":"MAX_BASE_FEE_PIPS","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint24"}]},
  {"type":"function","name":"MAX_EXEMPT_WALLETS","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"MAX_LAUNCH_FEE_PIPS","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint24"}]},
  {"type":"function","name":"MAX_MODULE_ALLOCATION_BPS","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint16"}]},
  {"type":"function","name":"MAX_PARTNER_FEE_BPS","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint16"}]},
  {"type":"function","name":"MAX_TAX_BPS","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint16"}]},
  {"type":"function","name":"MODULE_ANTI_MEV","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint8"}]},
  {"type":"function","name":"MODULE_AUTO_BURN","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint8"}]},
  {"type":"function","name":"MODULE_DEEPEN_LP","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint8"}]},
  {"type":"function","name":"PIPS_DENOMINATOR","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"TREASURY_BPS","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"afterAddLiquidity","stateMutability":"pure","inputs":[{"name":"","type":"address"},{"name":"","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"","type":"tuple","components":[{"name":"tickLower","type":"int24"},{"name":"tickUpper","type":"int24"},{"name":"liquidityDelta","type":"int256"},{"name":"salt","type":"bytes32"}]},{"name":"","type":"int256"},{"name":"","type":"int256"},{"name":"","type":"bytes"}],"outputs":[{"name":"","type":"bytes4"},{"name":"","type":"int256"}]},
  {"type":"function","name":"afterDonate","stateMutability":"pure","inputs":[{"name":"","type":"address"},{"name":"","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"","type":"uint256"},{"name":"","type":"uint256"},{"name":"","type":"bytes"}],"outputs":[{"name":"","type":"bytes4"}]},
  {"type":"function","name":"afterInitialize","stateMutability":"pure","inputs":[{"name":"","type":"address"},{"name":"","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"","type":"uint160"},{"name":"","type":"int24"}],"outputs":[{"name":"","type":"bytes4"}]},
  {"type":"function","name":"afterRemoveLiquidity","stateMutability":"pure","inputs":[{"name":"","type":"address"},{"name":"","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"","type":"tuple","components":[{"name":"tickLower","type":"int24"},{"name":"tickUpper","type":"int24"},{"name":"liquidityDelta","type":"int256"},{"name":"salt","type":"bytes32"}]},{"name":"","type":"int256"},{"name":"","type":"int256"},{"name":"","type":"bytes"}],"outputs":[{"name":"","type":"bytes4"},{"name":"","type":"int256"}]},
  {"type":"function","name":"afterSwap","stateMutability":"nonpayable","inputs":[{"name":"sender","type":"address"},{"name":"key","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"params","type":"tuple","components":[{"name":"zeroForOne","type":"bool"},{"name":"amountSpecified","type":"int256"},{"name":"sqrtPriceLimitX96","type":"uint160"}]},{"name":"delta","type":"int256"},{"name":"hookData","type":"bytes"}],"outputs":[{"name":"","type":"bytes4"},{"name":"","type":"int128"}]},
  {"type":"function","name":"antiMevWindow","stateMutability":"pure","inputs":[{"name":"mode","type":"uint8"}],"outputs":[{"name":"","type":"uint64"}]},
  {"type":"function","name":"antiSnipeDuration","stateMutability":"pure","inputs":[{"name":"mode","type":"uint8"}],"outputs":[{"name":"","type":"uint64"}]},
  {"type":"function","name":"beforeAddLiquidity","stateMutability":"pure","inputs":[{"name":"","type":"address"},{"name":"","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"","type":"tuple","components":[{"name":"tickLower","type":"int24"},{"name":"tickUpper","type":"int24"},{"name":"liquidityDelta","type":"int256"},{"name":"salt","type":"bytes32"}]},{"name":"","type":"bytes"}],"outputs":[{"name":"","type":"bytes4"}]},
  {"type":"function","name":"beforeDonate","stateMutability":"pure","inputs":[{"name":"","type":"address"},{"name":"","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"","type":"uint256"},{"name":"","type":"uint256"},{"name":"","type":"bytes"}],"outputs":[{"name":"","type":"bytes4"}]},
  {"type":"function","name":"beforeInitialize","stateMutability":"nonpayable","inputs":[{"name":"","type":"address"},{"name":"key","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"","type":"uint160"}],"outputs":[{"name":"","type":"bytes4"}]},
  {"type":"function","name":"beforeRemoveLiquidity","stateMutability":"view","inputs":[{"name":"","type":"address"},{"name":"","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"","type":"tuple","components":[{"name":"tickLower","type":"int24"},{"name":"tickUpper","type":"int24"},{"name":"liquidityDelta","type":"int256"},{"name":"salt","type":"bytes32"}]},{"name":"","type":"bytes"}],"outputs":[{"name":"","type":"bytes4"}]},
  {"type":"function","name":"beforeSwap","stateMutability":"nonpayable","inputs":[{"name":"sender","type":"address"},{"name":"key","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"params","type":"tuple","components":[{"name":"zeroForOne","type":"bool"},{"name":"amountSpecified","type":"int256"},{"name":"sqrtPriceLimitX96","type":"uint160"}]},{"name":"hookData","type":"bytes"}],"outputs":[{"name":"","type":"bytes4"},{"name":"","type":"int256"},{"name":"","type":"uint24"}]},
  {"type":"function","name":"buybackVault","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"address"}]},
  {"type":"function","name":"claimBuybackFees","stateMutability":"nonpayable","inputs":[{"name":"poolId","type":"bytes32"},{"name":"asset","type":"address"}],"outputs":[{"name":"amount","type":"uint256"}]},
  {"type":"function","name":"claimCreatorFees","stateMutability":"nonpayable","inputs":[{"name":"poolId","type":"bytes32"},{"name":"asset","type":"address"}],"outputs":[{"name":"amount","type":"uint256"}]},
  {"type":"function","name":"claimDeepenLpFees","stateMutability":"nonpayable","inputs":[{"name":"poolId","type":"bytes32"},{"name":"asset","type":"address"}],"outputs":[{"name":"amount","type":"uint256"}]},
  {"type":"function","name":"claimPartnerFees","stateMutability":"nonpayable","inputs":[{"name":"poolId","type":"bytes32"},{"name":"asset","type":"address"}],"outputs":[{"name":"amount","type":"uint256"}]},
  {"type":"function","name":"claimTreasuryFees","stateMutability":"nonpayable","inputs":[{"name":"poolId","type":"bytes32"},{"name":"asset","type":"address"}],"outputs":[{"name":"amount","type":"uint256"}]},
  {"type":"function","name":"claimableBuyback","stateMutability":"view","inputs":[{"name":"","type":"bytes32"},{"name":"","type":"address"}],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"claimableCreator","stateMutability":"view","inputs":[{"name":"","type":"bytes32"},{"name":"","type":"address"}],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"claimableDeepenLp","stateMutability":"view","inputs":[{"name":"","type":"bytes32"},{"name":"","type":"address"}],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"claimablePartner","stateMutability":"view","inputs":[{"name":"","type":"bytes32"},{"name":"","type":"address"}],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"claimableTreasury","stateMutability":"view","inputs":[{"name":"","type":"bytes32"},{"name":"","type":"address"}],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"deployer","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"address"}]},
  {"type":"function","name":"depositAndAccrueFee","stateMutability":"nonpayable","inputs":[{"name":"poolId","type":"bytes32"},{"name":"asset","type":"address"},{"name":"amount","type":"uint256"}],"outputs":[]},
  {"type":"function","name":"encodeModuleFlags","stateMutability":"pure","inputs":[{"name":"modules","type":"tuple","components":[{"name":"antiMev","type":"bool"},{"name":"autoBurn","type":"bool"},{"name":"deepenLp","type":"bool"},{"name":"autoBurnBps","type":"uint16"},{"name":"deepenLpBps","type":"uint16"},{"name":"antiMevMaxSwapBps","type":"uint16"}]}],"outputs":[{"name":"flags","type":"uint8"}]},
  {"type":"function","name":"exemptWalletCount","stateMutability":"view","inputs":[{"name":"poolId","type":"bytes32"}],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"factory","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"address"}]},
  {"type":"function","name":"factoryLocked","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"bool"}]},
  {"type":"function","name":"getPoolAccounting","stateMutability":"view","inputs":[{"name":"poolId","type":"bytes32"}],"outputs":[{"name":"","type":"tuple","components":[{"name":"totalFeesAccrued","type":"uint256"},{"name":"creatorFeesAccrued","type":"uint256"},{"name":"treasuryFeesAccrued","type":"uint256"},{"name":"partnerFeesAccrued","type":"uint256"},{"name":"buybackFeesAccrued","type":"uint256"},{"name":"autoBurnAccrued","type":"uint256"},{"name":"deepenLpAccrued","type":"uint256"}]}]},
  {"type":"function","name":"getPoolConfig","stateMutability":"view","inputs":[{"name":"poolId","type":"bytes32"}],"outputs":[{"name":"","type":"tuple","components":[{"name":"launchToken","type":"address"},{"name":"quoteToken","type":"address"},{"name":"creator","type":"address"},{"name":"feeRecipient","type":"address"},{"name":"partnerFeeRecipient","type":"address"},{"name":"partnerFeeBps","type":"uint16"},{"name":"buyTaxBps","type":"uint16"},{"name":"sellTaxBps","type":"uint16"},{"name":"baseFeePips","type":"uint24"},{"name":"launchFeePips","type":"uint24"},{"name":"launchTimestamp","type":"uint64"},{"name":"antiSnipeMode","type":"uint8"},{"name":"holderDividendsEnabled","type":"bool"},{"name":"registered","type":"bool"},{"name":"initialized","type":"bool"},{"name":"moduleFlags","type":"uint8"},{"name":"autoBurnBps","type":"uint16"},{"name":"deepenLpBps","type":"uint16"},{"name":"antiMevMaxSwapBps","type":"uint16"}]}]},
  {"type":"function","name":"isSnipeExempt","stateMutability":"view","inputs":[{"name":"poolId","type":"bytes32"},{"name":"wallet","type":"address"}],"outputs":[{"name":"","type":"bool"}]},
  {"type":"function","name":"poolManager","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"address"}]},
  {"type":"function","name":"quoteEffectiveFeePips","stateMutability":"view","inputs":[{"name":"poolId","type":"bytes32"},{"name":"trader","type":"address"},{"name":"timestamp","type":"uint256"}],"outputs":[{"name":"","type":"uint24"}]},
  {"type":"function","name":"quoteEffectiveTaxBps","stateMutability":"view","inputs":[{"name":"poolId","type":"bytes32"},{"name":"isBuy","type":"bool"}],"outputs":[{"name":"","type":"uint16"}]},
  {"type":"function","name":"registerPool","stateMutability":"nonpayable","inputs":[{"name":"params","type":"tuple","components":[{"name":"poolId","type":"bytes32"},{"name":"launchToken","type":"address"},{"name":"quoteToken","type":"address"},{"name":"creator","type":"address"},{"name":"feeRecipient","type":"address"},{"name":"partnerFeeRecipient","type":"address"},{"name":"partnerFeeBps","type":"uint16"},{"name":"buyTaxBps","type":"uint16"},{"name":"sellTaxBps","type":"uint16"},{"name":"baseFeePips","type":"uint24"},{"name":"launchFeePips","type":"uint24"},{"name":"antiSnipeMode","type":"uint8"},{"name":"modules","type":"tuple","components":[{"name":"antiMev","type":"bool"},{"name":"autoBurn","type":"bool"},{"name":"deepenLp","type":"bool"},{"name":"autoBurnBps","type":"uint16"},{"name":"deepenLpBps","type":"uint16"},{"name":"antiMevMaxSwapBps","type":"uint16"}]},{"name":"holderDividendsEnabled","type":"bool"},{"name":"exemptWallets","type":"address[]"}]}],"outputs":[]},
  {"type":"function","name":"setFactory","stateMutability":"nonpayable","inputs":[{"name":"factory_","type":"address"}],"outputs":[]},
  {"type":"function","name":"treasury","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"address"}]},
  {"type":"event","name":"AutoBurnExecuted","inputs":[{"name":"poolId","type":"bytes32","indexed":true},{"name":"token","type":"address","indexed":true},{"name":"amount","type":"uint256","indexed":false}],"anonymous":false},
  {"type":"event","name":"FeeSplitAccrued","inputs":[{"name":"poolId","type":"bytes32","indexed":true},{"name":"totalFee","type":"uint256","indexed":false},{"name":"creatorShare","type":"uint256","indexed":false},{"name":"treasuryShare","type":"uint256","indexed":false},{"name":"partnerShare","type":"uint256","indexed":false},{"name":"buybackShare","type":"uint256","indexed":false},{"name":"autoBurnShare","type":"uint256","indexed":false},{"name":"deepenLpShare","type":"uint256","indexed":false}],"anonymous":false},
  {"type":"event","name":"FeesClaimed","inputs":[{"name":"poolId","type":"bytes32","indexed":true},{"name":"recipient","type":"address","indexed":true},{"name":"asset","type":"address","indexed":true},{"name":"amount","type":"uint256","indexed":false}],"anonymous":false},
  {"type":"event","name":"PoolInitialized","inputs":[{"name":"poolId","type":"bytes32","indexed":true},{"name":"launchTimestamp","type":"uint64","indexed":false}],"anonymous":false},
  {"type":"event","name":"PoolRegistered","inputs":[{"name":"poolId","type":"bytes32","indexed":true},{"name":"launchToken","type":"address","indexed":true},{"name":"feeRecipient","type":"address","indexed":true},{"name":"antiSnipeMode","type":"uint8","indexed":false},{"name":"moduleFlags","type":"uint8","indexed":false},{"name":"holderDividendsEnabled","type":"bool","indexed":false}],"anonymous":false},
  {"type":"event","name":"SwapProcessed","inputs":[{"name":"poolId","type":"bytes32","indexed":true},{"name":"trader","type":"address","indexed":true},{"name":"isBuy","type":"bool","indexed":false},{"name":"taxBps","type":"uint16","indexed":false},{"name":"effectiveFeePips","type":"uint24","indexed":false},{"name":"feeAmount","type":"uint256","indexed":false}],"anonymous":false},
  {"type":"error","name":"AntiMevMaxSwapExceeded","inputs":[]},
  {"type":"error","name":"AntiMevSameBlockThrottle","inputs":[]},
  {"type":"error","name":"FactoryAlreadyLocked","inputs":[]},
  {"type":"error","name":"HookNotImplemented","inputs":[]},
  {"type":"error","name":"InvalidFeeConfig","inputs":[]},
  {"type":"error","name":"InvalidModuleConfig","inputs":[]},
  {"type":"error","name":"InvalidPartnerConfig","inputs":[]},
  {"type":"error","name":"NothingToClaim","inputs":[]},
  {"type":"error","name":"OnlyDeployer","inputs":[]},
  {"type":"error","name":"OnlyFactory","inputs":[]},
  {"type":"error","name":"OnlyPoolManager","inputs":[]},
  {"type":"error","name":"PermanentLpLock","inputs":[]},
  {"type":"error","name":"PoolAlreadyInitialized","inputs":[]},
  {"type":"error","name":"PoolAlreadyRegistered","inputs":[]},
  {"type":"error","name":"PoolNotInitialized","inputs":[]},
  {"type":"error","name":"PoolNotRegistered","inputs":[]},
  {"type":"error","name":"ReentrancyGuardReentrantCall","inputs":[]},
  {"type":"error","name":"SafeERC20FailedOperation","inputs":[{"name":"token","type":"address"}]},
  {"type":"error","name":"TaxExceedsCap","inputs":[]},
  {"type":"error","name":"TooManyExemptWallets","inputs":[]},
  {"type":"error","name":"UnauthorizedClaim","inputs":[]},
  {"type":"error","name":"ZeroAddress","inputs":[]},
  {"type":"error","name":"ZeroAmount","inputs":[]},
] as const;

/** Full ABI of OKPadV2Factory (contracts/src/v2/OKPadV2Factory.sol). */
export const okpadV2FactoryAbi = [
  {"type":"constructor","stateMutability":"nonpayable","inputs":[{"name":"poolManager_","type":"address"},{"name":"hook_","type":"address"},{"name":"feeRouter_","type":"address"},{"name":"holderDividendFactory_","type":"address"}]},
  {"type":"function","name":"feeRouter","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"address"}]},
  {"type":"function","name":"findHookSalt","stateMutability":"pure","inputs":[{"name":"deployer","type":"address"},{"name":"initCodeHash","type":"bytes32"},{"name":"maxIterations","type":"uint256"}],"outputs":[{"name":"salt","type":"bytes32"},{"name":"hookAddr","type":"address"}]},
  {"type":"function","name":"getLaunchRecord","stateMutability":"view","inputs":[{"name":"poolId","type":"bytes32"}],"outputs":[{"name":"","type":"tuple","components":[{"name":"poolId","type":"bytes32"},{"name":"launchToken","type":"address"},{"name":"quoteToken","type":"address"},{"name":"creator","type":"address"},{"name":"feeRecipient","type":"address"},{"name":"partnerFeeRecipient","type":"address"},{"name":"holderDividendsEnabled","type":"bool"},{"name":"editableProfile","type":"bool"},{"name":"metadataURI","type":"string"},{"name":"createdAt","type":"uint64"}]}]},
  {"type":"function","name":"hasValidHookPermissions","stateMutability":"pure","inputs":[{"name":"hookAddr","type":"address"}],"outputs":[{"name":"","type":"bool"}]},
  {"type":"function","name":"holderDividendFactory","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"address"}]},
  {"type":"function","name":"hook","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"address"}]},
  {"type":"function","name":"launchCount","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint256"}]},
  {"type":"function","name":"launchPoolIdAt","stateMutability":"view","inputs":[{"name":"index","type":"uint256"}],"outputs":[{"name":"","type":"bytes32"}]},
  {"type":"function","name":"poolManager","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"address"}]},
  {"type":"function","name":"predictHookAddress","stateMutability":"pure","inputs":[{"name":"deployer","type":"address"},{"name":"salt","type":"bytes32"},{"name":"initCodeHash","type":"bytes32"}],"outputs":[{"name":"","type":"address"}]},
  {"type":"function","name":"registerAndInitializePool","stateMutability":"nonpayable","inputs":[{"name":"params","type":"tuple","components":[{"name":"launchToken","type":"address"},{"name":"quoteToken","type":"address"},{"name":"feeRecipient","type":"address"},{"name":"partnerFeeRecipient","type":"address"},{"name":"partnerFeeBps","type":"uint16"},{"name":"buyTaxBps","type":"uint16"},{"name":"sellTaxBps","type":"uint16"},{"name":"baseFeePips","type":"uint24"},{"name":"launchFeePips","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"sqrtPriceX96","type":"uint160"},{"name":"antiSnipeMode","type":"uint8"},{"name":"modules","type":"tuple","components":[{"name":"antiMev","type":"bool"},{"name":"autoBurn","type":"bool"},{"name":"deepenLp","type":"bool"},{"name":"autoBurnBps","type":"uint16"},{"name":"deepenLpBps","type":"uint16"},{"name":"antiMevMaxSwapBps","type":"uint16"}]},{"name":"holderDividendsEnabled","type":"bool"},{"name":"editableProfile","type":"bool"},{"name":"metadataURI","type":"string"},{"name":"exemptWallets","type":"address[]"}]}],"outputs":[{"name":"poolId","type":"bytes32"},{"name":"key","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"tick","type":"int24"}]},
  {"type":"function","name":"updateMetadataURI","stateMutability":"nonpayable","inputs":[{"name":"poolId","type":"bytes32"},{"name":"newMetadataURI","type":"string"}],"outputs":[]},
  {"type":"event","name":"MetadataUpdated","inputs":[{"name":"poolId","type":"bytes32","indexed":true},{"name":"newMetadataURI","type":"string","indexed":false}],"anonymous":false},
  {"type":"event","name":"PoolLaunched","inputs":[{"name":"poolId","type":"bytes32","indexed":true},{"name":"launchToken","type":"address","indexed":true},{"name":"creator","type":"address","indexed":true},{"name":"feeRecipient","type":"address","indexed":false},{"name":"partnerFeeRecipient","type":"address","indexed":false},{"name":"holderDividendsEnabled","type":"bool","indexed":false},{"name":"editableProfile","type":"bool","indexed":false},{"name":"initialTick","type":"int24","indexed":false}],"anonymous":false},
  {"type":"error","name":"HolderDividendFactoryNotSet","inputs":[]},
  {"type":"error","name":"HookSaltNotFound","inputs":[]},
  {"type":"error","name":"IdenticalTokens","inputs":[]},
  {"type":"error","name":"InvalidSqrtPrice","inputs":[]},
  {"type":"error","name":"InvalidTickSpacing","inputs":[]},
  {"type":"error","name":"LaunchNotFound","inputs":[]},
  {"type":"error","name":"ProfileImmutable","inputs":[]},
  {"type":"error","name":"Unauthorized","inputs":[]},
  {"type":"error","name":"ZeroAddress","inputs":[]},
] as const;

// ---------------------------------------------------------------------------
// Anti-snipe decay math (OKPadV2Hook.quoteEffectiveFeePips)
// ---------------------------------------------------------------------------

export interface AntiSnipeFeeInput {
  antiSnipeMode: AntiSnipeModeInput;
  baseFeePips: number;
  launchFeePips: number;
  /**
   * Seconds elapsed since the pool's launchTimestamp (block.timestamp at beforeInitialize).
   * May be negative to model a timestamp before launch, which the hook treats as launchFeePips.
   */
  elapsedSeconds?: number | bigint;
  /** Alternative to elapsedSeconds: absolute launch timestamp. */
  launchTimestamp?: number | bigint;
  /** Alternative to elapsedSeconds: absolute timestamp being quoted. */
  timestamp?: number | bigint;
  /** True when the trader is on the pool's snipe-exempt list (hook returns baseFeePips). */
  exempt?: boolean;
  /** False models a registered-but-uninitialized pool (hook returns baseFeePips). Default true. */
  initialized?: boolean;
}

export interface AntiSnipeFeeResult {
  antiSnipeMode: AntiSnipeMode;
  antiSnipeModeName: AntiSnipeModeName;
  /** Decay window in seconds: 0 / 3 / 20 / 60. */
  durationSeconds: number;
  elapsedSeconds: bigint;
  baseFeePips: number;
  /** launchFeePips as stored by the hook (forced to baseFeePips when mode is Off). */
  launchFeePips: number;
  /** Effective Uniswap V4 LP fee in pips (1e-6), exactly as quoteEffectiveFeePips returns. */
  effectiveFeePips: number;
  /** Same fee expressed in basis points (pips / 100). */
  effectiveFeeBps: number;
  /** Same fee expressed as a percentage. */
  effectiveFeePercent: number;
  /** True while the decay is still above baseFeePips. */
  decayActive: boolean;
  exempt: boolean;
}

function toBig(value: number | bigint, label: string): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  throw new RangeError(`${label} must be an integer number of seconds`);
}

function checkPips(value: number, max: number, label: string): void {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${label} must be an integer between 0 and ${max} pips`);
  }
}

/**
 * Exact off-chain mirror of OKPadV2Hook.quoteEffectiveFeePips:
 *
 *   if (exempt || mode == Off || !initialized) return baseFeePips;
 *   duration = antiSnipeDuration(mode);
 *   if (duration == 0 || timestamp <= launchTimestamp) return launchFeePips;
 *   elapsed = timestamp - launchTimestamp;
 *   if (elapsed >= duration) return baseFeePips;
 *   return baseFeePips + ((launchFeePips - baseFeePips) * (duration - elapsed)) / duration;
 *
 * Integer division truncates exactly as Solidity does.
 */
export function computeAntiSnipeFee(input: AntiSnipeFeeInput): AntiSnipeFeeResult {
  const mode = parseAntiSnipeMode(input.antiSnipeMode);
  checkPips(input.baseFeePips, V2_MAX_BASE_FEE_PIPS, "baseFeePips");
  checkPips(input.launchFeePips, V2_MAX_LAUNCH_FEE_PIPS, "launchFeePips");
  if (mode !== AntiSnipeMode.Off && input.launchFeePips < input.baseFeePips) {
    throw new RangeError("launchFeePips must be >= baseFeePips when anti-snipe is enabled (InvalidFeeConfig)");
  }

  let elapsed: bigint;
  if (input.elapsedSeconds !== undefined) {
    elapsed = toBig(input.elapsedSeconds, "elapsedSeconds");
  } else if (input.launchTimestamp !== undefined && input.timestamp !== undefined) {
    elapsed = toBig(input.timestamp, "timestamp") - toBig(input.launchTimestamp, "launchTimestamp");
  } else {
    elapsed = 0n;
  }

  const base = BigInt(input.baseFeePips);
  // registerPool stores launchFeePips = baseFeePips when mode == Off.
  const launch = mode === AntiSnipeMode.Off ? base : BigInt(input.launchFeePips);
  const exempt = input.exempt ?? false;
  const initialized = input.initialized ?? true;
  const duration = BigInt(antiSnipeDuration(mode));

  let fee: bigint;
  if (exempt || mode === AntiSnipeMode.Off || !initialized) {
    fee = base;
  } else if (duration === 0n || elapsed <= 0n) {
    fee = launch;
  } else if (elapsed >= duration) {
    fee = base;
  } else {
    const remaining = duration - elapsed;
    const delta = launch - base;
    fee = base + (delta * remaining) / duration;
  }

  const effectiveFeePips = Number(fee);
  return {
    antiSnipeMode: mode,
    antiSnipeModeName: antiSnipeModeName(mode),
    durationSeconds: Number(duration),
    elapsedSeconds: elapsed,
    baseFeePips: Number(base),
    launchFeePips: Number(launch),
    effectiveFeePips,
    effectiveFeeBps: effectiveFeePips / 100,
    effectiveFeePercent: effectiveFeePips / 10_000,
    decayActive: effectiveFeePips > Number(base),
    exempt,
  };
}

/**
 * Effective anti-snipe fee at a timestamp offset, in Uniswap V4 pips (1e-6).
 * Named per the V2 SDK spec; the hook denominates this fee in pips, so the returned
 * integer equals OKPadV2Hook.quoteEffectiveFeePips exactly. Use computeAntiSnipeFee()
 * for the same value also expressed in bps and percent.
 */
export function computeAntiSnipeFeeBps(
  antiSnipeMode: AntiSnipeModeInput,
  baseFeePips: number,
  launchFeePips: number,
  elapsedSeconds: number | bigint = 0,
  exempt = false,
): number {
  return computeAntiSnipeFee({ antiSnipeMode, baseFeePips, launchFeePips, elapsedSeconds, exempt }).effectiveFeePips;
}

// ---------------------------------------------------------------------------
// Validation (OKPadV2Factory.registerAndInitializePool + OKPadV2Hook.registerPool)
// ---------------------------------------------------------------------------

const UINT16_MAX = 65_535;
const UINT24_MAX = 16_777_215;
const INT24_MAX = 8_388_607;
const INT24_MIN = -8_388_608;
const UINT160_MAX = (1n << 160n) - 1n;

function isAddr(v: unknown): v is Address {
  return typeof v === "string" && isAddress(v, { strict: false });
}

function isZero(v: string): boolean {
  return v.toLowerCase() === ZERO_ADDRESS;
}

function intField(v: unknown, label: string, min: number, max: number, errors: string[], fallback = 0): number {
  if (v === undefined) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    errors.push(`${label} must be an integer between ${min} and ${max}`);
    return fallback;
  }
  return v;
}

function boolField(v: unknown, label: string, errors: string[], fallback = false): boolean {
  if (v === undefined) return fallback;
  if (typeof v !== "boolean") {
    errors.push(`${label} must be a boolean`);
    return fallback;
  }
  return v;
}

/**
 * Validates an OKPad V2 launch config against every on-chain bound enforced by
 * OKPadV2Factory.registerAndInitializePool and OKPadV2Hook.registerPool, plus the
 * binary Holder Dividends rule (100% to holders or 100% to the creator; no 50/50).
 */
export function validateV2LaunchConfig(config: V2LaunchConfig): V2ValidationResult {
  const errors: string[] = [];
  if (config === null || typeof config !== "object") {
    return { ok: false, errors: ["config must be an object"] };
  }

  // Factory checks
  if (!isAddr(config.launchToken) || isZero(config.launchToken)) errors.push("launchToken must be a non-zero address");
  if (!isAddr(config.quoteToken) || isZero(config.quoteToken)) errors.push("quoteToken must be a non-zero address");
  if (
    isAddr(config.launchToken) &&
    isAddr(config.quoteToken) &&
    config.launchToken.toLowerCase() === config.quoteToken.toLowerCase()
  ) {
    errors.push("launchToken and quoteToken must be different (IdenticalTokens)");
  }
  const tickSpacing = intField(config.tickSpacing, "tickSpacing", INT24_MIN, INT24_MAX, errors, 0);
  if (config.tickSpacing === undefined) errors.push("tickSpacing is required");
  else if (tickSpacing <= 0 && !errors.some((e) => e.startsWith("tickSpacing"))) {
    errors.push("tickSpacing must be > 0 (InvalidTickSpacing)");
  }

  let sqrtPriceX96 = 0n;
  if (config.sqrtPriceX96 === undefined || config.sqrtPriceX96 === null) {
    errors.push("sqrtPriceX96 is required");
  } else {
    try {
      if (typeof config.sqrtPriceX96 === "number" && !Number.isSafeInteger(config.sqrtPriceX96)) throw new Error();
      if (typeof config.sqrtPriceX96 === "string" && !/^[0-9]+$/.test(config.sqrtPriceX96)) throw new Error();
      sqrtPriceX96 = BigInt(config.sqrtPriceX96);
      if (sqrtPriceX96 < 0n || sqrtPriceX96 > UINT160_MAX) throw new Error();
    } catch {
      errors.push("sqrtPriceX96 must be a uint160 integer");
      sqrtPriceX96 = 0n;
    }
    if (sqrtPriceX96 === 0n && !errors.some((e) => e.startsWith("sqrtPriceX96"))) {
      errors.push("sqrtPriceX96 must be non-zero (InvalidSqrtPrice)");
    }
  }

  const feeRecipient = config.feeRecipient ?? ZERO_ADDRESS;
  if (!isAddr(feeRecipient)) errors.push("feeRecipient must be an address");
  const partnerFeeRecipient = config.partnerFeeRecipient ?? ZERO_ADDRESS;
  if (!isAddr(partnerFeeRecipient)) errors.push("partnerFeeRecipient must be an address");

  // Hook checks
  const buyTaxBps = intField(config.buyTaxBps, "buyTaxBps", 0, UINT16_MAX, errors);
  if (buyTaxBps > V2_MAX_TAX_BPS) errors.push(`buyTaxBps ${buyTaxBps} exceeds MAX_TAX_BPS ${V2_MAX_TAX_BPS} (TaxExceedsCap)`);
  const sellTaxBps = intField(config.sellTaxBps, "sellTaxBps", 0, UINT16_MAX, errors);
  if (sellTaxBps > V2_MAX_TAX_BPS) errors.push(`sellTaxBps ${sellTaxBps} exceeds MAX_TAX_BPS ${V2_MAX_TAX_BPS} (TaxExceedsCap)`);

  const baseFeePips = intField(config.baseFeePips, "baseFeePips", 0, UINT24_MAX, errors);
  if (baseFeePips > V2_MAX_BASE_FEE_PIPS) errors.push(`baseFeePips ${baseFeePips} exceeds MAX_BASE_FEE_PIPS ${V2_MAX_BASE_FEE_PIPS} (InvalidFeeConfig)`);
  const launchFeePips = intField(config.launchFeePips, "launchFeePips", 0, UINT24_MAX, errors);
  if (launchFeePips > V2_MAX_LAUNCH_FEE_PIPS) errors.push(`launchFeePips ${launchFeePips} exceeds MAX_LAUNCH_FEE_PIPS ${V2_MAX_LAUNCH_FEE_PIPS} (InvalidFeeConfig)`);

  let mode = AntiSnipeMode.Off;
  try {
    if (config.antiSnipeMode === undefined) throw new RangeError("antiSnipeMode is required (Off, Fast3s, Medium20s, or Slow60s)");
    mode = parseAntiSnipeMode(config.antiSnipeMode);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }
  if (mode !== AntiSnipeMode.Off && launchFeePips < baseFeePips) {
    errors.push("launchFeePips must be >= baseFeePips when anti-snipe is enabled (InvalidFeeConfig)");
  }

  const partnerFeeBps = intField(config.partnerFeeBps, "partnerFeeBps", 0, UINT16_MAX, errors);
  if (partnerFeeBps > V2_MAX_PARTNER_FEE_BPS) {
    errors.push(`partnerFeeBps ${partnerFeeBps} exceeds MAX_PARTNER_FEE_BPS ${V2_MAX_PARTNER_FEE_BPS} (InvalidPartnerConfig)`);
  }
  if (partnerFeeBps > 0 && isAddr(partnerFeeRecipient) && isZero(partnerFeeRecipient)) {
    errors.push("partnerFeeRecipient must be non-zero when partnerFeeBps > 0 (InvalidPartnerConfig)");
  }

  const m = config.modules ?? {};
  if (typeof m !== "object" || m === null || Array.isArray(m)) errors.push("modules must be an object");
  const mm = (typeof m === "object" && m !== null ? m : {}) as Partial<V2HookModules>;
  const modules: V2HookModules = {
    antiMev: boolField(mm.antiMev, "modules.antiMev", errors),
    autoBurn: boolField(mm.autoBurn, "modules.autoBurn", errors),
    deepenLp: boolField(mm.deepenLp, "modules.deepenLp", errors),
    autoBurnBps: intField(mm.autoBurnBps, "modules.autoBurnBps", 0, UINT16_MAX, errors),
    deepenLpBps: intField(mm.deepenLpBps, "modules.deepenLpBps", 0, UINT16_MAX, errors),
    antiMevMaxSwapBps: intField(mm.antiMevMaxSwapBps, "modules.antiMevMaxSwapBps", 0, UINT16_MAX, errors),
  };
  // registerPool zeroes a module's bps when that module is disabled.
  const burnBps = modules.autoBurn ? modules.autoBurnBps : 0;
  const deepenBps = modules.deepenLp ? modules.deepenLpBps : 0;
  const mevMaxSwapBps = modules.antiMev ? modules.antiMevMaxSwapBps : 0;
  if (burnBps + deepenBps > V2_MAX_MODULE_ALLOCATION_BPS) {
    errors.push(
      `autoBurnBps + deepenLpBps (${burnBps + deepenBps}) exceeds MAX_MODULE_ALLOCATION_BPS ${V2_MAX_MODULE_ALLOCATION_BPS} (InvalidModuleConfig)`,
    );
  }
  if (modules.antiMev && (mevMaxSwapBps === 0 || mevMaxSwapBps > V2_BPS_DENOMINATOR)) {
    errors.push("modules.antiMevMaxSwapBps must be between 1 and 10000 when antiMev is enabled (InvalidModuleConfig)");
  }

  // Binary Holder Dividends rule
  const holderDividendsEnabled = boolField(config.holderDividendsEnabled, "holderDividendsEnabled", errors);
  if (config.holderDividendShareBps !== undefined) {
    const share = config.holderDividendShareBps;
    if (share !== 0 && share !== V2_BPS_DENOMINATOR) {
      errors.push(
        `holderDividendShareBps ${String(share)} is a partial split; Holder Dividends are binary (0 = off, 10000 = 100% to holders)`,
      );
    } else if ((share === V2_BPS_DENOMINATOR) !== holderDividendsEnabled) {
      errors.push("holderDividendShareBps conflicts with holderDividendsEnabled");
    }
  }

  const editableProfile = boolField(config.editableProfile, "editableProfile", errors);
  const metadataURI = config.metadataURI ?? "";
  if (typeof metadataURI !== "string") errors.push("metadataURI must be a string");

  const exemptInput = config.exemptWallets ?? [];
  const exemptWallets: Address[] = [];
  let distinct = 0;
  if (!Array.isArray(exemptInput)) {
    errors.push("exemptWallets must be an array");
  } else {
    if (exemptInput.length > V2_MAX_EXEMPT_WALLETS) {
      errors.push(`exemptWallets length ${exemptInput.length} exceeds MAX_EXEMPT_WALLETS ${V2_MAX_EXEMPT_WALLETS} (TooManyExemptWallets)`);
    }
    const seen = new Set<string>();
    exemptInput.forEach((w, i) => {
      if (!isAddr(w)) {
        errors.push(`exemptWallets[${i}] must be an address`);
        return;
      }
      if (isZero(w)) {
        errors.push(`exemptWallets[${i}] must not be the zero address (ZeroAddress)`);
        return;
      }
      const lower = w.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        distinct++;
      }
      exemptWallets.push(getAddress(w));
    });
  }

  if (errors.length > 0) return { ok: false, errors };

  const params: ResolvedV2LaunchParams = {
    launchToken: getAddress(config.launchToken),
    quoteToken: getAddress(config.quoteToken),
    feeRecipient: getAddress(feeRecipient),
    partnerFeeRecipient: getAddress(partnerFeeRecipient),
    partnerFeeBps,
    buyTaxBps,
    sellTaxBps,
    baseFeePips,
    launchFeePips,
    tickSpacing,
    sqrtPriceX96,
    antiSnipeMode: mode,
    modules: {
      ...modules,
      autoBurnBps: burnBps,
      deepenLpBps: deepenBps,
      antiMevMaxSwapBps: mevMaxSwapBps,
    },
    holderDividendsEnabled,
    editableProfile,
    metadataURI,
    exemptWallets,
  };
  return { ok: true, errors: [], params, moduleFlags: encodeV2ModuleFlags(modules), distinctExemptWallets: distinct };
}

// ---------------------------------------------------------------------------
// Pool key / pool id helpers
// ---------------------------------------------------------------------------

export interface V4PoolKey {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
}

/**
 * Builds the PoolKey OKPadV2Factory constructs: currencies sorted ascending,
 * fee = DYNAMIC_FEE_FLAG (0x800000), hooks = the V2 hook address.
 */
export function buildV2PoolKey(launchToken: Address, quoteToken: Address, tickSpacing: number, hook: Address): V4PoolKey {
  const a = getAddress(launchToken);
  const b = getAddress(quoteToken);
  const [currency0, currency1] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
  return { currency0, currency1, fee: V4_DYNAMIC_FEE_FLAG, tickSpacing, hooks: getAddress(hook) };
}

/** PoolId = keccak256(abi.encode(PoolKey)), matching V4PoolIdLibrary.toId. */
export function computeV4PoolId(key: V4PoolKey): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        {
          type: "tuple",
          components: [
            { name: "currency0", type: "address" },
            { name: "currency1", type: "address" },
            { name: "fee", type: "uint24" },
            { name: "tickSpacing", type: "int24" },
            { name: "hooks", type: "address" },
          ],
        },
      ],
      [key],
    ),
  );
}

/** Mirrors OKPadV2Factory.hasValidHookPermissions. */
export function hasValidV2HookPermissions(hookAddr: Address): boolean {
  return (Number(BigInt(hookAddr) & BigInt(V4_ALL_HOOK_MASK))) === OKPAD_V2_REQUIRED_HOOK_FLAGS;
}

/** Mirrors OKPadV2Factory.predictHookAddress (CREATE2). */
export function predictV2HookAddress(deployer: Address, salt: Hex, initCodeHash: Hex): Address {
  const packed = `0xff${deployer.slice(2)}${salt.slice(2)}${initCodeHash.slice(2)}` as Hex;
  return getAddress(`0x${keccak256(packed).slice(26)}`);
}

// ---------------------------------------------------------------------------
// Calldata encoders (OKPadV2Factory)
// ---------------------------------------------------------------------------

export interface V2CallPayload {
  readonly to: Address;
  readonly data: Hex;
  readonly value: bigint;
  readonly chainId: typeof XLAYER_MAINNET_CHAIN_ID;
}

function toTuple(p: ResolvedV2LaunchParams) {
  return {
    launchToken: p.launchToken,
    quoteToken: p.quoteToken,
    feeRecipient: p.feeRecipient,
    partnerFeeRecipient: p.partnerFeeRecipient,
    partnerFeeBps: p.partnerFeeBps,
    buyTaxBps: p.buyTaxBps,
    sellTaxBps: p.sellTaxBps,
    baseFeePips: p.baseFeePips,
    launchFeePips: p.launchFeePips,
    tickSpacing: p.tickSpacing,
    sqrtPriceX96: p.sqrtPriceX96,
    antiSnipeMode: p.antiSnipeMode,
    modules: p.modules,
    holderDividendsEnabled: p.holderDividendsEnabled,
    editableProfile: p.editableProfile,
    metadataURI: p.metadataURI,
    exemptWallets: p.exemptWallets,
  };
}

/**
 * Encodes OKPadV2Factory.registerAndInitializePool(LaunchV2Params).
 * Throws if the config fails validateV2LaunchConfig.
 */
export function encodeRegisterAndInitializePool(config: V2LaunchConfig): Hex {
  const v = validateV2LaunchConfig(config);
  if (!v.ok || !v.params) throw new Error(`Invalid OKPad V2 launch config: ${v.errors.join("; ")}`);
  return encodeFunctionData({
    abi: okpadV2FactoryAbi,
    functionName: "registerAndInitializePool",
    args: [toTuple(v.params)],
  });
}

/** Unsigned transaction payload for registerAndInitializePool (value 0, chain 196). */
export function buildRegisterAndInitializePoolTx(factory: Address, config: V2LaunchConfig): V2CallPayload {
  return { to: getAddress(factory), data: encodeRegisterAndInitializePool(config), value: 0n, chainId: XLAYER_MAINNET_CHAIN_ID };
}

/** Decodes registerAndInitializePool calldata back into resolved params. */
export function decodeRegisterAndInitializePool(data: Hex): ResolvedV2LaunchParams {
  const decoded = decodeFunctionData({ abi: okpadV2FactoryAbi, data });
  if (decoded.functionName !== "registerAndInitializePool") {
    throw new Error(`Expected registerAndInitializePool calldata, got ${decoded.functionName}`);
  }
  const p = decoded.args[0];
  return {
    launchToken: p.launchToken,
    quoteToken: p.quoteToken,
    feeRecipient: p.feeRecipient,
    partnerFeeRecipient: p.partnerFeeRecipient,
    partnerFeeBps: p.partnerFeeBps,
    buyTaxBps: p.buyTaxBps,
    sellTaxBps: p.sellTaxBps,
    baseFeePips: p.baseFeePips,
    launchFeePips: p.launchFeePips,
    tickSpacing: p.tickSpacing,
    sqrtPriceX96: p.sqrtPriceX96,
    antiSnipeMode: p.antiSnipeMode as AntiSnipeMode,
    modules: { ...p.modules },
    holderDividendsEnabled: p.holderDividendsEnabled,
    editableProfile: p.editableProfile,
    metadataURI: p.metadataURI,
    exemptWallets: [...p.exemptWallets],
  };
}

/** Encodes OKPadV2Factory.updateMetadataURI(bytes32 poolId, string newMetadataURI). */
export function encodeV2UpdateMetadataURI(poolId: Hex, newMetadataURI: string): Hex {
  if (!/^0x[0-9a-fA-F]{64}$/.test(poolId)) throw new Error("poolId must be a bytes32 hex string");
  return encodeFunctionData({
    abi: okpadV2FactoryAbi,
    functionName: "updateMetadataURI",
    args: [poolId, newMetadataURI],
  });
}
