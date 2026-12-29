import { isAllowedQuote } from "./quotes.js";
import type { Address } from "./addresses.js";

export const BPS_DENOMINATOR = 10_000n;
export const CREATOR_BPS = 7_000n;
export const TREASURY_BPS = 1_000n;
export const BUYBACK_BPS = 2_000n;
export const POOL_FEE_TIER = 10_000;
export const MAX_EXTRA_TAX_BPS = 500;
export const TOKEN_TOTAL_SUPPLY = 1_000_000_000n * 10n ** 18n;
export const TOKEN_DECIMALS = 18;
export const LAUNCH_FEE_WEI = 10n ** 16n; // 0.01 OKB

export const MAX_NAME_BYTES = 32;
export const MAX_SYMBOL_BYTES = 12;
export const MAX_METADATA_URI_BYTES = 2048;

export interface FeeSplit {
  readonly total: bigint;
  readonly creatorShare: bigint;
  readonly treasuryShare: bigint;
  readonly buybackShare: bigint;
}

/**
 * Computes the exact 70/10/20 protocol fee split matching FeeRouter.previewSplit()
 * in Solidity: treasury and buyback floor-divide, and any 1–2 wei rounding dust
 * accrues to the creator share so creator + treasury + buyback === total always.
 */
export function splitProtocolFee(totalFee: bigint): FeeSplit {
  if (totalFee < 0n) {
    throw new RangeError("totalFee must be non-negative");
  }
  const treasuryShare = (totalFee * TREASURY_BPS) / BPS_DENOMINATOR;
  const buybackShare = (totalFee * BUYBACK_BPS) / BPS_DENOMINATOR;
  const creatorShare = totalFee - treasuryShare - buybackShare;
  return { total: totalFee, creatorShare, treasuryShare, buybackShare };
}

/**
 * Computes the optional immutable extra tax (0..500 bps) applied by TaxRouter
 * on buys and sells, returning both tax and net amount.
 */
export function calculateExtraTax(grossAmount: bigint, extraTaxBps: number): { tax: bigint; net: bigint } {
  if (grossAmount < 0n) throw new RangeError("grossAmount must be non-negative");
  if (!Number.isInteger(extraTaxBps) || extraTaxBps < 0 || extraTaxBps > MAX_EXTRA_TAX_BPS) {
    throw new RangeError(`extraTaxBps must be an integer between 0 and ${MAX_EXTRA_TAX_BPS}`);
  }
  const tax = (grossAmount * BigInt(extraTaxBps)) / BPS_DENOMINATOR;
  return { tax, net: grossAmount - tax };
}

const Q96 = 2 ** 96;

/**
 * Converts a Uniswap V3 sqrtPriceX96 value to quote-per-token price (human units).
 * When tokenIsToken0 is true, pool price = token1/token0 = quote/token.
 * When tokenIsToken0 is false, pool price = token1/token0 = token/quote, so we invert it.
 */
export function sqrtPriceX96ToPrice(
  sqrtPriceX96: bigint,
  tokenIsToken0: boolean,
  quoteDecimals: number,
  tokenDecimals: number = TOKEN_DECIMALS,
): number {
  if (sqrtPriceX96 <= 0n) throw new RangeError("sqrtPriceX96 must be positive");
  if (!Number.isInteger(quoteDecimals) || quoteDecimals < 0 || quoteDecimals > 36) {
    throw new RangeError("quoteDecimals must be an integer between 0 and 36");
  }
  if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 36) {
    throw new RangeError("tokenDecimals must be an integer between 0 and 36");
  }
  const ratio = Number(sqrtPriceX96) / Q96;
  const rawPrice = ratio * ratio; // token1 raw / token0 raw
  const decimalAdjust = 10 ** (tokenDecimals - quoteDecimals);
  return tokenIsToken0 ? rawPrice * decimalAdjust : (1 / rawPrice) * decimalAdjust;
}

/**
 * Computes token market capitalization in quote asset human units from Uniswap V3 sqrtPriceX96.
 */
export function sqrtPriceX96ToMarketCap(
  sqrtPriceX96: bigint,
  tokenIsToken0: boolean,
  quoteDecimals: number,
  totalSupplyTokens: number = 1_000_000_000,
  tokenDecimals: number = TOKEN_DECIMALS,
): number {
  const priceInQuote = sqrtPriceX96ToPrice(sqrtPriceX96, tokenIsToken0, quoteDecimals, tokenDecimals);
  return priceInQuote * totalSupplyTokens;
}

/**
 * Converts a human quote-per-token price into Uniswap V3 sqrtPriceX96.
 */
export function priceToSqrtPriceX96(
  priceQuotePerToken: number,
  tokenIsToken0: boolean,
  quoteDecimals: number,
  tokenDecimals: number = TOKEN_DECIMALS,
): bigint {
  if (!(priceQuotePerToken > 0) || !Number.isFinite(priceQuotePerToken)) {
    throw new RangeError("priceQuotePerToken must be a finite positive number");
  }
  if (!Number.isInteger(quoteDecimals) || quoteDecimals < 0 || quoteDecimals > 36) {
    throw new RangeError("quoteDecimals must be an integer between 0 and 36");
  }
  if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 36) {
    throw new RangeError("tokenDecimals must be an integer between 0 and 36");
  }
  const decimalAdjust = 10 ** (tokenDecimals - quoteDecimals);
  const rawPrice = tokenIsToken0
    ? priceQuotePerToken / decimalAdjust
    : decimalAdjust / priceQuotePerToken;
  const sqrtRatio = Math.sqrt(rawPrice) * Q96;
  if (!Number.isFinite(sqrtRatio) || sqrtRatio <= 0) {
    throw new RangeError("priceQuotePerToken is outside representable sqrtPriceX96 range");
  }
  return BigInt(Math.round(sqrtRatio));
}

export interface LaunchParamsInput {
  name: string;
  symbol: string;
  metadataURI: string;
  preset: number;
  quote: Address;
  extraTaxBps?: number;
}

export interface ValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

const textEncoder = new TextEncoder();

/**
 * Validates launch parameters against DirectLaunchFactory on-chain bounds:
 * - name: 1..32 UTF-8 bytes
 * - symbol: 1..12 UTF-8 bytes
 * - metadataURI: 0..2048 UTF-8 bytes
 * - preset: 0 | 1 | 2
 * - extraTaxBps: integer 0..500
 * - quote: one of the 29 allowed X Layer Mainnet 196 quote assets
 */
export function validateLaunchParams(params: LaunchParamsInput): ValidationResult {
  const errors: string[] = [];
  const nameBytes = textEncoder.encode(params.name).length;
  const symbolBytes = textEncoder.encode(params.symbol).length;
  const metadataBytes = textEncoder.encode(params.metadataURI).length;
  const extraTaxBps = params.extraTaxBps ?? 0;

  if (nameBytes === 0) errors.push("name must not be empty");
  else if (nameBytes > MAX_NAME_BYTES) errors.push(`name exceeds ${MAX_NAME_BYTES} bytes`);

  if (symbolBytes === 0) errors.push("symbol must not be empty");
  else if (symbolBytes > MAX_SYMBOL_BYTES) errors.push(`symbol exceeds ${MAX_SYMBOL_BYTES} bytes`);

  if (metadataBytes > MAX_METADATA_URI_BYTES) {
    errors.push(`metadataURI exceeds ${MAX_METADATA_URI_BYTES} bytes`);
  }

  if (!Number.isInteger(params.preset) || params.preset < 0 || params.preset > 2) {
    errors.push("preset must be 0, 1, or 2");
  }

  if (!Number.isInteger(extraTaxBps) || extraTaxBps < 0 || extraTaxBps > MAX_EXTRA_TAX_BPS) {
    errors.push(`extraTaxBps must be an integer between 0 and ${MAX_EXTRA_TAX_BPS}`);
  }

  if (!isAllowedQuote(params.quote)) {
    errors.push(`quote ${params.quote} is not an allowed X Layer Mainnet 196 quote asset`);
  }

  return { ok: errors.length === 0, errors };
}

/** Tick spacing of the 1% Uniswap V3 pools OKPad opens. */
export const TICK_SPACING = 200;
export const MIN_USABLE_TICK = -887_200;
export const MAX_USABLE_TICK = 887_200;

const WOKB_PRESET_RANGES = {
  0: {
    lowerIfToken0: -172_600,
    upperIfToken1: 172_600,
    sqrtIfToken0: 14_160_672_437_088_442_034_756_227n,
    sqrtIfToken1: 443_254_932_399_781_146_543_600_852_788_155n,
  },
  1: {
    lowerIfToken0: -161_200,
    upperIfToken1: 161_200,
    sqrtIfToken0: 25_039_136_918_650_194_307_097_883n,
    sqrtIfToken1: 250_679_083_876_963_342_606_219_872_040_704n,
  },
  2: {
    lowerIfToken0: -154_200,
    upperIfToken1: 154_200,
    sqrtIfToken0: 35_531_604_878_964_821_176_485_486n,
    sqrtIfToken1: 176_653_655_955_546_853_378_467_418_172_841n,
  },
} as const;

/**
 * Returns the single-sided WOKB launch range used by DirectLaunchFactory._range.
 * Preset 0/1/2 are the 32 / 100 / 200 OKB starting market-cap presets.
 */
export function wokbPresetRange(preset: number, tokenIsToken0: boolean): {
  preset: 0 | 1 | 2;
  tokenIsToken0: boolean;
  tickLower: number;
  tickUpper: number;
  sqrtPriceX96: bigint;
} {
  if (preset !== 0 && preset !== 1 && preset !== 2) {
    throw new RangeError("preset must be 0, 1, or 2");
  }
  const row = WOKB_PRESET_RANGES[preset];
  if (tokenIsToken0) {
    return {
      preset,
      tokenIsToken0,
      tickLower: row.lowerIfToken0,
      tickUpper: MAX_USABLE_TICK,
      sqrtPriceX96: row.sqrtIfToken0,
    };
  }
  return {
    preset,
    tokenIsToken0,
    tickLower: MIN_USABLE_TICK,
    tickUpper: row.upperIfToken1,
    sqrtPriceX96: row.sqrtIfToken1,
  };
}
