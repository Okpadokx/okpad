// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockV3Pool,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Realistic constant-product AMM model matching OKPad's 1% (10,000 bps) V3 launch pool economics.
///         Tracks exact token/OKB reserves, charges 1% fee on every buy and sell, and forwards accrued
///         quote fees to MockPositionManager so FeeRouter's 70/20/10 split runs identically to mainnet.
contract RealisticLaunchAMM {
    uint256 public constant FEE_BPS = 100; // 1.00% Uniswap V3 10,000-tier fee
    uint256 public constant BPS = 10_000;

    uint256 public reserveToken;
    uint256 public reserveOkb;
    uint256 public accruedQuoteFees;

    constructor(uint256 initialTokenReserve, uint256 initialVirtualOkb) {
        reserveToken = initialTokenReserve;
        reserveOkb = initialVirtualOkb;
    }

    function quoteBuyExactTokens(uint256 tokensOut)
        public
        view
        returns (uint256 grossOkbIn, uint256 netOkbToPool, uint256 lpFeeOkb)
    {
        require(tokensOut > 0 && tokensOut < reserveToken, "invalid tokensOut");
        uint256 num = reserveOkb * tokensOut;
        uint256 den = reserveToken - tokensOut;
        netOkbToPool = (num + den - 1) / den;
        grossOkbIn = (netOkbToPool * BPS + (BPS - FEE_BPS) - 1) / (BPS - FEE_BPS);
        lpFeeOkb = grossOkbIn - netOkbToPool;
    }

    function buyExactTokens(uint256 tokensOut)
        external
        returns (uint256 grossOkbIn, uint256 lpFeeOkb)
    {
        uint256 netOkbToPool;
        (grossOkbIn, netOkbToPool, lpFeeOkb) = quoteBuyExactTokens(tokensOut);
        reserveOkb += netOkbToPool;
        reserveToken -= tokensOut;
        accruedQuoteFees += lpFeeOkb;
    }

    function sellExactTokens(uint256 tokensIn)
        external
        returns (uint256 netOkbOut, uint256 lpFeeOkb)
    {
        require(tokensIn > 0, "invalid tokensIn");
        uint256 grossOkbOut = (reserveOkb * tokensIn) / (reserveToken + tokensIn);
        lpFeeOkb = (grossOkbOut * FEE_BPS) / BPS;
        netOkbOut = grossOkbOut - lpFeeOkb;
        reserveToken += tokensIn;
        reserveOkb -= grossOkbOut;
        accruedQuoteFees += lpFeeOkb;
    }

    function drainAccruedFees() external returns (uint256 fees) {
        fees = accruedQuoteFees;
        accruedQuoteFees = 0;
    }
}

/// @title V1_6DividendLateBuyerWorstCaseTest
/// @notice Measures late-buyer dividend capture across normal ongoing rounds, short rounds,
///         parked pendingTokenFees released into a fresh 300s round, 1-wei partial-sell retention,
///         and realistic 1%-fee AMM round-trip economics (profitable vs unprofitable regimes).
contract V1_6DividendLateBuyerWorstCaseTest is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal quote;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    address internal owner = address(0xA11CE);
    address internal treasury = 0x3679a78B588e75877017875Da74ea62ea966239A;
    address internal creator = address(0xC0FFEE);
    address internal loyal = address(0x1001);
    address internal whale = address(0x1002);

    function setUp() public {
        vm.warp(10_000);
        vm.roll(100);

        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        quote = new MockQuoteERC20("USD Coin", "USDC", 6);

        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner,
            address(feeRouter),
            address(locker),
            address(npm),
            address(v3Factory),
            address(swapRouter),
            address(wokb),
            address(tokenDeployer)
        );
        vm.prank(owner);
        tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        divFactory = new HolderDividendFactory(
            owner,
            address(feeRouter),
            address(factory),
            address(locker),
            address(swapRouter),
            address(npm),
            address(v3Factory),
            address(wokb)
        );

        vm.startPrank(owner);
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(address(quote), true, 6, 3_000e6, 9_375e6, 18_750e6);
        vm.stopPrank();

        vm.deal(creator, 10 ether);
        vm.deal(owner, 10 ether);
        vm.deal(address(this), 500 ether);
        vm.deal(address(wokb), 2_000 ether);
    }

    function _accrueQuote(address t, uint256 p, uint128 q) internal {
        (,, address t0,,,,,,,,,) = npm.positions(p);
        if (t0 == t) {
            npm.accrueFees(p, 0, q);
        } else {
            npm.accrueFees(p, q, 0);
        }
    }

    function _accrueToken(address t, uint256 p, uint128 tok) internal {
        (,, address t0,,,,,,,,,) = npm.positions(p);
        if (t0 == t) {
            npm.accrueFees(p, tok, 0);
        } else {
            npm.accrueFees(p, 0, tok);
        }
    }

    function _launchDiv(bytes32 salt, uint256 loyalInitialBal)
        internal
        returns (address t, uint256 p, HolderDividendPool d, address pool)
    {
        vm.prank(creator);
        (t, p,) = factory.launchQuoted{value: 0.01 ether}(
            "DivTok", "DIV", "", address(divFactory), 0, salt, 0, address(wokb), 0, 0
        );
        d = HolderDividendPool(payable(factory.feeRecipientOf(t)));
        pool = v3Factory.getPool(t, address(wokb), 10_000);

        uint256 npmBal = IERC20(t).balanceOf(address(npm));
        if (npmBal > 0) {
            vm.prank(address(npm));
            IERC20(t).transfer(pool, npmBal);
        }
        if (loyalInitialBal > 0) {
            vm.prank(pool);
            IERC20(t).transfer(loyal, loyalInitialBal);
        }
    }

    /// @notice 1. Normal 7-day round: whale buys 90% of eligible supply 1 second before round close.
    ///         Exact math: (9 * 1) / (1 * 604800 + 9 * 1) = 0.001488%.
    function test_WorstCase_1_NormalOngoingRound_LateBuyer1sBeforeClose() public {
        (address t, uint256 p, HolderDividendPool d, address pool) = _launchDiv(bytes32("wc1"), 1_000_000 ether);

        skip(7 days - 1);
        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(npm), 10 ether);
        _accrueQuote(t, p, 10 ether);

        vm.prank(pool);
        IERC20(t).transfer(whale, 9_000_000 ether);
        skip(1);

        d.syncRewards();

        uint256 whaleGot = d.claimFor(whale);
        uint256 loyalGot = d.claimFor(loyal);
        uint256 whalePctX10000 = (whaleGot * 1_000_000) / (whaleGot + loyalGot);

        emit log_named_decimal_uint("WC1 whale OKB (1s / 7d, 90% supply)", whaleGot, 18);
        emit log_named_decimal_uint("WC1 loyal OKB (7d, 10% supply)", loyalGot, 18);
        emit log_named_decimal_uint("WC1 whale share (%)", whalePctX10000, 4);

        assertLt(whalePctX10000, 20); // < 0.0020%
        assertGt(whalePctX10000, 10); // > 0.0010%
    }

    /// @notice 2. Normal 7-day round: whale buys 90% of eligible supply 300s (5 min) before round close.
    ///         Exact math: (9 * 300) / (1 * 604800 + 9 * 300) = 0.4444%.
    function test_WorstCase_2_NormalOngoingRound_LateBuyer5mBeforeClose() public {
        (address t, uint256 p, HolderDividendPool d, address pool) = _launchDiv(bytes32("wc2"), 1_000_000 ether);

        skip(7 days - 300);
        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(npm), 10 ether);
        _accrueQuote(t, p, 10 ether);

        vm.prank(pool);
        IERC20(t).transfer(whale, 9_000_000 ether);
        skip(300);

        d.syncRewards();

        uint256 whaleGot = d.claimFor(whale);
        uint256 loyalGot = d.claimFor(loyal);
        uint256 whalePctX10000 = (whaleGot * 1_000_000) / (whaleGot + loyalGot);

        emit log_named_decimal_uint("WC2 whale OKB (300s / 7d, 90% supply)", whaleGot, 18);
        emit log_named_decimal_uint("WC2 loyal OKB", loyalGot, 18);
        emit log_named_decimal_uint("WC2 whale share (%)", whalePctX10000, 4);

        assertApproxEqAbs(whalePctX10000, 4444, 5);
    }

    /// @notice 3. Minimum 300s round: whale enters halfway through (at 150s) with 9x loyal's balance.
    ///         Exact math: (9 * 150) / (1 * 300 + 9 * 150) = 81.8181%.
    function test_WorstCase_3_ShortRound_LateBuyerHalfwayThrough300s() public {
        (address t, uint256 p, HolderDividendPool d, address pool) = _launchDiv(bytes32("wc3"), 1_000_000 ether);

        skip(150);
        vm.prank(pool);
        IERC20(t).transfer(whale, 9_000_000 ether);

        skip(150);
        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(npm), 10 ether);
        _accrueQuote(t, p, 10 ether);

        d.syncRewards();

        uint256 whaleGot = d.claimFor(whale);
        uint256 loyalGot = d.claimFor(loyal);
        uint256 whalePctX10000 = (whaleGot * 1_000_000) / (whaleGot + loyalGot);

        emit log_named_decimal_uint("WC3 whale OKB (150s / 300s, 90% supply)", whaleGot, 18);
        emit log_named_decimal_uint("WC3 loyal OKB (300s / 300s, 10% supply)", loyalGot, 18);
        emit log_named_decimal_uint("WC3 whale share (%)", whalePctX10000, 4);

        assertApproxEqAbs(whalePctX10000, 818_181, 10);
    }

    /// @notice 4. WORST CASE: Large batch of parked pendingTokenFees released into a fresh 300s round.
    ///         Measures exact whale capture at 90%, 99%, 99.9%, and 99.9999% of eligible supply.
    function test_WorstCase_4_ParkedFeesReleasedIntoFreshRound_MultiScale() public {
        uint256[4] memory loyalBals = [
            uint256(1_000_000 ether),
            uint256(1_000_000 ether),
            uint256(1_000_000 ether),
            uint256(1_000 ether)
        ];
        uint256[4] memory whaleBals = [
            uint256(9_000_000 ether),     // 90.0000%
            uint256(99_000_000 ether),    // 99.0000%
            uint256(999_000_000 ether),   // 99.9000%
            uint256(999_999_000 ether)    // 99.9999%
        ];
        uint256[4] memory expectedPctX10000 = [
            uint256(900_000),
            uint256(990_000),
            uint256(999_000),
            uint256(999_999)
        ];

        for (uint256 i = 0; i < 4; ++i) {
            bytes32 salt = keccak256(abi.encode("wc4-parked", i));
            (address t, uint256 p, HolderDividendPool d, address pool) = _launchDiv(salt, loyalBals[i]);

            // 7 days pass while ONLY loyal holds. 1 OKB quote fees + 100,000 token fees (worth 10 OKB) accrue.
            skip(7 days);
            // Set TWAP age to 31s (< 60s) right before Round 1 close (simulates busy pool with 32 slots on 1s blocks)
            MockV3Pool(pool).setTwapWithAge(t < address(wokb) ? int24(-92103) : int24(92103), 31);

            wokb.deposit{value: 1 ether}();
            wokb.transfer(address(npm), 1 ether);
            _accrueQuote(t, p, 1 ether);

            deal(t, address(npm), 100_000 ether);
            _accrueToken(t, p, 100_000 ether);

            // Round 1 closes: 0.7 OKB quote fees go to loyal; 100,000 token fees PARK in pendingTokenFees.
            d.syncRewards();
            assertEq(locker.pendingTokenFees(t), 100_000 ether, "token fees should be parked");
            d.claimFor(loyal);

            // Round 2 starts fresh with currentRoundTotalWeight == 0!
            // Whale enters immediately at Round 2 start.
            vm.prank(pool);
            IERC20(t).transfer(whale, whaleBals[i]);

            // Fund mock swapRouter and release the parked 100,000 token fees (10 OKB -> 7 OKB dividend share)
            wokb.deposit{value: 10 ether}();
            wokb.transfer(address(swapRouter), 10 ether);
            vm.prank(owner);
            locker.swapPendingTokenFees(t, 100_000 ether, 1);
            assertEq(locker.pendingTokenFees(t), 0, "parked fees cleared");

            // 300s pass, whale closes Round 2: in V1.6 the 7 OKB parked share enters the 24h stream
            skip(300);
            d.syncRewards();
            assertEq(d.streamedReserve(), 7 ether, "7 OKB parked share queued into 24h stream");
            assertEq(d.pendingRewards(whale), 0, "whale gets 0 in immediate release round");

            // Even if whale stays another 300s and closes a second round, capture is <= 0.36% of the 7 OKB pot
            skip(300);
            d.syncRewards();
            uint256 whaleR2 = d.claimFor(whale);
            uint256 pctOfPotX10000 = (whaleR2 * 1_000_000) / 7 ether;

            emit log_named_uint("WC4 case index", i);
            emit log_named_decimal_uint("WC4 whale 5m capture OKB", whaleR2, 18);
            emit log_named_decimal_uint("WC4 whale share of 7 OKB pot (%)", pctOfPotX10000, 4);

            assertLt(whaleR2, 0.025 ether, "V1.6 24h stream caps whale 5m capture below 0.36% of pot");
            assertLt(pctOfPotX10000, expectedPctX10000[i] / 200, "capture cut by >200x vs V1.5");
        }
    }

    /// @notice 5. Partial-sell retention (1 wei leave-behind) vs full-exit forfeiture.
    ///         Full exit (balance == 0) forfeits 100% of active round weight.
    ///         Selling all except 1 wei retains 100% of the prior 299s of weight (~89.97%)!
    function test_WorstCase_5_PartialSell1WeiRetention_Vs_FullExitForfeiture() public {
        // Case A: Full exit -> 0%
        {
            (address t, uint256 p, HolderDividendPool d, address pool) = _launchDiv(bytes32("wc5a"), 1_000_000 ether);
            vm.prank(pool);
            IERC20(t).transfer(whale, 9_000_000 ether);
            skip(299);

            vm.prank(whale);
            IERC20(t).transfer(pool, 9_000_000 ether);
            skip(1);

            wokb.deposit{value: 10 ether}();
            wokb.transfer(address(npm), 10 ether);
            _accrueQuote(t, p, 10 ether);
            d.syncRewards();

            assertEq(d.roundCount(), 1, "round 1 must have closed");
            assertEq(d.pendingRewards(whale), 0, "full exit must forfeit 100% of round weight");
            uint256 loyalGot = d.claimFor(loyal);
            assertApproxEqAbs(loyalGot, 7 ether, 1e6);
            emit log_named_decimal_uint("WC5a full-exit whale OKB", 0, 18);
            emit log_named_decimal_uint("WC5a loyal OKB", loyalGot, 18);
        }

        // Case B: Leave 1 wei behind -> retains 299s of 9M weight (~89.9699%!)
        {
            (address t, uint256 p, HolderDividendPool d, address pool) = _launchDiv(bytes32("wc5b"), 1_000_000 ether);
            vm.prank(pool);
            IERC20(t).transfer(whale, 9_000_000 ether);
            skip(299);

            vm.prank(whale);
            IERC20(t).transfer(pool, 9_000_000 ether - 1);
            skip(1);

            wokb.deposit{value: 10 ether}();
            wokb.transfer(address(npm), 10 ether);
            _accrueQuote(t, p, 10 ether);
            d.syncRewards();

            assertEq(d.roundCount(), 1, "round 1 must have closed");
            uint256 whaleGot = d.claimFor(whale);
            uint256 loyalGot = d.claimFor(loyal);
            uint256 pctX10000 = (whaleGot * 1_000_000) / (whaleGot + loyalGot);

            emit log_named_decimal_uint("WC5b 1-wei-left whale OKB", whaleGot, 18);
            emit log_named_decimal_uint("WC5b loyal OKB", loyalGot, 18);
            emit log_named_decimal_uint("WC5b whale share (%)", pctX10000, 4);

            assertApproxEqAbs(pctX10000, 899_699, 10);
        }
    }

    /// @notice 6. Realistic 1%-fee V3 AMM: small parked fee batch (0.05 OKB gross -> 0.035 OKB dividends).
    ///         Whale buys 90M tokens (~3.06 OKB) on a Preset-0 (30 OKB MC) pool, holds 300s, claims, sells.
    ///         Expected: UNPROFITABLE because 1%+1% round-trip LP fees (~0.061 OKB) exceed captured dividend.
    function test_WorstCase_6_RealisticAMM_SmallParkedBatch_Unprofitable() public {
        RealisticLaunchAMM amm = new RealisticLaunchAMM(1_000_000_000 ether, 30 ether);
        amm.buyExactTokens(10_000_000 ether);
        amm.drainAccruedFees();

        (address t, uint256 p, HolderDividendPool d, address pool) = _launchDiv(bytes32("wc6-small"), 10_000_000 ether);

        skip(7 days);
        MockV3Pool(pool).setTwapWithAge(t < address(wokb) ? int24(-92103) : int24(92103), 31);
        wokb.deposit{value: 1 ether}();
        wokb.transfer(address(npm), 1 ether);
        _accrueQuote(t, p, 1 ether);
        deal(t, address(npm), 500 ether);
        _accrueToken(t, p, 500 ether);
        d.syncRewards();
        assertEq(locker.pendingTokenFees(t), 500 ether);
        d.claimFor(loyal);

        (uint256 grossBuyOkb, uint256 buyFeeOkb) = amm.buyExactTokens(90_000_000 ether);
        vm.prank(pool);
        IERC20(t).transfer(whale, 90_000_000 ether);

        wokb.deposit{value: 1 ether}();
        wokb.transfer(address(swapRouter), 1 ether);
        vm.prank(owner);
        locker.swapPendingTokenFees(t, 500 ether, 1);

        skip(300);
        uint256 whaleBuyFee = amm.drainAccruedFees();
        wokb.deposit{value: whaleBuyFee}();
        wokb.transfer(address(npm), whaleBuyFee);
        _accrueQuote(t, p, uint128(whaleBuyFee));

        d.syncRewards();
        uint256 whaleDiv = d.claimFor(whale);

        (uint256 netSellOkb, uint256 sellFeeOkb) = amm.sellExactTokens(90_000_000 ether);
        vm.prank(whale);
        IERC20(t).transfer(pool, 90_000_000 ether);

        int256 netPnl = int256(netSellOkb + whaleDiv) - int256(grossBuyOkb);

        emit log_named_decimal_uint("WC6 whale grossBuyOkb (90M tok)", grossBuyOkb, 18);
        emit log_named_decimal_uint("WC6 buy+sell LP fees OKB", buyFeeOkb + sellFeeOkb, 18);
        emit log_named_decimal_uint("WC6 whale dividend claimed OKB", whaleDiv, 18);
        emit log_named_decimal_uint("WC6 whale netSellOkb", netSellOkb, 18);
        emit log_named_decimal_int("WC6 whale NET PnL OKB (0.05 OKB parked batch)", netPnl, 18);

        assertLt(netPnl, 0, "small parked batch must be unprofitable for whale");
    }

    /// @notice 7. Realistic 1%-fee V3 AMM: large parked fee batch (10 OKB gross -> 7 OKB dividends).
    ///         Same Preset-0 pool (30 OKB starting MC), loyal holds 10M tokens, whale buys 90M tokens (~3.06 OKB).
    ///         Expected: whale clears ~+6.26 OKB net profit in 300 seconds (~204% ROI)!
    function test_WorstCase_7_RealisticAMM_LargeParkedBatch_Profitable() public {
        RealisticLaunchAMM amm = new RealisticLaunchAMM(1_000_000_000 ether, 30 ether);
        amm.buyExactTokens(10_000_000 ether);
        amm.drainAccruedFees();

        (address t, uint256 p, HolderDividendPool d, address pool) = _launchDiv(bytes32("wc7-large"), 10_000_000 ether);

        skip(7 days);
        MockV3Pool(pool).setTwapWithAge(t < address(wokb) ? int24(-92103) : int24(92103), 31);
        wokb.deposit{value: 1 ether}();
        wokb.transfer(address(npm), 1 ether);
        _accrueQuote(t, p, 1 ether);
        deal(t, address(npm), 100_000 ether);
        _accrueToken(t, p, 100_000 ether);
        d.syncRewards();
        assertEq(locker.pendingTokenFees(t), 100_000 ether);
        d.claimFor(loyal);

        (uint256 grossBuyOkb, uint256 buyFeeOkb) = amm.buyExactTokens(90_000_000 ether);
        vm.prank(pool);
        IERC20(t).transfer(whale, 90_000_000 ether);

        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(swapRouter), 10 ether);
        vm.prank(owner);
        locker.swapPendingTokenFees(t, 100_000 ether, 1);

        skip(300);
        uint256 whaleBuyFee = amm.drainAccruedFees();
        wokb.deposit{value: whaleBuyFee}();
        wokb.transfer(address(npm), whaleBuyFee);
        _accrueQuote(t, p, uint128(whaleBuyFee));

        d.syncRewards();
        uint256 whaleDiv = d.claimFor(whale);
        uint256 loyalDiv = d.claimFor(loyal);

        (uint256 netSellOkb, uint256 sellFeeOkb) = amm.sellExactTokens(90_000_000 ether);
        vm.prank(whale);
        IERC20(t).transfer(pool, 90_000_000 ether);

        int256 netPnl = int256(netSellOkb + whaleDiv) - int256(grossBuyOkb);
        uint256 whaleSharePctX10000 = (whaleDiv * 1_000_000) / (whaleDiv + loyalDiv);

        emit log_named_decimal_uint("WC7 whale grossBuyOkb (90M tok)", grossBuyOkb, 18);
        emit log_named_decimal_uint("WC7 buy+sell LP fees OKB", buyFeeOkb + sellFeeOkb, 18);
        emit log_named_decimal_uint("WC7 whale dividend claimed OKB", whaleDiv, 18);
        emit log_named_decimal_uint("WC7 loyal dividend claimed OKB", loyalDiv, 18);
        emit log_named_decimal_uint("WC7 whale share (%)", whaleSharePctX10000, 4);
        emit log_named_decimal_uint("WC7 whale netSellOkb", netSellOkb, 18);
        emit log_named_decimal_int("WC7 whale NET PnL OKB (10 OKB parked batch)", netPnl, 18);

        // V1.6 regression: 7 OKB parked pot enters 24h stream instead of Round 2, so the 5-minute snipe loses money
        assertEq(d.streamedReserve(), 7 ether, "7 OKB parked pot queued into 24h stream");
        assertLt(netPnl, 0, "V1.6 24h stream makes 5m parked-batch snipe unprofitable");
    }

    /// @notice 8. Realistic 1%-fee V3 AMM: high circulating supply (loyal holds 500M = 50% of 1B supply).
    ///         Buying 400M tokens (44.4% share) costs ~242.4 OKB and incurs ~4.82 OKB in round-trip LP fees,
    ///         making even a 10 OKB parked batch UNPROFITABLE.
    function test_WorstCase_8_RealisticAMM_HighCirculatingSupply_CapitalBarrier() public {
        RealisticLaunchAMM amm = new RealisticLaunchAMM(1_000_000_000 ether, 30 ether);
        amm.buyExactTokens(500_000_000 ether);
        amm.drainAccruedFees();

        (address t, uint256 p, HolderDividendPool d, address pool) = _launchDiv(bytes32("wc8-highcirc"), 500_000_000 ether);

        skip(7 days);
        MockV3Pool(pool).setTwapWithAge(t < address(wokb) ? int24(-92103) : int24(92103), 31);
        wokb.deposit{value: 1 ether}();
        wokb.transfer(address(npm), 1 ether);
        _accrueQuote(t, p, 1 ether);
        deal(t, address(npm), 100_000 ether);
        _accrueToken(t, p, 100_000 ether);
        d.syncRewards();
        assertEq(locker.pendingTokenFees(t), 100_000 ether);
        d.claimFor(loyal);

        (uint256 grossBuyOkb, uint256 buyFeeOkb) = amm.buyExactTokens(400_000_000 ether);
        vm.prank(pool);
        IERC20(t).transfer(whale, 400_000_000 ether);

        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(swapRouter), 10 ether);
        vm.prank(owner);
        locker.swapPendingTokenFees(t, 100_000 ether, 1);

        skip(300);
        uint256 whaleBuyFee = amm.drainAccruedFees();
        wokb.deposit{value: whaleBuyFee}();
        wokb.transfer(address(npm), whaleBuyFee);
        _accrueQuote(t, p, uint128(whaleBuyFee));

        d.syncRewards();
        uint256 whaleDiv = d.claimFor(whale);

        (uint256 netSellOkb, uint256 sellFeeOkb) = amm.sellExactTokens(400_000_000 ether);
        vm.prank(whale);
        IERC20(t).transfer(pool, 400_000_000 ether);

        int256 netPnl = int256(netSellOkb + whaleDiv) - int256(grossBuyOkb);

        emit log_named_decimal_uint("WC8 whale grossBuyOkb (400M tok at 50% circ)", grossBuyOkb, 18);
        emit log_named_decimal_uint("WC8 buy+sell LP fees OKB", buyFeeOkb + sellFeeOkb, 18);
        emit log_named_decimal_uint("WC8 whale dividend claimed OKB", whaleDiv, 18);
        emit log_named_decimal_int("WC8 whale NET PnL OKB (10 OKB parked batch, 50% circ)", netPnl, 18);

        assertLt(netPnl, 0, "high circulating supply makes 10 OKB parked-fee snipe unprofitable");
    }
}
