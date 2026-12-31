/**
 * Estimate the LP fees that LpLocker.collectFeesForToken(token) would collect,
 * without collecting them, so the keeper only collects when a round is worth closing.
 *
 * Reads the locked position from the Uniswap V3 NonfungiblePositionManager and the
 * pool's fee growth, and reproduces the V3 fee math:
 *   owed = tokensOwed + liquidity * (feeGrowthInside - feeGrowthInsideLast) / 2^128
 * Token-side fees are converted to the quote asset at the pool's current price
 * (an estimate; the locker swaps them under its TWAP floor). Parked token-side
 * fees (pendingTokenFees) are included.
 */
import { parseAbi, type Address } from "viem";
import { readContract } from "./chain.js";
import { lpLockerAbi } from "./abis.js";
import type { RpcClient } from "./rpc.js";

export const positionManagerAbi = parseAbi([
  "function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
]);

export const v3PoolAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function feeGrowthGlobal0X128() view returns (uint256)",
  "function feeGrowthGlobal1X128() view returns (uint256)",
  "function ticks(int24 tick) view returns (uint128 liquidityGross, int128 liquidityNet, uint256 feeGrowthOutside0X128, uint256 feeGrowthOutside1X128, int56 tickCumulativeOutside, uint160 secondsPerLiquidityOutsideX128, uint32 secondsOutside, bool initialized)",
  "function token0() view returns (address)",
]);

const Q128 = 1n << 128n;
const U256 = 1n << 256n;
const sub = (a: bigint, b: bigint) => (a - b + U256) % U256;

export interface LpFeeEstimate {
  /** Fees denominated in the quote asset (quote-side fees + token-side fees converted at spot). */
  quoteFees: bigint;
  quoteSideFees: bigint;
  tokenSideFees: bigint;
  positionId: bigint;
}

export function feeGrowthInside(
  tickCurrent: number,
  tickLower: number,
  tickUpper: number,
  global: bigint,
  lowerOutside: bigint,
  upperOutside: bigint,
): bigint {
  const below = tickCurrent >= tickLower ? lowerOutside : sub(global, lowerOutside);
  const above = tickCurrent < tickUpper ? upperOutside : sub(global, upperOutside);
  return sub(sub(global, below), above);
}

/** Convert a token amount to quote at sqrtPriceX96. */
export function tokenToQuote(amount: bigint, sqrtPriceX96: bigint, tokenIsToken0: boolean): bigint {
  if (amount <= 0n || sqrtPriceX96 <= 0n) return 0n;
  const p = sqrtPriceX96 * sqrtPriceX96; // price of token0 in token1, Q192
  return tokenIsToken0 ? (amount * p) >> 192n : (amount << 192n) / p;
}

export async function estimateUncollectedLpFees(
  rpc: RpcClient,
  opts: { lpLocker: Address; positionManager: Address; token: Address; pool: Address; quote: Address; block: bigint },
): Promise<LpFeeEstimate | null> {
  const { block } = opts;
  try {
    const positionId = await readContract<bigint>(rpc, opts.lpLocker, lpLockerAbi, "positionOf", [opts.token], block);
    if (positionId === 0n) return null;
    const pos = await readContract<readonly [bigint, Address, Address, Address, number, number, number, bigint, bigint, bigint, bigint, bigint]>(
      rpc,
      opts.positionManager,
      positionManagerAbi,
      "positions",
      [positionId],
      block,
    );
    const token0 = pos[2].toLowerCase();
    const tickLower = Number(pos[5]);
    const tickUpper = Number(pos[6]);
    const liquidity = BigInt(pos[7]);
    const [slot0, g0, g1, lower, upper, parked] = await Promise.all([
      readContract<readonly [bigint, number, number, number, number, number, boolean]>(rpc, opts.pool, v3PoolAbi, "slot0", [], block),
      readContract<bigint>(rpc, opts.pool, v3PoolAbi, "feeGrowthGlobal0X128", [], block),
      readContract<bigint>(rpc, opts.pool, v3PoolAbi, "feeGrowthGlobal1X128", [], block),
      readContract<readonly [bigint, bigint, bigint, bigint, bigint, bigint, number, boolean]>(rpc, opts.pool, v3PoolAbi, "ticks", [tickLower], block),
      readContract<readonly [bigint, bigint, bigint, bigint, bigint, bigint, number, boolean]>(rpc, opts.pool, v3PoolAbi, "ticks", [tickUpper], block),
      readContract<bigint>(rpc, opts.lpLocker, lpLockerAbi, "pendingTokenFees", [opts.token], block).catch(() => 0n),
    ]);
    const tick = Number(slot0[1]);
    const inside0 = feeGrowthInside(tick, tickLower, tickUpper, g0, lower[2], upper[2]);
    const inside1 = feeGrowthInside(tick, tickLower, tickUpper, g1, lower[3], upper[3]);
    const owed0 = BigInt(pos[10]) + (liquidity * sub(inside0, BigInt(pos[8]))) / Q128;
    const owed1 = BigInt(pos[11]) + (liquidity * sub(inside1, BigInt(pos[9]))) / Q128;
    const tokenIsToken0 = token0 === opts.token.toLowerCase();
    const quoteSide = tokenIsToken0 ? owed1 : owed0;
    const tokenSide = (tokenIsToken0 ? owed0 : owed1) + parked;
    const tokenSideInQuote = tokenToQuote(tokenSide, BigInt(slot0[0]), tokenIsToken0);
    return { quoteFees: quoteSide + tokenSideInQuote, quoteSideFees: quoteSide, tokenSideFees: tokenSide, positionId };
  } catch {
    return null;
  }
}
