// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IUniswapV3Factory {
    /// @notice Uniswap V3 pool for a token pair and fee tier, or zero if it does not exist.
    /// @dev Anyone can call.
    /// @param tokenA One token of the pair.
    /// @param tokenB The other token of the pair.
    /// @param fee Pool fee tier.
    /// @return pool Pool address, or zero.
    /// @dev Never reverts for valid inputs.
    function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool);
    /// @notice Tick spacing used by pools with a given fee tier.
    /// @dev Anyone can call.
    /// @param fee Pool fee tier.
    /// @return Tick spacing for that fee tier.
    /// @dev Never reverts for valid inputs; returns zero for an unsupported fee tier.
    function feeAmountTickSpacing(uint24 fee) external view returns (int24);
}

interface IUniswapV3Pool {
    /// @notice First token of the pool, the lower address.
    /// @dev Anyone can call.
    /// @return Token0 address.
    /// @dev Never reverts for valid inputs.
    function token0() external view returns (address);
    /// @notice Second token of the pool, the higher address.
    /// @dev Anyone can call.
    /// @return Token1 address.
    /// @dev Never reverts for valid inputs.
    function token1() external view returns (address);
    /// @notice Fee tier of the pool.
    /// @dev Anyone can call.
    /// @return Fee tier.
    /// @dev Never reverts for valid inputs.
    function fee() external view returns (uint24);
    /// @notice Current pool state, including the current price and tick.
    /// @dev Anyone can call.
    /// @return sqrtPriceX96 Current price as sqrt(token1/token0) * 2^96.
    /// @return tick Current tick.
    /// @return observationIndex Index of the latest price observation.
    /// @return observationCardinality Number of initialized observation slots.
    /// @return observationCardinalityNext Number of observation slots requested.
    /// @return feeProtocol Protocol fee setting.
    /// @return unlocked Whether the pool is unlocked.
    /// @dev Never reverts for valid inputs.
    function slot0()
        external
        view
        returns (
            uint160 sqrtPriceX96,
            int24 tick,
            uint16 observationIndex,
            uint16 observationCardinality,
            uint16 observationCardinalityNext,
            uint8 feeProtocol,
            bool unlocked
        );

    /// @notice Cumulative ticks and liquidity at past times, used to compute a TWAP.
    /// @dev Anyone can call.
    /// @param secondsAgos Seconds before now for each requested point.
    /// @return tickCumulatives Cumulative tick at each requested time.
    /// @return secondsPerLiquidityCumulativeX128s Cumulative seconds per liquidity at each requested time.
    /// @dev Reverts if a requested time is older than the stored observation history.
    function observe(uint32[] calldata secondsAgos)
        external
        view
        returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityCumulativeX128s);

    /// @notice One stored price observation.
    /// @dev Anyone can call.
    /// @param index Observation slot index.
    /// @return blockTimestamp Time the observation was written.
    /// @return tickCumulative Cumulative tick at that time.
    /// @return secondsPerLiquidityCumulativeX128 Cumulative seconds per liquidity at that time.
    /// @return initialized Whether the slot has been written.
    /// @dev Reverts if `index` is not below the pool's observation cardinality.
    function observations(uint256 index)
        external
        view
        returns (
            uint32 blockTimestamp,
            int56 tickCumulative,
            uint160 secondsPerLiquidityCumulativeX128,
            bool initialized
        );

    /// @notice Requests more observation slots so the pool can store a longer price history.
    /// @dev Anyone can call.
    /// @param observationCardinalityNext Requested number of slots. Ignored if not above the current request.
    /// @dev Never reverts for valid inputs; requests that do not increase the current value are ignored.
    function increaseObservationCardinalityNext(uint16 observationCardinalityNext) external;
}

interface INonfungiblePositionManager {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    /// @notice Creates the pool if needed and initializes its price if it is not initialized.
    /// @dev Anyone can call.
    /// @param token0 First token of the pair, the lower address.
    /// @param token1 Second token of the pair, the higher address.
    /// @param fee Pool fee tier.
    /// @param sqrtPriceX96 Starting price, used only if the pool is not initialized.
    /// @return pool Pool address.
    /// @dev Reverts if `token0` is not below `token1` or either is zero.
    function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96)
        external
        payable
        returns (address pool);

    /// @notice Creates a liquidity position NFT, or adds liquidity to an existing one with the same range.
    /// @dev Anyone can call.
    /// @param params Mint parameters: tokens, fee, range, amounts, minimums, recipient, and deadline.
    /// @return tokenId Position NFT id.
    /// @return liquidity Liquidity added.
    /// @return amount0 Amount of token0 deposited.
    /// @return amount1 Amount of token1 deposited.
    /// @dev Reverts if the deadline passed, the amounts are below the minimums, or the range is invalid.
    function mint(MintParams calldata params)
        external
        payable
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);

    /// @notice Collects tokens owed to a position, including accrued swap fees.
    /// @dev Only the position owner or an approved address can call.
    /// @param params Position id, recipient, and maximum amounts to collect.
    /// @return amount0 Amount of token0 collected.
    /// @return amount1 Amount of token1 collected.
    /// @dev Reverts if the caller is not allowed to manage the position.
    function collect(CollectParams calldata params) external payable returns (uint256 amount0, uint256 amount1);

    /// @notice Owner of a position NFT.
    /// @dev Anyone can call.
    /// @param tokenId Position NFT id.
    /// @return Owner address.
    /// @dev Reverts if the position does not exist.
    function ownerOf(uint256 tokenId) external view returns (address);

    /// @notice Details of a liquidity position.
    /// @dev Anyone can call.
    /// @param tokenId Position NFT id.
    /// @return nonce Permit nonce.
    /// @return operator Approved operator.
    /// @return token0 First token of the pool.
    /// @return token1 Second token of the pool.
    /// @return fee Pool fee tier.
    /// @return tickLower Lower tick of the position.
    /// @return tickUpper Upper tick of the position.
    /// @return liquidity Liquidity in the position.
    /// @return feeGrowthInside0LastX128 Token0 fee growth inside the range at the last update.
    /// @return feeGrowthInside1LastX128 Token1 fee growth inside the range at the last update.
    /// @return tokensOwed0 Token0 owed to the position.
    /// @return tokensOwed1 Token1 owed to the position.
    /// @dev Reverts if the position does not exist.
    function positions(uint256 tokenId)
        external
        view
        returns (
            uint96 nonce,
            address operator,
            address token0,
            address token1,
            uint24 fee,
            int24 tickLower,
            int24 tickUpper,
            uint128 liquidity,
            uint256 feeGrowthInside0LastX128,
            uint256 feeGrowthInside1LastX128,
            uint128 tokensOwed0,
            uint128 tokensOwed1
        );

    /// @notice Transfers a position NFT, checking that a contract recipient accepts it.
    /// @dev Only the owner or an approved address can call.
    /// @param from Current owner.
    /// @param to New owner.
    /// @param tokenId Position NFT id.
    /// @dev Reverts if the caller is not allowed, `from` is not the owner, or the recipient rejects the NFT.
    function safeTransferFrom(address from, address to, uint256 tokenId) external;

    /// @notice Burns a position NFT that has no liquidity and nothing owed.
    /// @dev Only the owner or an approved address can call.
    /// @param tokenId Position NFT id.
    /// @dev Reverts if the caller is not allowed, or the position still has liquidity or tokens owed.
    function burn(uint256 tokenId) external payable;

    /// @notice Removes liquidity from a position and credits the tokens to the position.
    /// @dev Only the owner or an approved address can call.
    /// @param params Position id, liquidity to remove, minimum amounts, and deadline.
    /// @return amount0 Token0 credited.
    /// @return amount1 Token1 credited.
    /// @dev Reverts if the caller is not allowed, the deadline passed, or the amounts are below the minimums.
    function decreaseLiquidity(
        DecreaseLiquidityParams calldata params
    ) external payable returns (uint256 amount0, uint256 amount1);

    struct DecreaseLiquidityParams {
        uint256 tokenId;
        uint128 liquidity;
        uint256 amount0Min;
        uint256 amount1Min;
        uint256 deadline;
    }
}

interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    /// @notice Swaps an exact input amount through one pool.
    /// @dev Anyone can call.
    /// @param params Swap parameters: tokens, fee, recipient, input amount, minimum output, and price limit.
    /// @return amountOut Output amount received.
    /// @dev Reverts if the output is below `amountOutMinimum`, or the input cannot be pulled from the caller.
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);

    /// @notice Swaps an exact input amount along a path of one or more pools.
    /// @dev Anyone can call.
    /// @param params Swap parameters: encoded path, recipient, input amount, and minimum output.
    /// @return amountOut Output amount received.
    /// @dev Reverts if the output is below `amountOutMinimum`, or the input cannot be pulled from the caller.
    function exactInput(ExactInputParams calldata params) external payable returns (uint256 amountOut);
}

interface IWOKB {
    /// @notice Wraps the attached native OKB into WOKB.
    /// @dev Anyone can call.
    /// @dev Never reverts.
    function deposit() external payable;
    /// @notice Unwraps WOKB into native OKB.
    /// @dev Anyone holding enough WOKB can call.
    /// @param amount WOKB amount to unwrap.
    /// @dev Reverts if the caller holds less than `amount`.
    function withdraw(uint256 amount) external;
    /// @notice Allows `spender` to spend up to `amount` of the caller's WOKB.
    /// @dev Anyone can call.
    /// @param spender Address allowed to spend.
    /// @param amount Allowance.
    /// @return True on success.
    /// @dev Never reverts for valid inputs.
    function approve(address spender, uint256 amount) external returns (bool);
    /// @notice WOKB balance of an account.
    /// @dev Anyone can call.
    /// @param account Account to check.
    /// @return WOKB balance.
    /// @dev Never reverts for valid inputs.
    function balanceOf(address account) external view returns (uint256);
    /// @notice Sends WOKB from the caller to `to`.
    /// @dev Anyone holding enough WOKB can call.
    /// @param to Recipient.
    /// @param amount Amount to send.
    /// @return True on success.
    /// @dev Reverts if the caller holds less than `amount`.
    function transfer(address to, uint256 amount) external returns (bool);
}
