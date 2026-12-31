// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {LaunchMath} from "../src/libraries/LaunchMath.sol";
import {ISwapRouter02, IUniswapV3Factory, IUniswapV3Pool} from "../src/interfaces/uniswap/IUniswapV3.sol";
import {MockWOKB, MockQuoteERC20} from "./helpers/OKPadMocks.sol";

contract AutoBuybackMockFactory {
    mapping(address => bool) public isLaunchToken;
    mapping(address => address) public feeRecipientOf;
    mapping(address => address) public quoteOf;

    function register(address token, address recipient, address quote) external {
        isLaunchToken[token] = true;
        feeRecipientOf[token] = recipient;
        quoteOf[token] = quote;
    }
}

contract AutoBuybackMockV3Pool is IUniswapV3Pool {
    address public immutable override token0;
    address public immutable override token1;
    uint24 public immutable override fee;

    uint160 public spotSqrtPriceX96;
    int24 public spotTick;
    int24 public twapTick;
    int24 public shortTwapTick;
    bool public useCustomShortTwap;
    bool public twapEnabled;
    uint32 public oldestObsTs;
    uint16 public observationCardinality = 1;
    uint16 public observationCardinalityNext = 1;

    constructor(address tokenA, address tokenB, uint24 fee_, int24 initialTick) {
        (token0, token1) = tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
        fee = fee_;
        spotTick = initialTick;
        twapTick = initialTick;
        spotSqrtPriceX96 = LaunchMath.getSqrtRatioAtTick(initialTick);
    }

    function setSpotTick(int24 tick_) external {
        spotTick = tick_;
        spotSqrtPriceX96 = LaunchMath.getSqrtRatioAtTick(tick_);
    }

    function setSpotSqrtPrice(uint160 sp) external {
        spotSqrtPriceX96 = sp;
    }

    function setTwap(int24 twapTick_, uint32 ageSeconds) external {
        twapEnabled = true;
        twapTick = twapTick_;
        useCustomShortTwap = false;
        observationCardinality = observationCardinalityNext > 1 ? observationCardinalityNext : 10;
        unchecked {
            oldestObsTs = uint32(block.timestamp) - ageSeconds;
        }
    }

    function setShortTwap(int24 shortTwapTick_) external {
        shortTwapTick = shortTwapTick_;
        useCustomShortTwap = true;
    }

    function disableTwap() external {
        twapEnabled = false;
    }

    function slot0()
        external
        view
        override
        returns (uint160, int24, uint16, uint16, uint16, uint8, bool)
    {
        return (spotSqrtPriceX96, spotTick, 0, observationCardinality, observationCardinalityNext, 0, true);
    }

    function observations(uint256) external view override returns (uint32, int56, uint160, bool) {
        if (!twapEnabled) return (0, 0, 0, false);
        return (oldestObsTs, 0, 0, true);
    }

    function observe(uint32[] calldata secondsAgos)
        external
        view
        override
        returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityCumulativeX128s)
    {
        require(twapEnabled, "OLD");
        tickCumulatives = new int56[](secondsAgos.length);
        secondsPerLiquidityCumulativeX128s = new uint160[](secondsAgos.length);
        for (uint256 i = 0; i < secondsAgos.length; i++) {
            // The custom tick applies to the last 3 minutes, the regular one to everything before that.
            int56 ago = int56(uint56(secondsAgos[i]));
            int56 recent = !useCustomShortTwap ? int56(0) : ago < 180 ? ago : int56(180);
            tickCumulatives[i] = -int56(shortTwapTick) * recent - int56(twapTick) * (ago - recent);
        }
    }

    function increaseObservationCardinalityNext(uint16 next) external override {
        if (next > observationCardinalityNext) {
            observationCardinalityNext = next;
        }
    }
}

contract AutoBuybackMockV3Factory is IUniswapV3Factory {
    mapping(bytes32 => address) public pools;

    function setPool(address a, address b, uint24 fee, address pool) external {
        (address t0, address t1) = a < b ? (a, b) : (b, a);
        pools[keccak256(abi.encodePacked(t0, t1, fee))] = pool;
    }

    function getPool(address a, address b, uint24 fee) external view override returns (address) {
        (address t0, address t1) = a < b ? (a, b) : (b, a);
        return pools[keccak256(abi.encodePacked(t0, t1, fee))];
    }

    function feeAmountTickSpacing(uint24 fee) external pure override returns (int24) {
        if (fee == 10_000) return 200;
        if (fee == 3_000) return 60;
        return 10;
    }
}

/// @notice Realistic mock SwapRouter02 that respects sqrtPriceLimitX96 partial fills,
///         1% (or pool-configured) fee, and spot price movement.
contract AutoBuybackMockSwapRouter is ISwapRouter02 {
    AutoBuybackMockV3Factory public immutable v3Factory;
    /// @notice Fraction of amountIn the pool can absorb before hitting sqrtPriceLimitX96 (10_000 = 100%).
    uint16 public fillBps = 10_000;
    /// @notice Optional extra slippage in bps applied to execution price (0 = executes at spot/limit midpoint).
    uint16 public extraSlippageBps = 0;

    constructor(AutoBuybackMockV3Factory v3Factory_) {
        v3Factory = v3Factory_;
    }

    function setFillBps(uint16 fillBps_) external {
        fillBps = fillBps_;
    }

    function setExtraSlippageBps(uint16 bps) external {
        extraSlippageBps = bps;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable override returns (uint256 amountOut) {
        address poolAddr = v3Factory.getPool(params.tokenIn, params.tokenOut, params.fee);
        require(poolAddr != address(0), "NO_POOL");
        AutoBuybackMockV3Pool pool = AutoBuybackMockV3Pool(poolAddr);

        bool zeroForOne = params.tokenIn < params.tokenOut;
        uint160 spot = pool.spotSqrtPriceX96();
        uint160 limit = params.sqrtPriceLimitX96;

        if (limit != 0) {
            if (zeroForOne) require(limit < spot, "SPL");
            else require(limit > spot, "SPL");
        }

        // Simulate partial fill when fillBps < 10_000 and a sqrtPriceLimitX96 is supplied.
        uint256 actualIn = (limit != 0 && fillBps < 10_000)
            ? (params.amountIn * uint256(fillBps)) / 10_000
            : params.amountIn;
        require(actualIn > 0, "ZERO_IN");

        // Execution price: if partial fill hit limit, use midpoint between spot and limit (strictly within limit);
        // otherwise use spot. Apply pool fee (params.fee / 1e6) and optional extraSlippageBps.
        uint160 execSqrtPrice = (limit != 0 && fillBps < 10_000)
            ? uint160((uint256(spot) + uint256(limit)) / 2)
            : spot;

        uint256 inAfterFee = Math.mulDiv(actualIn, 1_000_000 - uint256(params.fee), 1_000_000);
        amountOut = _quote(inAfterFee, execSqrtPrice, zeroForOne);
        if (extraSlippageBps > 0) {
            amountOut = (amountOut * (10_000 - uint256(extraSlippageBps))) / 10_000;
        }
        require(amountOut >= params.amountOutMinimum, "SLIP");

        IERC20(params.tokenIn).transferFrom(msg.sender, address(this), actualIn);
        IERC20(params.tokenOut).transfer(params.recipient, amountOut);

        if (limit != 0 && fillBps < 10_000) {
            pool.setSpotSqrtPrice(limit);
        }
    }

    function exactInput(ExactInputParams calldata) external payable override returns (uint256) {
        revert("UNUSED");
    }

    function _quote(uint256 amountIn, uint160 sp160, bool zeroForOne) internal pure returns (uint256) {
        uint256 sp = uint256(sp160);
        if (zeroForOne) {
            if (sp <= type(uint128).max) return Math.mulDiv(amountIn, sp * sp, 1 << 192);
            return Math.mulDiv(amountIn, Math.mulDiv(sp, sp, 1 << 64), 1 << 128);
        } else {
            if (sp <= type(uint128).max) return Math.mulDiv(amountIn, 1 << 192, sp * sp);
            return Math.mulDiv(amountIn, 1 << 128, Math.mulDiv(sp, sp, 1 << 64));
        }
    }
}

contract NonPayableCaller {
    function poke(FeeRouter router) external returns (uint256, uint256, uint256) {
        return router.pokeBuyback();
    }
}

contract AutoBuybackTest is Test {
    FeeRouter internal router;
    AutoBuybackMockFactory internal factory;
    AutoBuybackMockV3Factory internal v3Factory;
    AutoBuybackMockSwapRouter internal swapRouter;
    MockWOKB internal wokb;
    LaunchpadToken internal mainToken;
    AutoBuybackMockV3Pool internal mainPool;
    MockQuoteERC20 internal usdc;
    AutoBuybackMockV3Pool internal usdcPool;

    address internal owner = address(this);
    address internal treasury = address(0xFEE1);
    address internal locker = address(0x10CC);
    address internal creator = address(0xC0FFEE);
    address internal keeper = address(0xBEEF);
    address internal attacker = address(0xBAD);

    function setUp() public {
        vm.warp(1_700_000_000);
        wokb = new MockWOKB();
        factory = new AutoBuybackMockFactory();
        v3Factory = new AutoBuybackMockV3Factory();
        swapRouter = new AutoBuybackMockSwapRouter(v3Factory);

        router = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        router.setWiring(address(factory), locker);

        mainToken = new LaunchpadToken("OKPad Main", "OKPAD", address(swapRouter));
        factory.register(address(mainToken), creator, address(wokb));

        // 1 OKB = 1000 mainToken (tick depends on token ordering)
        int24 initialTick = address(wokb) < address(mainToken) ? int24(69080) : int24(-69080);
        mainPool = new AutoBuybackMockV3Pool(address(wokb), address(mainToken), 10_000, initialTick);
        v3Factory.setPool(address(wokb), address(mainToken), 10_000, address(mainPool));

        // Setup USDC quote pool (6 decimals; 1 OKB = 50 USDC => 1 USDC = 0.02 OKB)
        usdc = new MockQuoteERC20("USD Coin", "USDC", 6);
        // If usdc < wokb: price = wokb/usdc = 0.02e18 / 1e6 = 2e10 -> tick ~ 237190
        // If wokb < usdc: price = usdc/wokb = 50e6 / 1e18 = 5e-11 -> tick ~ -237190
        int24 usdcTick = address(usdc) < address(wokb) ? int24(237190) : int24(-237190);
        usdcPool = new AutoBuybackMockV3Pool(address(usdc), address(wokb), 500, usdcTick);
        v3Factory.setPool(address(usdc), address(wokb), 500, address(usdcPool));

        // Fund swapRouter with WOKB liquidity for quote conversions
        vm.deal(address(this), 10_000 ether);
        wokb.deposit{value: 5_000 ether}();
        wokb.transfer(address(swapRouter), 5_000 ether);
    }

    function _routeOkb(uint256 fee) internal {
        vm.deal(locker, fee);
        vm.prank(locker);
        router.routeFee{value: fee}(address(mainToken), creator);
    }

    function _lockMainWithTwap(uint32 twapAge) internal {
        router.setAndLockMainToken(address(mainToken));
        int24 tick = address(wokb) < address(mainToken) ? int24(69080) : int24(-69080);
        mainPool.setTwap(tick, twapAge);
    }

    // -------------------------------------------------------------------------
    // 1. Core pokeBuyback lifecycle, dEaD burn, caller reward, cooldown
    // -------------------------------------------------------------------------

    function test_PokeBuyback_RevertsBeforeLockAndBelowThresholdAndWithoutTwap() public {
        _routeOkb(1 ether); // pending = 0.2 OKB

        // Not locked yet
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.MainTokenNotLocked.selector);
        router.pokeBuyback();

        // Lock mainToken (also expands oracle cardinality to DEFAULT_ORACLE_CARDINALITY)
        router.setAndLockMainToken(address(mainToken));
        assertEq(mainPool.observationCardinalityNext(), router.DEFAULT_ORACLE_CARDINALITY());

        // No TWAP yet -> reverts TwapUnavailable
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.TwapUnavailable.selector);
        router.pokeBuyback();

        // TWAP age < minTwapWindow (5 min) -> reverts TwapUnavailable
        int24 tick = address(wokb) < address(mainToken) ? int24(69080) : int24(-69080);
        mainPool.setTwap(tick, 299);
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.TwapUnavailable.selector);
        router.pokeBuyback();

        // Warm-up (exactly 5 min = 300s) -> succeeds!
        mainPool.setTwap(tick, 300);
        uint256 supplyBefore = mainToken.totalSupply();
        uint256 keeperBalBefore = keeper.balance;

        vm.prank(keeper);
        (uint256 okbSpent, uint256 burned, uint256 reward) = router.pokeBuyback();

        assertEq(okbSpent, 0.04995 ether); // 0.05 OKB clip minus 0.00005 OKB maxReward reserve
        assertEq(reward, 0.00005 ether); // default 0.00005 OKB flat reward (< 0.5% cap of 0.04995 OKB)
        assertEq(keeper.balance, keeperBalBefore + reward);
        assertGt(burned, 0);
        assertEq(mainToken.totalSupply(), supplyBefore); // totalSupply unchanged
        assertEq(mainToken.balanceOf(router.BURN_ADDRESS()), burned);
        assertEq(router.totalMainTokenBurned(), burned);
        assertEq(router.totalOkbSpentOnBuybacks(), okbSpent);
        assertEq(router.totalBuybackCallerRewardsPaid(), reward);
    }

    function test_PokeBuyback_CooldownAndThresholdEnforcement() public {
        _lockMainWithTwap(1800);

        // Below threshold (0.04 OKB pending)
        _routeOkb(0.2 ether); // 20% = 0.04 OKB
        assertEq(router.nextBuybackAmount(), 0);
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.BelowBuybackThreshold.selector);
        router.pokeBuyback();

        // Push pending to 0.12 OKB
        _routeOkb(0.4 ether); // +0.08 -> 0.12 OKB
        (bool ready, uint256 clip,) = router.canPokeBuyback();
        assertTrue(ready);
        assertEq(clip, 0.05 ether);

        vm.prank(keeper);
        router.pokeBuyback();

        // Immediate second call -> CooldownNotElapsed
        (bool readyAfter,, uint256 nextEligible) = router.canPokeBuyback();
        assertFalse(readyAfter);
        assertEq(nextEligible, block.timestamp + 15 minutes);

        vm.prank(keeper);
        vm.expectRevert(FeeRouter.CooldownNotElapsed.selector);
        router.pokeBuyback();

        // 14m59s later -> still CooldownNotElapsed
        vm.warp(block.timestamp + 15 minutes - 1);
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.CooldownNotElapsed.selector);
        router.pokeBuyback();

        // 15m00s later -> succeeds
        vm.warp(block.timestamp + 1);
        vm.prank(keeper);
        router.pokeBuyback();
    }

    function test_RouteFee_DoesNotTriggerBuybackInline() public {
        _lockMainWithTwap(1800);
        _routeOkb(5 ether); // 20% = 1 ether pending
        assertEq(router.pendingBuybackOKB(), 1 ether);
        assertEq(router.totalOkbSpentOnBuybacks(), 0);
        assertEq(router.lastBuybackTime(), 0);
    }

    function test_NonPayableCallerStillExecutesAndRollsRewardBack() public {
        _lockMainWithTwap(1800);
        _routeOkb(1 ether); // 0.2 OKB pending

        NonPayableCaller callerContract = new NonPayableCaller();
        (uint256 okbSpent, uint256 burned, uint256 reward) = callerContract.poke(router);
        assertGt(okbSpent, 0);
        assertGt(burned, 0);
        assertEq(reward, 0);
        assertEq(router.totalBuybackCallerRewardsPaid(), 0);
        // Exact conservation: pending + spent == 0.2 ether
        assertEq(router.pendingBuybackOKB() + router.totalOkbSpentOnBuybacks(), 0.2 ether);
    }

    // -------------------------------------------------------------------------
    // 2. Pacing schedule (5-day window, 15-min cooldown, min/max bounds)
    // -------------------------------------------------------------------------

    function test_PacingScheduleAcrossReserveSizes() public {
        _lockMainWithTwap(1800);

        // 0.05 OKB -> 0.05 OKB
        _routeOkb(0.25 ether);
        assertEq(router.nextBuybackAmount(), 0.05 ether);

        // 100 OKB pending -> 100 / 480 = 0.208333... OKB
        _routeOkb(499.75 ether); // +99.95 -> 100 OKB
        assertEq(router.pendingBuybackOKB(), 100 ether);
        assertEq(router.nextBuybackAmount(), uint256(100 ether) / 480);

        // 20,000 OKB pending -> capped at maxBuybackOkb (25 OKB)
        _routeOkb(99_500 ether); // +19,900 -> 20,000 OKB
        assertEq(router.nextBuybackAmount(), 25 ether);
    }

    // -------------------------------------------------------------------------
    // 3. Partial fills up to sqrtPriceLimitX96 + sandwich attack resistance
    // -------------------------------------------------------------------------

    function test_PartialFillCarriesUnspentReserveAndScalesReward() public {
        _lockMainWithTwap(1800);
        _routeOkb(500 ether); // 100 OKB pending -> clip = 100/480 = 0.208333... OKB

        // Pool only has depth for 35% of the clip before hitting the 3% sqrtPriceLimitX96
        swapRouter.setFillBps(3500);

        uint256 pendingBefore = router.pendingBuybackOKB();
        uint256 targetClip = router.nextBuybackAmount();
        uint256 balBefore = address(router).balance;

        vm.prank(keeper);
        (uint256 okbSpent, uint256 burned, uint256 reward) = router.pokeBuyback();

        assertLt(okbSpent, targetClip / 2);
        assertGt(okbSpent, 0);
        assertGt(burned, 0);
        // Unspent returned to pendingBuybackOKB, exact wei conservation
        assertEq(router.pendingBuybackOKB(), pendingBefore - okbSpent - reward);
        assertEq(address(router).balance, balBefore - okbSpent - reward);
        // Reward capped at 1% of actual spent
        assertLe(reward, (okbSpent * router.buybackCallerRewardMaxBps()) / 10_000);
        assertLe(reward, router.buybackCallerReward());
    }

    function test_SandwichAttack_FrontrunBeyond3PctRevertsWithoutSpendingOrBurningCooldown() public {
        _lockMainWithTwap(1800);
        _routeOkb(5 ether); // 1 OKB pending

        int24 baseTick = address(wokb) < address(mainToken) ? int24(69080) : int24(-69080);
        // Attacker front-runs price 3.5% worse than TWAP (~350 ticks in the buy direction)
        int24 manipulatedTick = address(wokb) < address(mainToken) ? baseTick - 350 : baseTick + 350;
        mainPool.setSpotTick(manipulatedTick);

        (bool ready,,) = router.canPokeBuyback();
        assertFalse(ready);

        vm.prank(attacker);
        vm.expectRevert(FeeRouter.PriceOutOfRange.selector);
        router.pokeBuyback();

        assertEq(router.pendingBuybackOKB(), 1 ether);
        assertEq(router.lastBuybackTime(), 0); // cooldown not burned

        // Once spot reverts inside 3% (e.g. 1% off TWAP), buyback immediately succeeds
        int24 normalTick = address(wokb) < address(mainToken) ? baseTick - 100 : baseTick + 100;
        mainPool.setSpotTick(normalTick);
        vm.prank(keeper);
        (uint256 spent, uint256 burned,) = router.pokeBuyback();
        assertGt(spent, 0);
        assertGt(burned, 0);
    }

    function test_SandwichAttack_BadFillBelowTwapMinOutReverts() public {
        _lockMainWithTwap(1800);
        _routeOkb(5 ether);

        // Even if router pretends spot is fine but delivers 4% extra slippage beyond 1% fee -> reverts Slippage
        swapRouter.setExtraSlippageBps(400);
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.Slippage.selector);
        router.pokeBuyback();
    }

    // -------------------------------------------------------------------------
    // 4. Both token orderings (wokb < mainToken AND mainToken < wokb)
    // -------------------------------------------------------------------------

    function test_OppositeTokenOrderingWorksIdentically() public {
        // Deploy tokens until we get one with opposite address ordering relative to wokb
        bool wantLess = !(address(wokb) < address(mainToken));
        LaunchpadToken alt;
        for (uint256 i = 0; i < 64; i++) {
            alt = new LaunchpadToken("Alt", "ALT", address(swapRouter));
            if ((address(wokb) < address(alt)) == wantLess) break;
        }
        require((address(wokb) < address(alt)) == wantLess, "ordering not found");

        FeeRouter r2 = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        r2.setWiring(address(factory), locker);
        factory.register(address(alt), creator, address(wokb));

        int24 tick = address(wokb) < address(alt) ? int24(69080) : int24(-69080);
        AutoBuybackMockV3Pool pool2 = new AutoBuybackMockV3Pool(address(wokb), address(alt), 10_000, tick);
        v3Factory.setPool(address(wokb), address(alt), 10_000, address(pool2));
        r2.setAndLockMainToken(address(alt));
        pool2.setTwap(tick, 1800);

        vm.deal(locker, 5 ether);
        vm.prank(locker);
        r2.routeFee{value: 5 ether}(address(alt), creator);

        // Front-run beyond 3% -> PriceOutOfRange
        pool2.setSpotTick(address(wokb) < address(alt) ? tick - 350 : tick + 350);
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.PriceOutOfRange.selector);
        r2.pokeBuyback();

        // Restore spot -> partial fill succeeds and burns to dEaD
        pool2.setSpotTick(tick);
        swapRouter.setFillBps(5000);
        vm.prank(keeper);
        (uint256 spent, uint256 burned,) = r2.pokeBuyback();
        assertGt(spent, 0);
        assertGt(burned, 0);
        assertEq(alt.balanceOf(r2.BURN_ADDRESS()), burned);
    }

    // -------------------------------------------------------------------------
    // 5. Permissionless ERC-20 quote conversion (convertQuoteToBuyback)
    // -------------------------------------------------------------------------

    function test_ConvertQuoteToBuyback_PermissionlessWithTwapAndPartialFill() public {
        _lockMainWithTwap(1800);
        int24 usdcTick = address(usdc) < address(wokb) ? int24(237190) : int24(-237190);
        usdcPool.setTwap(usdcTick, 1800);

        // Register a USDC-quoted token and route 500 USDC -> 100 USDC pendingBuybackQuote
        LaunchpadToken usdcTok = new LaunchpadToken("USDC Meme", "UMEME", address(this));
        factory.register(address(usdcTok), creator, address(usdc));
        usdc.mint(locker, 500e6);
        vm.startPrank(locker);
        usdc.approve(address(router), 500e6);
        router.routeFeeToken(address(usdcTok), creator, address(usdc), 500e6);
        vm.stopPrank();
        assertEq(router.pendingBuybackQuote(address(usdc)), 100e6);

        // Before route configured -> reverts QuoteRouteNotConfigured
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.QuoteRouteNotConfigured.selector);
        router.convertQuoteToBuyback(address(usdc));

        // Owner configures direct 500-bps USDC/WOKB route (min 10 USDC, max 1000 USDC)
        router.setQuoteConversionRoute(address(usdc), 500, address(0), 0, 50, 10e6, 1000e6);
        assertEq(usdcPool.observationCardinalityNext(), router.DEFAULT_ORACLE_CARDINALITY());

        // Partial fill (50%) converts 5 USDC -> ~0.1 OKB into pendingBuybackOKB
        swapRouter.setFillBps(5000);
        uint256 keeperBalBefore = keeper.balance;
        vm.prank(keeper);
        (uint256 quoteSpent, uint256 okbAdded, uint256 reward) = router.convertQuoteToBuyback(address(usdc));

        assertEq(quoteSpent, 5e6); // 50% of minQuoteAmount 10e6
        assertGt(okbAdded, 0);
        assertEq(router.pendingBuybackQuote(address(usdc)), 95e6);
        assertEq(router.pendingBuybackOKB(), okbAdded);
        assertEq(router.totalQuoteOkbConverted(), okbAdded + reward);
        assertEq(keeper.balance, keeperBalBefore + reward);

        // Cooldown applies to quote conversion too
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.CooldownNotElapsed.selector);
        router.convertQuoteToBuyback(address(usdc));

        // Owner can disable route with poolFee == 0
        router.setQuoteConversionRoute(address(usdc), 0, address(0), 0, 0, 0, 0);
        vm.warp(block.timestamp + 15 minutes);
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.QuoteRouteNotConfigured.selector);
        router.convertQuoteToBuyback(address(usdc));
    }

    // -------------------------------------------------------------------------
    // 6. Owner setters: access control and hard safety bounds
    // -------------------------------------------------------------------------

    function test_OwnerSettersEnforceAccessControlAndHardBounds() public {
        // Non-owner rejected
        vm.startPrank(attacker);
        vm.expectRevert();
        router.setBuybackSchedule(10 minutes, 3 days, 0.1 ether, 10 ether);
        vm.expectRevert();
        router.setBuybackCallerReward(0.001 ether, 100);
        vm.expectRevert();
        router.setBuybackPriceGuard(30 minutes, 5 minutes, 400);
        vm.expectRevert();
        router.setQuoteConversionRoute(address(usdc), 500, address(0), 0, 50, 10e6, 100e6);
        vm.stopPrank();

        // Out-of-bounds schedule rejected
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackSchedule(30 seconds, 5 days, 0.05 ether, 25 ether); // cooldown < 1m
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackSchedule(2 days, 5 days, 0.05 ether, 25 ether); // cooldown > 1d
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackSchedule(15 minutes, 30 minutes, 0.05 ether, 25 ether); // pacing < 1h
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackSchedule(15 minutes, 31 days, 0.05 ether, 25 ether); // pacing > 30d
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackSchedule(15 minutes, 5 days, 0.0001 ether, 25 ether); // min < floor
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackSchedule(15 minutes, 5 days, 0.05 ether, 501 ether); // max > ceiling
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackSchedule(15 minutes, 5 days, 10 ether, 5 ether); // min > max

        // Out-of-bounds caller reward rejected
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackCallerReward(0.02 ether, 100); // > 0.01 OKB
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackCallerReward(0.001 ether, 201); // > 2%

        // Out-of-bounds price guard rejected
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackPriceGuard(30 minutes, 4 minutes, 300); // minTwap < 5m
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackPriceGuard(3 hours, 5 minutes, 300); // twap > 2h
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackPriceGuard(10 minutes, 15 minutes, 300); // minTwap > twap
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackPriceGuard(30 minutes, 5 minutes, 99); // dev < 1%
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackPriceGuard(30 minutes, 5 minutes, 1001); // dev > 10%

        // Valid updates succeed
        router.setBuybackSchedule(10 minutes, 3 days, 0.1 ether, 10 ether);
        assertEq(router.buybackCooldown(), 10 minutes);
        assertEq(router.buybackPacingWindow(), 3 days);
        assertEq(router.minBuybackOkb(), 0.1 ether);
        assertEq(router.maxBuybackOkb(), 10 ether);

        router.setBuybackCallerReward(0.001 ether, 150);
        assertEq(router.buybackCallerReward(), 0.001 ether);
        assertEq(router.buybackCallerRewardMaxBps(), 150);

        router.setBuybackPriceGuard(45 minutes, 10 minutes, 400);
        assertEq(router.buybackTwapWindow(), 45 minutes);
        assertEq(router.buybackMinTwapWindow(), 10 minutes);
        assertEq(router.buybackMaxDeviationBps(), 400);
    }

    function test_GrowMainPoolOracleIsPermissionless() public {
        _lockMainWithTwap(1800);
        vm.prank(keeper);
        assertEq(mainPool.observationCardinalityNext(), 600);
        router.growMainPoolOracle(router.TARGET_ORACLE_CARDINALITY());
        assertEq(mainPool.observationCardinalityNext(), 2000);
    }

    // -------------------------------------------------------------------------
    // 7. Fuzz tests
    // -------------------------------------------------------------------------

    function testFuzz_PacingClipAlwaysWithinBoundsAndReserve(
        uint96 pendingRaw,
        uint32 cooldownRaw,
        uint32 pacingRaw,
        uint96 minRaw,
        uint96 maxRaw
    ) public {
        uint32 cooldown = uint32(bound(cooldownRaw, router.MIN_COOLDOWN_BOUND(), router.MAX_COOLDOWN_BOUND()));
        uint32 pacing = uint32(
            bound(
                pacingRaw,
                uint256(cooldown) * 10 > router.MIN_PACING_WINDOW_BOUND() ? uint256(cooldown) * 10 : router.MIN_PACING_WINDOW_BOUND(),
                router.MAX_PACING_WINDOW_BOUND()
            )
        );
        uint256 minOkb = bound(minRaw, router.MIN_BUYBACK_OKB_FLOOR(), router.MAX_BUYBACK_OKB_CEILING());
        uint256 maxOkb = bound(maxRaw, minOkb, router.MAX_BUYBACK_OKB_CEILING());

        router.setBuybackSchedule(cooldown, pacing, minOkb, maxOkb);

        uint256 fee = bound(uint256(pendingRaw), 5, 50_000 ether);
        _routeOkb(fee);
        uint256 pending = router.pendingBuybackOKB();
        uint256 clip = router.nextBuybackAmount();

        if (pending < minOkb) {
            assertEq(clip, 0);
        } else {
            assertGe(clip, minOkb);
            assertLe(clip, maxOkb);
            assertLe(clip, pending);
        }
    }

    function testFuzz_PartialFillConservesEveryWei(uint96 feeRaw, uint16 fillBpsRaw) public {
        _lockMainWithTwap(1800);
        uint256 fee = bound(uint256(feeRaw), 0.25 ether, 500 ether); // pending >= 0.05 ether
        uint16 fillBps = uint16(bound(fillBpsRaw, 2600, 10_000)); // 26%..100% (>= minFill)

        _routeOkb(fee);
        swapRouter.setFillBps(fillBps);

        uint256 pendingBefore = router.pendingBuybackOKB();
        uint256 ethBefore = address(router).balance;

        vm.prank(keeper);
        (uint256 spent, uint256 burned, uint256 reward) = router.pokeBuyback();

        assertGt(spent, 0);
        assertGt(burned, 0);
        assertLe(reward, router.buybackCallerReward());
        assertLe(reward, (spent * router.buybackCallerRewardMaxBps()) / 10_000);
        assertEq(router.pendingBuybackOKB() + spent + reward, pendingBefore);
        assertEq(address(router).balance + spent + reward, ethBefore);
        assertEq(
            router.totalFeesCollected(),
            router.totalCreatorFeesAccrued() + router.totalTreasuryFeesAccrued() + router.pendingBuybackOKB()
                + router.totalOkbSpentOnBuybacks() + router.totalBuybackCallerRewardsPaid()
        );
    }

    // -------------------------------------------------------------------------
    // 8. Adversarial review fix regressions (HIGH-1..3, MEDIUM-1..2, LOW-1)
    // -------------------------------------------------------------------------

    function test_LOW1_DefaultCallerRewardAndCap() public view {
        assertEq(router.buybackCallerReward(), 0.00005 ether);
        assertEq(router.buybackCallerRewardMaxBps(), 50);
    }

    function test_HIGH1_DefaultOracleCardinality600AndTarget2000() public {
        assertEq(router.DEFAULT_ORACLE_CARDINALITY(), 600);
        assertEq(router.TARGET_ORACLE_CARDINALITY(), 2000);
        router.setAndLockMainToken(address(mainToken));
        assertEq(mainPool.observationCardinalityNext(), 600);
    }

    function test_HIGH2_DustFillDoesNotBurnCooldownInPokeAndConvert() public {
        _lockMainWithTwap(1800);
        _routeOkb(5 ether); // pending = 1 OKB, clip = 0.05 OKB, minFill = 0.025 OKB

        // 1% fill (100 bps) of 0.05 OKB = 0.0005 OKB < 0.025 OKB -> must revert and preserve cooldown
        swapRouter.setFillBps(100);
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.PartialFillTooSmall.selector);
        router.pokeBuyback();
        assertEq(router.lastBuybackTime(), 0, "cooldown must not be consumed on dust fill");

        // Restore full fill -> immediately succeeds without waiting 15 minutes
        swapRouter.setFillBps(10_000);
        vm.prank(keeper);
        (uint256 spent,,) = router.pokeBuyback();
        assertGt(spent, 0);
        assertEq(router.lastBuybackTime(), uint64(block.timestamp));

        // Same dust-fill protection for convertQuoteToBuyback
        usdcPool.setTwap(usdcPool.twapTick(), 1800);
        router.setQuoteConversionRoute(address(usdc), 500, address(0), 0, 50, 10e6, 1000e6);
        LaunchpadToken usdcTok = new LaunchpadToken("USDC Meme", "UM", address(this));
        factory.register(address(usdcTok), creator, address(usdc));
        usdc.mint(locker, 100e6);
        vm.startPrank(locker);
        usdc.approve(address(router), 100e6);
        router.routeFeeToken(address(usdcTok), creator, address(usdc), 100e6);
        vm.stopPrank();
        swapRouter.setFillBps(100); // 1% fill = 0.1 USDC < 5 USDC
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.PartialFillTooSmall.selector);
        router.convertQuoteToBuyback(address(usdc));
        (,,,, uint64 lastConv,,) = router.quoteConversionRoutes(address(usdc));
        assertEq(lastConv, 0, "quote cooldown must not be consumed on dust fill");
    }

    function test_HIGH3_TwoHopQuoteConversionAndPerRouteDeviation() public {
        _lockMainWithTwap(1800);
        usdcPool.setTwap(usdcPool.twapTick(), 1800);
        // Configure direct USDC -> WOKB(500) with 50 bps deviation
        router.setQuoteConversionRoute(address(usdc), 500, address(0), 0, 50, 5e6, 2500e6);

        // Deploy a mock xStock (18 dec) with xStock/USDC(500) pool (1 xStock = 100 USDC)
        MockQuoteERC20 xStock = new MockQuoteERC20("Wrapped TSLA", "wTSLAx", 18);
        xStock.mint(address(swapRouter), 1_000_000 ether);
        usdc.mint(address(swapRouter), 10_000_000e6);
        LaunchpadToken xTok = new LaunchpadToken("XStock Meme", "XM", address(this));
        factory.register(address(xTok), creator, address(xStock));

        // 1e18 xStock = 100e6 USDC => ratio = 1e8 / 1e18 = 1e-10 (tick ~ -230258 if xStock < usdc)
        int24 xTick = address(xStock) < address(usdc) ? int24(-230258) : int24(230258);
        AutoBuybackMockV3Pool xPool = new AutoBuybackMockV3Pool(address(xStock), address(usdc), 500, xTick);
        xPool.setTwap(xTick, 1800);
        v3Factory.setPool(address(xStock), address(usdc), 500, address(xPool));

        // Configure 2-hop route: wTSLAx -> USDC(500) -> WOKB(500), 150 bps hop1 (hop2 tightens to USDC's 50 bps)
        router.setQuoteConversionRoute(address(xStock), 500, address(usdc), 500, 150, 0.1 ether, 10 ether);

        // Route 10 wTSLAx fee -> 2 wTSLAx pending buyback
        xStock.mint(locker, 10 ether);
        vm.startPrank(locker);
        xStock.approve(address(router), 10 ether);
        router.routeFeeToken(address(xTok), creator, address(xStock), 10 ether);
        vm.stopPrank();
        assertEq(router.pendingBuybackQuote(address(xStock)), 2 ether);

        // Displace hop 2 (USDC/WOKB) by 0.8% (> 50 bps USDC route limit, even though < 150 bps xStock limit)
        bool usdcZfo = address(usdc) < address(wokb);
        int24 usdcOrigTick = usdcPool.twapTick();
        usdcPool.setSpotTick(usdcZfo ? usdcOrigTick - 80 : usdcOrigTick + 80);
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.PriceOutOfRange.selector);
        router.convertQuoteToBuyback(address(xStock));

        // Restore hop 2 spot -> 2-hop conversion succeeds cleanly with 0 stranded USDC
        usdcPool.setSpotTick(usdcOrigTick);
        uint256 usdcBefore = usdc.balanceOf(address(router));
        uint256 okbBefore = router.pendingBuybackOKB();

        vm.prank(keeper);
        (uint256 quoteSpent, uint256 okbAdded, uint256 reward) = router.convertQuoteToBuyback(address(xStock));
        assertEq(quoteSpent, 0.1 ether);
        assertGt(okbAdded, 0);
        assertLe(reward, router.buybackCallerReward());
        assertEq(usdc.balanceOf(address(router)), usdcBefore, "no stranded intermediate USDC");
        assertEq(router.pendingBuybackOKB(), okbBefore + okbAdded);
    }

    function test_MEDIUM1_PostDumpStaleTwapSandwichBlockedByShortTwap() public {
        _lockMainWithTwap(1800);
        _routeOkb(5 ether);

        bool zeroForOne = address(wokb) < address(mainToken);
        int24 longTick = mainPool.twapTick();

        // Simulate a 10% dump (~953 ticks) in mainToken:
        // zeroForOne (wokb < mainToken): cheaper mainToken = HIGHER tick (+953)
        // !zeroForOne (wokb > mainToken): cheaper mainToken = LOWER tick (-953)
        int24 dumpedTick = zeroForOne ? longTick + 953 : longTick - 953;
        mainPool.setShortTwap(dumpedTick);

        // Attacker front-runs from dumped price (+953) back up to stale 30m TWAP (0% off 30m TWAP,
        // which is +10% worse than the 3m short TWAP!). Must revert PriceOutOfRange!
        mainPool.setSpotTick(longTick);
        (bool ready,,) = router.canPokeBuyback();
        assertFalse(ready, "canPokeBuyback must reject post-dump sandwich back to stale 30m TWAP");

        vm.prank(attacker);
        vm.expectRevert(FeeRouter.PriceOutOfRange.selector);
        router.pokeBuyback();

        // When spot is at the genuine dumped price (within 3% of short TWAP), buyback executes!
        mainPool.setSpotTick(dumpedTick);
        (ready,,) = router.canPokeBuyback();
        assertTrue(ready);
        vm.prank(keeper);
        (uint256 spent, uint256 burned,) = router.pokeBuyback();
        assertGt(spent, 0);
        assertGt(burned, 0);
    }

    function test_MEDIUM2_LinearEpochBudgetSpendsReserveOverFiveDays() public {
        _lockMainWithTwap(1800);
        // Route 2,400 OKB fee -> 480 OKB pending buyback.
        // Linear 5-day budget = 480 OKB / 480 intervals = 1.0 OKB per 15-min interval.
        _routeOkb(2_400 ether);
        assertEq(router.nextBuybackAmount(), 1 ether);

        // Run 480 intervals across 5 days: every single clip is 1.0 OKB (not exponentially decaying!)
        uint256 ts = block.timestamp;
        for (uint256 i = 0; i < 480; i++) {
            uint256 expectedClip = router.nextBuybackAmount();
            assertEq(expectedClip, 1 ether, "linear clip must stay constant across epoch");
            vm.prank(keeper);
            router.pokeBuyback();
            ts += 15 minutes;
            vm.warp(ts);
        }

        // After 5 days (480 pokes), 100% of the 480 OKB reserve has been spent!
        assertEq(router.pendingBuybackOKB(), 0, "entire reserve spent linearly over 5 days");
        assertEq(router.buybackEpochBudget(), 480 ether);
    }

    // -------------------------------------------------------------------------
    // 9. CRITICAL-1B regressions: immutable route pools, intermediate pinning,
    //    pause/resume without repoint, and 48h timelock for new quotes
    // -------------------------------------------------------------------------

    function test_CRITICAL1B_FakeIntermediateAndWrongSecondFeeRejected() public {
        _lockMainWithTwap(1800);
        // Configure canonical USDC -> WOKB(500)
        router.setQuoteConversionRoute(address(usdc), 500, address(0), 0, 50, 5e6, 2500e6);

        // Attacker deploys fake intermediate ERC-20 + fake pools (usdc/fake and fake/wokb)
        MockQuoteERC20 fake = new MockQuoteERC20("Fake", "FAKE", 6);
        MockQuoteERC20 xStock = new MockQuoteERC20("Stock", "STK", 18);
        AutoBuybackMockV3Pool fakePool1 = new AutoBuybackMockV3Pool(address(xStock), address(fake), 500, 0);
        AutoBuybackMockV3Pool fakePool2 = new AutoBuybackMockV3Pool(address(fake), address(wokb), 500, 0);
        v3Factory.setPool(address(xStock), address(fake), 500, address(fakePool1));
        v3Factory.setPool(address(fake), address(wokb), 500, address(fakePool2));

        // 1. Fake (unconfigured) intermediate reverts InvalidIntermediate even before lock
        vm.expectRevert(FeeRouter.InvalidIntermediate.selector);
        router.setQuoteConversionRoute(address(xStock), 500, address(fake), 500, 150, 1 ether, 10 ether);

        // 2. Real intermediate (USDC, configured at fee 500) with wrong secondPoolFee (10000) reverts InvalidIntermediate
        AutoBuybackMockV3Pool xUsdcPool = new AutoBuybackMockV3Pool(address(xStock), address(usdc), 500, 0);
        AutoBuybackMockV3Pool riggedUsdcPool = new AutoBuybackMockV3Pool(address(usdc), address(wokb), 10_000, 0);
        v3Factory.setPool(address(xStock), address(usdc), 500, address(xUsdcPool));
        v3Factory.setPool(address(usdc), address(wokb), 10_000, address(riggedUsdcPool));

        vm.expectRevert(FeeRouter.InvalidIntermediate.selector);
        router.setQuoteConversionRoute(address(xStock), 500, address(usdc), 10_000, 150, 1 ether, 10 ether);

        // 3. Matching intermediate (USDC) + its configured poolFee (500) succeeds
        router.setQuoteConversionRoute(address(xStock), 500, address(usdc), 500, 150, 1 ether, 10 ether);
    }

    function test_CRITICAL1B_FakeFeeTierAndDisableThenRepointBlockedAfterLock() public {
        _lockMainWithTwap(1800);
        usdcPool.setTwap(usdcPool.twapTick(), 1800);

        // Deploy-time config + one-shot lock
        router.setQuoteConversionRoute(address(usdc), 500, address(0), 0, 50, 10e6, 1000e6);
        router.lockQuoteConversionRoutes();
        assertTrue(router.quoteRoutesLocked());

        // Lock is one-shot
        vm.expectRevert(FeeRouter.QuoteRoutesAlreadyLocked.selector);
        router.lockQuoteConversionRoutes();

        // Attacker initializes unused 10000-bps fee tier for USDC/WOKB
        AutoBuybackMockV3Pool fakeFeePool = new AutoBuybackMockV3Pool(address(usdc), address(wokb), 10_000, 0);
        fakeFeePool.setTwap(0, 1800);
        v3Factory.setPool(address(usdc), address(wokb), 10_000, address(fakeFeePool));

        // 1. Direct repoint to fake fee tier (10000) reverts QuoteRouteLocked
        vm.expectRevert(FeeRouter.QuoteRouteLocked.selector);
        router.setQuoteConversionRoute(address(usdc), 10_000, address(0), 0, 50, 10e6, 1000e6);

        // 2. Disable-then-repoint attack: passing poolFee == 0 pauses WITHOUT clearing pools
        router.setQuoteConversionRoute(address(usdc), 0, address(0), 0, 0, 0, 0);
        assertTrue(router.quoteRoutePaused(address(usdc)));
        (, uint24 pinnedFee,,,,,) = router.quoteConversionRoutes(address(usdc));
        assertEq(pinnedFee, 500, "poolFee must remain pinned when paused");

        // Conversions revert QuoteRoutePaused while paused
        vm.prank(keeper);
        vm.expectRevert(FeeRouter.QuoteRoutePaused.selector);
        router.convertQuoteToBuyback(address(usdc));

        // Attempt to repoint after pause STILL reverts QuoteRouteLocked
        vm.expectRevert(FeeRouter.QuoteRouteLocked.selector);
        router.setQuoteConversionRoute(address(usdc), 10_000, address(0), 0, 50, 10e6, 1000e6);

        // Cannot bypass via 48h proposal for an already-configured quote either
        vm.expectRevert(FeeRouter.QuoteRouteLocked.selector);
        router.proposeQuoteConversionRoute(address(usdc), 10_000, address(0), 0, 50, 10e6, 1000e6);

        // 3. Owner CAN adjust operational bounds (maxDeviationBps, minQuoteAmount, maxQuoteAmount) with matching pools & resume
        router.setQuoteConversionRoute(address(usdc), 500, address(0), 0, 75, 5e6, 2500e6);
        assertFalse(router.quoteRoutePaused(address(usdc)));
        (,,, uint16 dev,, uint256 minQ, uint256 maxQ) = router.quoteConversionRoutes(address(usdc));
        assertEq(dev, 75);
        assertEq(minQ, 5e6);
        assertEq(maxQ, 2500e6);

        // maxQuoteAmount == 0 rejected even with matching pools
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setQuoteConversionRoute(address(usdc), 500, address(0), 0, 75, 5e6, 0);

        // pacingWindow < 10 * cooldown rejected in setBuybackSchedule
        vm.expectRevert(FeeRouter.InvalidParameter.selector);
        router.setBuybackSchedule(1 hours, 9 hours, 0.05 ether, 25 ether);

        // Explicit pause/resume helper works too
        router.setQuoteRoutePaused(address(usdc), true);
        assertTrue(router.quoteRoutePaused(address(usdc)));
        router.setQuoteRoutePaused(address(usdc), false);
        assertFalse(router.quoteRoutePaused(address(usdc)));
    }

    function test_CRITICAL1B_UnconfiguredFutureQuoteRequires48hTimelock() public {
        _lockMainWithTwap(1800);
        router.setQuoteConversionRoute(address(usdc), 500, address(0), 0, 50, 5e6, 2500e6);
        router.lockQuoteConversionRoutes();

        MockQuoteERC20 futureQuote = new MockQuoteERC20("Future", "FUT", 18);
        AutoBuybackMockV3Pool futPool = new AutoBuybackMockV3Pool(address(futureQuote), address(usdc), 500, 0);
        v3Factory.setPool(address(futureQuote), address(usdc), 500, address(futPool));

        // Direct setQuoteConversionRoute on unconfigured quote after lock reverts QuoteRouteLocked
        vm.expectRevert(FeeRouter.QuoteRouteLocked.selector);
        router.setQuoteConversionRoute(address(futureQuote), 500, address(usdc), 500, 150, 1 ether, 10 ether);

        // Propose via 48h timelock
        router.proposeQuoteConversionRoute(address(futureQuote), 500, address(usdc), 500, 150, 1 ether, 10 ether);

        uint256 t0 = block.timestamp;
        // Cannot execute before 48 hours
        vm.warp(t0 + 48 hours - 1);
        vm.expectRevert(FeeRouter.QuoteRouteDelayNotElapsed.selector);
        router.executeQuoteConversionRoute(address(futureQuote));

        // Cancel works and clears pending proposal
        router.cancelQuoteConversionRoute(address(futureQuote));
        vm.expectRevert(FeeRouter.NoPendingQuoteRoute.selector);
        router.executeQuoteConversionRoute(address(futureQuote));

        // Re-propose and execute after 48 hours -> succeeds and permanently pins pools
        uint256 t1 = t0 + 48 hours;
        vm.warp(t1);
        router.proposeQuoteConversionRoute(address(futureQuote), 500, address(usdc), 500, 150, 1 ether, 10 ether);
        vm.warp(t1 + 48 hours);
        router.executeQuoteConversionRoute(address(futureQuote));

        (address inter, uint24 f1, uint24 f2, uint16 dev,, uint256 minQ, uint256 maxQ) =
            router.quoteConversionRoutes(address(futureQuote));
        assertEq(inter, address(usdc));
        assertEq(f1, 500);
        assertEq(f2, 500);
        assertEq(dev, 150);
        assertEq(minQ, 1 ether);
        assertEq(maxQ, 10 ether);

        // Once executed, its pools are locked forever
        vm.expectRevert(FeeRouter.QuoteRouteLocked.selector);
        router.setQuoteConversionRoute(address(futureQuote), 3000, address(usdc), 500, 150, 1 ether, 10 ether);
    }
}
