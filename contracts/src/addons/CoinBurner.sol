// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ISwapRouter02, IUniswapV3Factory, IUniswapV3Pool, IWOKB} from "../interfaces/uniswap/IUniswapV3.sol";
import {LaunchMath} from "../libraries/LaunchMath.sol";
import {ICoinBurner, IBurnerFeeRouter, IBurnerLaunchFactory, IBurnerLpLocker} from "./ICoinBurner.sol";

/// @title CoinBurner
/// @notice Fee recipient of one coin. Everything it receives buys that coin in its own pool and sends it to
///         BURN_ADDRESS. A creator picks it at launch in place of their own wallet.
/// @dev Deployed as an EIP-1167 clone by CoinBurnerFactory, one per coin. No owner, withdrawal, pause, upgrade or
///      rescue function: the creator cannot take the fees back, and nobody can redirect them. Tokens other than the
///      coin and its pair coin, sent here by mistake, cannot be recovered.
contract CoinBurner is ReentrancyGuardTransient, ICoinBurner {
    using SafeERC20 for IERC20;

    /// @notice Address that receives every coin bought.
    /// @dev Anyone can call. Never reverts.
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;
    /// @notice Uniswap V3 fee tier of every OKPad pool, 10,000 (1%).
    /// @dev Anyone can call. Never reverts.
    uint24 public constant POOL_FEE = 10_000;
    /// @notice Shortest time between two burns, 5 minutes in seconds.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant COOLDOWN = 5 minutes;
    /// @notice Longest price average used, 30 minutes in seconds.
    /// @dev Anyone can call. Never reverts.
    uint32 public constant LONG_WINDOW = 30 minutes;
    /// @notice Shortest price history a burn needs, 3 minutes in seconds.
    /// @dev Anyone can call. Never reverts.
    uint32 public constant SHORT_WINDOW = 3 minutes;
    /// @notice Highest price a burn pays above the recent average, in basis points. Two pool fees cost a trader more
    ///         than this range, so trading around a burn does not pay for itself.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant MAX_ABOVE_AVERAGE_BPS = 190;

    /// @notice CoinBurnerFactory that creates the clones.
    /// @dev Anyone can call. Never reverts.
    address public immutable burnerFactory;
    /// @notice OKPad launch factory whose coins are served.
    /// @dev Anyone can call. Never reverts.
    IBurnerLaunchFactory public immutable launchFactory;
    /// @notice FeeRouter that credits creator fees.
    /// @dev Anyone can call. Never reverts.
    IBurnerFeeRouter public immutable feeRouter;
    /// @notice LpLocker that collects the pool fees of a coin.
    /// @dev Anyone can call. Never reverts.
    IBurnerLpLocker public immutable lpLocker;
    /// @notice Wrapped OKB.
    /// @dev Anyone can call. Never reverts.
    address public immutable wokb;
    /// @notice Uniswap V3 SwapRouter02.
    /// @dev Anyone can call. Never reverts.
    ISwapRouter02 public immutable swapRouter;

    /// @notice Coin this clone buys and burns, or zero on the implementation.
    /// @dev Anyone can call. Never reverts.
    address public coin;
    /// @notice Time of the last burn, or zero.
    /// @dev Anyone can call. Never reverts.
    uint64 public lastBurnAt;
    /// @notice Pair coin of `coin`. WOKB for coins paired with OKB.
    /// @dev Anyone can call. Never reverts.
    address public quote;
    /// @notice Pool in which the coin is bought.
    /// @dev Anyone can call. Never reverts.
    address public pool;
    /// @notice Pair coins spent so far.
    /// @dev Anyone can call. Never reverts.
    uint256 public totalSpent;
    /// @notice Coins burned so far.
    /// @dev Anyone can call. Never reverts.
    uint256 public totalBurned;

    /// @notice Fixes the protocol contracts for every clone.
    /// @dev Called once by CoinBurnerFactory, which becomes `burnerFactory`.
    /// @dev Reverts if an address does not answer as an OKPad launch factory.
    constructor(address launchFactory_) {
        burnerFactory = msg.sender;
        launchFactory = IBurnerLaunchFactory(launchFactory_);
        feeRouter = IBurnerFeeRouter(launchFactory.feeRouter());
        lpLocker = IBurnerLpLocker(launchFactory.lpLocker());
        wokb = launchFactory.wokb();
        swapRouter = ISwapRouter02(launchFactory.swapRouter());
    }

    /// @notice Binds a new clone to its coin for good.
    /// @dev Only CoinBurnerFactory can call, in the transaction that creates the clone.
    /// @dev Reverts with `OnlyFactory` for other callers and `AlreadyBound` if a coin is set.
    function initialize(address coin_) external {
        if (msg.sender != burnerFactory) revert OnlyFactory();
        if (coin != address(0)) revert AlreadyBound();
        address quote_ = launchFactory.quoteOf(coin_);
        coin = coin_;
        quote = quote_;
        pool = IUniswapV3Factory(launchFactory.v3Factory()).getPool(coin_, quote_, POOL_FEE);
    }

    /// @notice Collects this coin's fees, buys the coin with them and sends everything bought to BURN_ADDRESS.
    /// @dev Anyone can call; the caller receives nothing. Spends as much as the pool takes up to
    ///      MAX_ABOVE_AVERAGE_BPS above the recent average price and keeps the rest for the next burn.
    /// @return spent Pair coins spent.
    /// @return burned Coins sent to BURN_ADDRESS.
    /// @dev Reverts with `NotBound` on the implementation, `TooSoon` within COOLDOWN of the last burn, `NothingToBurn`
    ///      if there are no fees, `NoPriceHistory` if the pool has less than SHORT_WINDOW of history, `PriceTooHigh` if
    ///      the price is above the allowed range, and `NothingBought` if the pool sold no coins.
    function burn() external nonReentrant returns (uint256 spent, uint256 burned) {
        address coin_ = coin;
        address quote_ = quote;
        if (coin_ == address(0)) revert NotBound();
        if (block.timestamp < uint256(lastBurnAt) + COOLDOWN) revert TooSoon();
        lastBurnAt = uint64(block.timestamp);

        // Read before collecting: collecting sells coins in the same pool.
        bool zeroForOne = quote_ < coin_;
        uint160 limit = _priceLimit(zeroForOne);

        _collect(coin_, quote_);
        uint256 budget = IERC20(quote_).balanceOf(address(this));
        if (budget == 0) revert NothingToBurn();

        (uint160 price,,,,,,) = IUniswapV3Pool(pool).slot0();
        if (zeroForOne ? price <= limit : price >= limit) revert PriceTooHigh();

        IERC20(quote_).forceApprove(address(swapRouter), budget);
        swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: quote_,
                tokenOut: coin_,
                fee: POOL_FEE,
                recipient: address(this),
                amountIn: budget,
                amountOutMinimum: 0,
                sqrtPriceLimitX96: limit
            })
        );
        IERC20(quote_).forceApprove(address(swapRouter), 0);

        spent = budget - IERC20(quote_).balanceOf(address(this));
        burned = IERC20(coin_).balanceOf(address(this));
        if (burned == 0) revert NothingBought();
        totalSpent += spent;
        totalBurned += burned;
        IERC20(coin_).safeTransfer(BURN_ADDRESS, burned);
        emit Burned(coin_, msg.sender, spent, burned);
    }

    /// @notice Pair coins ready for the next burn: fees already credited by FeeRouter plus what this contract holds.
    ///         Pool fees that nobody has collected yet are not included.
    /// @dev Anyone can call. Never reverts.
    function pending() external view returns (uint256 amount) {
        if (coin == address(0)) return 0;
        amount = IERC20(quote).balanceOf(address(this));
        if (quote == wokb) amount += address(this).balance + feeRouter.creatorFees(address(this));
        else amount += feeRouter.creatorFeesQuote(address(this), quote);
    }

    /// @dev Pool fees first, then this contract's credit in FeeRouter. OKB is wrapped, so one path buys for every pair.
    function _collect(address coin_, address quote_) internal {
        // Reverts when there is nothing to collect. Whatever is not collected now stays for the next burn.
        try lpLocker.collectFeesForToken(coin_) returns (uint256) {} catch {}
        if (quote_ == wokb) {
            if (feeRouter.creatorFees(address(this)) > 0) feeRouter.claimCreatorFees();
            uint256 native = address(this).balance;
            if (native > 0) IWOKB(wokb).deposit{value: native}();
        } else if (feeRouter.creatorFeesQuote(address(this), quote_) > 0) {
            feeRouter.claimCreatorFeesQuote(quote_);
        }
    }

    /// @dev Square root price at which the buy stops: MAX_ABOVE_AVERAGE_BPS above the lowest coin price among the long
    ///      average and three slices of the last 3 minutes, so neither a pump nor a price that just fell can make this
    ///      contract overpay.
    function _priceLimit(bool zeroForOne) internal view returns (uint160) {
        (,, uint16 index, uint16 cardinality,,,) = IUniswapV3Pool(pool).slot0();
        (uint32 oldest,,, bool initialized) = IUniswapV3Pool(pool).observations((uint256(index) + 1) % cardinality);
        if (!initialized) (oldest,,,) = IUniswapV3Pool(pool).observations(0);
        uint32 age;
        unchecked {
            age = uint32(block.timestamp) - oldest;
        }
        if (age < SHORT_WINDOW) revert NoPriceHistory();

        uint32[] memory ago = new uint32[](5);
        ago[0] = age < LONG_WINDOW ? age : LONG_WINDOW;
        ago[1] = SHORT_WINDOW;
        ago[2] = 10;
        ago[3] = 1;
        (int56[] memory ticks,) = IUniswapV3Pool(pool).observe(ago);

        int24 best = _average(ticks[4] - ticks[0], ago[0]);
        for (uint256 i = 1; i < 4; ++i) {
            int24 slice = _average(ticks[i + 1] - ticks[i], ago[i] - ago[i + 1]);
            // A pair coin that is token0 buys the coin cheaper at a higher tick, and the other way round.
            if (zeroForOne ? slice > best : slice < best) best = slice;
        }

        uint256 average = LaunchMath.getSqrtRatioAtTick(best);
        // 1e9 * sqrt(1 + MAX_ABOVE_AVERAGE_BPS / 10,000), rounded down so the range is never wider.
        uint256 factor = Math.sqrt((10_000 + MAX_ABOVE_AVERAGE_BPS) * 1e14);
        uint256 limit = zeroForOne
            ? Math.mulDiv(average, 1e9, factor, Math.Rounding.Ceil)
            : Math.mulDiv(average, factor, 1e9);
        return uint160(limit);
    }

    /// @dev Average tick over `window` seconds, rounded toward negative infinity.
    function _average(int56 delta, uint32 window) internal pure returns (int24 tick) {
        int56 w = int56(uint56(window));
        tick = int24(delta / w);
        if (delta < 0 && delta % w != 0) tick--;
    }

    /// @notice Accepts OKB: claimed fees, or a gift that will buy and burn the coin too. On a coin that is not paired
    ///         with OKB, OKB sent here is never spent and cannot be recovered.
    /// @dev Anyone can call. Never reverts.
    receive() external payable {}
}
