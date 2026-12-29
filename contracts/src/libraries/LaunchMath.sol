// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @notice Original fixed-point helpers for single-sided Uniswap V3 launch ranges.
library LaunchMath {
    uint256 internal constant Q128 = 1 << 128;
    int24 internal constant MIN_TICK = -887_272;
    int24 internal constant MAX_TICK = 887_272;
    int24 internal constant TICK_SPACING = 200;
    int24 internal constant MIN_USABLE_TICK = -887_200;
    int24 internal constant MAX_USABLE_TICK = 887_200;

    error BadAmount();
    error BadTick();

    /// @dev sqrt(amount1 / amount0) * 2^96
    /// Uses full Q192 precision when amount1 / amount0 < 2^64, and overflow-safe Q128 scaling
    /// (shifted left by 32 bits after sqrt) when 2^64 <= amount1 / amount0 < 2^128.
    /// Any ratio >= 2^128 has sqrt(ratio) * 2^96 >= 2^160 and cannot fit in uint160.
    function sqrtPriceX96FromAmounts(uint256 amount1, uint256 amount0) internal pure returns (uint160) {
        if (amount0 == 0 || amount1 == 0) revert BadAmount();
        uint256 intRatio = amount1 / amount0;
        uint256 root;
        if (intRatio < (1 << 64)) {
            uint256 ratioX192 = Math.mulDiv(amount1, 1 << 192, amount0);
            root = Math.sqrt(ratioX192);
        } else if (intRatio < (1 << 128)) {
            uint256 ratioX128 = Math.mulDiv(amount1, 1 << 128, amount0);
            root = Math.sqrt(ratioX128) << 32;
        } else {
            revert BadAmount();
        }
        if (root == 0 || root > type(uint160).max) revert BadAmount();
        return uint160(root);
    }

    /// @dev 1.0001^(tick/2) * 2^96, computed by binary exponentiation in Q128.
    function getSqrtRatioAtTick(int24 tick) internal pure returns (uint160) {
        if (tick < MIN_TICK || tick > MAX_TICK) revert BadTick();
        uint256 absTick = tick < 0 ? uint256(-int256(tick)) : uint256(int256(tick));
        uint256 ratioX128 = _pow10001Half(absTick);
        if (tick < 0) {
            ratioX128 = Math.mulDiv(Q128, Q128, ratioX128);
        }
        uint256 sqrtPriceX96 = ratioX128 >> 32;
        if (sqrtPriceX96 == 0 || sqrtPriceX96 > type(uint160).max) revert BadTick();
        return uint160(sqrtPriceX96);
    }

    function getTickAtSqrtRatio(uint160 sqrtPriceX96) internal pure returns (int24) {
        int24 low = MIN_TICK;
        int24 high = MAX_TICK;
        while (low < high) {
            int24 mid = int24((int256(low) + int256(high) + 1) / 2);
            if (getSqrtRatioAtTick(mid) <= sqrtPriceX96) {
                low = mid;
            } else {
                high = mid - 1;
            }
        }
        return low;
    }

    /// @notice Single-sided range. Price sits one tick outside the active band so only the launch token is required.
    function singleSidedRange(uint256 startingMc, uint256 totalSupply, bool tokenIsToken0)
        internal
        pure
        returns (int24 tickLower, int24 tickUpper, uint160 sqrtPriceX96)
    {
        uint160 target = tokenIsToken0
            ? sqrtPriceX96FromAmounts(startingMc, totalSupply)
            : sqrtPriceX96FromAmounts(totalSupply, startingMc);
        int24 tick = getTickAtSqrtRatio(target);
        if (tokenIsToken0) {
            tickUpper = MAX_USABLE_TICK;
            tickLower = _floorSpacing(tick);
            if (tickLower >= MAX_USABLE_TICK) tickLower = MAX_USABLE_TICK - TICK_SPACING;
            if (tickLower <= MIN_USABLE_TICK) tickLower = MIN_USABLE_TICK + TICK_SPACING;
            int24 initTick = tickLower - 1;
            if (initTick < MIN_TICK) initTick = MIN_TICK;
            sqrtPriceX96 = getSqrtRatioAtTick(initTick);
        } else {
            tickLower = MIN_USABLE_TICK;
            tickUpper = _ceilSpacing(tick);
            if (tickUpper <= MIN_USABLE_TICK) tickUpper = MIN_USABLE_TICK + TICK_SPACING;
            if (tickUpper >= MAX_USABLE_TICK) tickUpper = MAX_USABLE_TICK - TICK_SPACING;
            int24 initTick = tickUpper + 1;
            if (initTick > MAX_TICK) initTick = MAX_TICK;
            sqrtPriceX96 = getSqrtRatioAtTick(initTick);
        }
    }

    function _floorSpacing(int24 tick) private pure returns (int24) {
        int24 compressed = tick / TICK_SPACING;
        if (tick < 0 && tick % TICK_SPACING != 0) compressed -= 1;
        return compressed * TICK_SPACING;
    }

    function _ceilSpacing(int24 tick) private pure returns (int24) {
        int24 compressed = tick / TICK_SPACING;
        if (tick > 0 && tick % TICK_SPACING != 0) compressed += 1;
        return compressed * TICK_SPACING;
    }

    /// @dev (1.0001)^(absTick/2) in Q128.
    function _pow10001Half(uint256 absTick) private pure returns (uint256) {
        uint256 result = Q128;
        uint256 base = Math.mulDiv(Q128, 100_005, 100_000);
        uint256 exp = absTick;
        while (exp > 0) {
            if (exp & 1 == 1) {
                result = Math.mulDiv(result, base, Q128);
            }
            exp >>= 1;
            if (exp > 0) {
                base = Math.mulDiv(base, base, Q128);
            }
        }
        return result;
    }
}
